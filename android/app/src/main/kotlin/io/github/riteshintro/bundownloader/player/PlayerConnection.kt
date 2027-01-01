package io.github.riteshintro.bundownloader.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import io.github.riteshintro.bundownloader.data.model.Track
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

/** The screens' side of the player: starts tracks and says what plays. */
class PlayerConnection(private val context: Context) {
    data class State(
        val player: Player? = null,
        val trackId: String? = null,
        val playing: Boolean = false,
        val shuffle: Boolean = false,
        val repeat: Int = Player.REPEAT_MODE_OFF,
        val speed: Float = 1f,
        val playbackState: Int = Player.STATE_IDLE,
        val playWhenReady: Boolean = false,
        val volume: Float = 1f,
        val tracks: Tracks = Tracks.EMPTY,
        val videoSize: VideoSize = VideoSize.UNKNOWN,
        val canGoBack: Boolean = false,
        val canGoForward: Boolean = false,
        val upNext: List<Next> = emptyList(),
        val error: String? = null,
    )

    /** One that plays later: the track, and its place in the player's own list. */
    data class Next(val index: Int, val trackId: String)

    private val current = MutableStateFlow(State())
    val state = current.asStateFlow()
    private var connecting: ListenableFuture<MediaController>? = null

    fun connect() {
        val future = controller()
        connecting = future
        future.addListener({
            if (future.isCancelled || connecting !== future) return@addListener
            val player = runCatching { future.get() }.getOrNull() ?: return@addListener
            player.addListener(object : Player.Listener {
                override fun onEvents(player: Player, events: Player.Events) = show(player)
            })
            show(player)
        }, context.mainExecutor)
    }

    fun disconnect() {
        connecting?.let(MediaController::releaseFuture)
        connecting = null
        current.value = State()
    }

    /** Pauses what plays when the screens are no longer connected. */
    fun pauseInBackground() {
        val future = controller()
        future.addListener({
            runCatching { future.get() }.getOrNull()?.pause()
            MediaController.releaseFuture(future)
        }, context.mainExecutor)
    }

    private fun controller(): ListenableFuture<MediaController> =
        MediaController.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java))).buildAsync()

    /** Plays [start], with the rest of [tracks] after it. */
    fun play(tracks: List<Track>, start: Track) {
        val player = current.value.player ?: return
        player.setMediaItems(tracks.map(::item), tracks.indexOf(start).coerceAtLeast(0), if (start.audio) 0 else start.position)
        player.prepare()
        player.play()
    }

    /** Right after the one that plays, or at the end. With nothing playing it starts. */
    fun queue(track: Track, soon: Boolean) {
        val player = current.value.player ?: return
        if (player.mediaItemCount == 0) return play(listOf(track), track)
        player.addMediaItem(if (soon) player.currentMediaItemIndex + 1 else player.mediaItemCount, item(track))
    }

    fun jump(next: Next) {
        current.value.player?.run {
            seekToDefaultPosition(next.index)
            play()
        }
    }

    fun drop(next: Next) {
        current.value.player?.removeMediaItem(next.index)
    }

    /** A deleted file can't play any more. */
    fun forget(trackId: String) {
        val player = current.value.player ?: return
        for (i in player.mediaItemCount - 1 downTo 0) if (player.getMediaItemAt(i).mediaId == trackId) player.removeMediaItem(i)
    }

    fun stop() {
        current.value.player?.run {
            stop()
            clearMediaItems()
        }
    }

    private fun show(player: Player) {
        current.value = State(
            player = player,
            trackId = player.currentMediaItem?.mediaId,
            playing = player.isPlaying,
            shuffle = player.shuffleModeEnabled,
            repeat = player.repeatMode,
            speed = player.playbackParameters.speed,
            playbackState = player.playbackState,
            playWhenReady = player.playWhenReady,
            volume = player.volume,
            tracks = player.currentTracks,
            videoSize = player.videoSize,
            canGoBack = player.hasPreviousMediaItem(),
            canGoForward = player.hasNextMediaItem(),
            upNext = upNext(player),
            error = player.playerError?.let(::explain),
        )
    }

    // In the order they will play, shuffled or not.
    private fun upNext(player: Player): List<Next> {
        val list = player.currentTimeline
        if (list.isEmpty) return emptyList()
        val order = generateSequence(player.currentMediaItemIndex) { i ->
            list.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, player.shuffleModeEnabled).takeIf { it != C.INDEX_UNSET }
        }
        return order.drop(1).take(UP_NEXT_MAX).map { Next(it, player.getMediaItemAt(it).mediaId) }.toList()
    }

    private fun explain(error: PlaybackException) = when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND, PlaybackException.ERROR_CODE_IO_NO_PERMISSION -> "The file isn't on this phone any more."
        PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
        PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
        -> "This phone can't play this format. Download it again in 1080p or less."
        else -> "Couldn't play this file (${error.errorCodeName})."
    }

    private fun item(track: Track): MediaItem {
        val metadata = MediaMetadata.Builder()
            .setTitle(track.title)
            .setArtist(track.artist)
            .setArtworkUri(track.cover?.let { Uri.fromFile(File(it)) })
            .build()
        return MediaItem.Builder()
            .setMediaId(track.id)
            .setMediaMetadata(metadata)
            .setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(Uri.parse(track.uri)).build())
            .build()
    }

    private companion object {
        const val UP_NEXT_MAX = 100
    }
}
