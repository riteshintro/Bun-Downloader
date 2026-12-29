package io.github.riteshintro.bundownloader.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.DownloadStatus
import io.github.riteshintro.bundownloader.download.DownloadManager
import io.github.riteshintro.bundownloader.ui.components.Cover
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.theme.LocalBunColors
import io.github.riteshintro.bundownloader.util.formatBytes
import io.github.riteshintro.bundownloader.util.formatDuration

/** One line of the lists on the Download and Convert tabs. [onPlay]: null when it made nothing to play. */
@Composable
fun DownloadRow(d: Download, downloads: DownloadManager, onPlay: (() -> Unit)?, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().then(if (onPlay != null) Modifier.clickable(onClickLabel = "Play", onClick = onPlay) else Modifier),
    verticalAlignment = Alignment.CenterVertically,
) {
    val recording = d.live && d.status == DownloadStatus.DOWNLOADING
    Cover(d.thumbnail, d.audio, Modifier.width(96.dp).aspectRatio(16f / 9))
    Column(Modifier.weight(1f).padding(start = 12.dp)) {
        Text(d.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (d.status == DownloadStatus.DOWNLOADING || d.status == DownloadStatus.SAVING || d.status == DownloadStatus.PAUSED) {
            val bar = Modifier.fillMaxWidth().padding(vertical = 6.dp)
            val track = MaterialTheme.colorScheme.surfaceContainerHighest
            if (recording) LinearProgressIndicator(bar, color = MaterialTheme.colorScheme.error, trackColor = track)
            else LinearProgressIndicator(progress = { d.percent / 100 }, modifier = bar, trackColor = track)
        }
        Text(
            describe(d),
            style = MaterialTheme.typography.bodySmall,
            color = when (d.status) {
                DownloadStatus.FAILED -> MaterialTheme.colorScheme.error
                DownloadStatus.DONE -> LocalBunColors.current.success
                else -> MaterialTheme.colorScheme.onSurfaceVariant
            },
        )
    }
    when (d.status) {
        DownloadStatus.DONE -> if (onPlay != null) IconAction(R.drawable.ic_play, "Play", onPlay)
        DownloadStatus.PAUSED -> IconAction(R.drawable.ic_play, "Go on", { downloads.resume(d.id) })
        DownloadStatus.FAILED -> IconAction(R.drawable.ic_rotate_ccw, "Try again", { downloads.resume(d.id) })
        DownloadStatus.DOWNLOADING, DownloadStatus.QUEUED -> when {
            recording -> IconAction(R.drawable.ic_square, "Stop and save", { downloads.pause(d.id) }, tint = MaterialTheme.colorScheme.error)
            d.convert == null -> IconAction(R.drawable.ic_pause, "Pause", { downloads.pause(d.id) })
        }
        DownloadStatus.SAVING -> Unit
    }
    IconAction(R.drawable.ic_x, if (d.status == DownloadStatus.DONE) "Take off the list" else "Cancel", { downloads.remove(d.id) })
}

private fun describe(d: Download): String = when (d.status) {
    DownloadStatus.QUEUED -> "Waiting"
    DownloadStatus.SAVING -> "Saving…"
    DownloadStatus.PAUSED -> "Paused at ${d.percent.toInt()}%"
    DownloadStatus.DONE -> "Saved · ${d.savedDetails}"
    DownloadStatus.FAILED -> d.error ?: "It didn't work"
    DownloadStatus.DOWNLOADING -> {
        val left = formatDuration(d.secondsLeft)?.let { "$it left" }
        val speed = formatBytes(d.bytesPerSecond)?.let { "$it/s" }
        when {
            d.live && d.liveSince == 0L -> "Starting the recording…"
            d.live -> listOfNotNull("Recording", formatDuration((System.currentTimeMillis() - d.liveSince) / 1000.0), formatBytes(d.bytes)).joinToString(" · ")
            d.torrent != null -> listOfNotNull("${d.percent.toInt()}%", speed, left, d.peers?.let { "$it peers" } ?: "Checking files…").joinToString(" · ")
            d.percent == 0f -> "Starting…"
            d.convert != null -> listOfNotNull("${d.percent.toInt()}%", left).joinToString(" · ")
            d.bytesPerSecond == null && d.percent >= 90 -> "Putting it together…"
            else -> listOfNotNull("${d.percent.toInt()}%", speed, left).joinToString(" · ")
        }
    }
}
