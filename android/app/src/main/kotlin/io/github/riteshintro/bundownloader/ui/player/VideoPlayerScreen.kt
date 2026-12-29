package io.github.riteshintro.bundownloader.ui.player

import android.app.PictureInPictureParams
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.util.Rational
import android.view.accessibility.AccessibilityManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.util.Consumer
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.player.PlayerConnection
import io.github.riteshintro.bundownloader.ui.components.FullScreen
import io.github.riteshintro.bundownloader.ui.theme.BunTheme
import io.github.riteshintro.bundownloader.util.formatDuration
import kotlinx.coroutines.delay

private const val ControlsTimeout = 4_000L
private const val SeekStep = 10_000L
private val PlayerBlack = Color(0xFF100D0B)

@androidx.annotation.OptIn(UnstableApi::class)
internal enum class VideoFit(val label: String, val mode: Int) {
    FIT("Fit", AspectRatioFrameLayout.RESIZE_MODE_FIT),
    FILL("Fill", AspectRatioFrameLayout.RESIZE_MODE_ZOOM),
    STRETCH("Stretch", AspectRatioFrameLayout.RESIZE_MODE_FILL),
}

@Composable
fun VideoPlayerScreen(
    track: Track,
    state: PlayerConnection.State,
    library: List<Track>,
    connection: PlayerConnection,
    onClose: () -> Unit,
) {
    val player = state.player ?: return
    val activity = LocalActivity.current as? ComponentActivity ?: return
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    var orientation by rememberSaveable { mutableIntStateOf(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) }
    var pip by remember { mutableStateOf(activity.isInPictureInPictureMode) }
    val supportsPip = remember(activity) { activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) }
    DisposableEffect(activity) {
        val original = activity.requestedOrientation
        val listener = Consumer<PictureInPictureModeChangedInfo> { pip = it.isInPictureInPictureMode }
        activity.addOnPictureInPictureModeChangedListener(listener)
        onDispose {
            activity.removeOnPictureInPictureModeChangedListener(listener)
            if (activity.requestedOrientation != original) activity.requestedOrientation = original
        }
    }
    LaunchedEffect(orientation, pip) {
        if (!pip && orientation != ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) activity.requestedOrientation = orientation
    }
    if (!pip) FullScreen()

    var controls by remember(track.id) { mutableStateOf(true) }
    var locked by rememberSaveable { mutableStateOf(false) }
    var touch by remember { mutableIntStateOf(0) }
    var scrubbing by remember { mutableStateOf(false) }
    var queue by remember { mutableStateOf(false) }
    var panel by remember { mutableStateOf<VideoPanel?>(null) }
    var fit by rememberSaveable { mutableStateOf(VideoFit.FIT) }
    var lastVolume by remember(player) { mutableStateOf(1f) }
    var feedback by remember(track.id) { mutableStateOf<String?>(null) }
    val accessibility = activity.getSystemService(AccessibilityManager::class.java)
    fun reveal() {
        controls = true
        touch++
    }
    fun seek(forward: Boolean) {
        if (!player.isCurrentMediaItemSeekable) return
        val increment = if (forward) SeekStep else -SeekStep
        val target = (player.currentPosition + increment).coerceAtLeast(0L)
        val duration = player.duration
        player.seekTo(if (duration > 0) target.coerceAtMost(duration) else target)
        feedback = if (forward) "+10 sec" else "−10 sec"
        reveal()
    }
    fun rotate() {
        orientation = if (landscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        reveal()
    }
    fun enterPip() {
        val (width, height) = state.videoSize.width to state.videoSize.height
        val ratio = if (height > 0 && width.toFloat() / height in 0.42f..2.39f) Rational(width, height) else Rational(16, 9)
        runCatching { activity.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(ratio).build()) }
            .onSuccess { if (!it) feedback = "Picture-in-picture is unavailable" }
            .onFailure { feedback = "Picture-in-picture is unavailable" }
        touch++
    }
    BackHandler(enabled = !pip) {
        when {
            locked -> { locked = false; reveal() }
            orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE && landscape -> rotate()
            else -> onClose()
        }
    }
    LaunchedEffect(controls, touch, state.playing, scrubbing, panel, queue, locked) {
        if (controls && state.playing && !scrubbing && panel == null && !queue && !locked && accessibility?.isTouchExplorationEnabled != true) {
            delay(ControlsTimeout)
            controls = false
        }
    }
    LaunchedEffect(feedback, touch) {
        if (feedback != null) {
            delay(850)
            feedback = null
        }
    }
    LaunchedEffect(state.playWhenReady) {
        if (!state.playWhenReady) reveal()
    }
    val toggle = rememberUpdatedState {
        if (!locked) {
            if (controls) controls = false else reveal()
        }
    }
    val doubleTap = rememberUpdatedState<(Boolean) -> Unit> { forward -> if (!locked) seek(forward) }
    val showControls = controls || state.playbackState == Player.STATE_ENDED || state.error != null

    BunTheme(dark = true) {
        Box(Modifier.fillMaxSize().background(PlayerBlack)) {
            VideoSurface(player, if (pip) VideoFit.FIT else fit, keepAwake = !pip && state.playWhenReady)
            if (!pip) {
                Box(
                    Modifier.fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures(
                                onTap = { toggle.value() },
                                onDoubleTap = { doubleTap.value(it.x >= size.width / 2f) },
                            )
                        }
                        .semantics {
                            contentDescription = "Video"
                            if (!locked) onClick(if (showControls) "Hide controls" else "Show controls") {
                                toggle.value()
                                true
                            }
                        },
                )
                if (state.playbackState == Player.STATE_BUFFERING) {
                    CircularProgressIndicator(Modifier.align(Alignment.Center).padding(bottom = if (showControls && !locked) 150.dp else 0.dp).size(32.dp))
                }
                if (locked) {
                    Box(Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(12.dp)) {
                        FilledTonalButton({ locked = false; reveal() }) {
                            Icon(painterResource(R.drawable.ic_unlock), null, Modifier.padding(end = 8.dp).size(18.dp))
                            Text("Unlock controls")
                        }
                    }
                } else {
                    AnimatedVisibility(showControls, Modifier.align(Alignment.TopCenter), enter = fadeIn(), exit = fadeOut()) {
                        VideoHeader(track, onClose, onQueue = { queue = true }, onSettings = { panel = VideoPanel.PLAYBACK })
                    }
                    AnimatedVisibility(
                        showControls && state.error == null,
                        Modifier.align(Alignment.Center), enter = fadeIn(), exit = fadeOut(),
                    ) {
                        VideoTransport(player, state, onSeek = ::seek, onInteraction = ::reveal)
                    }
                    AnimatedVisibility(showControls, Modifier.align(Alignment.BottomCenter), enter = fadeIn(), exit = fadeOut()) {
                        VideoFooter(
                            player, track, state, fit, landscape, supportsPip,
                            onScrubbing = { scrubbing = it; reveal() },
                            onSpeed = { panel = VideoPanel.SPEED },
                            onTracks = { panel = VideoPanel.TRACKS },
                            onFit = { panel = VideoPanel.DISPLAY },
                            onPip = ::enterPip,
                            onRotate = ::rotate,
                            onMute = {
                                if (player.volume > 0f) {
                                    lastVolume = player.volume
                                    player.volume = 0f
                                } else player.volume = lastVolume
                                reveal()
                            },
                        )
                    }
                }
                state.error?.let { error ->
                    Column(
                        Modifier.align(Alignment.Center).widthIn(max = 380.dp).padding(24.dp)
                            .clip(RoundedCornerShape(20.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(error, style = MaterialTheme.typography.bodyLarge)
                        TextButton({ player.prepare(); player.play(); reveal() }) { Text("Try again") }
                    }
                }
                feedback?.let {
                    Text(
                        it, Modifier.align(Alignment.Center).padding(top = 132.dp)
                            .clip(CircleShape).background(Color.Black.copy(alpha = 0.8f)).padding(horizontal = 14.dp, vertical = 7.dp),
                        style = MaterialTheme.typography.labelLarge, color = Color.White,
                    )
                }
                if (queue) PlayerQueue(state, library, connection) { queue = false; reveal() }
                panel?.let {
                    VideoOptions(
                        it, player, state, fit,
                        onFit = { choice -> fit = choice; panel = null; reveal() },
                        onLock = { locked = true; panel = null },
                        onClose = { panel = null; reveal() },
                    )
                }
            }
        }
    }
}

@androidx.annotation.OptIn(UnstableApi::class)
@Composable
private fun VideoSurface(player: Player, fit: VideoFit, keepAwake: Boolean) {
    AndroidView(
        factory = { context -> PlayerView(context).apply { useController = false; setShutterBackgroundColor(android.graphics.Color.BLACK) } },
        modifier = Modifier.fillMaxSize(),
        update = { view ->
            if (view.player !== player) view.player = player
            view.resizeMode = fit.mode
            view.keepScreenOn = keepAwake
        },
        onRelease = { it.player = null },
    )
}

@Composable
private fun VideoHeader(track: Track, onClose: () -> Unit, onQueue: () -> Unit, onSettings: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.9f), Color.Transparent)))
            .safeDrawingPadding().padding(start = 8.dp, top = 6.dp, end = 8.dp, bottom = 22.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        VideoAction(R.drawable.ic_chevron_down, "Minimize player", onClose)
        Column(Modifier.weight(1f).padding(horizontal = 4.dp)) {
            Text(track.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium, color = Color.White)
            track.artist?.let {
                Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.72f))
            }
        }
        VideoAction(R.drawable.ic_list_video, "Playback queue", onQueue)
        VideoAction(R.drawable.ic_settings, "Playback settings", onSettings)
    }
}

@Composable
private fun VideoTransport(player: Player, state: PlayerConnection.State, onSeek: (Boolean) -> Unit, onInteraction: () -> Unit) {
    val ended = state.playbackState == Player.STATE_ENDED
    Row(
        Modifier.clip(RoundedCornerShape(44.dp)).background(Color.Black.copy(alpha = 0.65f)).padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        VideoAction(R.drawable.ic_skip_back, "Previous video", { player.seekToPreviousMediaItem(); onInteraction() }, enabled = state.canGoBack)
        SeekAction("−10", "Back 10 seconds", { onSeek(false) })
        IconButton(
            onClick = {
                if (ended) player.seekToDefaultPosition()
                if (state.playWhenReady && !ended) player.pause() else player.play()
                onInteraction()
            },
            modifier = Modifier.size(64.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary),
        ) {
            val pause = state.playWhenReady && !ended
            Icon(
                painterResource(if (ended) R.drawable.ic_rotate_ccw else if (pause) R.drawable.ic_pause else R.drawable.ic_play),
                if (ended) "Replay" else if (pause) "Pause" else "Play",
                Modifier.size(29.dp), tint = MaterialTheme.colorScheme.onPrimary,
            )
        }
        SeekAction("+10", "Forward 10 seconds", { onSeek(true) })
        VideoAction(R.drawable.ic_skip_forward, "Next video", { player.seekToNextMediaItem(); onInteraction() }, enabled = state.canGoForward)
    }
}

@Composable
private fun SeekAction(text: String, description: String, action: () -> Unit) {
    IconButton(action, Modifier.semantics { contentDescription = description }) {
        Text(text, color = Color.White, fontWeight = FontWeight.SemiBold)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun VideoFooter(
    player: Player,
    track: Track,
    state: PlayerConnection.State,
    fit: VideoFit,
    landscape: Boolean,
    supportsPip: Boolean,
    onScrubbing: (Boolean) -> Unit,
    onSpeed: () -> Unit,
    onTracks: () -> Unit,
    onFit: () -> Unit,
    onPip: () -> Unit,
    onRotate: () -> Unit,
    onMute: () -> Unit,
) {
    val times by produceState(player.currentPosition to player.bufferedPosition, player, track.id) {
        while (true) {
            value = player.currentPosition to player.bufferedPosition
            delay(200)
        }
    }
    val (position, bufferedPosition) = times
    val duration = player.duration.takeIf { it > 0 } ?: ((track.duration ?: 0.0) * 1000).toLong()
    var dragged by remember(track.id) { mutableStateOf<Float?>(null) }
    val progress = dragged ?: if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val buffered = if (duration > 0) (bufferedPosition.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val accent = MaterialTheme.colorScheme.primary
    if (dragged != null) {
        DisposableEffect(track.id) { onDispose { onScrubbing(false) } }
    }
    Box(
        Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.94f))))
            .safeDrawingPadding().padding(horizontal = 16.dp, vertical = 6.dp),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(Modifier.widthIn(max = 900.dp).fillMaxWidth()) {
            Slider(
                progress,
                onValueChange = { dragged = it; onScrubbing(true) },
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Playback position" },
                enabled = duration > 0 && player.isCurrentMediaItemSeekable,
                onValueChangeFinished = {
                    dragged?.let { player.seekTo((it * duration).toLong()) }
                    dragged = null
                    onScrubbing(false)
                },
                thumb = { Box(Modifier.size(14.dp).background(accent, CircleShape)) },
                track = {
                    Canvas(Modifier.fillMaxWidth().height(4.dp)) {
                        val radius = CornerRadius(size.height / 2)
                        fun segment(fraction: Float, color: Color) {
                            if (fraction <= 0f) return
                            val width = size.width * fraction
                            val x = if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f
                            drawRoundRect(color, Offset(x, 0f), Size(width, size.height), radius)
                        }
                        segment(1f, Color.White.copy(alpha = 0.23f))
                        segment(buffered, Color.White.copy(alpha = 0.35f))
                        segment(progress, accent)
                    }
                },
            )
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), Arrangement.SpaceBetween) {
                val style = MaterialTheme.typography.labelMedium
                Text(formatDuration((dragged?.let { it * duration }?.toLong() ?: position) / 1000.0) ?: "0:00", style = style, color = Color.White)
                Text(formatDuration(duration / 1000.0) ?: "–:––", style = style, color = Color.White)
            }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                TextButton(onSpeed, Modifier.semantics { contentDescription = "Playback speed" }) { Text(speedLabel(state.speed)) }
                VideoAction(if (state.volume > 0f) R.drawable.ic_volume_2 else R.drawable.ic_volume_x, if (state.volume > 0f) "Mute" else "Unmute", onMute)
                VideoAction(R.drawable.ic_captions, "Audio and subtitles", onTracks)
                VideoAction(R.drawable.ic_proportions, "Video size, ${fit.label}", onFit)
                if (supportsPip) VideoAction(R.drawable.ic_picture_in_picture_2, "Picture-in-picture", onPip)
                VideoAction(if (landscape) R.drawable.ic_minimize else R.drawable.ic_maximize, if (landscape) "Portrait" else "Landscape fullscreen", onRotate)
            }
        }
    }
}

@Composable
private fun VideoAction(@DrawableRes icon: Int, label: String, action: () -> Unit, enabled: Boolean = true) {
    IconButton(action, enabled = enabled) {
        Icon(painterResource(icon), label, Modifier.size(23.dp), tint = if (enabled) Color.White else Color.White.copy(alpha = 0.36f))
    }
}
