# Publishing Bun YT Downloader and Video Converter on the Microsoft Store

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

1. **Name and icon.** "Bun YT Downloader and Video Converter" and an icon shaped like YouTube's red play button can read as a claim to be
   related to YouTube. Policies 10.1.1 (no name or images that suggest a relationship with another product) and 11.2
   (content must be yours or licensed) are the likeliest rejection reasons. If that happens: rename, make an icon
   without the play-button shape (`bun tauri icon path/to/icon.png` regenerates every size), rebuild and resubmit.
2. **Screenshots show youtube.com.** Reviewers judge screenshots too. Swapping in examples from other sites lowers the
   risk.
3. **Name reserved** on 2026-11-06: Store ID `9NZ6X15B3LHM`, identity already in `src-tauri/msix.json`. Submit within
   three months or the reservation lapses.

## 1. Reserve the name and get the package identity

1. Join the Microsoft developer program (individual or company): <https://storedeveloper.microsoft.com>.
2. Partner Center › Apps and games › **New product** › **MSIX or PWA app** (not "EXE or MSI app"). Reserve the name.
3. Open the product › Product management › **Product identity**. Copy three values into `src-tauri/msix.json`:

   | Partner Center | `src-tauri/msix.json` |
   |---|---|
   | Package/Identity/Name | `identityName` |
   | Package/Identity/Publisher (starts with `CN=`) | `publisher` |
   | Package/Properties/PublisherDisplayName | `publisherDisplayName` |

## 2. Build the package

```
bun run msix
```

This builds the release exe and writes `src-tauri/target/release/msix/Bun YT Downloader and Video Converter_<version>.0_x64.msix`. The
version comes from `src-tauri/tauri.conf.json` (`0.1.0` becomes `0.1.0.0`). While `msix.json` still has placeholders,
the script warns that the package is for local testing only.

### Test it on this PC first (Developer Mode)

```powershell
Add-AppxPackage -Register "src-tauri\target\release\msix\layout\AppxManifest.xml"
```

Start "Bun YT Downloader and Video Converter" from the Start menu, download something and convert something. In Settings › About, yt-dlp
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

**Store listing (English):** paste the text below. Screenshots: `store-screenshots/dark` and `store-screenshots/light`
(1920 × 1080 PNG; up to 10). Store logo (1:1, 300 × 300): `store/store-logo-300.png`.

**Submission options › Notes for certification:**

> Bun YT Downloader and Video Converter is a desktop app. It bundles open-source command-line tools inside the package: yt-dlp (downloading),
> FFmpeg (converting) and Node.js (used by yt-dlp). They are updated only with app updates; no part of the app is
> downloaded or replaced after install. To test downloading, paste any public video link (for example a Creative Commons video)
> and click Fetch. To test converting, open the Convert tab and choose any video or audio file.

**Restricted capability `runFullTrust`:** when asked why, say it is a classic desktop app (Tauri/WebView2) that runs
its bundled yt-dlp and FFmpeg executables.

## Listing text

**Product name:** Bun YT Downloader and Video Converter

**Short description:**
Download videos and music from 1000+ websites and convert your media files, with no quality loss where it can be
avoided.

**Description:**

> Save videos and music from more than 1000 websites to your PC, and convert the files you already have, in one
> simple app.
>
> Paste a link, or type a few words to search. Choose the quality you want, video or audio only, and the download
> starts with the best streams available. Whole playlists and channels download in one go, and videos you already
> saved in that format are skipped.
>
> Then convert anything on your PC: MP4 that plays on any device, MP3 or M4A audio, or lossless WAV and FLAC. Files
> already in a compatible format are kept exactly as they are, nothing is re-encoded without need, and every audio
> track, subtitle and album cover comes along. Trim clips, shrink videos to fit a size limit for chats and email, and
> even out loudness.
>
> Everything runs on your computer. No account, no ads, no tracking.
>
> Bun YT Downloader and Video Converter is not affiliated with, endorsed by or sponsored by YouTube, Google or any website it supports.
> Download only content you have the right to save, and follow each website's terms.

**What's new in this version:** First release.

**Product features** (one per line in Partner Center):

- Download video and audio from 1000+ websites
- Pick the quality: the best available, up to 1080p or 720p, or audio only (MP3, M4A or the original)
- Paste or drag a link, or type words to search
- Download whole playlists and channels; videos you already have are skipped
- Convert files on your PC to MP4, MP3, M4A, WAV or FLAC
- Keeps quality: compatible video and audio are copied, never re-encoded without need
- Keeps every audio track, subtitles and album art
- Trim clips, fit videos under a size limit, and even out loudness
- Optional sign-in cookies for videos that need you to be signed in
- Light and dark themes
- No account, no ads, no tracking: everything stays on your PC

**Search terms** (7 at most, and no other product's name, per policy 10.1.3):
video downloader, audio downloader, mp3 converter, mp4 converter, playlist downloader, media converter, flac converter

## Updating later

Bump `version` in `src-tauri/tauri.conf.json` (and `src-tauri/Cargo.toml`), run `bun run binaries` if you want a newer
yt-dlp (delete `src-tauri/resources/bin/yt-dlp.exe` first so it downloads again), run `bun run msix`, and upload the
new package in a new submission. Store users get it automatically.
