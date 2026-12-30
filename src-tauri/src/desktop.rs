use tauri::{App, AppHandle, WebviewWindowBuilder};

fn main_window(app: &AppHandle) -> tauri::Result<WebviewWindowBuilder<'_, tauri::Wry, AppHandle>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .expect("main window configuration");
    WebviewWindowBuilder::from_config(app, config)
}

#[cfg(not(windows))]
pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    main_window(app.handle())?.build()?;
    Ok(())
}

#[cfg(windows)]
pub use windows::setup;

#[cfg(windows)]
mod windows {
    use std::{path::PathBuf, sync::Mutex, time::Duration};
    use tauri::{Manager, WebviewUrl, webview::PageLoadEvent};
    use tokio::sync::oneshot;

    use super::*;

    const MIGRATION_PAGE: &str = "profile-storage.html";
    const IMPORTED: &str = "storage-imported";
    type Storage = Vec<(String, String)>;

    /// The sites keep the old WebView2 profile and sign-in. The app interface moves to its own browser process.
    pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
        let legacy = app.path().app_local_data_dir()?;
        let interface = legacy.join("desktop-ui");
        if interface.join(IMPORTED).is_file()
            || !legacy.join("EBWebView/Default/Local Storage").is_dir()
        {
            open_interface(app.handle(), interface, &[])?;
            return Ok(());
        }

        // Read just this application's data through WebView2, without running the app twice or copying browser files.
        let (send, receive) = oneshot::channel();
        let send = Mutex::new(Some(send));
        let reader = WebviewWindowBuilder::new(app, "profile-storage", WebviewUrl::App(MIGRATION_PAGE.into()))
            .visible(false)
            .on_page_load(move |window, event| {
                if event.event() != PageLoadEvent::Finished || event.url().path() != format!("/{MIGRATION_PAGE}") {
                    return;
                }
                let send = send.lock().unwrap().take();
                if let Some(send) = send {
                    let send = Mutex::new(Some(send));
                    let _ = window.eval_with_callback(
                        "['yt-downloader', 'theme'].flatMap(key => { const value = localStorage.getItem(key); return value === null ? [] : [[key, value]]; })",
                        move |json| {
                            if let Some(send) = send.lock().unwrap().take() {
                                let _ = send.send(serde_json::from_str::<Storage>(&json));
                            }
                        },
                    );
                }
            })
            .build();
        let Ok(reader) = reader else {
            main_window(app.handle())?.build()?;
            return Ok(());
        };
        let app = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let imported = if let Ok(Ok(Ok(storage))) =
                tokio::time::timeout(Duration::from_secs(10), receive).await
            {
                open_interface(&app, interface, &storage).is_ok()
            } else {
                false
            };
            if imported || main_window(&app).and_then(|window| window.build()).is_ok() {
                let _ = reader.destroy();
            } else {
                app.exit(1);
            }
        });
        Ok(())
    }

    fn open_interface(
        app: &AppHandle,
        directory: PathBuf,
        storage: &[(String, String)],
    ) -> tauri::Result<()> {
        let marker = directory.join(IMPORTED);
        let mut window = main_window(app)?.data_directory(directory);
        if !marker.is_file() {
            let storage = serde_json::to_string(storage)?;
            let dev_origin = app
                .config()
                .build
                .dev_url
                .as_ref()
                .filter(|_| tauri::is_dev())
                .map(|url| url.origin().ascii_serialization());
            let dev_origin = serde_json::to_string(&dev_origin)?;
            window = window
                .initialization_script(format!(
                    r#"
                if (location.hostname === 'tauri.localhost' || location.origin === {dev_origin}) {{
                    for (const [key, value] of {storage}) {{
                        if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
                    }}
                    window.__bunProfileStorageReady = true;
                }}
            "#
                ))
                .on_page_load(move |window, event| {
                    if event.event() == PageLoadEvent::Finished && !marker.is_file() {
                        let marker = marker.clone();
                        let _ = window.eval_with_callback(
                            "window.__bunProfileStorageReady === true",
                            move |ready| {
                                if ready == "true" {
                                    let _ = std::fs::write(&marker, b"");
                                }
                            },
                        );
                    }
                });
        }
        window.build().map(drop)
    }
}
