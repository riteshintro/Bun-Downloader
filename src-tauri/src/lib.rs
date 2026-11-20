use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tokio_util::sync::CancellationToken;

mod engine;
mod torrent;

/// File and torrent downloads running now, by download id (UUIDs, so one registry serves both).
static JOBS: LazyLock<Mutex<HashMap<String, Job>>> = LazyLock::new(Default::default);

enum Job {
    Running { stop: CancellationToken, discard: Arc<AtomicBool> },
    /// A stop that came before its download registered (the web view sends start and stop independently): honored
    /// for a moment, else a Pause clicked right at the start would be lost.
    Stopped { at: Instant, discard: bool },
}

/// A running download's stop token, and whether stopping also deletes what it has.
struct Ticket {
    stop: CancellationToken,
    discard: Arc<AtomicBool>,
}

impl Ticket {
    fn discarded(&self) -> bool {
        self.discard.load(Relaxed)
    }
}

/// Register a download that is starting. Err when it runs already, or was stopped just before ("Paused"/"Canceled").
fn begin(id: &str) -> Result<Ticket, String> {
    let mut jobs = JOBS.lock().unwrap();
    match jobs.get(id) {
        Some(Job::Running { .. }) => return Err("This download is already running".into()),
        Some(Job::Stopped { at, discard }) if at.elapsed() < Duration::from_secs(5) => {
            let msg = if *discard { "Canceled" } else { "Paused" };
            jobs.remove(id);
            return Err(msg.into());
        }
        _ => {}
    }
    let t = Ticket { stop: CancellationToken::new(), discard: Arc::new(AtomicBool::new(false)) };
    jobs.insert(id.into(), Job::Running { stop: t.stop.clone(), discard: t.discard.clone() });
    Ok(t)
}

fn end(id: &str) {
    JOBS.lock().unwrap().remove(id);
}

/// Stop a running download (true); else remember the stop for one about to start (false).
fn stop_job(id: &str, discard: bool) -> bool {
    let mut jobs = JOBS.lock().unwrap();
    if let Some(Job::Running { stop, discard: d }) = jobs.get(id) {
        d.store(discard, Relaxed);
        stop.cancel();
        return true;
    }
    jobs.insert(id.into(), Job::Stopped { at: Instant::now(), discard });
    false
}

/// The Microsoft Store package (scripts/msix.ts) has a `store` file next to the exe; the installer and the portable
/// zip don't. Store installs update through the Store, so yt-dlp must not replace itself there (Store policy 10.2.2).
fn store_build(app: &tauri::AppHandle) -> bool {
    app.path().resource_dir().is_ok_and(|d| d.join("store").exists())
}

#[tauri::command]
fn is_store(app: tauri::AppHandle) -> bool {
    store_build(&app)
}

/// The install folder can be read-only (Program Files), so yt-dlp runs from a copy in app data, where `yt-dlp -U` can
/// update it. Done here instead of through the fs plugin, which needs no scope for it. The copy is made once and then
/// updates itself.
/// A Store build runs the packaged yt-dlp instead ("yt-dlp-store" in src/lib/deps.ts): it never self-updates, and a
/// copy outside the package starts ffmpeg and Node without the package identity, which Windows needs to run them.
#[tauri::command]
fn prepare_tools(app: tauri::AppHandle) -> Result<bool, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("bin");
    let dest = dir.join("yt-dlp.exe");
    if !store_build(&app) && !dest.exists() {
        let src = app.path().resource_dir().map_err(|e| e.to_string())?.join("bin").join("yt-dlp.exe");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::copy(&src, &dest).map_err(|e| format!("Couldn't copy yt-dlp: {e}"))?;
    }
    Ok(true)
}

// Formats the converter writes. Keep in sync with TARGETS in src/lib/ffmpeg.ts (ffmpeg.test.ts checks it).
const OUTPUT_EXTS: [&str; 5] = ["mp4", "mp3", "m4a", "wav", "flac"];

/// A converter temp file, `<dir>\<name>.converting-<8 hex>.<ext>`, split into (dir, name, ext).
/// Anything else is refused, so these commands can't rename or delete other files.
fn split_temp(temp: &str) -> Option<(PathBuf, String, String)> {
    let path = Path::new(temp);
    if !path.is_absolute() {
        return None;
    }
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !OUTPUT_EXTS.contains(&ext.as_str()) {
        return None;
    }
    let (name, tag) = path.file_stem()?.to_str()?.rsplit_once(".converting-")?;
    if name.is_empty() || tag.len() != 8 || !tag.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((path.parent()?.to_path_buf(), name.to_string(), ext))
}

/// `stem.ext`, then `stem (1).ext`, `stem (2).ext`… (no dot when there is no extension).
fn numbered(stem: &str, ext: &str, n: u32) -> String {
    match (n, ext.is_empty()) {
        (0, true) => stem.to_string(),
        (0, false) => format!("{stem}.{ext}"),
        (_, true) => format!("{stem} ({n})"),
        _ => format!("{stem} ({n}).{ext}"),
    }
}

/// "clip.final.mp4" → ("clip.final", "mp4"); "README" and ".bashrc" have no extension.
fn split_ext(name: &str) -> (&str, &str) {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() && !ext.contains(' ') => (stem, ext),
        _ => (name, ""),
    }
}

/// Move `temp` to `dir/stem.ext`, or `stem (1).ext` and so on when that is taken. Never replaces an existing file.
fn place(temp: &Path, dir: &Path, stem: &str, ext: &str) -> Result<PathBuf, String> {
    for n in 0..1000 {
        let out = dir.join(numbered(stem, ext, n));
        // A hard link fails when `out` exists, so a file that appeared meanwhile is never replaced.
        match std::fs::hard_link(temp, &out) {
            Ok(()) => {
                let _ = std::fs::remove_file(temp);
                return Ok(out);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            // Drives without hard links (FAT32, exFAT): check, then rename.
            Err(_) if !out.exists() => {
                std::fs::rename(temp, &out).map_err(|e| e.to_string())?;
                return Ok(out);
            }
            Err(_) => continue,
        }
    }
    Err("Couldn't find a free file name".into())
}

/// Give a finished conversion its real name: `name.ext`, or `name (1).ext` and so on when that is taken.
/// Never replaces an existing file.
#[tauri::command]
fn finish_conversion(temp: String) -> Result<String, String> {
    let (dir, name, ext) = split_temp(&temp).ok_or("Not a conversion file")?;
    place(Path::new(&temp), &dir, &name, &ext).map(|p| p.to_string_lossy().into_owned())
}

/// What a link is: a file (its name, size, whether it resumes) or a web page for yt-dlp.
#[tauri::command]
async fn file_probe(url: String) -> Result<engine::Probe, String> {
    engine::probe(&url).await
}

/// Download a file link over `connections` connections; goes on from where a paused one stopped.
#[tauri::command]
async fn file_start(app: AppHandle, id: String, url: String, dir: String, connections: usize, on_progress: Channel<engine::Progress>) -> Result<String, String> {
    engine::start(app, id, url, dir, connections, on_progress).await
}

#[tauri::command]
fn file_stop(app: AppHandle, id: String, discard: bool) -> Result<(), String> {
    engine::stop(&app, &id, discard)
}

/// Torrents keep their own files here: each listed torrent's .torrent, and the DHT's nodes.
fn torrent_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("torrents");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

#[tauri::command]
async fn torrent_inspect(app: AppHandle, source: String) -> Result<torrent::Listing, String> {
    torrent::inspect(torrent_dir(&app)?, source).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn torrent_start(
    app: AppHandle,
    id: String,
    hash: String,
    dir: String,
    only: Option<Vec<usize>>,
    resume: bool,
    on_progress: Channel<torrent::Progress>,
) -> Result<String, String> {
    torrent::start(torrent_dir(&app)?, id, hash, dir, only, resume, on_progress).await
}

#[tauri::command]
async fn torrent_stop(app: AppHandle, id: String, hash: String, dir: String, started: bool, discard: bool) -> Result<(), String> {
    torrent::stop(torrent_dir(&app)?, id, hash, dir, started, discard).await
}

/// Delete a conversion that failed, was canceled, or was cut short when the app closed.
#[tauri::command]
fn discard_conversion(temp: String) -> Result<(), String> {
    split_temp(&temp).ok_or("Not a conversion file")?;
    match std::fs::remove_file(&temp) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            is_store,
            prepare_tools,
            finish_conversion,
            discard_conversion,
            file_probe,
            file_start,
            file_stop,
            torrent_inspect,
            torrent_start,
            torrent_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
#[test]
fn a_stop_sent_just_before_its_start_still_counts() {
    assert!(!stop_job("early", false)); // nothing runs yet: remembered
    assert_eq!(begin("early").err().as_deref(), Some("Paused"));
    let t = begin("early").expect("the early stop counts once");
    assert!(begin("early").is_err(), "already running");
    assert!(stop_job("early", true));
    assert!(t.stop.is_cancelled() && t.discarded());
    end("early");
    assert!(begin("early").is_ok());
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn only_converter_temp_files_are_accepted() {
        assert_eq!(
            split_temp(r"C:\v\clip.final.converting-0a1b2c3d.MP4"),
            Some((PathBuf::from(r"C:\v"), "clip.final".into(), "mp4".into()))
        );
        for bad in [
            r"C:\v\clip.mp4",
            r"C:\v\clip.converting-0a1b2c3d.exe",
            r"C:\v\clip.converting-xyz12345.mp4",
            r"C:\v\clip.converting-0a1b2c3.mp4",
            r"C:\v\.converting-0a1b2c3d.mp4",
            r"clip.converting-0a1b2c3d.mp4",
        ] {
            assert!(split_temp(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn finish_picks_a_free_name_and_never_replaces() {
        let dir = std::env::temp_dir().join(format!("bdl-finish-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.mp4"), b"keep me").unwrap();
        let temp = dir.join("a.converting-00c0ffee.mp4");
        std::fs::write(&temp, b"new").unwrap();

        let out = finish_conversion(temp.to_string_lossy().into_owned()).unwrap();
        assert_eq!(PathBuf::from(&out), dir.join("a (1).mp4"));
        assert_eq!(std::fs::read(dir.join("a.mp4")).unwrap(), b"keep me");
        assert_eq!(std::fs::read(&out).unwrap(), b"new");
        assert!(!temp.exists());

        assert!(discard_conversion(dir.join("a (1).mp4").to_string_lossy().into_owned()).is_err()); // not a temp file
        assert!(discard_conversion(temp.to_string_lossy().into_owned()).is_ok()); // already gone: fine
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
