# Bun Downloader for Android

A Kotlin app of its own, next to the Windows app in this repository. Paste or share a link, pick a quality, and the
video or song is saved on the phone and plays without the internet.

**Android 0.1.0 preview**, for Android 10 and later.

- [Download the ARM64 APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-arm64-v8a.apk) for most phones
- [32-bit ARM APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-armeabi-v7a.apk)
- [x86-64 APK](https://github.com/riteshintro/Bun-Downloader/releases/download/android/Bun-Downloader-x86_64.apk)

Open the downloaded APK on your phone and follow Android's installer prompts. The downloader and player tools are
bundled and unpack locally on first launch. See the [Android release notes](https://github.com/riteshintro/Bun-Downloader/releases/tag/android).

- **Download:** videos, songs, playlists, searches, live recordings, magnet links and torrent files
- **YouTube and Music:** the real sites with your Google sign-in, an ad blocker and a download button
- **Library:** an offline player with fullscreen, picture-in-picture, embedded subtitles, audio tracks, resume, queue, shuffle and repeat
- **Convert:** MP4, MP3, M4A, WAV, FLAC, cutting, and fitting a video into a size

Only in the Windows app: photo galleries, plain file downloads, watching a torrent while it downloads, sharing a torrent
after it's done, schedules, proxies and speed limits.

## Folder structure

```
android/
├── gradle/libs.versions.toml      every version in one place, also yt-dlp's
├── tools/
│   ├── icons.ts                   makes the icons from Lucide, the set the Windows app uses
│   └── release.ts                 names the APKs for GitHub and writes android.json for the app's updates
└── app/
    ├── build.gradle.kts           the app's build; fetches yt-dlp and checks its SHA-256
    └── src/
        ├── main/
        │   ├── AndroidManifest.xml
        │   ├── res/               icons, fonts, colours
        │   ├── assets/            the YouTube tabs' ad blocker
        │   └── kotlin/io/github/riteshintro/bundownloader/
        │       ├── MainActivity.kt        the one window; takes links shared by other apps
        │       ├── AppContainer.kt        makes the parts below and connects them
        │       ├── data/                  settings, downloads and library, each kept in a JSON file
        │       │   └── model/             what they are made of
        │       ├── engine/                yt-dlp and FFmpeg: unpack, run, stop, read their output, update
        │       ├── download/              the queue, the background service, notifications, saving to the phone
        │       ├── torrent/               torrents and magnet links, with libtorrent
        │       ├── convert/               FFmpeg's options for each kind of conversion
        │       ├── web/                   the YouTube tabs: which addresses open there, sign-in, ad blocker
        │       ├── player/                playback in the background, lock screen and headset buttons
        │       ├── update/                new versions of the app itself
        │       ├── ui/                    the screens (Jetpack Compose)
        │       │   ├── theme/             colours and fonts
        │       │   ├── components/        buttons, cards, covers, inputs
        │       │   ├── home/  web/  library/  player/  convert/  settings/
        │       │   └── BunApp.kt          the tabs and the small player around them
        │       └── util/                  links, sizes and times
        ├── test/                          quick tests, run on the PC
        └── androidTest/                   real downloads, run on a phone
```

One rule keeps it simple: `ui` uses the other folders, those use `data` and `util`, and nothing points back to `ui`.

## Build

Needs JDK 21 and the Android SDK (`JAVA_HOME` and `ANDROID_HOME`). In this folder:

```
gradlew :app:testDebugUnitTest        quick tests
gradlew :app:assembleDebug            the APKs, in app/build/outputs/apk/debug
gradlew :app:connectedDebugAndroidTest    real downloads on a connected phone
```

There is one APK for each kind of processor. Nearly every phone since 2017 takes `arm64-v8a`.
The test version is called `io.github.riteshintro.bundownloader.debug`, so it can sit next to a released one.

## How it works

- **yt-dlp** is the same program the Windows app uses. The build packs the version named in `libs.versions.toml`; the
  app then updates it by itself from yt-dlp's GitHub releases, checked by SHA-256. A new version gets a folder of its
  own, so a running download is never disturbed.
- **Python, FFmpeg and QuickJS** come packed for Android from
  [youtubedl-android](https://github.com/yausername/youtubedl-android). Only `engine/EngineTools.kt` touches that library.
- **QuickJS instead of Node.js:** yt-dlp needs a JavaScript engine for YouTube. The Windows app brings Node.js. On the
  phone it is QuickJS, which yt-dlp supports as well and which is about 1 MB.
- **Files** go to `Movies/Bun Downloader` and `Music/Bun Downloader`, where the gallery and other players see them.
  Torrents go to `Download/Bun Downloader`.
- **YouTube tabs** are Android's own web view. The page can't call the app; the app only reads the address and asks the
  player which video it plays. Links to other websites open in the browser. Downloads use the sign-in only when that is
  turned on in Settings; it then goes to yt-dlp as a file that is deleted right after.
- **Torrents** come from [libtorrent4j](https://github.com/aldenml/libtorrent4j). It runs only while a torrent is looked
  up or downloads.
- **Live recordings** are kept as they arrive, so one that is cut off is still saved up to that moment.

## License and releases

- **License:** Bun Downloader for Android is distributed under the [GNU GPL version 3](LICENSE). See the
  [third-party notices](THIRD-PARTY-NOTICES.md) for bundled components and corresponding source. The Windows app is
  [MIT-licensed](../LICENSE).
- **Signing key:** Android accepts an update only when it is signed with the same key as the installed app. Its place and
  passwords go into `android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), which Git
  ignores.
- **Where it goes:** the app looks for updates in a GitHub pre-release with the tag `android`. It has to stay a
  pre-release: "latest" belongs to the Windows app, whose updater reads it. For each version, raise `versionCode`, run
  `gradlew :app:assembleRelease` and `bun android/tools/release.ts`, and replace the files there.
- **16 KB pages:** not checked yet on phones that use them (some new ones with Android 15 and later).
