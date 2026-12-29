package io.github.riteshintro.bundownloader.engine

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

sealed interface YtDlpEvent {
    /** [stream] names the file being received: a video comes as a picture and a sound stream, one after the other. */
    data class Progress(val stream: String?, val percent: Float, val bytesPerSecond: Double?, val secondsLeft: Double?) : YtDlpEvent
    data class Meta(val title: String?, val artist: String?, val duration: Double?, val thumbnail: String?, val live: Boolean) : YtDlpEvent
    data class Step(val name: String) : YtDlpEvent
    data class Saved(val path: String) : YtDlpEvent
}

/** Reads what yt-dlp prints. Plain functions, so tests can check them. */
object YtDlpOutput {
    private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }

    @Serializable
    private data class RawProgress(
        val status: String? = null,
        val filename: String? = null,
        @SerialName("downloaded_bytes") val done: Double? = null,
        @SerialName("total_bytes") val total: Double? = null,
        @SerialName("total_bytes_estimate") val estimate: Double? = null,
        val speed: Double? = null,
        val eta: Double? = null,
    )

    @Serializable
    private data class RawMeta(
        val title: String? = null,
        val artist: String? = null,
        val channel: String? = null,
        val uploader: String? = null,
        val duration: Double? = null,
        val thumbnail: String? = null,
        @SerialName("is_live") val live: Boolean? = null,
    )

    fun info(text: String): VideoInfo = json.decodeFromString(text)

    fun parse(raw: String): YtDlpEvent? {
        val line = raw.trim()
        return when {
            line.startsWith(YtDlpArgs.PROGRESS) -> runCatching { progress(line.removePrefix(YtDlpArgs.PROGRESS)) }.getOrNull()
            line.startsWith(YtDlpArgs.META) -> runCatching { meta(line.removePrefix(YtDlpArgs.META)) }.getOrNull()
            line.startsWith(YtDlpArgs.STEP) -> YtDlpEvent.Step(line.removePrefix(YtDlpArgs.STEP))
            line.startsWith(YtDlpArgs.FILE) -> YtDlpEvent.Saved(line.removePrefix(YtDlpArgs.FILE))
            else -> null
        }
    }

    private fun progress(text: String): YtDlpEvent.Progress {
        val p = json.decodeFromString<RawProgress>(text.substringBefore('\t'))
        val exact = text.substringAfter('\t', "").toDoubleOrNull()
        val total = p.total ?: exact ?: p.estimate
        val done = p.done ?: 0.0
        val percent = if (p.status == "finished") 100.0 else if (total != null && total > 0) done / total * 100 else 0.0
        // With only the stream's exact size known, yt-dlp's time left comes from its own estimate: work it out here.
        val left = if (p.total == null && exact != null && p.speed != null && p.speed > 0) (exact - done) / p.speed else p.eta
        return YtDlpEvent.Progress(p.filename, percent.coerceIn(0.0, 100.0).toFloat(), p.speed, left)
    }

    private fun meta(text: String) = json.decodeFromString<RawMeta>(text).let {
        YtDlpEvent.Meta(it.title, it.artist ?: it.channel ?: it.uploader, it.duration, it.thumbnail, it.live == true)
    }

    /** yt-dlp's last "ERROR:" line, or the last thing it printed. */
    fun lastError(stderr: String): String {
        val lines = stderr.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val error = (lines.findLast { it.startsWith("ERROR:") } ?: lines.lastOrNull() ?: "The download failed").removePrefix("ERROR:").trim()
        // A rate limit shows only as an earlier warning; keep it, so the cause isn't lost behind the final error.
        return if (RATE_LIMIT.containsMatchIn(stderr) && "429" !in error) "HTTP Error 429 (Too Many Requests). $error" else error
    }

    /** The error in words that say what to do. */
    fun friendly(error: String): String = FRIENDLY.firstOrNull { (pattern) -> pattern.containsMatchIn(error) }?.second ?: error

    private fun words(pattern: String) = Regex(pattern, RegexOption.IGNORE_CASE)

    private val RATE_LIMIT = words("HTTP Error 429|Too Many Requests")
    private val FRIENDLY = listOf(
        RATE_LIMIT to "The website is limiting requests from your internet connection. Wait 30 to 60 minutes and try again.",
        words("sign in to confirm|not a bot|age.?restrict|confirm your age|members.?only|login required|requires authentication") to
            "The website wants a sign-in for this video. Sign in on the YouTube tab and turn on “Use my YouTube sign-in” in Settings, or try again later.",
        words("unsupported url") to "This website isn't supported, or the link isn't a video page.",
        words("\\bdrm\\b") to "This video is copy-protected (DRM) and can't be downloaded.",
        words("private video") to "This video is private.",
        words("video unavailable|has been removed|not available in your country|geo.?restrict") to
            "This video isn't available. It may have been removed or blocked in your country.",
        words("no space left|ENOSPC") to "The phone's storage is full.",
        words("getaddrinfo|unable to download webpage|timed out|connection (reset|refused|aborted)|network is unreachable|no address associated") to
            "Couldn't reach the website. Check your internet connection and try again.",
    )
}
