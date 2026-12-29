package io.github.riteshintro.bundownloader.util

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest

object Http {
    fun open(url: String, follow: Boolean = true): HttpURLConnection =
        (URI(url).toURL().openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = follow
            connectTimeout = 15_000
            readTimeout = 15_000
            if (responseCode >= 400) throw IOException("${this.url.host} answered $responseCode")
        }

    fun sha256(bytes: ByteArray) = hex(MessageDigest.getInstance("SHA-256").digest(bytes))

    fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
}
