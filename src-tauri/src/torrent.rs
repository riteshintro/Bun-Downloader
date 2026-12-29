//! Torrents and magnet links through librqbit (Apache-2.0), the library Mister Download Manager uses for its
//! torrents. As there:
//! - the torrent engine starts the first time a torrent is used, so the app never talks to peers otherwise;
//! - a magnet link's file list comes from peers first (list only), so the person can pick the files to download;
//! - a torrent stops when it finishes: no sharing afterwards unless asked (MDM's default too), and when asked, only
//!   until it has sent a share ratio of its size;
//! - a new torrent never writes into files that are already there; only one this app started may reuse its files.

use std::collections::HashMap;
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;

use librqbit::api::TorrentIdOrHash;
use librqbit::dht::{DhtPersistenceConfig, Id20};
use librqbit::limits::LimitsConfig;
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ByteBufOwned, ConnectionOptions, DhtSessionConfig, ManagedTorrent, Session,
    SessionOptions, TorrentStatsState, ValidatedTorrentMetaV1Info,
};
use serde::Serialize;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::OnceCell;
use tokio_util::sync::CancellationToken;

static SESSION: OnceCell<Arc<Session>> = OnceCell::const_new();

/// The SOCKS5 proxy torrents connect to peers through, as the session starts (librqbit takes it only then).
static PROXY: Mutex<Option<String>> = Mutex::new(None);
/// All torrents together may download this fast (bytes a second, 0: no limit). Changes apply at once.
static LIMIT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Finished torrents still sharing, by download id: until they have sent `ratio` times their size, or are stopped.
static SHARING: LazyLock<Mutex<HashMap<String, Sharing>>> = LazyLock::new(Default::default);
/// The files of the torrents that finished since the app started, by hash: a complete one leaves the session, and who
/// is watching its film goes on from the disk.
static FINISHED: LazyLock<Mutex<HashMap<String, Vec<PathBuf>>>> = LazyLock::new(Default::default);

struct Sharing {
    handle: Arc<ManagedTorrent>,
    ratio: f64,
    stop: CancellationToken,
}

/// A torrent still sharing, as the Torrents tab shows it.
#[derive(Serialize)]
pub struct Shared {
    id: String,
    /// Sent so far, as a share of its size (1.0: once its size).
    ratio: f64,
    target: f64,
    speed: u64,
}

/// Progress per file goes out only for torrents of at most this many files.
const FILE_PROGRESS_MAX: usize = 300;

/// How long a magnet link may take to get its file list from peers.
const LIST_TIMEOUT: Duration = Duration::from_secs(90);

type Info = ValidatedTorrentMetaV1Info<ByteBufOwned>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    hash: String,
    name: String,
    total: u64,
    files: Vec<ListedFile>,
}

#[derive(Serialize)]
pub struct ListedFile {
    /// The file's number in the torrent (what `only` takes).
    index: usize,
    path: String,
    size: u64,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    done: u64,
    total: u64,
    speed: u64,
    peers: u32,
    /// "checking" (reading the files already there, or waiting for the file list), "live", "paused" or "error".
    state: &'static str,
    /// Bytes there of each file, by its number in the torrent (empty for a torrent of very many files).
    files: Vec<u64>,
    uploaded: u64,
}

/// The torrent's own file, saved when it was listed, so starting and resuming never wait for peers to send it.
/// `data` is the app's torrents folder (lib.rs, `torrent_dir`).
fn saved_torrent(data: &Path, hash: &str) -> Result<PathBuf, String> {
    if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Not a torrent".into());
    }
    Ok(data.join(format!("{}.torrent", hash.to_ascii_lowercase())))
}

fn limit_of(bps: u64) -> Option<NonZeroU32> {
    // librqbit takes 16 KiB at a time, and fails a limit below that.
    NonZeroU32::new(if bps == 0 { 0 } else { bps.clamp(32 << 10, u32::MAX as u64) as u32 })
}

async fn session(data: &Path) -> Result<Arc<Session>, String> {
    let dir = data.to_path_buf();
    SESSION
        .get_or_try_init(|| async move {
            let proxy = PROXY.lock().unwrap().clone();
            let opts = SessionOptions {
                // The DHT finds peers for links without trackers; its nodes are kept for the next start (in app data,
                // which a Store install has redirected). It talks to the internet directly, so it is off behind a
                // proxy, and so is looking for peers on the local network.
                dht: proxy.is_none().then(|| DhtSessionConfig {
                    persistence: Some(DhtPersistenceConfig { config_filename: Some(dir.join("dht.json")), ..Default::default() }),
                    ..Default::default()
                }),
                disable_local_service_discovery: proxy.is_some(),
                // Peers and web trackers through the proxy (librqbit takes SOCKS5 only); UDP trackers stay direct.
                connect: proxy.map(|p| ConnectionOptions { proxy_url: Some(p), ..Default::default() }),
                ratelimits: LimitsConfig { download_bps: limit_of(LIMIT.load(std::sync::atomic::Ordering::Relaxed)), upload_bps: None },
                ..Default::default()
            };
            Session::new_with_opts(dir, opts).await.map_err(|e| format!("Couldn't start torrents: {e:#}"))
        })
        .await
        .cloned()
}

/// The speed limit for all torrents together (bytes a second, 0: none), at once if they run.
pub fn set_limit(bps: u64) {
    LIMIT.store(bps, std::sync::atomic::Ordering::Relaxed);
    if let Some(s) = SESSION.get() {
        s.ratelimits.set_download_bps(limit_of(bps));
    }
}

/// The SOCKS5 proxy for torrents (None: direct). True when torrents already run and take it only after a restart.
pub fn set_proxy(proxy: Option<&str>) -> bool {
    *PROXY.lock().unwrap() = proxy.filter(|p| p.starts_with("socks5://") || p.starts_with("socks5h://")).map(str::to_owned);
    SESSION.get().is_some()
}

/// How much of a file the web view's player gets at once: it asks again for the rest.
const STREAM_CHUNK: u64 = 2 << 20;

/// What `<video>` asks for (`bytes=a-b`, `bytes=a-`, `bytes=-n`) within a file of `len` bytes: (first, last), at
/// most STREAM_CHUNK long. None: nothing of the file.
fn byte_range(range: Option<&str>, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let (a, b) = match range.and_then(|r| r.trim().strip_prefix("bytes=")) {
        None => (0, len - 1),
        Some(r) => {
            let (a, b) = r.split(',').next()?.split_once('-')?;
            match (a.trim(), b.trim()) {
                ("", n) => (len.saturating_sub(n.parse().ok()?), len - 1),
                (a, "") => (a.parse().ok()?, len - 1),
                (a, b) => (a.parse().ok()?, b.parse::<u64>().ok()?.min(len - 1)),
            }
        }
    };
    (a <= b && a < len).then(|| (a, b.min(a + STREAM_CHUNK - 1)))
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" | "mkv" => "video/webm",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

/// The answer to a page that isn't the app's own.
pub fn refuse() -> Response<Vec<u8>> {
    Response::builder().status(StatusCode::FORBIDDEN).body(Vec::new()).unwrap()
}

/// The part of a finished download the player asks for, or None when it is outside the file. Films and songs only.
async fn saved(path: &str, range: Option<&str>) -> Result<Option<(u64, u64, u64, Vec<u8>)>, String> {
    if mime(path) == "application/octet-stream" {
        return Err("Not a video or a song".into());
    }
    let mut f = tokio::fs::File::open(path).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "The file isn't in its folder any more".to_string(),
        _ => e.to_string(),
    })?;
    let len = f.metadata().await.map_err(|e| e.to_string())?.len();
    let Some((a, b)) = byte_range(range, len) else { return Ok(None) };
    f.seek(std::io::SeekFrom::Start(a)).await.map_err(|e| e.to_string())?;
    let mut buf = vec![0; (b - a + 1) as usize];
    f.read_exact(&mut buf).await.map_err(|e| e.to_string())?;
    Ok(Some((a, b, len, buf)))
}

/// Up to `want` bytes: waits for the first ones, then takes what else comes within `more`. Slow peers can need minutes
/// for all of it, while the player can start with a little (it asks for what follows).
async fn arrived(s: &mut (impl tokio::io::AsyncRead + Unpin), want: usize, more: Duration) -> std::io::Result<Vec<u8>> {
    let mut buf = vec![0; want];
    let mut n = s.read(&mut buf).await?;
    let _ = tokio::time::timeout(more, async {
        while n > 0 && n < want {
            match s.read(&mut buf[n..]).await {
                Ok(0) | Err(_) => break,
                Ok(k) => n += k,
            }
        }
    })
    .await;
    buf.truncate(n);
    Ok(buf)
}

/// The player's requests: `stream://localhost/<hash>/<file number>`, the part of a torrent's file asked for, fetched
/// first from peers while the torrent downloads (only torrents running now), and `stream://localhost/file/<path>`, a
/// finished download.
pub async fn serve(req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    // The app's page is another origin (tauri.localhost): it may read these, including why one failed. Other web views
    // never get here (lib.rs).
    let res = || Response::builder().header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    let fail = |status: StatusCode, msg: &str| res().status(status).body(msg.as_bytes().to_vec()).unwrap();
    if req.method() == tauri::http::Method::OPTIONS {
        return res().status(StatusCode::NO_CONTENT).header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range").body(Vec::new()).unwrap();
    }
    let path = percent_encoding::percent_decode_str(req.uri().path().trim_matches('/')).decode_utf8_lossy().into_owned();
    let Some((hash, file)) = path.split_once('/') else { return fail(StatusCode::NOT_FOUND, "No such file") };
    let range = req.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let part = |name: &str, (a, b, len, buf): (u64, u64, u64, Vec<u8>)| {
        res()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime(name))
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {a}-{b}/{len}"))
            .header(header::CONTENT_LENGTH, buf.len())
            .body(buf)
            .unwrap()
    };
    let on_disk = async |path: &str| match saved(path, range).await {
        Ok(Some(p)) => part(path, p),
        Ok(None) => fail(StatusCode::RANGE_NOT_SATISFIABLE, "Outside the file"),
        Err(e) => fail(StatusCode::NOT_FOUND, &e),
    };
    if hash == "file" {
        return on_disk(file).await;
    }
    let (Ok(key), Ok(file)) = (TorrentIdOrHash::parse(hash), file.parse::<usize>()) else { return fail(StatusCode::NOT_FOUND, "No such file") };
    let Some(handle) = SESSION.get().and_then(|s| s.get(key)) else {
        let path = FINISHED.lock().unwrap().get(hash).and_then(|files| files.get(file).cloned());
        return match path {
            Some(p) => on_disk(&p.to_string_lossy()).await,
            None => fail(StatusCode::NOT_FOUND, "This torrent isn't running"),
        };
    };
    let name = handle.with_metadata(|m| m.file_infos.get(file).map(|f| f.relative_filename.to_string_lossy().into_owned())).ok().flatten();
    let Some(name) = name else { return fail(StatusCode::NOT_FOUND, "No such file") };
    let read = async {
        let mut s = handle.clone().stream(file).await.map_err(|e| format!("{e:#}"))?;
        let len = s.len();
        let Some((a, b)) = byte_range(range, len) else { return Ok(None) };
        s.seek(std::io::SeekFrom::Start(a)).await.map_err(|e| e.to_string())?;
        let buf = arrived(&mut s, (b - a + 1) as usize, Duration::from_secs(2)).await.map_err(|e| e.to_string())?;
        if buf.is_empty() {
            return Err("The file ended early".into());
        }
        Ok::<_, String>(Some((a, a + buf.len() as u64 - 1, len, buf)))
    };
    // No peer has this part yet: give up for now (the player asks again).
    match tokio::time::timeout(Duration::from_secs(60), read).await {
        Ok(Ok(Some(p))) => part(&name, p),
        Ok(Ok(None)) => fail(StatusCode::RANGE_NOT_SATISFIABLE, "Outside the file"),
        Ok(Err(e)) => fail(StatusCode::INTERNAL_SERVER_ERROR, &e),
        Err(_) => fail(StatusCode::GATEWAY_TIMEOUT, "No peer has this part yet"),
    }
}

fn listing(hash: Id20, info: &Info) -> Listing {
    let files: Vec<ListedFile> = info
        .iter_file_details()
        .enumerate()
        .filter(|(_, f)| !f.attrs().padding)
        .map(|(index, f)| ListedFile { index, path: f.filename.to_vec().join("/"), size: f.len })
        .collect();
    Listing {
        hash: hash.as_string(),
        name: info.name().map(|n| n.into_owned()).unwrap_or_else(|| hash.as_string()),
        total: files.iter().map(|f| f.size).sum(),
        files,
    }
}

/// Where a torrent goes in `dir`, as librqbit lays it out by default: two files or more in a folder of their own.
/// Returns (the folder librqbit writes into, what the download points at: that folder, or the one file).
fn layout(dir: &Path, info: &Info) -> (PathBuf, PathBuf) {
    let mut files = info.iter_file_details();
    let first = files.next().map(|f| f.filename.to_pathbuf());
    match (first, files.next()) {
        (Some(file), None) => (dir.to_path_buf(), dir.join(file)),
        _ => {
            let own = dir.join(crate::engine::sanitize(&info.name().unwrap_or_default()));
            (own.clone(), own)
        }
    }
}

fn source(source: &str) -> Result<AddTorrent<'static>, String> {
    if ["magnet:", "http://", "https://"].iter().any(|s| source.starts_with(s)) {
        return Ok(AddTorrent::from_url(source.to_string()));
    }
    // A .torrent file picked on this PC.
    let path = Path::new(source);
    if path.extension().is_none_or(|e| !e.eq_ignore_ascii_case("torrent")) {
        return Err("Not a .torrent file".into());
    }
    let len = std::fs::metadata(path).map_err(|e| format!("Couldn't read the file: {e}"))?.len();
    if len > 10 << 20 {
        return Err("This file is too big to be a .torrent file".into());
    }
    Ok(AddTorrent::from_bytes(std::fs::read(path).map_err(|e| format!("Couldn't read the file: {e}"))?))
}

/// The files of a magnet link, a .torrent link or a .torrent file, without downloading anything.
pub async fn inspect(data: PathBuf, src: String) -> Result<Listing, String> {
    let s = session(&data).await?;
    let list = s.add_torrent(source(&src)?, Some(AddTorrentOptions { list_only: true, ..Default::default() }));
    let resp = tokio::time::timeout(LIST_TIMEOUT, list)
        .await
        .map_err(|_| "No one sent this torrent's file list. The link may be dead, or this network blocks torrents.".to_string())?
        .map_err(|e| format!("{e:#}"))?;
    match resp {
        AddTorrentResponse::ListOnly(r) => {
            let hash = r.info_hash.as_string();
            std::fs::write(saved_torrent(&data, &hash)?, &r.torrent_bytes).map_err(|e| e.to_string())?;
            Ok(listing(r.info_hash, &r.info))
        }
        AddTorrentResponse::AlreadyManaged(..) | AddTorrentResponse::Added(..) => Err("This torrent is already in your downloads".into()),
    }
}

/// What one torrent download put on the disk that wasn't there before it began. librqbit makes every file of a
/// torrent, picked or not (and writes the ends of pieces into unpicked neighbours), so when the download is done the
/// unpicked ones it made go; Cancel deletes all it made, never what was there before (another download's files).
#[derive(Serialize, serde::Deserialize, Default)]
struct Made {
    /// (the file's number in the torrent, its path)
    files: Vec<(usize, PathBuf)>,
    /// Folders made for them (never one that was there, such as the download folder).
    dirs: Vec<PathBuf>,
}

/// Where a download's note of what it made is kept (in the app's torrents folder). Download ids are UUIDs.
fn made_note(data: &Path, id: &str) -> Option<PathBuf> {
    (!id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).then(|| data.join(format!("{id}.made.json")))
}

/// Note what this download is about to make: the torrent's files under `out` that aren't there yet. Only the first
/// time: a resume or a retry goes on with what the first start made.
fn note_made(data: &Path, id: &str, out: &Path, info: &Info) {
    let Some(note) = made_note(data, id).filter(|n| !n.exists()) else { return };
    let mut made = Made::default();
    for (i, f) in info.iter_file_details().enumerate().filter(|(_, f)| !f.attrs().padding) {
        let path = out.join(f.filename.to_pathbuf());
        if path.exists() {
            continue;
        }
        let mut dir = path.parent().map(Path::to_path_buf);
        while let Some(d) = dir.filter(|d| !d.exists() && !made.dirs.contains(d)) {
            dir = d.parent().map(Path::to_path_buf);
            made.dirs.push(d);
        }
        made.files.push((i, path));
    }
    let _ = std::fs::write(note, serde_json::to_vec(&made).unwrap_or_default());
}

/// Delete what this download made except the files `keep` says (the picked ones when it is done, none on Cancel),
/// then the folders it made that are empty now, and its note. False: there was no note (a download from before notes).
fn tidy(data: &Path, id: &str, keep: impl Fn(usize) -> bool) -> bool {
    let Some(note) = made_note(data, id) else { return false };
    let Some(made) = std::fs::read(&note).ok().and_then(|b| serde_json::from_slice::<Made>(&b).ok()) else { return false };
    for (i, path) in &made.files {
        if !keep(*i) {
            let _ = std::fs::remove_file(path);
        }
    }
    let mut dirs = made.dirs;
    dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count())); // deepest first
    for d in &dirs {
        let _ = std::fs::remove_dir(d); // only when empty
    }
    let _ = std::fs::remove_file(note);
    true
}

/// Download (or go on with) a listed torrent into `dir`. `resume`: this app put this torrent's files there before (this
/// download, or another of the same torrent into the same folder), so they may be reused; otherwise a torrent refuses
/// files that are already there. Resolves when it is complete (with its file or folder), or fails with "Paused" /
/// "Canceled" / the error.
pub async fn start(
    data: PathBuf,
    id: String,
    hash: String,
    dir: String,
    only: Option<Vec<usize>>,
    resume: bool,
    limit: u64,
    share: f64,
    progress: Channel<Progress>,
) -> Result<String, String> {
    let file = saved_torrent(&data, &hash)?;
    let job = crate::begin(&id)?;
    let picked = only.clone();
    let r = run(&data, &id, &file, &hash, PathBuf::from(dir), only, resume, limit, &job.stop, &progress).await;
    crate::end(&id);
    let (s, handle, result) = match r {
        Ok(x) => x,
        Err(e) => return Err(e),
    };
    let tid: TorrentIdOrHash = handle.id().into();
    match result {
        Ok(place) => {
            let files = handle.with_metadata(|m| m.file_infos.iter().map(|f| handle.output_folder().join(&f.relative_filename)).collect());
            if let Ok(files) = files {
                FINISHED.lock().unwrap().insert(hash, files);
            }
            if share > 0.0 {
                share_until(s, data, id, handle, share, picked);
            } else {
                let _ = s.delete(tid, false).await; // complete: stop, keep the files
                tidy(&data, &id, |i| picked.as_ref().is_none_or(|p| p.contains(&i))); // the unpicked ones it made go
            }
            Ok(place.to_string_lossy().into_owned())
        }
        // What it made goes, its .torrent stays: the canceled row offers Retry (Remove deletes the .torrent, `stop`).
        Err(_) if job.discarded() => {
            // A download begun before notes were kept has its files deleted the old way, by librqbit.
            let noted = made_note(&data, &id).is_some_and(|n| n.exists());
            let _ = s.delete(tid, !noted).await;
            tidy(&data, &id, |_| false);
            Err("Canceled".into())
        }
        Err(_) if job.stop.is_cancelled() => {
            let _ = s.pause(&handle).await; // Resume unpauses it, no recheck
            Err("Paused".into())
        }
        Err(e) => {
            // Out of the session, files kept: a Retry adds it again (its own files, rechecked) instead of finding
            // the same failed torrent.
            let _ = s.delete(tid, false).await;
            Err(e)
        }
    }
}

/// Add the torrent (or find it paused), then watch it until it completes, fails or is stopped.
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
async fn run(
    data: &Path,
    id: &str,
    file: &Path,
    hash: &str,
    dir: PathBuf,
    only: Option<Vec<usize>>,
    resume: bool,
    limit: u64,
    token: &CancellationToken,
    progress: &Channel<Progress>,
) -> Result<(Arc<Session>, Arc<ManagedTorrent>, Result<PathBuf, String>), String> {
    let s = session(data).await?;
    let key = TorrentIdOrHash::parse(hash).map_err(|e| e.to_string())?;
    let (handle, place) = match s.get(key) {
        // Paused earlier in this run of the app.
        Some(h) => {
            let place = h.with_metadata(|m| layout(&dir, &m.info).1).map_err(|e| format!("{e:#}"))?;
            if h.is_paused() {
                s.unpause(&h).await.map_err(|e| format!("{e:#}"))?;
            }
            (h, place)
        }
        None => {
            let bytes = std::fs::read(file).map_err(|_| "This torrent's details are gone. Remove it and add it again.")?;
            let listed = s
                .add_torrent(AddTorrent::from_bytes(bytes.clone()), Some(AddTorrentOptions { list_only: true, ..Default::default() }))
                .await
                .map_err(|e| format!("{e:#}"))?;
            let AddTorrentResponse::ListOnly(l) = listed else { return Err("This torrent is already in your downloads".into()) };
            let (out, place) = layout(&dir, &l.info);
            note_made(data, id, &out, &l.info);
            let opts = AddTorrentOptions {
                overwrite: resume,
                only_files: only,
                output_folder: Some(out.to_string_lossy().into_owned()),
                // The speed limit for each download, as it starts (librqbit can't change one torrent's later).
                ratelimits: LimitsConfig { download_bps: NonZeroU32::new(limit.min(u32::MAX as u64) as u32), upload_bps: None },
                ..Default::default()
            };
            let added = s.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await.map_err(|e| {
                let msg = format!("{e:#}");
                if msg.contains("allow_overwrite") {
                    format!("Files with this torrent's names are already in {}. Choose another download folder in Settings.", out.display())
                } else {
                    msg
                }
            })?;
            (added.into_handle().ok_or("The torrent didn't start")?, place)
        }
    };
    let ends = tokio::spawn(fetch_ends(handle.clone()));
    let result = watch(&handle, token, progress).await.map(|()| place);
    ends.abort();
    Ok((s, handle, result))
}

/// The first minutes and the last part of each picked film, before the rest: the player can't start without its index,
/// which many films keep at the end, and a slow peer can hold a part for a minute. So both are mostly there when
/// Watch now is pressed.
async fn fetch_ends(h: Arc<ManagedTorrent>) {
    let picked = h.only_files();
    let films = h.with_metadata(|m| {
        let film = |(i, f): (usize, &librqbit::file_info::FileInfo)| {
            (picked.as_ref().is_none_or(|p| p.contains(&i)) && mime(&f.relative_filename.to_string_lossy()).starts_with("video/")).then_some(i)
        };
        m.file_infos.iter().enumerate().filter_map(film).collect::<Vec<_>>()
    });
    for i in films.unwrap_or_default() {
        let part = async |from: std::io::SeekFrom, len: u64| {
            let Ok(mut s) = h.clone().stream(i).await else { return };
            if s.seek(from).await.is_ok() {
                let _ = tokio::io::copy(&mut s.take(len), &mut tokio::io::sink()).await;
            }
        };
        // A film shorter than its last part has no place to seek to: its first part is all of it.
        tokio::join!(part(std::io::SeekFrom::Start(0), 8 * STREAM_CHUNK), part(std::io::SeekFrom::End(-(STREAM_CHUNK as i64)), STREAM_CHUNK));
    }
}

async fn watch(h: &Arc<ManagedTorrent>, token: &CancellationToken, progress: &Channel<Progress>) -> Result<(), String> {
    loop {
        let st = h.stats();
        let live = st.live.as_ref();
        let _ = progress.send(Progress {
            done: st.progress_bytes,
            total: st.total_bytes,
            speed: live.map_or(0, |l| l.download_speed.as_bytes()),
            peers: live.map_or(0, |l| l.snapshot.peer_stats.live),
            state: match st.state {
                TorrentStatsState::Initializing { .. } => "checking",
                TorrentStatsState::Live => "live",
                TorrentStatsState::Paused => "paused",
                TorrentStatsState::Error => "error",
            },
            files: if st.file_progress.len() <= FILE_PROGRESS_MAX { st.file_progress.clone() } else { Vec::new() },
            uploaded: st.uploaded_bytes,
        });
        if st.finished {
            return Ok(());
        }
        if matches!(st.state, TorrentStatsState::Error) {
            return Err(st.error.unwrap_or_else(|| "The torrent stopped".into()));
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            _ = token.cancelled() => return Err("Stopped".into()),
        }
    }
}

/// Pause (keep the files) or cancel (delete them). A torrent not running now is deleted with its files only if this
/// app started it (`started`); one that never started may only have found files that aren't its own.
pub async fn stop(data: PathBuf, id: String, hash: String, dir: String, started: bool, discard: bool) -> Result<(), String> {
    if crate::stop_job(&id, discard) {
        return Ok(());
    }
    if !discard {
        return Ok(());
    }
    let file = saved_torrent(&data, &hash)?;
    // What it made goes, nothing else; a download begun before notes were kept is deleted through librqbit below.
    if started && !tidy(&data, &id, |_| false) {
        let s = session(&data).await?;
        let key = TorrentIdOrHash::parse(&hash).map_err(|e| e.to_string())?;
        if s.get(key).is_none() {
            // Not in this run's session (the app restarted): add it paused, onto its own files, to delete them.
            let bytes = std::fs::read(&file).map_err(|_| "This torrent's details are gone")?;
            if let Ok(AddTorrentResponse::ListOnly(l)) =
                s.add_torrent(AddTorrent::from_bytes(bytes.clone()), Some(AddTorrentOptions { list_only: true, ..Default::default() })).await
            {
                let opts = AddTorrentOptions {
                    paused: true,
                    overwrite: true,
                    output_folder: Some(layout(&PathBuf::from(&dir), &l.info).0.to_string_lossy().into_owned()),
                    ..Default::default()
                };
                let _ = s.add_torrent(AddTorrent::from_bytes(bytes), Some(opts)).await;
            }
        }
        if s.get(key).is_some() {
            s.delete(key, true).await.map_err(|e| format!("{e:#}"))?;
        }
    }
    let _ = std::fs::remove_file(&file);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Blender's Sintel (CC BY 3.0), as WebTorrent publishes it: a film, its poster and subtitles.
    const SINTEL: &str = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel\
        &tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=udp%3A%2F%2Fexplodie.org%3A6969\
        &tr=udp%3A%2F%2Ftracker.leechers-paradise.org%3A6969&tr=udp%3A%2F%2Ftracker.empire-js.us%3A1337\
        &xs=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2Fsintel.torrent";

    /// Real peers, so it needs the internet: `cargo test --lib torrent -- --ignored --nocapture`.
    /// Lists the torrent from its magnet link, downloads one small file of it, checks it, then cancels a second run
    /// and checks that its files are gone.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn downloads_one_picked_file_from_a_magnet_link() {
        let data = std::env::temp_dir().join(format!("bdl-torrent-{}", std::process::id()));
        let out = data.join("out");
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(&out).unwrap();

        let t = Instant::now();
        let listed = inspect(data.clone(), SINTEL.into()).await.expect("file list from peers");
        eprintln!("listed in {:.1?}: {} ({} files, {} bytes)", t.elapsed(), listed.name, listed.files.len(), listed.total);
        let pick = listed.files.iter().filter(|f| f.size > 0).min_by_key(|f| f.size).expect("a file");
        eprintln!("picking {} ({} bytes)", pick.path, pick.size);

        let t = Instant::now();
        let progress: Channel<Progress> = Channel::new(|_| Ok(()));
        let run = start(data.clone(), "t1".into(), listed.hash.clone(), out.to_string_lossy().into(), Some(vec![pick.index]), false, 0, 0.0, progress);
        let place = tokio::time::timeout(Duration::from_secs(300), run).await.expect("done within 5 minutes").expect("downloaded");
        eprintln!("downloaded in {:.1?} to {place}", t.elapsed());
        let file = PathBuf::from(&place).join(&pick.path);
        assert_eq!(std::fs::metadata(&file).expect("the picked file").len(), pick.size);
        assert!(listed.files.len() < 2 || place.ends_with(&listed.name), "a torrent of several files gets its own folder");

        // Again into another folder, canceled right away: its files are deleted.
        let other = data.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let progress: Channel<Progress> = Channel::new(|_| Ok(()));
        let run = tokio::spawn(start(data.clone(), "t2".into(), listed.hash.clone(), other.to_string_lossy().into(), None, false, 0, 0.0, progress));
        tokio::time::sleep(Duration::from_secs(3)).await;
        stop(data.clone(), "t2".into(), listed.hash.clone(), other.to_string_lossy().into(), true, true).await.unwrap();
        assert_eq!(run.await.unwrap(), Err("Canceled".into()));
        let left: Vec<_> = walk(&other);
        assert!(left.is_empty(), "cancel deletes the torrent's files: {left:?}");
        let _ = std::fs::remove_dir_all(&data);
    }

    /// What a download made goes as asked (unpicked leftovers when done, all on Cancel); files and folders that were
    /// there before it, such as another download's of the same torrent, stay.
    #[test]
    fn a_download_deletes_only_what_it_made() {
        let data = std::env::temp_dir().join(format!("bdl-made-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let own = data.join("Film"); // the torrent's own folder, made by this download
        std::fs::create_dir_all(&data).unwrap();
        let before = own.join("film.en.srt");
        let made = Made {
            files: vec![(0, own.join("film.mp4")), (2, own.join("extras").join("poster.jpg"))],
            dirs: vec![own.clone(), own.join("extras")],
        };
        std::fs::create_dir_all(own.join("extras")).unwrap();
        for (_, f) in &made.files {
            std::fs::write(f, b"x").unwrap();
        }
        std::fs::write(&before, b"from an earlier download").unwrap();
        let note = made_note(&data, "id-1").unwrap();
        std::fs::write(&note, serde_json::to_vec(&made).unwrap()).unwrap();

        // Done, with file 0 picked: the unpicked poster it made goes, with its folder.
        assert!(tidy(&data, "id-1", |i| i == 0));
        assert!(own.join("film.mp4").exists() && before.exists() && !own.join("extras").exists() && !note.exists());

        // Cancel: all it made goes; the folder stays, as the earlier download's file is in it.
        std::fs::write(&note, serde_json::to_vec(&made).unwrap()).unwrap();
        assert!(tidy(&data, "id-1", |_| false));
        assert!(!own.join("film.mp4").exists() && before.exists() && own.exists());

        assert!(!tidy(&data, "id-1", |_| false), "no note: nothing to do");
        assert!(made_note(&data, "../escape").is_none());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn the_player_gets_the_part_it_asks_for_a_chunk_at_most() {
        let len = 10 * STREAM_CHUNK;
        assert_eq!(byte_range(Some("bytes=0-"), len), Some((0, STREAM_CHUNK - 1)));
        assert_eq!(byte_range(Some("bytes=100-199"), len), Some((100, 199)));
        assert_eq!(byte_range(Some("bytes=-500"), len), Some((len - 500, len - 1)));
        assert_eq!(byte_range(None, 1000), Some((0, 999)));
        assert_eq!(byte_range(Some("items=0-1"), 1000), Some((0, 999)), "another unit is ignored");
        assert_eq!(byte_range(Some("bytes=900-5000"), 1000), Some((900, 999)));
        assert_eq!(byte_range(Some("bytes=5000-"), 1000), None, "past the end");
        assert_eq!(byte_range(Some("bytes=-0"), 1000), None);
        assert_eq!(byte_range(Some("bytes=0-"), 0), None);
        assert_eq!(mime("Film/Sintel.MP4"), "video/mp4");
    }

    #[tokio::test]
    async fn the_player_gets_finished_films_and_songs_from_the_disk_and_no_other_file() {
        let dir = std::env::temp_dir().join(format!("bdl-saved-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let film = dir.join("My film 100% [id].mp4");
        std::fs::write(&film, b"0123456789").unwrap();
        std::fs::write(dir.join("secret.txt"), b"no").unwrap();
        let get = |path: &Path, range: &str| {
            let path = percent_encoding::utf8_percent_encode(&format!("file/{}", path.display()), percent_encoding::NON_ALPHANUMERIC).to_string();
            serve(Request::builder().uri(format!("http://stream.localhost/{path}")).header("Range", range).body(Vec::new()).unwrap())
        };
        let r = get(&film, "bytes=2-4").await;
        assert_eq!((r.status(), r.body().as_slice()), (StatusCode::PARTIAL_CONTENT, b"234".as_slice()));
        assert_eq!(r.headers()["content-range"], "bytes 2-4/10");
        assert_eq!(get(&film, "bytes=99-").await.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(get(&dir.join("secret.txt"), "bytes=0-").await.status(), StatusCode::NOT_FOUND);
        assert_eq!(get(&dir.join("gone.mp4"), "bytes=0-").await.status(), StatusCode::NOT_FOUND);
        // A torrent that finished while its film was watched.
        let hash = "00112233445566778899aabbccddeeff00112233";
        let watch = |file: usize| serve(Request::builder().uri(format!("http://stream.localhost/{hash}%2F{file}")).header("Range", "bytes=8-").body(Vec::new()).unwrap());
        assert_eq!(watch(0).await.status(), StatusCode::NOT_FOUND);
        FINISHED.lock().unwrap().insert(hash.into(), vec![film.clone(), dir.join("secret.txt")]);
        assert_eq!(watch(0).await.body().as_slice(), b"89");
        assert_eq!((watch(1).await.status(), watch(2).await.status()), (StatusCode::NOT_FOUND, StatusCode::NOT_FOUND));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .flat_map(|e| if e.path().is_dir() { walk(&e.path()) } else { vec![e.path()] })
            .collect()
    }
}

/// Keep a finished torrent in the session, sharing, until it has sent `ratio` times its size or is stopped; then it
/// leaves the session with its files kept. Sharing ends with the app too: nothing shares unseen.
fn share_until(s: Arc<Session>, data: PathBuf, id: String, handle: Arc<ManagedTorrent>, ratio: f64, picked: Option<Vec<usize>>) {
    let stop = CancellationToken::new();
    SHARING.lock().unwrap().insert(id.clone(), Sharing { handle: handle.clone(), ratio, stop: stop.clone() });
    tauri::async_runtime::spawn(async move {
        loop {
            let st = handle.stats();
            let sent_enough = st.uploaded_bytes as f64 >= ratio * st.total_bytes.max(1) as f64;
            if sent_enough || matches!(st.state, TorrentStatsState::Error) {
                break;
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
                _ = stop.cancelled() => break,
            }
        }
        SHARING.lock().unwrap().remove(&id);
        let _ = s.delete(handle.id().into(), false).await;
        tidy(&data, &id, |i| picked.as_ref().is_none_or(|p| p.contains(&i))); // the unpicked ones it made go
    });
}

/// The torrents sharing now.
pub fn sharing() -> Vec<Shared> {
    SHARING
        .lock()
        .unwrap()
        .iter()
        .map(|(id, sh)| {
            let st = sh.handle.stats();
            Shared {
                id: id.clone(),
                ratio: st.uploaded_bytes as f64 / st.total_bytes.max(1) as f64,
                target: sh.ratio,
                speed: st.live.as_ref().map_or(0, |l| l.upload_speed.as_bytes()),
            }
        })
        .collect()
}

pub fn stop_sharing(id: &str) {
    if let Some(sh) = SHARING.lock().unwrap().get(id) {
        sh.stop.cancel();
    }
}

/// Slow peers: the player gets what came, not nothing until all of it is there.
#[cfg(test)]
#[tokio::test]
async fn a_slow_part_is_answered_with_what_arrived() {
    use tokio::io::AsyncWriteExt;
    let (mut peer, mut s) = tokio::io::duplex(1024);
    peer.write_all(b"first").await.unwrap();
    assert_eq!(arrived(&mut s, 100, Duration::from_millis(50)).await.unwrap(), b"first");
    peer.write_all(b"all of it").await.unwrap();
    assert_eq!(arrived(&mut s, 9, Duration::from_secs(9)).await.unwrap(), b"all of it");
    drop(peer);
    assert!(arrived(&mut s, 5, Duration::from_millis(50)).await.unwrap().is_empty(), "the end");
}
