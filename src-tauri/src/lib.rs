use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager};
use tokio_util::sync::CancellationToken;

mod desktop;
mod engine;
mod library;
mod post;
mod tools;
mod torrent;
mod web;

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
    // Early stops only matter for a moment; drop the old ones so removing many downloads doesn't pile them up.
    jobs.retain(|_, j| !matches!(j, Job::Stopped { at, .. } if at.elapsed() >= Duration::from_secs(5)));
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

/// Put here by the installer, which leaves its uninstaller beside the exe: then an update can replace the app. The
/// portable exe has none.
#[tauri::command]
fn is_installed() -> bool {
    std::env::current_exe().is_ok_and(|exe| exe.with_file_name("uninstall.exe").exists())
}

/// The tools (yt-dlp, gallery-dl, FFmpeg, Node.js) not downloaded yet: the app asks to download them first.
#[tauri::command]
fn tools_missing(app: AppHandle) -> Result<Vec<String>, String> {
    tools::missing(&app)
}

/// Downloads the missing tools into <app data>\bin from their official releases (tools.rs).
#[tauri::command]
async fn install_tools(app: AppHandle, on_progress: Channel<tools::Progress>) -> Result<(), String> {
    tools::install(app, on_progress).await
}

/// yt-dlp's own update, in two steps around `yt-dlp -U` (updateEngine in src/lib/update.ts).
#[tauri::command]
async fn ytdlp_copy(app: AppHandle) -> Result<bool, String> {
    tools::copy_ytdlp(&tools::dir(&app)?)
}

#[tauri::command]
async fn ytdlp_swap(app: AppHandle) -> Result<bool, String> {
    tools::swap_ytdlp(&tools::dir(&app)?)
}

/// Formats the converter writes: its targets, and for "Same format" every format it takes. Keep in sync with
/// TARGETS and MEDIA_EXTS in src/lib/ffmpeg.ts (ffmpeg.test.ts checks it).
const OUTPUT_EXTS: [&str; 18] = [
    "mp4", "mkv", "webm", "mov", "avi", "m4v", "flv", "wmv", "ts", "3gp", "mp3", "m4a", "aac", "opus", "ogg", "wav", "flac", "wma",
];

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
    limit: u64,
    share: f64,
    on_progress: Channel<torrent::Progress>,
) -> Result<String, String> {
    torrent::start(torrent_dir(&app)?, id, hash, dir, only, resume, limit, share, on_progress).await
}

/// Finished torrents still sharing, and how far they are.
#[tauri::command]
fn torrent_sharing() -> Vec<torrent::Shared> {
    torrent::sharing()
}

#[tauri::command]
fn torrent_stop_sharing(id: String) {
    torrent::stop_sharing(&id)
}

/// The speed limit for each file download (bytes a second, 0: none), followed at once.
#[tauri::command]
fn set_speed_limit(bps: u64) {
    engine::LIMIT.store(bps, Relaxed);
}

/// The speed limit for all torrents together (bytes a second, 0: none), followed at once.
#[tauri::command]
fn set_torrent_limit(bps: u64) {
    torrent::set_limit(bps);
}

/// Send downloads through a proxy ("" : directly). File downloads take it at once, yt-dlp gets it per run (the web
/// view adds --proxy); torrents take a SOCKS5 one when they first start. Ok(true): torrents already run, so they
/// take it after a restart.
#[tauri::command]
fn set_proxy(url: String) -> Result<bool, String> {
    let url = url.trim();
    let proxy = (!url.is_empty()).then_some(url);
    if let Some(p) = proxy
        && !["http://", "https://", "socks4://", "socks4a://", "socks5://", "socks5h://"].iter().any(|s| p.to_ascii_lowercase().starts_with(s))
    {
        return Err("Write it like http://host:port or socks5://host:port".into());
    }
    engine::set_proxy(proxy)?;
    Ok(torrent::set_proxy(proxy))
}

/// Magnet links and .torrent files among command-line arguments: Windows passes a clicked magnet link, or a
/// double-clicked .torrent file, to the app this way.
fn links_in(args: impl IntoIterator<Item = String>) -> Vec<String> {
    args.into_iter()
        .map(|a| a.trim().trim_matches('"').to_string())
        .filter(|a| {
            a.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("magnet:?"))
                || (Path::new(a).extension().is_some_and(|e| e.eq_ignore_ascii_case("torrent")) && Path::new(a).is_file())
        })
        .collect()
}

/// What the app was opened with, once (the web view asks as it starts). Later ones arrive as "opened" events.
#[tauri::command]
fn opened_links() -> Vec<String> {
    static TAKEN: AtomicBool = AtomicBool::new(false);
    if TAKEN.swap(true, Relaxed) { Vec::new() } else { links_in(std::env::args()) }
}

/// A finished file's checksum (hex) in the kind `digits` long: 32 MD5, 40 SHA-1, 64 SHA-256, 128 SHA-512.
#[tauri::command]
async fn file_checksum(path: String, digits: usize) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || post::checksum(Path::new(&path), digits)).await.map_err(|e| e.to_string())?
}

/// Unpack a finished archive into a new folder beside it; returns the folder.
#[tauri::command]
async fn unpack(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || post::unpack(Path::new(&path)).map(|p| p.to_string_lossy().into_owned()))
        .await
        .map_err(|e| e.to_string())?
}

/// "Stop and save" for a live recording (`<file>.part`): the downloaded ffmpeg makes it a proper MP4; returns the MP4.
#[tauri::command]
async fn save_live(app: AppHandle, part: String) -> Result<String, String> {
    let ffmpeg = tools::dir(&app)?.join("ffmpeg.exe");
    tauri::async_runtime::spawn_blocking(move || post::save_live(&ffmpeg, Path::new(&part)).map(|p| p.to_string_lossy().into_owned()))
        .await
        .map_err(|e| e.to_string())?
}

/// The size of a file being written (a live recording): None when it isn't there yet.
#[tauri::command]
fn file_size(path: String) -> Option<u64> {
    std::fs::metadata(path).ok().map(|m| m.len())
}

/// "sleep" or "shutdown": what the person chose for when all downloads finish.
#[tauri::command]
fn power(action: String) -> Result<(), String> {
    post::power(&action)
}

/// A list of links from a text file the person picked (one per line). Only .txt files, at most 1 MB.
#[tauri::command]
fn read_link_list(path: String) -> Result<String, String> {
    let path = Path::new(&path);
    if path.extension().is_none_or(|e| !e.eq_ignore_ascii_case("txt")) {
        return Err("Pick a .txt file with one link on each line".into());
    }
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > 1 << 20 {
        return Err("This file is too big for a list of links".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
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
        // First, so a second start (a magnet link clicked while the app runs) only hands its links to this one.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(w) = app.get_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            let links = links_in(argv);
            if !links.is_empty() {
                let _ = app.emit("opened", links);
            }
        }))
        // The in-app player's source (torrent.rs, `serve`), for the app's own page only: YouTube's pages (web.rs) run in
        // web views of this app too, and could reach it otherwise.
        .register_asynchronous_uri_scheme_protocol("stream", |ctx, req, responder| {
            let own = ctx.webview_label() == "main";
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(match library::cover_asked(&req) {
                    _ if !own => torrent::refuse(),
                    Some(id) => library::cover(&app, &id).await,
                    None => torrent::serve(req).await,
                })
            });
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .setup(desktop::setup)
        .invoke_handler(tauri::generate_handler![
            is_store,
            is_installed,
            tools_missing,
            install_tools,
            ytdlp_copy,
            ytdlp_swap,
            finish_conversion,
            discard_conversion,
            file_probe,
            file_start,
            file_stop,
            torrent_inspect,
            torrent_start,
            torrent_stop,
            torrent_sharing,
            torrent_stop_sharing,
            set_speed_limit,
            set_torrent_limit,
            set_proxy,
            opened_links,
            file_checksum,
            unpack,
            save_live,
            file_size,
            power,
            read_link_list,
            web::web_place,
            web::web_go,
            web::web_url,
            web::web_pause,
            web::web_playing,
            library::library_cover,
            library::library_captions
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
#[test]
fn opened_links_are_magnet_links_and_torrent_files_that_exist() {
    let dir = std::env::temp_dir().join(format!("bdl-open-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("film.TORRENT");
    std::fs::write(&file, b"d4:infod4:name1:aee").unwrap();
    let file = file.to_string_lossy().into_owned();
    let got = links_in([
        "C:\\Program Files\\app\\bundownloader.exe".to_string(),
        "MAGNET:?xt=urn:btih:abc".into(),
        format!("\"{file}\""),
        dir.join("gone.torrent").to_string_lossy().into_owned(),
        "magnet:".into(),
        "--minimized".into(),
    ]);
    assert_eq!(got, ["MAGNET:?xt=urn:btih:abc".to_string(), file]);
    assert!(set_proxy("ftp://example.com:21".into()).is_err());
    std::fs::remove_dir_all(&dir).unwrap();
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
