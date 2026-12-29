package io.github.riteshintro.bundownloader.ui.library

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.Cover
import io.github.riteshintro.bundownloader.ui.components.EmptyNote
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.home.Details
import io.github.riteshintro.bundownloader.util.formatDuration
import java.io.File

@Composable
fun LibraryScreen(app: AppContainer, playing: String?, padding: PaddingValues, onPlay: (List<Track>, Track) -> Unit, onConvert: (Track) -> Unit) {
    val library by app.library.flow.collectAsStateWithLifecycle()
    var songs by rememberSaveable { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<Track?>(null) }
    var words by rememberSaveable { mutableStateOf("") }
    val shown = library.filter { it.audio == songs && it.matches(words) }
    val context = LocalContext.current

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp, padding.calculateTopPadding() + 16.dp, 16.dp, padding.calculateBottomPadding() + 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "title") {
            Text("Your offline library", style = MaterialTheme.typography.headlineSmall)
            Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                FilterChip(!songs, { songs = false }, { Text("Videos ${library.count { !it.audio }}") })
                FilterChip(songs, { songs = true }, { Text("Songs ${library.count { it.audio }}") })
            }
        }
        if (words.isNotEmpty() || library.count { it.audio == songs } > SEARCH_FROM) {
            item(key = "search") {
                OutlinedTextField(
                    words, { words = it }, Modifier.fillMaxWidth(),
                    placeholder = { Text("Search your library") }, singleLine = true, shape = RoundedCornerShape(12.dp),
                    leadingIcon = { Icon(painterResource(R.drawable.ic_search), null) },
                    trailingIcon = if (words.isEmpty()) null else { { IconAction(R.drawable.ic_x, "Clear", { words = "" }) } },
                )
            }
        }
        if (shown.isEmpty() && words.isNotEmpty()) {
            item(key = "empty") { EmptyNote("Nothing found", "No title or name here has these words.") }
        } else if (shown.isEmpty()) {
            item(key = "empty") {
                EmptyNote(if (songs) "No songs yet" else "No videos yet", "What you download plays here without the internet.")
            }
        } else {
            item(key = "play") { BunButton("Play all", { onPlay(shown, shown.first()) }, icon = R.drawable.ic_play) }
        }
        items(shown, key = { it.id }) { track ->
            Row(
                Modifier.fillMaxWidth().animateItem().clickable(onClickLabel = "Play") { onPlay(shown, track) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cover(track.cover?.let(::File), track.audio, if (track.audio) Modifier.width(56.dp).aspectRatio(1f) else Modifier.width(112.dp).aspectRatio(16f / 9))
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text(
                        track.title,
                        style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        color = if (track.id == playing) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurface,
                    )
                    Details(track.artist, formatDuration(track.duration))
                }
                Box {
                    var menu by remember { mutableStateOf(false) }
                    IconAction(R.drawable.ic_ellipsis_vertical, "More", { menu = true })
                    DropdownMenu(menu, { menu = false }) {
                        @Composable
                        fun entry(icon: Int, label: String, act: () -> Unit) =
                            DropdownMenuItem({ Text(label) }, onClick = { menu = false; act() }, leadingIcon = { Icon(painterResource(icon), null) })
                        entry(R.drawable.ic_list_start, "Play next") { app.player.queue(track, soon = true) }
                        entry(R.drawable.ic_list_end, "Add to the queue") { app.player.queue(track, soon = false) }
                        entry(R.drawable.ic_arrow_right_left, "Convert or cut") { onConvert(track) }
                        entry(R.drawable.ic_share_2, "Share the file") { share(context, track) }
                        entry(R.drawable.ic_trash_2, "Delete") { deleting = track }
                    }
                }
            }
        }
    }

    deleting?.let { track ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete this ${if (track.audio) "song" else "video"}?") },
            text = { Text("“${track.title}” is deleted from this phone.") },
            confirmButton = {
                TextButton({ app.player.forget(track.id); app.downloads.deleteTrack(track); deleting = null }) { Text("Delete", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton({ deleting = null }) { Text("Keep it") } },
        )
    }
}

private const val SEARCH_FROM = 8 // fewer are seen at a glance

private fun Track.matches(words: String) =
    words.split(' ').all { it.isEmpty() || title.contains(it, ignoreCase = true) || artist?.contains(it, ignoreCase = true) == true }

private fun share(context: Context, track: Track) {
    val send = Intent(Intent.ACTION_SEND)
        .setType(if (track.audio) "audio/*" else "video/*")
        .putExtra(Intent.EXTRA_STREAM, Uri.parse(track.uri))
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, null))
}
