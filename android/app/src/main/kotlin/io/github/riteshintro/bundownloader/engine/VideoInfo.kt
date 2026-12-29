package io.github.riteshintro.bundownloader.engine

import io.github.riteshintro.bundownloader.data.model.Quality
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The parts of yt-dlp's answer about a link that the app uses. */
@Serializable
data class VideoInfo(
    @SerialName("_type") val type: String? = null, // "playlist" also for a search
    val title: String? = null,
    @SerialName("webpage_url") val pageUrl: String? = null,
    val thumbnail: String? = null,
    val uploader: String? = null,
    val channel: String? = null,
    val duration: Double? = null,
    @SerialName("is_live") val isLive: Boolean? = null,
    val formats: List<Format>? = null,
    val entries: List<Entry?>? = null,
) {
    @Serializable
    data class Format(
        val width: Double? = null,
        val height: Double? = null,
        val fps: Double? = null,
        val vcodec: String? = null,
        val acodec: String? = null,
        val filesize: Double? = null,
        @SerialName("filesize_approx") val filesizeApprox: Double? = null,
        val tbr: Double? = null, // kbit/s
    ) {
        val hasPicture get() = height != null && vcodec != "none"
        val soundOnly get() = vcodec == "none" && acodec != null && acodec != "none"
        val shortSide get() = minOf(width ?: height ?: 0.0, height ?: 0.0).toInt()
        val isH264 get() = vcodec.orEmpty().let { it.startsWith("avc") || it.startsWith("h264") }
        val isAac get() = acodec.orEmpty().let { it.startsWith("mp4a") || it.startsWith("aac") }
        fun bytes(duration: Double?) = filesize ?: filesizeApprox ?: tbr?.let { rate -> duration?.let { rate * 1000 * it / 8 } }
    }

    /** One video of a playlist or a search. */
    @Serializable
    data class Entry(
        val url: String? = null,
        val title: String? = null,
        val thumbnails: List<Picture>? = null,
        val duration: Double? = null,
        val channel: String? = null,
        val uploader: String? = null,
    ) {
        val picture get() = thumbnails?.lastOrNull()?.url
        val by get() = channel ?: uploader
    }

    @Serializable
    data class Picture(val url: String? = null)

    val isList get() = type == "playlist" || entries != null
    val by get() = channel ?: uploader

    /** The qualities worth offering: no "1080p" for a video whose best is 720p. */
    fun qualities(): List<Quality> {
        val all = formats.orEmpty()
        val best = all.filter { it.hasPicture }.maxOfOrNull { it.shortSide }
        val soundOnly = all.isNotEmpty() && best == null && all.all { it.vcodec == "none" }
        return Quality.entries.filter { q ->
            when {
                q.audio -> true
                soundOnly -> false
                else -> q.maxHeight == null || best == null || best > q.maxHeight
            }
        }
    }

    /**
     * About how big a quality's file gets, in bytes.
     * ponytail: a short version of yt-dlp's own sorting (YtDlpArgs.SORT), shown with "~".
     */
    fun estimate(quality: Quality): Double? {
        val all = formats.orEmpty()
        val sound = all.filter { it.soundOnly }.let { list -> list.filter { it.isAac }.ifEmpty { list } }.maxByOrNull { it.tbr ?: 0.0 }
        if (quality == Quality.MP3) return duration?.let { MP3_KBPS * 1000 * it / 8 }
        if (quality == Quality.M4A) return sound?.bytes(duration)
        val fits = all.filter { it.hasPicture && it.shortSide <= (quality.maxHeight ?: Int.MAX_VALUE) }
        val order = compareBy<Format>({ it.shortSide }, { it.fps ?: 0.0 }, { if (it.isH264) 1 else 0 }, { it.tbr ?: 0.0 })
        val picture = fits.filter { it.acodec == "none" }.maxWithOrNull(order)
        if (picture != null && sound != null) {
            return picture.bytes(duration)?.let { p -> sound.bytes(duration)?.let { p + it } }
        }
        return fits.filter { it.acodec != "none" }.maxWithOrNull(order)?.bytes(duration)
    }
}

private const val MP3_KBPS = 245 // LAME's best variable bitrate, about
