//! Direct file links downloaded over several connections at once, with pause and resume.
//!
//! The technique is the one Mister Download Manager documents (docs/connections-and-speed.md, GPL-3.0); this is
//! our own code for it, not theirs:
//! - one probe learns the size, whether the server sends parts of the file, and its validator (ETag/Last-Modified);
//! - every connection works on its own part; a connection that finishes takes over the upper half of the largest
//!   part still left, so none sits idle while another still has a lot to do;
//! - each connection writes straight into its place in `<name>.part`; what is left is saved every second, so a
//!   pause, a crash or a restart resumes where it stopped, and If-Range makes sure the file didn't change meanwhile;
//! - a connection the server refuses gives up after a few tries while the others go on, and a server that turns
//!   connections away is remembered for a week, so its next downloads ask for no more than worked;
//! - a speed limit, if set, holds each download under it, all its connections together;
//! - when nothing is left, the part file gets its real name, never over an existing file.

use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use percent_encoding::percent_decode_str;
use reqwest::header::{HeaderMap, HeaderName, CONTENT_DISPOSITION, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::Manager;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

/// A part is split only when both halves get at least this much.
const MIN_SPLIT: u64 = 1 << 20;
/// Bytes collected before each write to disk.
const WRITE_BUF: usize = 256 << 10;
/// A connection that fails this many times in a row gives up (the others go on).
const MAX_FAILS: u32 = 5;
/// How long a server's connection limit is remembered before the full number is tried again.
const HOST_MEMORY: Duration = Duration::from_secs(7 * 24 * 3600);

/// The speed limit for each file download, in bytes a second (0: none). Set by the app, read live.
pub static LIMIT: AtomicU64 = AtomicU64::new(0);
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// The HTTP client: direct, or through the proxy set in the app (made again when that changes).
static CLIENT: Mutex<Option<reqwest::Client>> = Mutex::new(None);

fn build_client(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .user_agent(UA)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(30)); // a stalled connection fails and is retried
    if let Some(p) = proxy {
        b = b.proxy(reqwest::Proxy::all(p).map_err(|e| format!("This proxy address doesn't work: {e}"))?);
    }
    b.build().map_err(|e| e.to_string())
}

pub(crate) fn client() -> reqwest::Client {
    CLIENT.lock().unwrap().get_or_insert_with(|| build_client(None).expect("http client")).clone()
}

/// Send file downloads through `proxy` (http://, https://, socks4://, socks5://, with user:password@ if needed), or
/// directly (None). Downloads that start afterwards use it.
pub fn set_proxy(proxy: Option<&str>) -> Result<(), String> {
    let c = build_client(proxy)?;
    *CLIENT.lock().unwrap() = Some(c);
    Ok(())
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub name: String,
    pub size: Option<u64>,
    /// The server sends parts of the file: several connections, and resume.
    pub resumable: bool,
    /// A web page or a stream's playlist (HLS, DASH), not a file: the link goes to yt-dlp instead.
    pub page: bool,
    #[serde(skip)]
    validator: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    done: u64,
    total: Option<u64>,
    speed: u64,
    conns: usize,
}

/// What a paused or interrupted download needs to go on.
#[derive(Serialize, Deserialize)]
struct Saved {
    url: String,
    part: PathBuf,
    size: u64,
    validator: Option<String>,
    left: Vec<(u64, u64)>,
}

/// `[written, end)` is still to download; `[written, pos)` is received and on its way to disk.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Seg {
    pos: u64,
    written: u64,
    end: u64,
    busy: bool,
}

/// The part a free connection works on next: one nobody has (left by a failed connection, or from a resume), else
/// the upper half of the largest part another connection still has. `None`: nothing worth taking.
fn take(segs: &mut Vec<Seg>, min_split: u64) -> Option<usize> {
    if let Some(i) = segs.iter().position(|s| !s.busy && s.written < s.end) {
        segs[i].busy = true;
        segs[i].pos = segs[i].written;
        return Some(i);
    }
    let (i, left) = segs.iter().enumerate().filter(|(_, s)| s.busy).map(|(i, s)| (i, s.end - s.pos)).max_by_key(|&(_, l)| l)?;
    if left < 2 * min_split {
        return None;
    }
    // Split from what is already claimed, so a split never cuts into bytes on their way to disk.
    let mid = segs[i].pos + left / 2;
    let end = std::mem::replace(&mut segs[i].end, mid);
    segs.push(Seg { pos: mid, written: mid, end, busy: true });
    Some(segs.len() - 1)
}

fn header(h: &HeaderMap, name: HeaderName) -> Option<String> {
    h.get(name).map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_string()).filter(|v| !v.is_empty())
}

/// `bytes 0-0/12345` → 12345.
fn content_range(v: &str) -> Option<(u64, u64)> {
    let (range, total) = v.strip_prefix("bytes ")?.split_once('/')?;
    Some((range.split_once('-')?.0.trim().parse().ok()?, total.trim().parse().ok()?))
}

/// The name in a Content-Disposition header: `filename*=UTF-8''…` (RFC 6266) wins over `filename="…"`.
/// ponytail: splits on `;`, so a quoted name containing `;` is cut; fine for real servers.
fn disposition_name(v: &str) -> Option<String> {
    let mut plain = None;
    for part in v.split(';') {
        let Some((key, val)) = part.split_once('=') else { continue };
        let val = val.trim().trim_matches('"');
        match key.trim().to_ascii_lowercase().as_str() {
            "filename*" => {
                if let Some(enc) = val.splitn(3, '\'').nth(2) {
                    return Some(percent_decode_str(enc).decode_utf8_lossy().into_owned());
                }
            }
            "filename" if !val.is_empty() => plain = Some(val.to_string()),
            _ => {}
        }
    }
    plain
}

fn url_name(u: &reqwest::Url) -> Option<String> {
    let seg = u.path_segments()?.rfind(|s| !s.is_empty())?;
    Some(percent_decode_str(seg).decode_utf8_lossy().into_owned())
}

/// A file name Windows accepts that can't climb out of the download folder.
pub fn sanitize(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let clean: String = base.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let mut s = clean.trim().trim_end_matches('.').trim_end().to_string();
    if s.chars().count() > 150 {
        let (stem, ext) = crate::split_ext(&s);
        let ext = if ext.chars().count() <= 10 { ext } else { "" };
        let stem: String = stem.chars().take(150 - ext.chars().count()).collect();
        s = if ext.is_empty() { stem } else { format!("{stem}.{ext}") };
    }
    let stem = s.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        s.insert(0, '_');
    }
    if s.is_empty() || s == "." || s == ".." { "download".into() } else { s }
}

fn net_err(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "The server stopped answering".into()
    } else if e.is_connect() {
        "Couldn't connect to the server. Check your internet connection.".into()
    } else {
        // reqwest's message plus its cause ("error sending request: connection reset").
        let mut msg = e.to_string();
        let mut src = std::error::Error::source(&e);
        while let Some(s) = src {
            msg = format!("{msg}: {s}");
            src = s.source();
        }
        msg
    }
}

pub async fn probe(url: &str) -> Result<Probe, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Only http and https links can be downloaded".into());
    }
    let resp = client().get(url).header(RANGE, "bytes=0-0").send().await.map_err(net_err)?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("The server answered {status}"));
    }
    let h = resp.headers();
    let mime = header(h, CONTENT_TYPE).unwrap_or_default().to_ascii_lowercase();
    let ranged = status == StatusCode::PARTIAL_CONTENT;
    let size = if ranged { header(h, CONTENT_RANGE).and_then(|v| content_range(&v)).map(|(_, t)| t) } else { resp.content_length() };
    let name = header(h, CONTENT_DISPOSITION)
        .and_then(|v| disposition_name(&v))
        .or_else(|| url_name(resp.url()))
        .map(|n| sanitize(&n))
        .unwrap_or_else(|| "download".into());
    Ok(Probe {
        name,
        size,
        resumable: ranged && size.is_some_and(|s| s > 0),
        page: mime.starts_with("text/html") || mime.starts_with("application/xhtml") || mime.contains("mpegurl") || mime.contains("dash+xml"),
        // A weak ETag can't go in If-Range; the date can.
        validator: header(h, ETAG).filter(|e| !e.starts_with("W/")).or_else(|| header(h, LAST_MODIFIED)),
    })
}

enum Fail {
    /// The network or the server: try again.
    Retry(String),
    /// The server turned this connection away (429, 503): it limits how many it takes.
    Refused(String),
    /// Retrying can't help (disk full, the file changed on the server): stop the download.
    Fatal(String),
}

impl From<reqwest::Error> for Fail {
    fn from(e: reqwest::Error) -> Self {
        Fail::Retry(net_err(e))
    }
}

impl From<std::io::Error> for Fail {
    fn from(e: std::io::Error) -> Self {
        Fail::Fatal(format!("Couldn't write the file: {e}"))
    }
}

struct Ctx {
    url: String,
    part: PathBuf,
    /// The server sends parts: Range requests, several connections. Else one connection from the start.
    ranged: bool,
    validator: Option<String>,
    segs: Mutex<Vec<Seg>>,
    done: AtomicU64,
    conns: AtomicUsize,
    /// Stops the workers: the user's pause or cancel, a fatal error, or the last byte in.
    stop: CancellationToken,
    /// Bytes a second this download may use (0: no limit), and its allowance: bytes it may still take (negative:
    /// owed) and when that was last topped up.
    limit: &'static AtomicU64,
    allowance: Mutex<(f64, Instant)>,
    /// Connections receiving data now, the most there were at once, and how often one was turned away meanwhile.
    receiving: AtomicUsize,
    peak: AtomicUsize,
    refused: AtomicUsize,
}

impl Ctx {
    fn left(&self) -> Vec<(u64, u64)> {
        self.segs.lock().unwrap().iter().filter(|s| s.written < s.end).map(|s| (s.written, s.end)).collect()
    }

    /// Wait until `n` more bytes fit under the speed limit. False: the download stopped meanwhile.
    async fn throttle(&self, n: usize) -> bool {
        let rate = self.limit.load(Relaxed) as f64;
        if rate <= 0.0 {
            return true;
        }
        let wait = {
            let mut a = self.allowance.lock().unwrap();
            let now = Instant::now();
            // Top up, but never save up more than half a second's worth: no burst after a quiet moment.
            a.0 = (a.0 + now.duration_since(a.1).as_secs_f64() * rate).min(rate / 2.0);
            a.1 = now;
            a.0 -= n as f64;
            if a.0 < 0.0 { -a.0 / rate } else { 0.0 }
        };
        if wait > 0.0 {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs_f64(wait)) => {}
                _ = self.stop.cancelled() => return false,
            }
        }
        true
    }
}

/// Counts a connection as receiving while it lives.
struct Receiving<'a>(&'a Ctx);

impl Drop for Receiving<'_> {
    fn drop(&mut self) {
        self.0.receiving.fetch_sub(1, Relaxed);
    }
}

/// Download segment `i` until it is done, the server stops sending, or the download stops.
async fn fetch(ctx: &Ctx, i: usize) -> Result<(), Fail> {
    let (from, to) = {
        let s = ctx.segs.lock().unwrap()[i];
        (s.pos, s.end)
    };
    let mut req = client().get(&ctx.url);
    if ctx.ranged {
        req = req.header(RANGE, format!("bytes={from}-{}", to - 1));
        if let Some(v) = &ctx.validator {
            req = req.header(IF_RANGE, v); // a changed file comes back whole (200), not as the part asked for
        }
    }
    let mut resp = tokio::select! {
        r = req.send() => r?,
        _ = ctx.stop.cancelled() => return Ok(()),
    };
    match resp.status() {
        StatusCode::PARTIAL_CONTENT if ctx.ranged => {
            if header(resp.headers(), CONTENT_RANGE).and_then(|v| content_range(&v)).map(|(start, _)| start) != Some(from) {
                return Err(Fail::Retry("The server sent the wrong part of the file".into()));
            }
        }
        StatusCode::OK if !ctx.ranged => {}
        StatusCode::OK => return Err(Fail::Fatal("The file changed on the server. Retry downloads it again from the start.".into())),
        s @ (StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE) => {
            return Err(Fail::Refused(format!("The server turned this connection away ({s})")))
        }
        s @ (StatusCode::FORBIDDEN | StatusCode::GONE) => {
            return Err(Fail::Retry(format!("The server refused this link ({s}). It may have expired: copy a fresh link and add it again.")))
        }
        s => return Err(Fail::Retry(format!("The server answered {s}"))),
    }
    let now = ctx.receiving.fetch_add(1, Relaxed) + 1;
    ctx.peak.fetch_max(now, Relaxed);
    let _receiving = Receiving(ctx);

    let mut file = tokio::fs::OpenOptions::new().write(true).open(&ctx.part).await?;
    file.seek(SeekFrom::Start(from)).await?;
    let mut buf: Vec<u8> = Vec::with_capacity(WRITE_BUF);
    let mut at = from; // where buf goes
    let result = loop {
        let chunk = tokio::select! {
            c = resp.chunk() => c,
            _ = ctx.stop.cancelled() => break Ok(()),
        };
        let chunk = match chunk {
            Ok(Some(c)) => c,
            Ok(None) => break Ok(()),
            Err(e) => break Err(Fail::from(e)),
        };
        if !ctx.throttle(chunk.len()).await {
            break Ok(());
        }
        // Claim the bytes before writing them; a split meanwhile only moves `end` above what is claimed.
        let (n, full) = {
            let mut segs = ctx.segs.lock().unwrap();
            let s = &mut segs[i];
            let n = (s.end - s.pos).min(chunk.len() as u64);
            s.pos += n;
            (n, s.pos >= s.end)
        };
        buf.extend_from_slice(&chunk[..n as usize]);
        if buf.len() >= WRITE_BUF || full {
            if let Err(e) = write(&mut file, &mut buf, &mut at, ctx, i).await {
                break Err(e);
            }
        }
        if full {
            break Ok(());
        }
    };
    // Whatever was received goes to disk, also when stopping or failing.
    write(&mut file, &mut buf, &mut at, ctx, i).await?;
    if result.is_ok() && !ctx.stop.is_cancelled() {
        let mut segs = ctx.segs.lock().unwrap();
        let s = &mut segs[i];
        if s.written < s.end {
            if s.end != u64::MAX {
                return Err(Fail::Retry("The server closed the connection early".into()));
            }
            // An answer of unknown size, read to its end: that was the whole file.
            s.end = s.written;
        }
    }
    result
}

async fn write(file: &mut tokio::fs::File, buf: &mut Vec<u8>, at: &mut u64, ctx: &Ctx, i: usize) -> Result<(), Fail> {
    if buf.is_empty() {
        return Ok(());
    }
    file.write_all(buf).await?;
    file.flush().await?; // tokio finishes the write in the background; wait for it before counting it as written
    *at += buf.len() as u64;
    ctx.segs.lock().unwrap()[i].written = *at;
    ctx.done.fetch_add(buf.len() as u64, Relaxed);
    buf.clear();
    Ok(())
}

async fn worker(ctx: Arc<Ctx>) -> Result<(), String> {
    let mut fails = 0;
    loop {
        if ctx.stop.is_cancelled() {
            return Ok(());
        }
        let Some(i) = take(&mut ctx.segs.lock().unwrap(), MIN_SPLIT) else { return Ok(()) };
        ctx.conns.fetch_add(1, Relaxed);
        let r = fetch(&ctx, i).await;
        ctx.conns.fetch_sub(1, Relaxed);
        {
            let mut segs = ctx.segs.lock().unwrap();
            let s = &mut segs[i];
            if !ctx.ranged && r.is_err() {
                // Without parts a retry starts over from the first byte.
                ctx.done.fetch_sub(s.written, Relaxed);
                s.written = 0;
            }
            s.busy = false;
            s.pos = s.written;
        }
        let failure = match r {
            Ok(()) => {
                fails = 0;
                continue;
            }
            Err(Fail::Fatal(e)) => {
                ctx.stop.cancel();
                return Err(e);
            }
            Err(Fail::Refused(e)) => {
                ctx.refused.fetch_add(1, Relaxed);
                e
            }
            Err(Fail::Retry(e)) => e,
        };
        fails += 1;
        if fails >= MAX_FAILS {
            return Err(failure);
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(1 << fails)) => {}
            _ = ctx.stop.cancelled() => return Ok(()),
        }
    }
}

fn state_file(app: &tauri::AppHandle, id: &str) -> Result<PathBuf, String> {
    // The id comes from the web view: only a UUID may name a file.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return Err("Bad download id".into());
    }
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("files").join(format!("{id}.json")))
}

fn load(path: &Path) -> Option<Saved> {
    let saved: Saved = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    // Only ever a part file of ours, whatever the state file says.
    (saved.part.extension()? == "part" && saved.part.is_absolute()).then_some(saved)
}

/// Written beside, then renamed over: a crash never leaves half a state file.
fn save(path: &Path, saved: &Saved) {
    let tmp = path.with_extension("tmp");
    if let Ok(json) = serde_json::to_vec(saved) {
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

fn forget(state: &Path, part: Option<&Path>) {
    if let Some(p) = part {
        let _ = std::fs::remove_file(p);
    }
    let _ = std::fs::remove_file(state);
}

/// Create the part file for a name in `dir` that no file and no other download has. `create_new` claims it, so two
/// downloads of the same name starting at once never share one part file.
fn claim_part(dir: &Path, name: &str) -> Result<(PathBuf, std::fs::File), String> {
    let (stem, ext) = crate::split_ext(name);
    for n in 0..1000 {
        let out = dir.join(crate::numbered(stem, ext, n));
        if out.exists() {
            continue;
        }
        let part = part_of(&out);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&part) {
            Ok(file) => return Ok((part, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Couldn't create the file: {e}")),
        }
    }
    Err("Couldn't find a free file name".into())
}

/// Servers that turned connections away: host → (how many worked at once, when, in Unix seconds). Kept beside the
/// downloads' states (`files/hosts.json`); after HOST_MEMORY the full number is tried again.
type Hosts = HashMap<String, (usize, u64)>;

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn read_hosts(file: &Path) -> Hosts {
    std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn known_limit(file: &Path, host: &str) -> Option<usize> {
    let (n, at) = *read_hosts(file).get(host)?;
    (now_secs().saturating_sub(at) < HOST_MEMORY.as_secs()).then_some(n.max(1))
}

fn remember_limit(file: &Path, host: &str, n: usize) {
    let now = now_secs();
    let mut hosts = read_hosts(file);
    hosts.retain(|_, &mut (_, at)| now.saturating_sub(at) < HOST_MEMORY.as_secs());
    hosts.insert(host.to_owned(), (n, now));
    if let Ok(json) = serde_json::to_vec(&hosts) {
        let _ = std::fs::write(file, json);
    }
}

/// Mark a new part file sparse: NTFS otherwise fills everything before a write past the file's valid data with zeros
/// first, a pass over most of a big file when a connection starts writing far into it. Best effort: drives without
/// sparse files (FAT, exFAT) just say no.
#[cfg(windows)]
fn make_sparse(file: &std::fs::File) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::{Ioctl::FSCTL_SET_SPARSE, IO::DeviceIoControl};
    let mut returned = 0u32;
    // SAFETY: a valid handle of an open file, no input or output buffers.
    unsafe {
        DeviceIoControl(file.as_raw_handle() as _, FSCTL_SET_SPARSE, std::ptr::null(), 0, std::ptr::null_mut(), 0, &mut returned, std::ptr::null_mut());
    }
}

#[cfg(not(windows))]
fn make_sparse(_: &std::fs::File) {}

fn part_of(path: &Path) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

pub async fn start(app: tauri::AppHandle, id: String, url: String, dir: String, connections: usize, progress: Channel<Progress>) -> Result<String, String> {
    let state = state_file(&app, &id)?;
    let job = crate::begin(&id)?;
    let result = run(&state, url, dir, connections, &LIMIT, &job.stop, &job.discard, &progress).await;
    crate::end(&id);
    if job.discarded() {
        forget(&state, load(&state).map(|s| s.part).as_deref());
        return Err("Canceled".into());
    }
    result
}

#[allow(clippy::too_many_arguments)]
async fn run(
    state: &Path,
    url: String,
    dir: String,
    connections: usize,
    limit: &'static AtomicU64,
    token: &CancellationToken,
    discard: &AtomicBool,
    progress: &Channel<Progress>,
) -> Result<String, String> {
    let probe = tokio::select! {
        p = probe(&url) => p?,
        _ = token.cancelled() => return Err("Paused".into()),
    };
    if probe.page {
        return Err("This link opens a web page, not a file".into());
    }
    // Go on from a saved state when the file on the server is still the same one.
    let resume = load(state).filter(|s| {
        s.url == url && probe.resumable && Some(s.size) == probe.size && s.validator == probe.validator && s.part.exists()
    });
    let (part, size, segs) = match resume {
        Some(s) => {
            let segs = s.left.iter().map(|&(a, b)| Seg { pos: a, written: a, end: b, busy: false }).collect();
            (s.part, Some(s.size), segs)
        }
        None => {
            if let Some(old) = load(state) {
                forget(state, Some(&old.part)); // the file changed on the server: start over
            }
            let dir = PathBuf::from(&dir);
            std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the folder: {e}"))?;
            let (part, file) = claim_part(&dir, &probe.name)?;
            make_sparse(&file);
            if let Some(n) = probe.size {
                file.set_len(n).map_err(|e| format!("Not enough space for this file: {e}"))?;
            }
            (part, probe.size, vec![Seg { pos: 0, written: 0, end: probe.size.unwrap_or(u64::MAX), busy: false }])
        }
    };
    let ranged = probe.resumable;
    // No more connections than this server took last time.
    let hosts = state.with_file_name("hosts.json");
    let host = reqwest::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
    let wanted = if ranged { connections.clamp(1, 16) } else { 1 };
    let conns = known_limit(&hosts, &host).map_or(wanted, |n| n.min(wanted));
    let total_left: u64 = segs.iter().map(|s: &Seg| s.end - s.written).sum();
    let ctx = Arc::new(Ctx {
        url: url.clone(),
        part: part.clone(),
        ranged,
        validator: probe.validator.clone(),
        done: AtomicU64::new(size.map_or(0, |s| s - total_left.min(s))),
        segs: Mutex::new(segs),
        conns: AtomicUsize::new(0),
        stop: token.child_token(),
        limit,
        allowance: Mutex::new((0.0, Instant::now())),
        receiving: AtomicUsize::new(0),
        peak: AtomicUsize::new(0),
        refused: AtomicUsize::new(0),
    });
    let saved = |ctx: &Ctx| Saved { url: url.clone(), part: part.clone(), size: size.unwrap_or(0), validator: probe.validator.clone(), left: ctx.left() };

    let mut workers = tokio::task::JoinSet::new();
    for _ in 0..conns {
        workers.spawn(worker(ctx.clone()));
    }
    // Saving the part table counts bytes as done: they must be on the disk first, not in the OS cache, or a power
    // cut leaves zeroed holes that a resume skips. So: flush the part, then save, every 2 s.
    let disk = std::fs::OpenOptions::new().write(true).open(&part).ok();
    let checkpoint = |ctx: &Ctx| {
        if disk.as_ref().is_none_or(|f| f.sync_data().is_ok()) {
            save(state, &saved(ctx));
        }
    };
    let mut tick = tokio::time::interval(Duration::from_millis(500));
    let mut ticks = 0u32;
    let (mut last, mut last_at, mut speed) = (ctx.done.load(Relaxed), Instant::now(), 0f64);
    let mut error = None;
    loop {
        tokio::select! {
            _ = tick.tick() => {
                let done = ctx.done.load(Relaxed);
                let dt = last_at.elapsed().as_secs_f64().max(0.001);
                speed = 0.7 * speed + 0.3 * (done.saturating_sub(last) as f64 / dt);
                (last, last_at) = (done, Instant::now());
                let _ = progress.send(Progress { done, total: size, speed: speed as u64, conns: ctx.conns.load(Relaxed) });
                ticks += 1;
                if ranged && ticks % 4 == 0 {
                    checkpoint(&ctx);
                }
                // The last byte is in: wake connections waiting to retry, so the download ends now, not after them.
                if ctx.left().is_empty() {
                    ctx.stop.cancel();
                }
            }
            r = workers.join_next() => match r {
                None => break,
                Some(Ok(Err(e))) => error = Some(e),
                Some(Ok(Ok(()))) => {}
                Some(Err(e)) => error = Some(e.to_string()),
            },
        }
    }
    // Turned away while others got through: next time, ask this server for no more than worked.
    let peak = ctx.peak.load(Relaxed);
    if ctx.refused.load(Relaxed) > 0 && peak > 0 && peak < conns && !host.is_empty() {
        remember_limit(&hosts, &host, peak);
    }

    if discard.load(Relaxed) {
        forget(state, Some(&part)); // also a part file made before its state was first saved
        return Err("Canceled".into());
    }
    if ctx.left().is_empty() {
        let (stem, ext) = crate::split_ext(part.file_stem().and_then(|s| s.to_str()).unwrap_or("download"));
        let out = crate::place(&part, part.parent().unwrap_or(Path::new(".")), stem, ext)?;
        let _ = std::fs::remove_file(state);
        return Ok(out.to_string_lossy().into_owned());
    }
    if ranged {
        checkpoint(&ctx);
    } else {
        // Without parts nothing can be kept: start over next time.
        forget(state, Some(&part));
    }
    if token.is_cancelled() {
        return Err("Paused".into());
    }
    Err(error.unwrap_or_else(|| "The download stopped".into()))
}

/// Pause (keep what is downloaded) or cancel (delete it). A download that isn't running only has its leftovers
/// deleted, when `discard`.
pub fn stop(app: &tauri::AppHandle, id: &str, discard: bool) -> Result<(), String> {
    if crate::stop_job(id, discard) {
        return Ok(());
    }
    if discard {
        let state = state_file(app, id)?;
        forget(&state, load(&state).map(|s| s.part).as_deref());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With a proxy set, requests go to it (an HTTP proxy gets the whole address on the request line); a SOCKS one is
    /// taken, and an address that isn't one is refused.
    #[tokio::test]
    async fn requests_go_through_the_proxy_when_one_is_set() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = proxy.local_addr().unwrap();
        // A stand-in proxy: it answers with the request line it was sent.
        tokio::spawn(async move {
            let (mut s, _) = proxy.accept().await.unwrap();
            let mut buf = vec![0; 4096];
            let n = s.read(&mut buf).await.unwrap();
            let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_string();
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", line.len());
            s.write_all(head.as_bytes()).await.unwrap();
            s.write_all(line.as_bytes()).await.unwrap();
        });
        let c = build_client(Some(&format!("http://{addr}"))).unwrap();
        let got = c.get("http://files.example/big.iso").send().await.unwrap().text().await.unwrap();
        assert_eq!(got, "GET http://files.example/big.iso HTTP/1.1");
        assert!(build_client(Some("socks5://user:pw@127.0.0.1:1080")).is_ok());
        assert!(build_client(Some("not a proxy")).is_err());
    }

    /// Many connections over random part sizes: every byte is covered exactly once, nobody idles while a big part
    /// is left, and parts are never split below the minimum.
    #[test]
    fn take_covers_every_byte_once() {
        let size = 50 * MIN_SPLIT + 12_345;
        let mut segs = vec![Seg { pos: 0, written: 0, end: size, busy: false }];
        let mut starts = vec![0u64]; // where each part began
        let mut rng = 0x2545F4914F6CDD1Du64;
        let mut rand = move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };
        let give = |segs: &mut Vec<Seg>, starts: &mut Vec<u64>| {
            let i = take(segs, MIN_SPLIT)?;
            if i == starts.len() {
                starts.push(segs[i].pos); // a new part, split off another
            }
            Some(i)
        };
        let mut working: Vec<usize> = (0..8).filter_map(|_| give(&mut segs, &mut starts)).collect();
        assert_eq!(working.len(), 8, "8 connections start at once");
        while !working.is_empty() {
            let k = (rand() as usize) % working.len();
            let s = &mut segs[working[k]];
            s.pos += (rand() % (3 * MIN_SPLIT)).min(s.end - s.pos);
            s.written = s.pos;
            if s.pos == s.end {
                s.busy = false;
                working.swap_remove(k);
                working.extend(give(&mut segs, &mut starts));
            }
        }
        assert!(segs.iter().all(|s| s.written == s.end), "every part finished");
        assert!(segs.len() > 8, "finished connections took over halves of others' parts");
        // The parts tile [0, size): no gap, no overlap.
        let mut parts: Vec<(u64, u64)> = starts.iter().zip(&segs).map(|(&a, s)| (a, s.end)).collect();
        parts.sort();
        assert_eq!(parts[0].0, 0);
        assert!(parts.windows(2).all(|w| w[0].1 == w[1].0), "{parts:?}");
        assert_eq!(parts.last().unwrap().1, size);
    }

    #[test]
    fn take_splits_the_largest_part_in_half() {
        let mut segs = vec![Seg { pos: 0, written: 0, end: 100 * MIN_SPLIT, busy: false }];
        assert_eq!(take(&mut segs, MIN_SPLIT), Some(0));
        assert_eq!(take(&mut segs, MIN_SPLIT), Some(1));
        assert_eq!((segs[0].end, segs[1].pos, segs[1].end), (50 * MIN_SPLIT, 50 * MIN_SPLIT, 100 * MIN_SPLIT));
        // Too small to split: no work for a third connection.
        let mut small = vec![Seg { pos: 0, written: 0, end: MIN_SPLIT, busy: true }];
        assert_eq!(take(&mut small, MIN_SPLIT), None);
        // A part a failed connection left goes first, from what reached the disk.
        let mut left = vec![Seg { pos: 70, written: 40, end: 100, busy: false }];
        assert_eq!(take(&mut left, MIN_SPLIT), Some(0));
        assert_eq!(left[0].pos, 40);
    }

    /// The byte at `i` of the test server's file.
    fn byte(i: u64) -> u8 {
        (i ^ (i >> 8) ^ (i >> 16)) as u8
    }

    /// A Range server that sends each connection at most `bps` (as servers that limit every connection do).
    /// Returns its file's URL and how many bytes it has sent.
    fn serve(size: u64, bps: u64) -> (String, Arc<AtomicU64>) {
        let (url, sent, _) = serve_max(size, bps, usize::MAX);
        (url, sent)
    }

    /// The same, answering 503 to a connection past `max` at once (as servers that limit connections do). Also
    /// returns how many it turned away.
    fn serve_max(size: u64, bps: u64, max: usize) -> (String, Arc<AtomicU64>, Arc<AtomicUsize>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/data.bin", listener.local_addr().unwrap());
        let sent = Arc::new(AtomicU64::new(0));
        let refused = Arc::new(AtomicUsize::new(0));
        let active = Arc::new(AtomicUsize::new(0));
        let (counter, turned_away) = (sent.clone(), refused.clone());
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let (sent, refused, active) = (counter.clone(), turned_away.clone(), active.clone());
                std::thread::spawn(move || {
                    struct Open(Arc<AtomicUsize>);
                    impl Drop for Open {
                        fn drop(&mut self) {
                            self.0.fetch_sub(1, Relaxed);
                        }
                    }
                    let _open = Open(active.clone());
                    let busy = active.fetch_add(1, Relaxed) >= max;
                    let (mut req, mut b) = (Vec::new(), [0u8; 1]);
                    while !req.ends_with(b"\r\n\r\n") {
                        if stream.read(&mut b).unwrap_or(0) == 0 {
                            return;
                        }
                        req.push(b[0]);
                    }
                    if busy {
                        refused.fetch_add(1, Relaxed);
                        let _ = stream.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        return;
                    }
                    let req = String::from_utf8_lossy(&req).to_ascii_lowercase();
                    let (from, to) = req
                        .lines()
                        .find_map(|l| l.strip_prefix("range: bytes="))
                        .and_then(|r| r.split_once('-'))
                        .map(|(a, b)| (a.trim().parse().unwrap(), b.trim().parse().unwrap_or(size - 1)))
                        .unwrap_or((0, size - 1));
                    let head = format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {from}-{to}/{size}\r\nContent-Length: {}\r\nETag: \"v1\"\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n",
                        to - from + 1
                    );
                    if stream.write_all(head.as_bytes()).is_err() {
                        return;
                    }
                    let (start, mut at) = (Instant::now(), from);
                    while at <= to {
                        let n = (16 << 10).min(to + 1 - at);
                        if stream.write_all(&(at..at + n).map(byte).collect::<Vec<u8>>()).is_err() {
                            return;
                        }
                        sent.fetch_add(n, Relaxed);
                        at += n;
                        let due = Duration::from_secs_f64((at - from) as f64 / bps as f64);
                        if let Some(wait) = due.checked_sub(start.elapsed()) {
                            std::thread::sleep(wait);
                        }
                    }
                });
            }
        });
        (url, sent, refused)
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bdl-engine-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    async fn download(url: &str, dir: &Path, conns: usize, token: &CancellationToken) -> Result<String, String> {
        limited(url, dir, conns, 0, token).await
    }

    /// The same with a speed limit (bytes a second, 0: none) of its own, apart from the app's.
    async fn limited(url: &str, dir: &Path, conns: usize, bps: u64, token: &CancellationToken) -> Result<String, String> {
        let progress: Channel<Progress> = Channel::new(|_| Ok(()));
        let limit: &'static AtomicU64 = Box::leak(Box::new(AtomicU64::new(bps)));
        run(&dir.join("state.json"), url.into(), dir.to_string_lossy().into(), conns, limit, token, &AtomicBool::new(false), &progress).await
    }

    fn check(file: &str, size: u64) {
        let data = std::fs::read(file).unwrap();
        assert_eq!(data.len() as u64, size);
        assert!(data.iter().enumerate().all(|(i, &b)| b == byte(i as u64)), "bytes differ from the server's");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn more_connections_beat_a_per_connection_limit() {
        let size = 8 << 20;
        let (url, _) = serve(size, 2 << 20); // 2 MiB/s per connection
        let (one, eight) = (scratch("one"), scratch("eight"));
        let t = Instant::now();
        let f1 = download(&url, &one, 1, &CancellationToken::new()).await.unwrap();
        let t1 = t.elapsed();
        let t = Instant::now();
        let f8 = download(&url, &eight, 8, &CancellationToken::new()).await.unwrap();
        let t8 = t.elapsed();
        eprintln!("8 MiB at 2 MiB/s per connection: 1 connection {t1:.2?}, 8 connections {t8:.2?}");
        check(&f1, size);
        check(&f8, size);
        assert!(t8 * 3 < t1, "8 connections ({t8:?}) should be well over 3x faster than 1 ({t1:?})");
        assert!(!Path::new(&format!("{f8}.part")).exists() && !one.join("state.json").exists());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn pause_then_resume_continues_where_it_stopped() {
        let size = 8 << 20;
        let (url, sent) = serve(size, 1 << 20);
        let dir = scratch("resume");
        let token = CancellationToken::new();
        let stopper = token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            stopper.cancel();
        });
        assert_eq!(download(&url, &dir, 4, &token).await, Err("Paused".into()));
        let saved = load(&dir.join("state.json")).expect("state saved on pause");
        let left: u64 = saved.left.iter().map(|(a, b)| b - a).sum();
        assert!(left > 0 && left < size, "some of the file is done, some left: {left}");
        assert!(saved.part.exists());

        let before = sent.load(Relaxed);
        let file = download(&url, &dir, 4, &CancellationToken::new()).await.unwrap();
        let again = sent.load(Relaxed) - before;
        eprintln!("paused with {left} of {size} bytes left; resume fetched {again}");
        check(&file, size);
        assert!(again < left + (1 << 20), "resume fetched only what was left (plus little in flight), not the whole file");
        assert!(!dir.join("state.json").exists());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn the_speed_limit_holds_a_download_under_it() {
        let size = 6 << 20;
        let (url, _) = serve(size, 64 << 20); // the server itself is fast
        let dir = scratch("limit");
        let t = Instant::now();
        let file = limited(&url, &dir, 4, 2 << 20, &CancellationToken::new()).await.unwrap(); // 2 MiB/s, 4 connections
        let took = t.elapsed();
        eprintln!("6 MiB under a 2 MiB/s limit: {took:.2?}");
        check(&file, size);
        // 3 s at the limit, less the half second it may save up.
        assert!(took >= Duration::from_millis(2300), "too fast for the limit: {took:?}");
        assert!(took < Duration::from_secs(6), "far slower than the limit: {took:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_server_that_turns_connections_away_is_remembered() {
        let size = 8 << 20;
        let (url, _, refused) = serve_max(size, 8 << 20, 2);
        let dir = scratch("hosts");
        let t = Instant::now();
        let first = download(&url, &dir, 8, &CancellationToken::new()).await.unwrap();
        eprintln!("first: {:.2?}, turned away {} times", t.elapsed(), refused.load(Relaxed));
        check(&first, size);
        assert!(refused.load(Relaxed) > 0, "the server turned connections away");
        assert!(t.elapsed() < Duration::from_secs(10), "the download ends with its last byte, not after waiting retries");
        assert_eq!(known_limit(&dir.join("hosts.json"), "127.0.0.1"), Some(2));

        let before = refused.load(Relaxed);
        let second = download(&url, &dir, 8, &CancellationToken::new()).await.unwrap();
        check(&second, size);
        assert_eq!(refused.load(Relaxed), before, "the next download asks for no more than worked");
    }

    #[test]
    fn names() {
        assert_eq!(disposition_name(r#"attachment; filename="report.pdf""#).as_deref(), Some("report.pdf"));
        assert_eq!(disposition_name("attachment; filename=a.zip; filename*=UTF-8''%E2%82%AC%20rates.zip").as_deref(), Some("€ rates.zip"));
        assert_eq!(disposition_name("inline").as_deref(), None);
        assert_eq!(sanitize(r"..\..\evil.exe"), "evil.exe");
        assert_eq!(sanitize("a<b>:c?.txt. "), "a_b__c_.txt");
        assert_eq!(sanitize("con.txt"), "_con.txt");
        assert_eq!(sanitize(".."), "download");
        assert_eq!(content_range("bytes 0-0/12345"), Some((0, 12345)));
        assert_eq!(url_name(&reqwest::Url::parse("https://x.org/dl/My%20File.iso?x=1").unwrap()).as_deref(), Some("My File.iso"));
    }
}
