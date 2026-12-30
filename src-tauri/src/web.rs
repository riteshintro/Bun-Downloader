//! The YouTube and YouTube Music tabs: the real sites, each in a web view of its own laid over the app's page. They
//! share one browser profile, so a Google sign-in counts for both and stays after a restart.
//!
//! These pages come from outside, so they get nothing of the app: no capability names their web views, Tauri refuses
//! app commands from outside addresses, and `stream://` answers the app's own page only (lib.rs). All they can do is
//! open PICK, and that carries a video id and a format, both checked.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, Webview, WebviewUrl};
use tauri_plugin_opener::open_url;

/// The sites, by the label of their web view (also their tab's name in src/lib/store.ts).
const SITES: [(&str, &str); 2] = [("youtube", "https://www.youtube.com/"), ("music", "https://music.youtube.com/")];

/// Whether each site's open view blocks ads.
static BLOCKING: [AtomicBool; 2] = [const { AtomicBool::new(false) }; 2];
#[cfg(windows)]
static INTERFACE_LOW: AtomicBool = AtomicBool::new(false);
const HIDDEN_GRACE: Duration = Duration::from_secs(12);

struct SiteState {
    shown: bool,
    generation: u64,
    saved: Option<SavedPage>,
}

struct SavedPage {
    url: Url,
    position: Option<f64>,
}

static SITE_STATE: tokio::sync::Mutex<[SiteState; 2]> = tokio::sync::Mutex::const_new([
    const { SiteState { shown: false, generation: 0, saved: None } };
    2
]);

const IS_PLAYING: &str = "[...document.querySelectorAll('video, audio')].some((m) => !m.paused && !m.ended && !m.muted && m.volume > 0)";

/// Where the Download button (player-button.js) sends a pick. `.invalid` never exists on the internet (RFC 2606).
const PICK: &str = "bundownloader.invalid";

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Pick {
    id: String,
    format: String,
}

/// What to do with an address one of these pages wants to open.
#[derive(Debug, PartialEq)]
enum Open {
    Here,
    Browser,
    Download(Pick),
    Nowhere,
}

/// YouTube and Google's sign-in open here, and other websites in the default browser: these tabs show no address, so
/// nobody could tell where they are.
fn open(url: &Url) -> Open {
    let host = url.host_str().unwrap_or_default();
    match url.scheme() {
        "https" if host == PICK => {
            let of = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned()).unwrap_or_default();
            let (id, format) = (of("v"), of("f"));
            let id_ok = id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            let format_ok = (1..=10).contains(&format.len()) && format.bytes().all(|b| b.is_ascii_alphanumeric());
            if id_ok && format_ok { Open::Download(Pick { id, format }) } else { Open::Nowhere }
        }
        // A link in a description: YouTube passes it on to another website.
        "https" if url.path() == "/redirect" && is_youtube(host) => Open::Browser,
        "https" if is_youtube(host) || is_sign_in(host) => Open::Here,
        "http" | "https" => Open::Browser,
        _ => Open::Nowhere,
    }
}

fn is_youtube(host: &str) -> bool {
    host == "youtube.com" || host.ends_with(".youtube.com")
}

/// Google's sign-in: its own pages, and accounts.google.<country>, which it passes through on the way back.
fn is_sign_in(host: &str) -> bool {
    if ["myaccount.google.com", "gds.google.com", "consent.google.com"].contains(&host) {
        return true;
    }
    let country = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_lowercase());
    match host.strip_prefix("accounts.google.") {
        Some("com") => true,
        Some(end) => country(end) || end.split_once('.').is_some_and(|(a, b)| (a == "co" || a == "com") && country(b)),
        None => false,
    }
}

fn view(app: &AppHandle, site: &str, url: Url, block_ads: bool, position: Option<f64>) -> WebviewBuilder<tauri::Wry> {
    let (nav, app, label) = (app.clone(), app.clone(), site.to_string());
    let elsewhere = |app: &AppHandle, url: &Url| match open(url) {
        Open::Browser => drop(open_url(url.as_str(), None::<&str>)),
        Open::Download(pick) => drop(app.emit_to("main", "web-download", pick)),
        _ => {}
    };
    let resume = position.map(|seconds| {
        let url = serde_json::to_string(url.as_str()).expect("serialize URL");
        format!("({})({url}, {seconds})", include_str!("restore-web-player.js"))
    });
    let mut builder = WebviewBuilder::new(site, WebviewUrl::External(url))
        .initialization_script(if block_ads { include_str!("ad-blocker.js") } else { "" })
        .initialization_script(include_str!("player-button.js"));
    #[cfg(windows)]
    if site == "youtube" {
        builder = builder.initialization_script(include_str!("prefer-hardware-video.js"));
    }
    if let Some(script) = resume {
        builder = builder.initialization_script(script);
    }
    builder
        .on_navigation(move |url| {
            let here = url.as_str() == "about:blank" || open(url) == Open::Here;
            if !here {
                elsewhere(&nav, url);
            }
            here
        })
        // Links that ask for a new window: YouTube's own stay in the tab.
        .on_new_window(move |url, _| {
            match app.get_webview(&label) {
                Some(w) if open(&url) == Open::Here => drop(w.navigate(url)),
                _ => elsewhere(&app, &url),
            }
            NewWindowResponse::Deny
        })
}

async fn evaluate(w: &Webview, script: &str) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    w.eval_with_callback(script, move |result| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(result);
        }
    }).ok()?;
    tokio::time::timeout(Duration::from_secs(1), rx).await.ok()?.ok()
}

#[derive(Deserialize)]
struct HiddenPage {
    url: Url,
    playing: bool,
    position: Option<f64>,
}

async fn release_hidden(app: AppHandle, index: usize, generation: u64) {
    let (label, _) = SITES[index];
    let probe = format!(r#"({{
        url: location.href,
        playing: {IS_PLAYING},
        position: location.pathname === '/watch'
            ? (document.querySelector('#movie_player video, ytmusic-player video, ytmusic-player audio')?.currentTime ?? 0)
            : null
    }})"#);
    loop {
        tokio::time::sleep(HIDDEN_GRACE).await;
        let still_hidden = |state: &SiteState| !state.shown && state.generation == generation;
        if !still_hidden(&SITE_STATE.lock().await[index]) { return }
        let Some(w) = app.get_webview(label) else { return };
        let Some(page) = evaluate(&w, &probe).await.and_then(|json| serde_json::from_str::<HiddenPage>(&json).ok()) else { continue };
        // Sign-in and consent can have unfinished forms. Keep those views and any view with ongoing audio.
        let host = page.url.host_str().unwrap_or_default();
        if page.playing || !["youtube.com", "www.youtube.com", "music.youtube.com"].contains(&host) || open(&page.url) != Open::Here {
            continue;
        }
        let mut states = SITE_STATE.lock().await;
        let state = &mut states[index];
        if !still_hidden(state) { return }
        if w.url().ok().as_ref() == Some(&page.url) && w.close().is_ok() {
            state.saved = Some(SavedPage { url: page.url, position: page.position.filter(|p| p.is_finite() && *p >= 0.0) });
            return;
        }
    }
}

/// A site and the part of the window it covers, in the app page's pixels.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    site: String,
    block_ads: bool,
    #[cfg(windows)]
    #[serde(default)]
    interface_playing: bool,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[cfg(windows)]
fn set_interface_memory_target(app: &AppHandle, covered: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        ICoreWebView2_19,
    };
    use windows_core::Interface;

    let Some(interface) = app.get_webview("main") else { return };
    let target = if covered {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    };
    let _ = interface.with_webview(move |view| {
        // Tauri runs this on the WebView's UI thread. Older runtimes can lack this interface.
        unsafe {
            if let Ok(core) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_19>()) {
                let _ = core.SetMemoryUsageTargetLevel(target);
            }
        }
    });
}

/// Show a site in the given rectangle. Hidden views stay available for background playback and quick tab switches.
#[tauri::command]
pub async fn web_place(app: AppHandle, place: Option<Place>) -> Result<(), String> {
    let selected = place.as_ref().map(|p| SITES.iter().position(|s| s.0 == p.site).ok_or("No such site")).transpose()?;
    #[cfg(windows)]
    let interface_idle = place.as_ref().is_some_and(|p| !p.interface_playing);
    let mut states = SITE_STATE.lock().await;
    let result = place_views(&app, &mut states, selected.zip(place));
    #[cfg(windows)]
    {
        let low = interface_idle && states.iter().any(|state| state.shown);
        if INTERFACE_LOW.swap(low, Relaxed) != low {
            set_interface_memory_target(&app, low);
        }
    }
    result
}

fn place_views(app: &AppHandle, states: &mut [SiteState; 2], place: Option<(usize, Place)>) -> Result<(), String> {
    let err = |e: tauri::Error| e.to_string();
    let selected = place.as_ref().map(|(i, _)| *i);
    for (i, (label, _)) in SITES.iter().enumerate() {
        let state = &mut states[i];
        if state.shown && Some(i) != selected {
            if let Some(w) = app.get_webview(label) {
                w.hide().map_err(err)?;
            }
            state.shown = false;
            state.generation += 1;
            tauri::async_runtime::spawn(release_hidden(app.clone(), i, state.generation));
        }
    }
    let Some((i, p)) = place else { return Ok(()) };
    let (label, home) = SITES[i];
    let state = &mut states[i];
    let window = app.get_window("main").ok_or("The window is closed")?;
    // Tauri makes the window full screen when a video does; the site then covers the app's bars too.
    let (at, size) = if window.is_fullscreen().map_err(err)? {
        let all = window.inner_size().map_err(err)?.to_logical(window.scale_factor().map_err(err)?);
        (LogicalPosition::new(0.0, 0.0), all)
    } else {
        (LogicalPosition::new(p.x, p.y), LogicalSize::new(p.width.max(1.0), p.height.max(1.0)))
    };
    let mut url: Url = match &state.saved {
        Some(saved) => saved.url.clone(),
        None => home.parse().map_err(|_| "Bad address")?,
    };
    let mut opened = app.get_webview(label);
    // The ad blocker has to be there before a page's own scripts, so switching it opens the page again.
    if BLOCKING[i].swap(p.block_ads, Relaxed) != p.block_ads
        && let Some(w) = opened.take()
    {
        url = w.url().ok().filter(|u| open(u) == Open::Here).unwrap_or(url);
        w.close().map_err(err)?;
    }
    match opened {
        Some(w) => {
            w.set_bounds(Rect { position: at.into(), size: size.into() }).map_err(err)?;
            w.show().map_err(err)?;
        }
        None => {
            let position = state.saved.as_ref().and_then(|saved| saved.position);
            window.add_child(view(app, label, url, p.block_ads, position), at, size).map_err(err)?;
        }
    }
    state.shown = true;
    state.saved = None;
    Ok(())
}

/// "back", "reload", or a page of the site to open.
#[tauri::command]
pub async fn web_go(app: AppHandle, site: String, to: String) -> Result<(), String> {
    let known = SITES.iter().any(|s| s.0 == site);
    let w = app.get_webview(&site).filter(|_| known).ok_or("This page isn't open yet")?;
    match to.as_str() {
        "back" => w.eval("history.back()"),
        "reload" => w.reload(),
        page => match page.parse::<Url>() {
            Ok(url) if open(&url) == Open::Here => w.navigate(url),
            _ => return Err("Only pages of YouTube open here".into()),
        },
    }
    .map_err(|e| e.to_string())
}

/// The address a site shows now.
#[tauri::command]
pub async fn web_url(app: AppHandle, site: String) -> Result<String, String> {
    let known = SITES.iter().any(|s| s.0 == site);
    let w = app.get_webview(&site).filter(|_| known).ok_or("This page isn't open yet")?;
    w.url().map(String::from).map_err(|e| e.to_string())
}

/// Stop what the sites play: the offline player starts.
#[tauri::command]
pub async fn web_pause(app: AppHandle) {
    for w in SITES.iter().filter_map(|s| app.get_webview(s.0)) {
        let _ = w.eval("document.querySelectorAll('video, audio').forEach((m) => m.pause())");
    }
}

/// Whether one of the sites plays something with sound (YouTube's previews under the mouse are silent).
#[tauri::command]
pub async fn web_playing(app: AppHandle) -> bool {
    for w in SITES.iter().filter_map(|s| app.get_webview(s.0)) {
        if evaluate(&w, IS_PLAYING).await.as_deref() == Some("true") {
            return true;
        }
    }
    false
}

#[cfg(test)]
#[test]
fn only_youtube_and_googles_sign_in_open_inside_the_app() {
    let to = |s: &str| open(&s.parse().unwrap());
    for here in [
        "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
        "https://music.youtube.com/",
        "https://accounts.youtube.com/accounts/SetSID",
        "https://accounts.google.com/ServiceLogin?service=youtube",
        "https://accounts.google.co.in/accounts/SetSID",
        "https://accounts.google.com.br/accounts/SetSID",
        "https://accounts.google.de/accounts/SetSID",
        "https://gds.google.com/web/recoveryoptions",
    ] {
        assert_eq!(to(here), Open::Here, "{here}");
    }
    for browser in [
        "https://example.com/",
        "http://www.youtube.com/", // not encrypted: anyone on the network could have written it
        "https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com",
        "https://youtube.com.example.com/",
        "https://notyoutube.com/",
        "https://accounts.google.example.com/",
        "https://accounts.google.evil/",
        "https://www.youtube.com@example.com/",
        "http://tauri.localhost/", // the app's own page
        "http://stream.localhost/file",
    ] {
        assert_eq!(to(browser), Open::Browser, "{browser}");
    }
    for nowhere in ["file:///C:/Windows/win.ini", "javascript:alert(1)", "tauri://localhost/", "ms-settings:defaultapps", "about:blank"] {
        assert_eq!(to(nowhere), Open::Nowhere, "{nowhere}");
    }
}

#[cfg(test)]
#[test]
fn a_pick_is_a_video_id_and_a_format_and_nothing_else() {
    let to = |s: &str| open(&format!("https://bundownloader.invalid/add?{s}").parse().unwrap());
    assert_eq!(to("v=aqz-KE-bpKQ&f=1080p"), Open::Download(Pick { id: "aqz-KE-bpKQ".into(), format: "1080p".into() }));
    for bad in ["", "v=aqz-KE-bpKQ", "f=best", "v=short&f=best", "v=aqz-KE-bpK%20&f=best", "v=--exec%20calc&f=best", "v=aqz-KE-bpKQ&f=--exec"] {
        assert_eq!(to(bad), Open::Nowhere, "{bad}");
    }
}
