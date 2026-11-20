//! Torrents and magnet links through librqbit (Apache-2.0), the library Mister Download Manager uses for its
//! torrents. As there:
//! - the torrent engine starts the first time a torrent is used, so the app never talks to peers otherwise;
//! - a magnet link's file list comes from peers first (list only), so the person can pick the files to download;
//! - a torrent stops when it finishes: no sharing afterwards unless asked (MDM's default too);
//! - a new torrent never writes into files that are already there; only one this app started may reuse its files.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;

use librqbit::api::TorrentIdOrHash;
use librqbit::dht::{DhtPersistenceConfig, Id20};
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ByteBufOwned, DhtSessionConfig, ManagedTorrent, Session, SessionOptions,
    TorrentStatsState, ValidatedTorrentMetaV1Info,
};
use serde::Serialize;
use tauri::ipc::Channel;
use tokio::sync::OnceCell;
use tokio_util::sync::CancellationToken;

static SESSION: OnceCell<Arc<Session>> = OnceCell::const_new();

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
}

/// The torrent's own file, saved when it was listed, so starting and resuming never wait for peers to send it.
/// `data` is the app's torrents folder (lib.rs, `torrent_dir`).
fn saved_torrent(data: &Path, hash: &str) -> Result<PathBuf, String> {
    if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Not a torrent".into());
    }
    Ok(data.join(format!("{}.torrent", hash.to_ascii_lowercase())))
}

async fn session(data: &Path) -> Result<Arc<Session>, String> {
    let dir = data.to_path_buf();
    SESSION
        .get_or_try_init(|| async move {
            let opts = SessionOptions {
                // The DHT finds peers for links without trackers; its nodes are kept for the next start (in app data,
                // which a Store install has redirected).
                dht: Some(DhtSessionConfig {
                    persistence: Some(DhtPersistenceConfig { config_filename: Some(dir.join("dht.json")), ..Default::default() }),
                    ..Default::default()
                }),
                ..Default::default()
            };
            Session::new_with_opts(dir, opts).await.map_err(|e| format!("Couldn't start torrents: {e:#}"))
        })
        .await
        .cloned()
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

/// Download (or go on with) a listed torrent into `dir`. `resume`: this app started it before, so its files there
/// are its own and may be reused; a new torrent refuses files that are already there. Resolves when it is complete
/// (with its file or folder), or fails with "Paused" / "Canceled" / the error.
pub async fn start(
    data: PathBuf,
    id: String,
    hash: String,
    dir: String,
    only: Option<Vec<usize>>,
    resume: bool,
    progress: Channel<Progress>,
) -> Result<String, String> {
    let file = saved_torrent(&data, &hash)?;
    let job = crate::begin(&id)?;
    let r = run(&data, &file, &hash, PathBuf::from(dir), only, resume, &job.stop, &progress).await;
    crate::end(&id);
    let (s, handle, result) = match r {
        Ok(x) => x,
        Err(e) => return Err(e),
    };
    let tid: TorrentIdOrHash = handle.id().into();
    match result {
        Ok(place) => {
            let _ = s.delete(tid, false).await; // complete: stop sharing, keep the files
            Ok(place.to_string_lossy().into_owned())
        }
        Err(_) if job.discarded() => {
            let _ = s.delete(tid, true).await; // its files too
            let _ = std::fs::remove_file(&file);
            Err("Canceled".into())
        }
        Err(e) => {
            let _ = s.pause(&handle).await;
            Err(if job.stop.is_cancelled() { "Paused".into() } else { e })
        }
    }
}

/// Add the torrent (or find it paused), then watch it until it completes, fails or is stopped.
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
async fn run(
    data: &Path,
    file: &Path,
    hash: &str,
    dir: PathBuf,
    only: Option<Vec<usize>>,
    resume: bool,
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
            let opts = AddTorrentOptions {
                overwrite: resume,
                only_files: only,
                output_folder: Some(out.to_string_lossy().into_owned()),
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
    let result = watch(&handle, token, progress).await.map(|()| place);
    Ok((s, handle, result))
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
    if started {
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
        let run = start(data.clone(), "t1".into(), listed.hash.clone(), out.to_string_lossy().into(), Some(vec![pick.index]), false, progress);
        let place = tokio::time::timeout(Duration::from_secs(300), run).await.expect("done within 5 minutes").expect("downloaded");
        eprintln!("downloaded in {:.1?} to {place}", t.elapsed());
        let file = PathBuf::from(&place).join(&pick.path);
        assert_eq!(std::fs::metadata(&file).expect("the picked file").len(), pick.size);
        assert!(listed.files.len() < 2 || place.ends_with(&listed.name), "a torrent of several files gets its own folder");

        // Again into another folder, canceled right away: its files are deleted.
        let other = data.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let progress: Channel<Progress> = Channel::new(|_| Ok(()));
        let run = tokio::spawn(start(data.clone(), "t2".into(), listed.hash.clone(), other.to_string_lossy().into(), None, false, progress));
        tokio::time::sleep(Duration::from_secs(3)).await;
        stop(data.clone(), "t2".into(), listed.hash.clone(), other.to_string_lossy().into(), true, true).await.unwrap();
        assert_eq!(run.await.unwrap(), Err("Canceled".into()));
        let left: Vec<_> = walk(&other);
        assert!(left.is_empty(), "cancel deletes the torrent's files: {left:?}");
        let _ = std::fs::remove_dir_all(&data);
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
