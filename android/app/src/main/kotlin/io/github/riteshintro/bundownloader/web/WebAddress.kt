package io.github.riteshintro.bundownloader.web

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * What the YouTube tabs do with an address: YouTube and Google's sign-in open there, and other websites in the
 * browser, because these tabs show no address and nobody could tell where they are. The same rules as the Windows app's.
 */
object WebAddress {
    enum class Open { HERE, BROWSER, NOWHERE }

    private val VIDEO_ID = Regex("[A-Za-z0-9_-]{11}")
    private val SIGN_IN = setOf("accounts.google.com", "myaccount.google.com", "gds.google.com", "consent.google.com")
    private val SIGN_IN_COUNTRY = Regex("""accounts\.google\.((co|com)\.)?[a-z]{2}""")

    fun open(address: String): Open {
        val url = address.toHttpUrlOrNull() ?: return Open.NOWHERE // javascript:, file:, intent:, vnd.youtube:, …
        return when {
            // A link in a description: YouTube passes it on to another website.
            url.isHttps && isYouTube(url.host) && url.encodedPath == "/redirect" -> Open.BROWSER
            url.isHttps && (isYouTube(url.host) || url.host in SIGN_IN || SIGN_IN_COUNTRY.matches(url.host)) -> Open.HERE
            else -> Open.BROWSER
        }
    }

    /** The video a page shows, or null. */
    fun video(address: String): String? {
        val url = youTube(address) ?: return null
        val id = when (url.pathSegments.first()) {
            "watch" -> url.queryParameter("v")
            "shorts", "live" -> url.pathSegments.getOrNull(1)
            else -> null
        }
        return id?.takeIf(::isVideoId)
    }

    /** Whether a page is a playlist, an album or a channel, which can be downloaded as a whole. */
    fun isList(address: String): Boolean {
        val url = youTube(address) ?: return false
        val first = url.pathSegments.first()
        return first in setOf("playlist", "channel", "browse", "c", "user") || first.startsWith("@")
    }

    fun isVideoId(id: String) = VIDEO_ID.matches(id)

    fun watch(id: String) = "https://www.youtube.com/watch?v=$id"

    private fun youTube(address: String): HttpUrl? = address.toHttpUrlOrNull()?.takeIf { it.isHttps && isYouTube(it.host) }
    private fun isYouTube(host: String) = host == "youtube.com" || host.endsWith(".youtube.com")
}
