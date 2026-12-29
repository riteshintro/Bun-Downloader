package io.github.riteshintro.bundownloader.ui.player

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.player.PlayerConnection
import io.github.riteshintro.bundownloader.ui.components.Cover
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.components.sticker
import io.github.riteshintro.bundownloader.ui.home.Details
import java.io.File

/** What plays, above the tabs. Tap it for the whole player. */
@Composable
fun MiniPlayer(track: Track, state: PlayerConnection.State, onOpen: () -> Unit, onStop: () -> Unit) = Row(
    Modifier
        .fillMaxWidth()
        .padding(horizontal = 12.dp, vertical = 6.dp)
        .sticker(MaterialTheme.colorScheme.surfaceContainerHigh)
        .clickable(onClickLabel = "Open the player", onClick = onOpen)
        .padding(6.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Cover(track.cover?.let(::File), track.audio, Modifier.size(44.dp))
    Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
        Text(track.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Details(track.artist)
    }
    PlayPause(state)
    IconAction(R.drawable.ic_x, "Stop", onStop)
}

@Composable
fun PlayPause(state: PlayerConnection.State, modifier: Modifier = Modifier) {
    val player = state.player ?: return
    if (state.playing) IconAction(R.drawable.ic_pause, "Pause", player::pause, modifier)
    else IconAction(R.drawable.ic_play, "Play", player::play, modifier)
}
