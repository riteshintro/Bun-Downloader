//! The offline library (src/lib/library.ts): each download's cover, kept on this PC so it shows without the internet,
//! and the captions inside a video.

use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager};

use crate::post::quiet;
use crate::tools;

fn covers(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("covers"))
}

/// Where a download's cover is. None for anything that isn't an id: it could name a file elsewhere.
fn cover_in(dir: &Path, id: &str) -> Option<PathBuf> {
    let ok = (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    ok.then(|| dir.join(format!("{id}.jpg")))
}

/// Save one picture of `input` (a picture on the web, the cover inside a song, or a video `at` seconds in) as a JPEG.
fn picture(ffmpeg: &Path, input: &str, at: f64, out: &Path) -> bool {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-v", "error", "-nostdin", "-y"]);
    if input.starts_with("https://") {
        cmd.args(["-rw_timeout", "15000000"]); // microseconds without an answer
    }
    if at > 0.0 {
        cmd.arg("-ss").arg(at.to_string());
    }
    cmd.args(["-i", input, "-map", "0:v:0", "-frames:v", "1", "-vf", "scale='min(640,iw)':-2", "-q:v", "4", "-f", "mjpeg"]).arg(out);
    quiet(&mut cmd).output().is_ok_and(|o| o.status.success()) && out.metadata().is_ok_and(|m| m.len() > 0)
}

/// The cover from the web, else out of the file. False when there is none (a song without one).
fn save(ffmpeg: &Path, file: &str, web: Option<&str>, at: f64, out: &Path) -> bool {
    let part = out.with_extension("part");
    // "file:": a path is never read as one of ffmpeg's other inputs ("concat:…").
    let got = web.is_some_and(|u| u.starts_with("https://") && picture(ffmpeg, u, 0.0, &part)) || picture(ffmpeg, &format!("file:{file}"), at, &part);
    let saved = got && std::fs::rename(&part, out).is_ok();
    if !saved {
        let _ = std::fs::remove_file(&part);
    }
    saved
}

#[tauri::command]
pub async fn library_cover(app: AppHandle, id: String, file: String, web: Option<String>, at: f64) -> Result<bool, String> {
    let dir = covers(&app)?;
    let out = cover_in(&dir, &id).ok_or("Not a download's id")?;
    let ffmpeg = tools::dir(&app)?.join("ffmpeg.exe");
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(save(&ffmpeg, &file, web.as_deref(), at, &out))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The first captions inside a video, as WebVTT.
fn captions(ffmpeg: &Path, file: &str) -> Result<String, String> {
    let out = quiet(Command::new(ffmpeg).args(["-v", "error", "-nostdin", "-i", &format!("file:{file}"), "-map", "0:s:0", "-f", "webvtt", "-"]))
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() { Ok(String::from_utf8_lossy(&out.stdout).into_owned()) } else { Err("This video has no captions".into()) }
}

#[tauri::command]
pub async fn library_captions(app: AppHandle, file: String) -> Result<String, String> {
    let ffmpeg = tools::dir(&app)?.join("ffmpeg.exe");
    tauri::async_runtime::spawn_blocking(move || captions(&ffmpeg, &file)).await.map_err(|e| e.to_string())?
}

/// The id in `stream://localhost/cover/<id>`, the address of a saved cover.
pub fn cover_asked(req: &Request<Vec<u8>>) -> Option<String> {
    let path = percent_encoding::percent_decode_str(req.uri().path().trim_matches('/')).decode_utf8_lossy().into_owned();
    path.strip_prefix("cover/").map(str::to_string)
}

pub async fn cover(app: &AppHandle, id: &str) -> Response<Vec<u8>> {
    let path = covers(app).ok().and_then(|d| cover_in(&d, id));
    let bytes = match path {
        Some(p) => tokio::fs::read(p).await.ok(),
        None => None,
    };
    let status = if bytes.is_some() { StatusCode::OK } else { StatusCode::NOT_FOUND };
    Response::builder().status(status).header(header::CONTENT_TYPE, "image/jpeg").body(bytes.unwrap_or_default()).unwrap()
}

#[cfg(test)]
#[test]
fn a_cover_is_named_by_an_id_only() {
    let d = Path::new("C:\\covers");
    assert_eq!(cover_in(d, "3f2a-9b"), Some(d.join("3f2a-9b.jpg")));
    for bad in ["", "..\\secret", "a/b", "C:x", "a.b", &"a".repeat(65)] {
        assert_eq!(cover_in(d, bad), None, "{bad}");
    }
    let asked = |uri: &str| cover_asked(&Request::builder().uri(uri).body(Vec::new()).unwrap());
    assert_eq!(asked("http://stream.localhost/cover%2F3f2a-9b").as_deref(), Some("3f2a-9b"));
    assert_eq!(asked("http://stream.localhost/file%2FC%3A%5Ca.mp4"), None);
}

/// Real files made with the app's own ffmpeg: a video's picture and captions, a song's cover, a song without one.
#[cfg(test)]
#[test]
fn covers_and_captions_come_out_of_the_files() {
    let ffmpeg = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("bin").join("ffmpeg.exe");
    if !ffmpeg.exists() {
        eprintln!("skipped: no bundled ffmpeg (bun run binaries)");
        return;
    }
    let d = std::env::temp_dir().join(format!("bdl-library-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    let at = |name: &str| d.join(name).to_string_lossy().into_owned();
    let make = |args: &[&str]| assert!(quiet(Command::new(&ffmpeg).args(["-v", "error", "-y"]).args(args)).status().unwrap().success(), "{args:?}");
    std::fs::write(d.join("a.srt"), "1\n00:00:00,500 --> 00:00:02,000\nHello captions\n").unwrap();
    let (picture, sound) = (["-f", "lavfi", "-i", "testsrc=duration=3:size=160x120:rate=10"], ["-f", "lavfi", "-i", "sine=duration=3"]);
    let video = at("100% film [id].mp4");
    make(&[&picture[..], &sound[..], &["-i", &at("a.srt"), "-c:v", "mpeg4", "-c:a", "aac", "-c:s", "mov_text", &video]].concat());
    let plain = at("plain.flac");
    make(&[&sound[..], &[plain.as_str()]].concat());

    let cover = d.join("cover.jpg");
    assert!(save(&ffmpeg, &video, None, 1.0, &cover), "a picture out of the video");
    assert!(std::fs::read(&cover).unwrap().starts_with(&[0xFF, 0xD8]), "it is a JPEG");
    let song = at("song.flac");
    make(&[&sound[..], &["-i", &at("cover.jpg"), "-map", "0", "-map", "1", "-c:v", "copy", "-disposition:v", "attached_pic", &song]].concat());
    assert!(save(&ffmpeg, &song, Some("http://not-encrypted.example/x.jpg"), 0.0, &d.join("song.jpg")), "the cover inside the song");
    assert!(!save(&ffmpeg, &plain, None, 0.0, &d.join("none.jpg")), "a song without a cover");
    assert!(!d.join("none.part").exists());

    assert!(captions(&ffmpeg, &video).unwrap().contains("Hello captions"));
    assert!(captions(&ffmpeg, &plain).is_err());
    std::fs::remove_dir_all(&d).unwrap();
}
