<p align="center">
  <a href="https://riteshintro.github.io/Bun-Downloader/"><img src="docs/banner.png" alt="Bun Downloader: save videos, music and torrents to your PC. One free app for Windows."></a>
</p>

<p align="center">
  <a href="https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-setup.exe"><img src="docs/btn-setup.png" height="65" alt="Download for Windows"></a>
  <a href="https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-portable.exe"><img src="docs/btn-portable.png" height="65" alt="Portable exe"></a>
  <a href="https://riteshintro.github.io/Bun-Downloader/"><img src="docs/btn-website.png" height="65" alt="Website"></a>
</p>

<p align="center">
  <a href="https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-arm64-v8a.apk"><strong>Download for Android</strong></a>
  &nbsp;·&nbsp;
  <a href="https://riteshintro.github.io/Bun-Downloader/#android">Android install instructions</a>
</p>

<p align="center">
  <a href="https://github.com/riteshintro/Bun-Downloader/releases/latest"><img src="https://img.shields.io/github/v/release/riteshintro/Bun-Downloader?label=version&labelColor=2b1a12&color=ff8a3d" alt="Newest version"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-ff6b5e?labelColor=2b1a12" alt="Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-7dd382?labelColor=2b1a12" alt="MIT license"></a>
</p>

Bun Downloader saves videos and audio from YouTube and 1000+ other websites, whole image galleries, files and torrents.
It plays what you saved without the internet, and cuts and converts it in seconds. No ads, no account, no tracking of
its own. Everything runs on your PC.

## Windows 1.2.3

The YouTube tab can use less CPU for 1080p video by choosing a hardware-decodable stream when WebView2 reports an
efficient alternative to software AV1. Audio keeps playing when you switch tabs, and idle tabs release their browser
memory after you pause.

[Download the Windows x64 installer](https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-setup.exe)
· [Read the 1.2.3 release notes](https://github.com/riteshintro/Bun-Downloader/releases/tag/v1.2.3)

## Android preview

The Android app runs on Android 10 and later. It includes downloads, an offline player with picture-in-picture and
embedded subtitles, a library, and file conversion. The tools are bundled and unpack locally on first launch.

- [ARM64 APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-arm64-v8a.apk) for most phones
- [32-bit ARM APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-armeabi-v7a.apk)
- [x86-64 APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-x86_64.apk)

Open the APK on your phone and follow Android's installer prompts.
See the [Android release notes](https://github.com/riteshintro/Bun-Downloader/releases/tag/android) and the [Android README](android/README.md).

<p>
  <a href="docs/shot-android-home.png"><img src="docs/shot-android-home.png" width="260" alt="Bun Downloader's Android home screen with two saved downloads"></a>
  <a href="docs/shot-android-library.png"><img src="docs/shot-android-library.png" width="260" alt="Bun Downloader's offline Library on Android with video covers and playback options"></a>
</p>

## A look inside

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/shot-player.png" alt="The offline player with a video, captions, chapters and the list of what plays next"><br>
      <b>YouTube with a Download button.</b> The real YouTube and YouTube Music in tabs, and a player for what you saved.
    </td>
    <td width="50%" valign="top">
      <img src="docs/shot-music.png" alt="The offline library with songs, and the music bar playing one of them"><br>
      <b>Your library, offline.</b> Videos and songs with covers, a queue, shuffle and repeat.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/shot-torrents.png" alt="The Torrents tab with a torrent's files to pick from"><br>
      <b>Torrents.</b> Pick the files you want, and watch while they download.
    </td>
    <td width="50%" valign="top">
      <img src="docs/shot-convert.png" alt="The Convert tab with two videos and the formats to turn them into"><br>
      <b>Convert and cut.</b> Clips without quality loss, videos shrunk to a size.
    </td>
  </tr>
</table>

## Features

- **1000+ websites**, via [yt-dlp](https://github.com/yt-dlp/yt-dlp): pick the quality, whole playlists, many links at
  once, live streams
- **YouTube and YouTube Music built in:** the real websites with your own Google sign-in, an ad blocker, and a Download
  button in every player
- **An offline player:** a library of your videos and songs, a queue you can reorder, next one by itself, shuffle and
  repeat, speed, captions and chapters, media keys, and videos go on where you left them
- **Image galleries**, via [gallery-dl](https://github.com/mikf/gallery-dl)
- **Torrents:** magnet links and .torrent files, pick files, watch while downloading
- **Fast file downloads:** several connections per file, pause and resume, speed limit, schedule, proxy
- **Convert and cut**, with [FFmpeg](https://ffmpeg.org): MP4, MP3, M4A, WAV, FLAC, lossless cuts, shrink to a size

## Install

1. **Run the [setup](https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-setup.exe).**
   It installs for your user, no admin, with a Start menu shortcut and an uninstaller. Or just run the
   [portable exe](https://github.com/riteshintro/Bun-Downloader/releases/latest/download/BunDownloader-x64-portable.exe),
   no install.
2. **Let it get its tools.** On first start the app downloads yt-dlp, gallery-dl, FFmpeg and Node.js (about 150 MB) from
   their official releases, once.

> [!NOTE]
> The build isn't code-signed, so Windows SmartScreen may warn the first time: click **More info › Run anyway**.

It needs 64-bit Windows 10 or 11 with the WebView2 runtime (built into Windows 11).

From 1.2.0 on, the installed app looks for a new version when it starts and updates with one click. The portable exe
shows the button too, and opens the download page. Every version is on the
[releases page](https://github.com/riteshintro/Bun-Downloader/releases).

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

The Windows app is [MIT-licensed](LICENSE). The Android app is [GPL-3.0-licensed](android/LICENSE).
See the third-party notices for [Windows](src-tauri/THIRD-PARTY-NOTICES.txt) and [Android](android/THIRD-PARTY-NOTICES.md).

Bun Downloader is not affiliated with, endorsed by or sponsored by YouTube, Google or any website it supports.
Download only content you have the right to save, and follow each website's terms.
