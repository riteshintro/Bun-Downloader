# Bun Downloader

Free Windows app for videos and audio from 1000+ websites, whole image galleries, torrents, and a converter that cuts
clips in seconds. No ads, no account, no tracking. Everything runs on your PC.

**Download:** [Windows installer](https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-setup.exe)
· [portable exe](https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-portable.exe)
· [all releases](https://github.com/riteshintro/Bun-Downloader/releases) · [website](https://riteshintro.github.io/Bun-Downloader/)

Run the setup: it installs for your user (no admin) with a Start menu shortcut and an uninstaller. Or just run the
portable exe, no install. On first start the app downloads its tools (yt-dlp, gallery-dl, FFmpeg, Node.js, about
150 MB) from their official releases, once. Needs Windows 10/11 x64 with the WebView2 runtime (built into Windows 11).
The build isn't code-signed, so Windows SmartScreen may warn the first time: click **More info › Run anyway**.

From 1.2.0 on, the installed app looks for a new version when it starts and updates with one click. The portable exe
shows the button too, and opens the download page.

## Features

- Videos and audio from 1000+ sites (via [yt-dlp](https://github.com/yt-dlp/yt-dlp)): pick quality, whole playlists,
  many links at once, live streams
- YouTube and YouTube Music built in: the real websites with your own Google sign-in, an ad blocker, and a Download
  button in every player
- An offline player for what you downloaded: a library of your videos and songs, a queue you can reorder, next one by
  itself, shuffle and repeat, speed, captions and chapters, media keys, and videos go on where you left them
- Image galleries (via [gallery-dl](https://github.com/mikf/gallery-dl))
- Torrents built in: magnet links and .torrent files, pick files, watch while downloading
- Fast file downloads: several connections per file, pause/resume, speed limit, schedule, proxy
- Convert and cut with FFmpeg: MP4, MP3, M4A, WAV, FLAC; lossless cuts; shrink to a size

## Build from source

Needs [Bun](https://bun.sh), [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```sh
bun install
bun tauri dev           # run in development (the app downloads its tools on first start)
bun test src            # unit tests
bun tauri build         # installer in src-tauri/target/release/bundle/nsis
bun run portable        # portable exe in src-tauri/target/release/portable
bun run release         # the three files of a release, signed (scripts/release.ts; needs the private key)
```

## License

[MIT](LICENSE). The bundled tools keep their own licenses: see
[THIRD-PARTY-NOTICES.txt](src-tauri/THIRD-PARTY-NOTICES.txt).

Bun Downloader is not affiliated with, endorsed by or sponsored by YouTube, Google or any website it supports.
Download only content you have the right to save, and follow each website's terms.
