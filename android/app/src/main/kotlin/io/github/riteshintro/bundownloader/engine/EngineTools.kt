package io.github.riteshintro.bundownloader.engine

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File

/** Where the programs are that yt-dlp needs. */
data class EngineTools(
    val python: String,
    val quickJs: String, // solves YouTube's scripts for yt-dlp; Node.js does it on the desktop
    val ffmpegDir: String,
    val cacheDir: String,
    val environment: Map<String, String>,
) {
    companion object {
        /**
         * Unpacks Python and FFmpeg on the first start after an install or update, which takes some seconds.
         * This is the only place that touches the youtubedl-android library: it carries the programs, nothing more.
         */
        fun install(context: Context): EngineTools {
            YoutubeDL.init(context)
            FFmpeg.init(context)
            val programs = context.applicationInfo.nativeLibraryDir
            val packages = File(context.noBackupFilesDir, "youtubedl-android/packages")
            val python = File(packages, "python/usr").path
            val cache = File(context.cacheDir, "yt-dlp").apply { mkdirs() }

            // yt-dlp looks for "ffmpeg" and "ffprobe"; Android installs programs only as lib….so.
            // The folder behind the links changes with every update of the app, so they are made new each time.
            val ffmpegDir = File(context.noBackupFilesDir, "engine/bin").apply { mkdirs() }
            for (name in listOf("ffmpeg", "ffprobe")) link("$programs/lib$name.so", File(ffmpegDir, name))

            return EngineTools(
                python = "$programs/libpython.so",
                quickJs = "$programs/libqjs.so",
                ffmpegDir = ffmpegDir.path,
                cacheDir = cache.path,
                environment = mapOf(
                    "LD_LIBRARY_PATH" to "$python/lib:${File(packages, "ffmpeg/usr/lib")}:$programs",
                    "PYTHONHOME" to python,
                    "PYTHONUTF8" to "1",
                    "SSL_CERT_FILE" to "$python/etc/tls/cert.pem",
                    "HOME" to cache.path,
                    "TMPDIR" to context.cacheDir.path,
                ),
            )
        }

        private fun link(target: String, at: File) {
            try {
                Os.remove(at.path)
            } catch (_: ErrnoException) {
                // not there yet
            }
            Os.symlink(target, at.path)
        }
    }
}
