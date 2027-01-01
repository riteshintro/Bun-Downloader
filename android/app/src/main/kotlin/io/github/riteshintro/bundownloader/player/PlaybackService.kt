package io.github.riteshintro.bundownloader.player

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import io.github.riteshintro.bundownloader.MainActivity
import io.github.riteshintro.bundownloader.container

/** Plays the library, also with the screen off, and gives Android the lock screen and headset buttons. */
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        val sound = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build()
        val player = ExoPlayer.Builder(this)
            .setAudioAttributes(sound, true) // pauses for calls and other players
            .setHandleAudioBecomingNoisy(true) // and when the headphones come out
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .build()
        player.addListener(RememberPosition(player))
        player.addListener(SoundForSongs(player))
        val openApp = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        session = MediaSession.Builder(this, player).setSessionActivity(openApp).setCallback(OwnItemsOnly()).build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = session

    override fun onDestroy() {
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }

    /** Other apps may press play and pause, but only this one says what plays. */
    private inner class OwnItemsOnly : MediaSession.Callback {
        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: List<MediaItem>,
        ): ListenableFuture<List<MediaItem>> {
            if (controller.packageName != packageName) return Futures.immediateFailedFuture(UnsupportedOperationException())
            // The file's address travels in requestMetadata: the player's own field doesn't cross to a service.
            return Futures.immediateFuture(mediaItems.map { it.buildUpon().setUri(it.requestMetadata.mediaUri).build() })
        }
    }

    /** Only the video player can mute, so a song after a muted video gets its sound back. */
    private inner class SoundForSongs(private val player: Player) : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (container.library.value.any { it.id == mediaItem?.mediaId && it.audio }) player.volume = 1f
        }
    }

    /** Videos go on where they were left. */
    private inner class RememberPosition(private val player: Player) : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (!isPlaying) player.currentMediaItem?.let { save(it.mediaId, player.currentPosition) }
        }

        override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
            if (old.mediaItemIndex != new.mediaItemIndex) {
                old.mediaItem?.let { save(it.mediaId, old.positionMs) }
            } else if (!player.isPlaying && reason == Player.DISCONTINUITY_REASON_SEEK) {
                new.mediaItem?.let { save(it.mediaId, new.positionMs) }
            }
        }

        private fun save(id: String, position: Long) = container.library.update { list ->
            list.map { track ->
                if (track.id != id || track.audio) return@map track
                val end = track.duration?.let {
                    val length = (it * 1000).toLong()
                    length - minOf(NEAR_END, length / 20)
                } ?: Long.MAX_VALUE
                track.copy(position = if (position < end) position else 0)
            }
        }
    }

    private companion object {
        const val NEAR_END = 10_000L // watched to the end: starts from the beginning next time
    }
}
