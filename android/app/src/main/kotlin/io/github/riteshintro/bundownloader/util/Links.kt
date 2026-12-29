package io.github.riteshintro.bundownloader.util

import java.net.URI

object Links {
    private const val SEARCH = "ytsearch20:"
    private val LINK = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
    private val WITHOUT_HTTPS = Regex("""^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/\S*$""", RegexOption.IGNORE_CASE)
    private val MAGNET = Regex("""magnet:\?\S*xt=urn:bt[im]h:\S+""", RegexOption.IGNORE_CASE)
    private val TORRENT_FILE = Regex("""\.torrent([?#]\S*)?$""", RegexOption.IGNORE_CASE)
    private val YOUTUBE = Regex("""^https?://([a-z0-9-]+\.)?(youtube\.com|youtu\.be)/""", RegexOption.IGNORE_CASE)

    /** What to look up: the link in the text (apps share theirs among other words), else a YouTube search for it. */
    fun target(text: String): String {
        val t = text.trim()
        MAGNET.find(t)?.let { return it.value }
        LINK.find(t)?.let { return it.value.trimEnd(')', ']', '>', '"', '\'', ',', '.', ';') }
        return if (WITHOUT_HTTPS.matches(t)) "https://$t" else SEARCH + t
    }

    fun isSearch(target: String) = target.startsWith(SEARCH)
    fun isTorrent(target: String) = MAGNET.matches(target) || !isSearch(target) && TORRENT_FILE.containsMatchIn(target)
    fun isYouTube(target: String) = isSearch(target) || YOUTUBE.containsMatchIn(target)

    fun site(url: String): String? =
        runCatching { URI(url).host }.getOrNull()?.removePrefix("www.")?.removePrefix("m.")
}
