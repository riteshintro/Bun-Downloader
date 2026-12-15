# Publishing Bun Downloader on the Microsoft Store

Store name (from 1.0.0): **Bun Downloader: YT, Torrent, Image & Video Converter**. It lives in `src-tauri/msix.json`
(`displayName`) and must match a name reserved in Partner Center exactly. The app's own name, used for file names, is
the plain "Bun Downloader" (`productName` in `src-tauri/tauri.conf.json` can't hold `:`).

The Store version is an **MSIX package**. Microsoft signs and hosts it for free and updates it through the Store, so no
code-signing certificate or download server is needed. `bun run msix` builds it.

What makes the Store build different (all automatic):

- A `store` marker file in the package turns off yt-dlp's self-update and the "Check for update" button (Store policy
  10.2.2: no code that changes the app after install). yt-dlp updates ship with app updates instead, and the app runs
  the packaged yt-dlp directly: a copy outside the package starts ffmpeg and Node without the package identity, and
  Windows refuses to run them ("ffmpeg not found").
- Packaged apps get their app-data folder redirected by Windows. The fs scope in `src-tauri/capabilities/default.json`
  covers that redirected folder, so playlist skipping and cache cleanup keep working.
- `THIRD-PARTY-NOTICES.txt` (licenses of yt-dlp, Node.js and FFmpeg, required for the LGPL FFmpeg) is in every package.

## Before you submit: the biggest risks

1. **Name and icon.** "YT" in "Bun Downloader: YT, Torrent, Image & Video Converter" and an icon shaped like YouTube's
   red play button can read as a claim to be related to YouTube. Policies 10.1.1 (no name or images that suggest a relationship with another product) and 11.2
   (content must be yours or licensed) are the likeliest rejection reasons. If that happens: rename, make an icon
   without the play-button shape (`bun tauri icon path/to/icon.png` regenerates every size), rebuild and resubmit.
2. **Screenshots.** Reviewers judge them too. `scripts/screenshots.ts` makes them with other sites, Blender's open
   films and drawn pictures, and scrolls past the app's few mentions of YouTube and SponsorBlock.
3. **Name reserved** on 2026-11-06: Store ID `9NZ6X15B3LHM`, identity already in `src-tauri/msix.json`. Submit within
   three months or the reservation lapses.
4. **New name for 1.0.0.** Reserve "Bun Downloader: YT, Torrent, Image & Video Converter" as an additional name of the
   same product (Product management), then pick it as the product name in the submission's Store listing. Without
   that, Partner Center refuses the package (its DisplayName must be a reserved name). The package identity, Store ID
   and existing installs stay as they are.

## 1. Reserve the name and get the package identity

1. Join the Microsoft developer program (individual or company): <https://storedeveloper.microsoft.com>.
2. Partner Center › Apps and games › **New product** › **MSIX or PWA app** (not "EXE or MSI app"). Reserve the name.
3. Open the product › Product management › **Product identity**. Copy these values into `src-tauri/msix.json`:

   | Partner Center | `src-tauri/msix.json` |
   |---|---|
   | Package/Identity/Name | `identityName` |
   | Package/Identity/Publisher (starts with `CN=`) | `publisher` |
   | Package/Properties/PublisherDisplayName | `publisherDisplayName` |
   | The reserved app name you list under (exactly) | `displayName` |

## 2. Build the package

```
bun run msix
```

This builds the release exe and writes `src-tauri/target/release/msix/Bun Downloader_<version>.0_x64.msix`. The
version comes from `src-tauri/tauri.conf.json` (`0.1.0` becomes `0.1.0.0`). While `msix.json` still has placeholders,
the script warns that the package is for local testing only.

### Test it on this PC first (Developer Mode)

```powershell
Add-AppxPackage -Register "src-tauri\target\release\msix\layout\AppxManifest.xml"
```

Start "Bun Downloader: YT, Torrent, Image & Video Converter" from the Start menu, download something and convert something. In Settings › About, yt-dlp
shows "Updated with the app" instead of "Check for update". Remove it afterwards:

```powershell
Get-AppxPackage QubeBook.BunYTDownloaderandVideoConverter | Remove-AppxPackage
```

Optionally, run the Windows App
Certification Kit (`appcert.exe` in `C:\Program Files (x86)\Windows Kits\10\App Certification Kit`) on the `.msix`.

## 3. Fill in the submission

**Pricing and availability:** Free. Markets of your choice.

**Properties:** Category **Photo & video**. Privacy policy URL: publish `store/privacy-policy.md` (fill in the date
and your contact email first) at any HTTPS address, for example GitHub Pages or a public gist, and paste the link.
Win32 apps must always have one (policy 10.5.1). Support contact: your email or website.

**Age ratings:** answer the questionnaire honestly. The app downloads content from the internet, which usually raises
the rating.

**Packages:** upload the `.msix`.

**Store listing (English):** paste the text below. Screenshots: `store-screenshots/dark` or `store-screenshots/light`
(8 each, 1920 × 1080 PNG); upload one set, in file order, with the captions below. To remake them after UI changes,
run `bun run dev`, then `node scripts/screenshots.ts`. Store logo (1:1, 300 × 300): `store/store-logo-300.png`.

**Submission options › Notes for certification:**

> Bun Downloader is a desktop app. It bundles open-source command-line tools inside the package: yt-dlp (video
> downloads), gallery-dl (image downloads), FFmpeg (converting) and Node.js (used by yt-dlp); torrents are built in.
> They are updated only with app updates; no part of the app is downloaded or replaced after install. To test
> downloading, paste any public video link (for example a Creative Commons video) and click Fetch. To test torrents,
> paste the magnet link of a free film such as Blender's "Sintel" in the Torrents tab. To test converting, open the
> Convert tab and choose any video or audio file.

**Restricted capability `runFullTrust`:** when asked why, say it is a classic desktop app (Tauri/WebView2) that runs
its bundled yt-dlp and FFmpeg executables.

## Listing text

Paste each block as it is. The Store shows the first two or three lines of the description before "See more", and
the screenshot captions under each screenshot, so the key features come first in both.

**Product name:** Bun Downloader: YT, Torrent, Image & Video Converter

**Short title** (shown where the full name doesn't fit): Bun Downloader

**Short description:**

```text
Videos and music from 1000+ websites, whole image galleries, torrents, and a converter that cuts clips in seconds. One free app: no ads, no account.
```

**Description:**

```text
Everything you want to save, in one free app: videos and music from 1000+ websites, whole image galleries, torrents, and a converter that cuts clips in seconds. No ads, no account, no tracking.

🎬 VIDEOS AND MUSIC FROM 1000+ WEBSITES
• Paste a link, or just type a few words to search
• Best quality available, 1080p, 720p, or audio only (MP3, M4A, Opus, FLAC)
• Whole playlists and channels: pick the videos you want
• Paste many links at once
• Record live streams and save them as MP4

🖼️ IMAGES AND GALLERIES
• Save every picture from a page or a gallery in one click

🧲 TORRENTS BUILT IN
• Magnet links and .torrent files: pick only the files you want
• Watch a film while it downloads

⚡ FAST, SMART DOWNLOADS
• Several connections per file, with pause and resume
• Speed limit, download schedule, and sleep or shut down when done
• Checksum check and automatic unpacking of archives
• Works through a proxy

✂️ CONVERT AND CUT
• MP4 that plays on any device, MP3, M4A, WAV or FLAC
• Cut a part out of a video in seconds, without converting it
• Shrink videos to fit chat and email limits, and even out loudness
• Keeps every audio track, subtitle and album cover; nothing is re-encoded without need

🔒 PRIVATE BY DESIGN
Everything runs on your PC. No account, no ads, no tracking.

Bun Downloader is not affiliated with, endorsed by or sponsored by YouTube, Google or any website it supports. Download only content you have the right to save, and follow each website's terms.
```

**What's new in this version (1.0.0):**

```text
Bun Downloader 1.0 is here:
• Torrents: magnet links and .torrent files, pick files, watch while downloading
• Images: save whole galleries from picture sites
• Cut clips in seconds, without converting
• Record live streams as MP4
• Faster downloads, speed limit, schedule and proxy
• A brand-new look
```

**Product features** (one per line in Partner Center, most eye-catching first):

```text
Download videos and music from 1000+ websites
Save images and whole galleries in one click
Torrents built in: magnet links and .torrent files, watch while downloading
Convert to MP4, MP3, M4A, WAV or FLAC without losing quality
Cut clips in seconds, without converting
Record live streams and save them as MP4
Type to search, or paste one link or many at once
Whole playlists and channels: pick the videos you want
Best quality, 1080p, 720p, or audio only (MP3, M4A, Opus, FLAC)
Fast downloads over several connections, with pause and resume
Speed limit, download schedule, and sleep or shut down when done
Checksum check and automatic unpacking of archives
Proxy support (HTTP and SOCKS5)
Fit videos under a size limit for chat and email; even out loudness
Keeps every audio track, subtitles and album art
Optional sign-in from your browser for members-only videos
Light and dark themes
No account, no ads, no tracking: everything stays on your PC
```

**Screenshot captions** (one per screenshot, `01` to `08`):

```text
Videos and music from 1000+ websites, in the quality you pick
Whole image galleries in one click
Torrents built in: pick only the files you want
Convert to MP4, MP3, M4A, WAV or FLAC and keep the quality
Cut clips in seconds, without converting
Many downloads at once, live stream recording, fast file downloads
Download schedule, torrent sharing and more
Convert or cut: pick what you want to make
```

**Search terms** (7 at most, and no other product's name, per policy 10.1.3):
video downloader, image downloader, torrent downloader, mp3 converter, mp4 converter, playlist downloader, video cutter

## Updating later

Bump `version` in `src-tauri/tauri.conf.json` (and `src-tauri/Cargo.toml`), run `bun run binaries` if you want a newer
yt-dlp (delete `src-tauri/resources/bin/yt-dlp.exe` first so it downloads again), run `bun run msix`, and upload the
new package in a new submission. Store users get it automatically.
