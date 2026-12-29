package io.github.riteshintro.bundownloader.download

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import io.github.riteshintro.bundownloader.container
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Keeps the app alive while something downloads, also with the screen off, and shows the progress. */
class DownloadService : Service() {
    private val scope = MainScope()
    private val awake by lazy {
        getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BunDownloader:downloads")
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        val type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        ServiceCompat.startForeground(this, DownloadNotifications.PROGRESS_ID, container.notifications.progress(active()), type)
        awake.acquire(LONGEST)
        scope.launch {
            container.downloadList.flow.collect {
                val now = active()
                if (now.isEmpty()) stopSelf() else container.notifications.showProgress(now)
                delay(1000) // Android drops notifications that change faster
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == PAUSE_ALL) container.downloads.pauseAll()
        return START_NOT_STICKY
    }

    // Android 15 and later let this kind of work run for six hours a day in the background.
    override fun onTimeout(startId: Int, fgsType: Int) {
        container.downloads.pauseAll()
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        scope.cancel()
        if (awake.isHeld) awake.release()
        super.onDestroy()
        if (active().isNotEmpty()) container.downloads.startWaiting() // one was added just as this ended
    }

    private fun active() = container.downloadList.value.filter { it.isActive }

    companion object {
        const val PAUSE_ALL = "pause-all"
        private const val LONGEST = 6 * 60 * 60_000L

        @Volatile private var running = false

        fun start(context: Context) {
            if (running) return
            try {
                ContextCompat.startForegroundService(context, Intent(context, DownloadService::class.java))
            } catch (e: IllegalStateException) {
                Log.w("BunDownloader", "Android refused background work; the download runs while the app is open", e)
            }
        }
    }
}
