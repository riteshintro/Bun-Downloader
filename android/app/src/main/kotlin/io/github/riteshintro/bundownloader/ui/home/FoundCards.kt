package io.github.riteshintro.bundownloader.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.engine.VideoInfo
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.Choice
import io.github.riteshintro.bundownloader.ui.components.Cover
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel.Found
import io.github.riteshintro.bundownloader.util.Links
import io.github.riteshintro.bundownloader.util.formatBytes
import io.github.riteshintro.bundownloader.util.formatDuration

@Composable
fun LookingCard(target: String, onCancel: () -> Unit) = BunCard {
    Row(verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 3.dp)
        Text(
            when {
                Links.isSearch(target) -> "Searching YouTube…"
                target.startsWith("content:") -> "Opening the file…"
                target.startsWith("magnet:") -> "Asking others for the file list. This can take a minute…"
                else -> "Looking at ${Links.site(target) ?: "it"}…"
            },
            Modifier.weight(1f).padding(start = 14.dp), style = MaterialTheme.typography.bodyLarge,
        )
        IconAction(R.drawable.ic_x, "Cancel", onCancel)
    }
}

@Composable
fun FailedCard(message: String, onRetry: () -> Unit, onClose: () -> Unit) = BunCard {
    Row {
        Icon(painterResource(R.drawable.ic_triangle_alert), null, Modifier.padding(top = 12.dp).size(22.dp), tint = MaterialTheme.colorScheme.error)
        Text(message, Modifier.weight(1f).padding(start = 12.dp, top = 12.dp), style = MaterialTheme.typography.bodyMedium)
        IconAction(R.drawable.ic_x, "Close", onClose)
    }
    Spacer(Modifier.height(12.dp))
    BunButton("Try again", onRetry, icon = R.drawable.ic_rotate_ccw, quiet = true)
}

@Composable
fun VideoCard(video: Found.Video, preferred: Quality, onDownload: (Quality) -> Unit, onClose: () -> Unit) = BunCard {
    val info = video.info
    val live = info.isLive == true
    val offered = remember(info) { info.qualities().filter { !live || !it.audio }.ifEmpty { listOf(Quality.BEST) } }
    var quality by remember(info) { mutableStateOf(closest(preferred, offered)) }
    Cover(info.thumbnail, quality.audio, Modifier.fillMaxWidth().aspectRatio(16f / 9), 12.dp)
    Row(Modifier.padding(top = 10.dp)) {
        Column(Modifier.weight(1f)) {
            Text(info.title ?: video.url, style = MaterialTheme.typography.titleMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Details(info.by, formatDuration(info.duration), Links.site(video.url))
        }
        IconAction(R.drawable.ic_x, "Close", onClose)
    }
    QualityPicker(offered, quality, { quality = it })
    val size = remember(info, quality) { formatBytes(info.estimate(quality)) }
    Text(
        if (live) "Live now. It records from this moment until you stop it or the stream ends."
        else listOfNotNull(quality.note, size?.let { "about $it" }).joinToString(" · "),
        Modifier.padding(bottom = 12.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    BunButton(if (live) "Record" else "Download", { onDownload(quality) }, Modifier.fillMaxWidth(), R.drawable.ic_download)
}

@Composable
fun ListingCard(listing: Found.Listing, preferred: Quality, onDownloadAll: (Quality) -> Unit, onClose: () -> Unit) = BunCard {
    var quality by remember(listing) { mutableStateOf(preferred) }
    val count = listing.entries.size
    Row {
        Column(Modifier.weight(1f)) {
            Text(if (listing.search) "Found on YouTube" else listing.title, style = MaterialTheme.typography.titleLarge)
            Details(if (count == 1) "1 video" else "$count videos", "tap one to choose its quality")
        }
        IconAction(R.drawable.ic_x, "Close", onClose)
    }
    if (!listing.search) {
        QualityPicker(Quality.entries, quality, { quality = it })
        BunButton("Download all $count", { onDownloadAll(quality) }, Modifier.fillMaxWidth(), R.drawable.ic_download)
    }
}

@Composable
fun EntryRow(entry: VideoInfo.Entry, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick), verticalAlignment = Alignment.CenterVertically) {
        Cover(entry.picture, false, Modifier.width(128.dp).aspectRatio(16f / 9))
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(entry.title ?: entry.url.orEmpty(), style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Details(entry.by, formatDuration(entry.duration))
        }
    }

@Composable
fun Details(vararg parts: String?) = Text(
    parts.filterNotNull().joinToString(" · "),
    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
)

@Composable
fun QualityPicker(offered: List<Quality>, picked: Quality, onPick: (Quality) -> Unit) = Choice(
    offered, picked, Quality::label, onPick,
    icon = { q -> if (!q.audio) null else { { Icon(painterResource(R.drawable.ic_music), "Sound only", Modifier.size(16.dp)) } } },
)

/** The usual choice, or the next lower one this video has. */
private fun closest(preferred: Quality, offered: List<Quality>): Quality =
    offered.firstOrNull { it == preferred }
        ?: offered.firstOrNull { !it.audio && !preferred.audio }
        ?: offered.first()
