# Android license and source

Bun Downloader for Android is licensed under the [GNU General Public License, version 3](LICENSE).
The source for the APK, including the Gradle wrapper and build configuration, is the `android/` directory at the
commit linked in the notes of the [Android release](https://github.com/riteshintro/Bun-Downloader/releases/tag/android).
The [build instructions](README.md#build) list the required tools. A local build can use its own signing key.

| Component | Source and notices |
| --- | --- |
| youtubedl-android 0.18.1 | [Source and GPL-3.0 license](https://github.com/yausername/youtubedl-android/tree/0.18.1). The Maven library and FFmpeg artifacts are built from this project. |
| Python and FFmpeg runtime packages | The pinned youtubedl-android release ships these binaries. Its [Python packaging instructions](https://github.com/yausername/youtubedl-android/blob/0.18.1/BUILD_PYTHON.md) and [FFmpeg packaging instructions](https://github.com/yausername/youtubedl-android/blob/0.18.1/BUILD_FFMPEG.md) point to the [Termux package build recipes](https://github.com/termux/termux-packages). See also [CPython](https://github.com/python/cpython), [FFmpeg](https://github.com/FFmpeg/FFmpeg), [x264](https://code.videolan.org/videolan/x264), [Mutagen](https://github.com/quodlibet/mutagen), and [QuickJS](https://bellard.org/quickjs/). |
| yt-dlp 2026.12.12 | [Pinned source, license, and third-party notices](https://github.com/yt-dlp/yt-dlp/tree/2026.12.12). |
| libtorrent4j 2.1.0-39 | [Pinned wrapper source and build scripts](https://github.com/aldenml/libtorrent4j/tree/v2.1.0-39) and [libtorrent source](https://github.com/arvidn/libtorrent). |
| Jetpack, including Compose and Media3 | [AndroidX source and Apache-2.0 license](https://github.com/androidx/androidx) and [Media3 source](https://github.com/androidx/media). |
| Kotlin, Coil, OkHttp, and Okio | [Kotlin](https://github.com/JetBrains/kotlin), [Coroutines](https://github.com/Kotlin/kotlinx.coroutines), [Serialization](https://github.com/Kotlin/kotlinx.serialization), [Coil](https://github.com/coil-kt/coil), [OkHttp](https://github.com/square/okhttp), and [Okio](https://github.com/square/okio). Versions are recorded in the [Gradle catalog](gradle/libs.versions.toml) and its dependency metadata. |
| Fredoka and Geist | [Fredoka font license](app/src/main/assets/licenses/Fredoka-OFL.txt) and [Geist font license](app/src/main/assets/licenses/Geist-OFL.txt), both SIL OFL 1.1. |
| Lucide icons | [Lucide source and ISC license](https://github.com/lucide-icons/lucide). |

The native runtime packages contain [FFmpeg 7.1.1](https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz),
[CPython 3.12.11](https://www.python.org/downloads/release/python-31211/),
[QuickJS 2025-04-26](https://bellard.org/quickjs/quickjs-2025-04-26.tar.xz), and
[Mutagen 1.47.0](https://github.com/quodlibet/mutagen/tree/release-1.47.0).
The FFmpeg runtime uses Termux's shared build with GPL, version 3, and x264 enabled. The bundled
`ffmpeg -buildconf` command prints the configure flags. Its [Termux build recipe and patches](https://github.com/termux/termux-packages/tree/master/packages/ffmpeg)
and the [dependencies listed in that recipe](https://github.com/termux/termux-packages/blob/master/packages/ffmpeg/build.sh)
are published alongside the other Termux package sources.
