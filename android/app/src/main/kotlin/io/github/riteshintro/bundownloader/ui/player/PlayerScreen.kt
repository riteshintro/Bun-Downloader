package io.github.riteshintro.bundownloader.ui.player

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.player.PlayerConnection
import io.github.riteshintro.bundownloader.ui.components.Cover
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.home.Details
import io.github.riteshintro.bundownloader.util.formatDuration
import kotlinx.coroutines.delay
import java.io.File

/** The full audio player. */
@Composable
fun PlayerScreen(track: Track, state: PlayerConnection.State, library: List<Track>, connection: PlayerConnection, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val player = state.player ?: return
    Column(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding().padding(horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconAction(R.drawable.ic_chevron_down, "Close the player", onClose)
            Text("Now playing", Modifier.weight(1f).padding(end = 48.dp), style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        }
        Column(Modifier.weight(1f).widthIn(max = 520.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Cover(track.cover?.let(::File), true, Modifier.weight(1f, fill = false).aspectRatio(1f), 18.dp)
            Column(Modifier.fillMaxWidth()) {
                Text(track.title, style = MaterialTheme.typography.titleLarge, maxLines = 3, overflow = TextOverflow.Ellipsis)
                track.artist?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
            SeekBar(player, track)
            Controls(player, state)
            More(player, state, library, connection)
        }
    }
}

@Composable
private fun SeekBar(player: Player, track: Track) {
    val position by produceState(player.currentPosition, player, track.id) {
        while (true) {
            value = player.currentPosition
            delay(500)
        }
    }
    val length = player.duration.takeIf { it > 0 } ?: ((track.duration ?: 0.0) * 1000).toLong()
    var dragged by remember(track.id) { mutableStateOf<Float?>(null) }
    Column(Modifier.fillMaxWidth()) {
        Slider(
            value = dragged ?: if (length > 0) (position.toFloat() / length).coerceIn(0f, 1f) else 0f,
            onValueChange = { dragged = it },
            onValueChangeFinished = {
                dragged?.let { player.seekTo((it * length).toLong()) }
                dragged = null
            },
        )
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            val style = MaterialTheme.typography.bodySmall
            Text(formatDuration(position / 1000.0) ?: "0:00", style = style)
            Text(formatDuration(length / 1000.0) ?: "", style = style)
        }
    }
}

@Composable
private fun Controls(player: Player, state: PlayerConnection.State) {
    val on = MaterialTheme.colorScheme.secondary
    val off = MaterialTheme.colorScheme.onSurface
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly, Alignment.CenterVertically) {
        IconAction(
            R.drawable.ic_shuffle, if (state.shuffle) "Shuffle is on" else "Shuffle is off",
            { player.shuffleModeEnabled = !state.shuffle }, tint = if (state.shuffle) on else off,
        )
        IconAction(R.drawable.ic_skip_back, "Previous", player::seekToPrevious)
        Box(Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.primary)) {
            PlayPause(state, Modifier.size(64.dp))
        }
        IconAction(R.drawable.ic_skip_forward, "Next", player::seekToNext)
        val (icon, label) = when (state.repeat) {
            Player.REPEAT_MODE_ONE -> R.drawable.ic_repeat_1 to "Repeats this one"
            Player.REPEAT_MODE_ALL -> R.drawable.ic_repeat to "Repeats all"
            else -> R.drawable.ic_repeat to "Repeat is off"
        }
        IconAction(
            icon, label,
            {
                player.repeatMode = when (state.repeat) {
                    Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
                    Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
                    else -> Player.REPEAT_MODE_OFF
                }
            },
            tint = if (state.repeat == Player.REPEAT_MODE_OFF) off else on,
        )
    }
}

@Composable
private fun More(player: Player, state: PlayerConnection.State, library: List<Track>, connection: PlayerConnection) {
    var speeds by remember { mutableStateOf(false) }
    var list by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
        Box {
            TextButton({ speeds = true }) { Text("Speed ${speedLabel(state.speed)}") }
            DropdownMenu(speeds, { speeds = false }) {
                playbackSpeeds.forEach { DropdownMenuItem({ Text(speedLabel(it)) }, onClick = { player.setPlaybackSpeed(it); speeds = false }) }
            }
        }
        if (state.upNext.isNotEmpty()) TextButton({ list = true }) { Text("Up next: ${state.upNext.size}") }
    }
    if (list) PlayerQueue(state, library, connection) { list = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlayerQueue(state: PlayerConnection.State, library: List<Track>, connection: PlayerConnection, onClose: () -> Unit) {
    val byId = remember(library) { library.associateBy { it.id } }
    val next = state.upNext.mapNotNull { entry -> byId[entry.trackId]?.let { entry to it } }
    ModalBottomSheet(onClose) {
            LazyColumn(contentPadding = PaddingValues(16.dp)) {
                item { Text("Up next", Modifier.padding(bottom = 10.dp), style = MaterialTheme.typography.titleLarge) }
                if (next.isEmpty()) item { Text("No more items in the queue.", Modifier.padding(bottom = 16.dp)) }
                items(next, key = { (n) -> n.index }) { (n, track) ->
                    Row(
                        Modifier.fillMaxWidth().clickable(onClickLabel = "Play") { connection.jump(n); onClose() }.padding(vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Cover(track.cover?.let(::File), track.audio, Modifier.size(44.dp))
                        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Text(track.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Details(track.artist, formatDuration(track.duration))
                        }
                        IconAction(R.drawable.ic_x, "Take out", { connection.drop(n) })
                    }
                }
            }
    }
}

internal val playbackSpeeds = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
internal fun speedLabel(speed: Float) = "${speed.toString().removeSuffix(".0")}×"
