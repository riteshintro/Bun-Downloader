use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tauri::Manager;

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

/// Give a finished conversion its real name: `name.ext`, or `name (1).ext` and so on when that is taken.
/// Never replaces an existing file.
#[tauri::command]
fn finish_conversion(temp: String) -> Result<String, String> {
    let (dir, name, ext) = split_temp(&temp).ok_or("Not a conversion file")?;
    for n in 0..1000 {
        let out = dir.join(if n == 0 { format!("{name}.{ext}") } else { format!("{name} ({n}).{ext}") });
        // A hard link fails when `out` exists, so a file that appeared meanwhile is never replaced.
        match std::fs::hard_link(&temp, &out) {
            Ok(()) => {
                let _ = std::fs::remove_file(&temp);
                return Ok(out.to_string_lossy().into_owned());
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            // Drives without hard links (FAT32, exFAT): check, then rename.
            Err(_) if !out.exists() => {
                std::fs::rename(&temp, &out).map_err(|e| e.to_string())?;
                return Ok(out.to_string_lossy().into_owned());
            }
            Err(_) => continue,
        }
    }
    Err("Couldn't find a free file name".into())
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
        .invoke_handler(tauri::generate_handler![is_store, prepare_tools, finish_conversion, discard_conversion])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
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
