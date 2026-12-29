package io.github.riteshintro.bundownloader.ui.player

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.player.PlayerConnection
import java.util.Locale

internal enum class VideoPanel(val title: String) {
    PLAYBACK("Playback settings"),
    SPEED("Playback speed"),
    DISPLAY("Video size"),
    TRACKS("Audio and subtitles"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun VideoOptions(
    panel: VideoPanel,
    player: Player,
    state: PlayerConnection.State,
    fit: VideoFit,
    onFit: (VideoFit) -> Unit,
    onLock: () -> Unit,
    onClose: () -> Unit,
) {
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(
            modifier = Modifier.windowInsetsPadding(WindowInsets.systemGestures.only(WindowInsetsSides.Bottom)),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 40.dp),
        ) {
            item {
                Text(panel.title, Modifier.padding(bottom = 12.dp), style = MaterialTheme.typography.titleLarge)
            }
            when (panel) {
                VideoPanel.SPEED -> item {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        playbackSpeeds.forEach { speed ->
                            FilterChip(state.speed == speed, {
                                player.setPlaybackSpeed(speed)
                                onClose()
                            }, { Text(speedLabel(speed)) })
                        }
                    }
                }
                VideoPanel.DISPLAY -> item {
                    ChoiceRow("Fit", "Show the entire picture", fit == VideoFit.FIT) { onFit(VideoFit.FIT) }
                    ChoiceRow("Fill", "Zoom to fill the screen", fit == VideoFit.FILL) { onFit(VideoFit.FILL) }
                    ChoiceRow("Stretch", "Fill the screen by stretching the picture", fit == VideoFit.STRETCH) { onFit(VideoFit.STRETCH) }
                }
                VideoPanel.PLAYBACK -> item {
                    ChoiceRow("Shuffle", if (state.shuffle) "On" else "Off", state.shuffle) {
                        player.shuffleModeEnabled = !state.shuffle
                    }
                    Text("Repeat", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleSmall)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(Player.REPEAT_MODE_OFF to "Off", Player.REPEAT_MODE_ONE to "One", Player.REPEAT_MODE_ALL to "All").forEach { (mode, name) ->
                            FilterChip(state.repeat == mode, { player.repeatMode = mode }, { Text(name) })
                        }
                    }
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onLock).heightIn(min = 56.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(painterResource(R.drawable.ic_lock), null, Modifier.padding(end = 12.dp))
                        Text("Lock controls", style = MaterialTheme.typography.bodyLarge)
                    }
                }
                VideoPanel.TRACKS -> {
                    item { TrackChoices("Audio", C.TRACK_TYPE_AUDIO, state.tracks, player) }
                    item { TrackChoices("Subtitles", C.TRACK_TYPE_TEXT, state.tracks, player) }
                }
            }
        }
    }
}

@Composable
private fun TrackChoices(title: String, type: Int, tracks: Tracks, player: Player) {
    val options = tracks.groups.filter { it.type == type }.flatMap { group ->
        (0 until group.length).filter { group.isTrackSupported(it) }.map { group to it }
    }
    val captions = type == C.TRACK_TYPE_TEXT
    Text(title, Modifier.padding(top = 12.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall)
    if (options.isEmpty()) {
        Text(if (captions) "No embedded subtitles" else "No audio tracks", style = MaterialTheme.typography.bodyMedium)
        return
    }
    val current = player.trackSelectionParameters
    ChoiceRow(
        if (captions) "Off" else "Automatic",
        selected = if (captions) options.none { (group, index) -> group.isTrackSelected(index) }
        else current.overrides.values.none { it.type == type },
    ) {
        player.trackSelectionParameters = current.buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type, captions).build()
    }
    options.forEachIndexed { number, (group, index) ->
        val format = group.getTrackFormat(index)
        val language = format.language?.takeUnless { it == "und" }?.let { Locale.forLanguageTag(it).displayLanguage }
        val label = format.label?.takeIf { it.isNotBlank() } ?: language ?: "${if (captions) "Subtitle" else "Audio"} ${number + 1}"
        val selected = if (captions) group.isTrackSelected(index)
            else current.overrides[group.mediaTrackGroup]?.trackIndices?.contains(index) == true
        ChoiceRow(label, language?.takeUnless { it == label }, selected) {
            player.trackSelectionParameters = current.buildUpon().setTrackTypeDisabled(type, false)
                .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, index)).build()
        }
    }
}

@Composable
private fun ChoiceRow(title: String, description: String? = null, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp)
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            description?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (selected) Icon(painterResource(R.drawable.ic_check), null, tint = MaterialTheme.colorScheme.primary)
    }
}
