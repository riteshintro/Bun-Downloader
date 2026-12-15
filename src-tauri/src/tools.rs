//! The tools the app runs aren't in the installer. On first start the app downloads each one from its official
//! release into <app data>\bin: yt-dlp (videos), gallery-dl (image galleries), FFmpeg (merging and converting) and
//! Node.js (the JS runtime yt-dlp needs for YouTube). yt-dlp then updates itself there (`yt-dlp -U`).
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{ipc::Channel, AppHandle, Manager};
use tokio::io::AsyncWriteExt;

pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("bin"))
}

struct Tool {
    name: &'static str,
    file: &'static str, // its exe: there once the tool is installed, and moved in last
    unzip: &'static [&'static str], // bsdtar options that pick its files out of the zip; empty: the download is the exe
}

const TOOLS: [Tool; 4] = [
    Tool { name: "yt-dlp", file: "yt-dlp.exe", unzip: &[] },
    Tool { name: "gallery-dl", file: "gallery-dl.exe", unzip: &[] },
    Tool { name: "Node.js", file: "node.exe", unzip: &["--strip-components", "1", "--include", "*/node.exe"] },
    // LGPL shared build: ffmpeg, ffprobe and their DLLs, without ffplay.
    Tool { name: "FFmpeg", file: "ffmpeg.exe", unzip: &["--strip-components", "2", "--include", "*/bin/*", "--exclude", "*/bin/ffplay.exe"] },
];

/// The tools not downloaded yet, by name.
pub fn missing(app: &AppHandle) -> Result<Vec<String>, String> {
    let bin = dir(app)?;
    Ok(TOOLS.iter().filter(|t| !bin.join(t.file).exists()).map(|t| t.name.to_string()).collect())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    tool: String,
    done: u64,
    total: Option<u64>,
}

/// A request through the app's client (and its proxy), named as this app: Codeberg's bot shield answers a
/// browser-like User-Agent that runs no JavaScript with 403 Forbidden.
fn get(url: &str) -> reqwest::RequestBuilder {
    let ua = concat!("BunDownloader/", env!("CARGO_PKG_VERSION"));
    crate::engine::client().get(url).header(reqwest::header::USER_AGENT, ua)
}

async fn json(url: &str) -> Result<serde_json::Value, String> {
    let r = get(url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("{url} answered {}", r.status()));
    }
    serde_json::from_str(&r.text().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

async fn url(tool: &str) -> Result<String, String> {
    Ok(match tool {
        "yt-dlp" => "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe".into(),
        // gallery-dl publishes its Windows exe on Codeberg; the newest version's tag comes from its GitHub mirror.
        "gallery-dl" => {
            let latest = json("https://api.github.com/repos/mikf/gallery-dl/releases/latest").await?;
            let tag = latest["tag_name"].as_str().ok_or("no gallery-dl release found")?;
            format!("https://codeberg.org/mikf/gallery-dl/releases/download/{tag}/gallery-dl.exe")
        }
        // The newest LTS (yt-dlp needs Node 22 or later).
        "Node.js" => {
            let list = json("https://nodejs.org/dist/index.json").await?;
            let v = list
                .as_array()
                .and_then(|a| a.iter().find(|r| r["lts"].is_string()))
                .and_then(|r| r["version"].as_str())
                .ok_or("no Node.js LTS release found")?;
            format!("https://nodejs.org/dist/{v}/node-{v}-win-x64.zip")
        }
        // FFmpeg-Builds (it moved, so by its repository id) keeps only its newest builds: the name is looked up.
        _ => newest_ffmpeg(&json("https://api.github.com/repositories/292087234/releases/tags/latest").await?)
            .ok_or("no FFmpeg build found")?,
    })
}

/// The newest numbered LGPL shared build for 64-bit Windows ("ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip"),
/// never the nightly "master" one.
fn newest_ffmpeg(release: &serde_json::Value) -> Option<String> {
    release["assets"]
        .as_array()?
        .iter()
        .filter_map(|a| {
            let v = a["name"].as_str()?.strip_prefix("ffmpeg-n")?.split_once("-latest-win64-lgpl-shared-")?.0;
            let v: Vec<u32> = v.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
            Some((v, a["browser_download_url"].as_str()?.to_string()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, url)| url)
}

#[cfg(test)]
#[test]
fn picks_the_newest_numbered_ffmpeg_build() {
    let asset = |n: &str| serde_json::json!({ "name": n, "browser_download_url": format!("https://x/{n}") });
    let release = serde_json::json!({ "assets": [
        asset("ffmpeg-master-latest-win64-lgpl-shared.zip"),
        asset("ffmpeg-n10.0-latest-win64-gpl-shared-10.0.zip"),
        asset("ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip"),
        asset("ffmpeg-n10.0-latest-win64-lgpl-shared-10.0.zip"),
        asset("ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip"),
        asset("ffmpeg-n9.1-latest-linux64-lgpl-shared-9.1.tar.xz"),
    ] });
    assert_eq!(newest_ffmpeg(&release).as_deref(), Some("https://x/ffmpeg-n10.0-latest-win64-lgpl-shared-10.0.zip"));
    assert_eq!(newest_ffmpeg(&serde_json::json!({ "assets": [] })), None);
}

async fn fetch(url: &str, to: &Path, tool: &str, progress: &Channel<Progress>) -> Result<(), String> {
    let mut r = get(url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("the server answered {}", r.status()));
    }
    let total = r.content_length();
    let mut f = tokio::fs::File::create(to).await.map_err(|e| e.to_string())?;
    let (mut done, mut sent) = (0u64, 0u64);
    while let Some(c) = r.chunk().await.map_err(|e| e.to_string())? {
        f.write_all(&c).await.map_err(|e| e.to_string())?;
        done += c.len() as u64;
        if done - sent >= 512 * 1024 {
            sent = done;
            let _ = progress.send(Progress { tool: tool.into(), done, total });
        }
    }
    f.flush().await.map_err(|e| e.to_string())?;
    if total.is_some_and(|t| t != done) {
        return Err("the download was cut off".into());
    }
    let _ = progress.send(Progress { tool: tool.into(), done, total: Some(done) });
    Ok(())
}

/// Unpacks the picked files of `zip` into `bin`, the tool's own exe last, so a stop halfway leaves it "missing".
fn unzip(zip: &Path, bin: &Path, opts: &[&str], exe: &str) -> Result<(), String> {
    let out = bin.join(".unpack");
    let _ = std::fs::remove_dir_all(&out);
    std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    let r = crate::post::quiet(std::process::Command::new(crate::post::system32("tar.exe")).arg("-xf").arg(zip).arg("-C").arg(&out).args(opts))
        .output()
        .map_err(|e| format!("couldn't run Windows' unpacker: {e}"))?;
    if !r.status.success() {
        return Err(format!("couldn't unpack it: {}", String::from_utf8_lossy(&r.stderr).trim()));
    }
    let mut files: Vec<_> = std::fs::read_dir(&out).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).map(|e| e.file_name()).collect();
    files.sort_by_key(|f| f == exe);
    for f in files {
        std::fs::rename(out.join(&f), bin.join(&f)).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_dir_all(&out);
    Ok(())
}

/// Downloads every missing tool, one after another, reporting each one's progress.
pub async fn install(app: AppHandle, progress: Channel<Progress>) -> Result<(), String> {
    let bin = dir(&app)?;
    std::fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    for t in TOOLS.iter().filter(|t| !bin.join(t.file).exists()) {
        let fail = |e: String| format!("Couldn't download {}: {e}", t.name);
        let url = url(t.name).await.map_err(fail)?;
        let tmp = bin.join(format!("{}.download", t.file));
        let got = fetch(&url, &tmp, t.name, &progress).await;
        let done = got.and_then(|()| {
            if t.unzip.is_empty() {
                std::fs::rename(&tmp, bin.join(t.file)).map_err(|e| e.to_string())
            } else {
                unzip(&tmp, &bin, t.unzip, t.file) // a few seconds of bsdtar, once
            }
        });
        let _ = std::fs::remove_file(&tmp);
        done.map_err(fail)?;
    }
    Ok(())
}
