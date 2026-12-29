package io.github.riteshintro.bundownloader

import android.content.Context
import android.util.Log
import io.github.riteshintro.bundownloader.convert.Converter
import io.github.riteshintro.bundownloader.data.JsonStore
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.Settings
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.download.DownloadManager
import io.github.riteshintro.bundownloader.download.DownloadNotifications
import io.github.riteshintro.bundownloader.download.MediaSaver
import io.github.riteshintro.bundownloader.download.VideoWorker
import io.github.riteshintro.bundownloader.engine.Ffmpeg
import io.github.riteshintro.bundownloader.engine.YtDlpEngine
import io.github.riteshintro.bundownloader.player.PlayerConnection
import io.github.riteshintro.bundownloader.torrent.TorrentEngine
import io.github.riteshintro.bundownloader.update.AppUpdater
import io.github.riteshintro.bundownloader.web.WebCookies
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import java.io.File

/** The app's parts, made once and shared by its screens and services. */
class AppContainer(context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val settings = JsonStore(File(context.filesDir, "settings.json"), Settings.serializer(), Settings(), scope)
    val downloadList = JsonStore(File(context.filesDir, "downloads.json"), ListSerializer(Download.serializer()), emptyList(), scope)
    val library = JsonStore(File(context.filesDir, "library.json"), ListSerializer(Track.serializer()), emptyList(), scope)

    val engine = YtDlpEngine(context, cookies = { if (settings.value.useSignIn) WebCookies.forYtDlp() else null })
    val torrents = TorrentEngine(context)
    val notifications = DownloadNotifications(context)
    val player = PlayerConnection(context)
    val updater = AppUpdater(context)
    private val ffmpeg = Ffmpeg(engine)
    val downloads = DownloadManager(
        context, VideoWorker(engine, ffmpeg, settings), torrents, Converter(context, ffmpeg), MediaSaver(context),
        notifications, downloadList, library, settings, scope,
    )

    /** Once per start of the app, with its screen open: go on with downloads, unpack the engine, look for newer versions. */
    val start by lazy {
        downloads.startWaiting()
        scope.launch {
            quietly("The engine isn't ready") { engine.prepare() }
            if (System.currentTimeMillis() - settings.value.engineCheckedAt < CHECK_EVERY) return@launch
            quietly("yt-dlp wasn't updated") { updateEngine() }
        }
        // A test copy has another key than the published app, so it could never take its updates.
        if (!BuildConfig.DEBUG) scope.launch { quietly("No news about the app") { updater.check() } }
    }

    /** The new version's name, or null when the newest one is here already. */
    suspend fun updateEngine(): String? = engine.update().also {
        settings.update { it.copy(engineCheckedAt = System.currentTimeMillis()) }
    }

    // A lookup shows the reason, when it matters.
    private suspend fun quietly(what: String, work: suspend () -> Unit) {
        try {
            work()
        } catch (e: Exception) {
            Log.w("BunDownloader", what, e)
        }
    }

    private companion object {
        const val CHECK_EVERY = 12 * 60 * 60_000L
    }
}
