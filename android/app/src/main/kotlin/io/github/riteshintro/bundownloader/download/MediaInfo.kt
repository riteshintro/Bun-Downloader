package io.github.riteshintro.bundownloader.download

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import io.github.riteshintro.bundownloader.data.model.VideoResolution
import java.io.File

/** What Android reads out of a video or song by itself. */
class MediaInfo(
    val title: String?,
    val artist: String?,
    val duration: Double?,
    val hasVideo: Boolean,
    val videoResolution: VideoResolution?,
) {
    companion object {
        private val VIDEO = setOf("mp4", "m4v", "webm", "mkv", "mov", "3gp", "ts", "avi")
        private val SOUND = setOf("mp3", "m4a", "aac", "opus", "ogg", "wav", "flac")

        fun plays(file: File) = file.extension.lowercase().let { it in VIDEO || it in SOUND }

        /** Null when it is no video or song this phone can read. */
        fun read(context: Context, uri: Uri): MediaInfo? = ask({ it.setDataSource(context, uri) }) { r ->
            fun text(key: Int) = r.extractMetadata(key)?.trim()?.ifEmpty { null }
            val video = text(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != null
            if (!video && text(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == null) return@ask null
            val width = if (video) text(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() else null
            val height = if (video) text(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() else null
            MediaInfo(
                title = text(MediaMetadataRetriever.METADATA_KEY_TITLE),
                artist = text(MediaMetadataRetriever.METADATA_KEY_ARTIST),
                duration = text(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull()?.div(1000),
                hasVideo = video,
                videoResolution = if (width != null && height != null && width > 0 && height > 0) VideoResolution(width, height) else null,
            )
        }

        /** Saves the song's cover, or a picture out of the video. False when it has none. */
        fun saveCover(file: File, to: File): Boolean = ask({ it.setDataSource(file.path) }) { r ->
            r.embeddedPicture?.let { to.writeBytes(it); return@ask true }
            val length = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0
            val at = (length * 1000 / 10).coerceAtMost(30_000_000) // a tenth into it: the start is often black
            val picture = r.getScaledFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 640, 360) ?: return@ask null
            to.outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, 85, it) }
        } ?: false

        private fun <T> ask(open: (MediaMetadataRetriever) -> Unit, answer: (MediaMetadataRetriever) -> T?): T? {
            val retriever = MediaMetadataRetriever()
            return try {
                open(retriever)
                answer(retriever)
            } catch (_: Exception) { // it has a different one for every kind of broken file
                null
            } finally {
                retriever.release()
            }
        }
    }
}
