package io.github.riteshintro.bundownloader.ui.home

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.torrent.TorrentEngine
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel.Found
import io.github.riteshintro.bundownloader.util.formatBytes

@Composable
fun TorrentCard(torrent: Found.Torrent, onAll: (Boolean) -> Unit, onDownload: () -> Unit, onClose: () -> Unit) = BunCard {
    val files = torrent.listing.files
    val size = files.filter { it.index in torrent.picked }.sumOf { it.size }
    Row {
        Column(Modifier.weight(1f)) {
            Text(torrent.listing.name, style = MaterialTheme.typography.titleMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Details("Torrent", if (files.size == 1) "1 file" else "${torrent.picked.size} of ${files.size} files", formatBytes(size))
        }
        IconAction(R.drawable.ic_x, "Close", onClose)
    }
    Text(
        "While a torrent downloads, the others in it see your internet address and get parts of it from you. It stops when it's done.",
        Modifier.padding(vertical = 10.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (torrent.picked.isNotEmpty()) BunButton("Download", onDownload, Modifier.fillMaxWidth(), R.drawable.ic_download)
    if (files.size > 1) {
        val all = torrent.picked.size == files.size
        TextButton({ onAll(!all) }) { Text(if (all) "Choose none" else "Choose all") }
    }
}

@Composable
fun TorrentFileRow(file: TorrentEngine.ListedFile, picked: Boolean, onPick: (Boolean) -> Unit) =
    Row(
        Modifier.fillMaxWidth().toggleable(picked, role = Role.Checkbox, onValueChange = onPick).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(picked, onCheckedChange = null, Modifier.padding(horizontal = 8.dp))
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Text(file.path.substringAfterLast('/'), style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Details(formatBytes(file.size) ?: "empty")
        }
    }
