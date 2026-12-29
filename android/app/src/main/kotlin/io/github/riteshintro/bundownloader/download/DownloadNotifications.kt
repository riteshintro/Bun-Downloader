package io.github.riteshintro.bundownloader.download

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import io.github.riteshintro.bundownloader.MainActivity
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.DownloadStatus
import io.github.riteshintro.bundownloader.util.formatBytes
import io.github.riteshintro.bundownloader.util.formatDuration

class DownloadNotifications(private val context: Context) {
    /** On screen now: then the list itself says that a download finished. */
    @Volatile var appVisible = false

    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(PROGRESS, "Downloads in progress", NotificationManager.IMPORTANCE_LOW),
                NotificationChannel(FINISHED, "Finished downloads", NotificationManager.IMPORTANCE_DEFAULT),
            ),
        )
    }

    fun progress(active: List<Download>): Notification {
        val now = active.filter { it.status != DownloadStatus.QUEUED }
        val first = now.firstOrNull() ?: active.firstOrNull()
        val speed = now.sumOf { it.bytesPerSecond ?: 0.0 }
        val details = listOfNotNull(
            formatBytes(speed)?.let { "$it/s" },
            first?.takeIf { it.live }?.bytes?.let { "Recording · ${formatBytes(it)}" },
            first?.secondsLeft?.takeIf { active.size == 1 }?.let { "${formatDuration(it)} left" },
            "${active.size - 1} more".takeIf { active.size > 1 },
        )
        val percent = now.map { it.percent }.average().takeIf { !it.isNaN() } ?: 0.0
        return NotificationCompat.Builder(context, PROGRESS)
            .setSmallIcon(R.drawable.ic_download)
            .setColor(ORANGE)
            .setContentTitle(first?.title ?: "Starting…")
            .setContentText(details.joinToString(" · ").ifEmpty { "Starting…" })
            .setProgress(100, percent.toInt(), percent == 0.0) // a recording has no end to measure against
            .setContentIntent(openApp())
            .addAction(0, "Pause all", pauseAll())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    fun showProgress(active: List<Download>) {
        if (allowed()) manager.notify(PROGRESS_ID, progress(active))
    }

    fun finished(download: Download, inLibrary: Boolean) {
        if (appVisible || !allowed()) return
        val notification = NotificationCompat.Builder(context, FINISHED)
            .setSmallIcon(R.drawable.ic_check)
            .setColor(ORANGE)
            .setContentTitle(download.title)
            .setContentText(if (inLibrary) "Saved. Plays without the internet." else "Saved in Download/${MediaSaver.FOLDER}.")
            .setContentIntent(openApp())
            .setAutoCancel(true)
            .build()
        manager.notify(download.id, FINISHED_ID, notification)
    }

    private fun allowed() = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun openApp() = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE,
    )

    private fun pauseAll() = PendingIntent.getService(
        context, 0, Intent(context, DownloadService::class.java).setAction(DownloadService.PAUSE_ALL), PendingIntent.FLAG_IMMUTABLE,
    )

    companion object {
        const val PROGRESS_ID = 1
        private const val FINISHED_ID = 2
        private const val PROGRESS = "progress"
        private const val FINISHED = "finished"
        private const val ORANGE = 0xFFFF8A3D.toInt()
    }
}
