package io.github.riteshintro.bundownloader.engine

import io.github.riteshintro.bundownloader.util.Http
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException

/** Gets newer versions of yt-dlp from its GitHub releases. Websites change often, and an old yt-dlp stops working. */
class YtDlpUpdater(private val versions: YtDlpVersions) {
    /** Returns the new version's name, or null when the newest one is here already. */
    suspend fun update(): String? = withContext(Dispatchers.IO) {
        val latest = latestVersion()
        val here = versions.newest
        if (here != null && YtDlpVersions.compare(latest, here) <= 0) return@withContext null
        val files = "$RELEASES/download/$latest"
        val expected = Http.open("$files/SHA2-256SUMS").inputStream.bufferedReader().useLines { lines ->
            lines.map { it.split(Regex("\\s+")) }.firstOrNull { it.getOrNull(1) == "yt-dlp" }?.first()
        } ?: throw IOException("yt-dlp $latest has no checksum")
        val bytes = Http.open("$files/yt-dlp").inputStream.use { it.readBytes() }
        if (!Http.sha256(bytes).equals(expected, ignoreCase = true)) throw IOException("yt-dlp $latest arrived damaged")
        versions.install(latest, bytes.inputStream())
        latest
    }

    // The "latest" page sends on to the newest release's own page. Unlike GitHub's API it has no hourly limit.
    private fun latestVersion(): String {
        val page = Http.open("$RELEASES/latest", follow = false)
        val version = page.getHeaderField("Location").orEmpty().substringAfterLast('/')
        page.disconnect()
        if (!YtDlpVersions.isVersion(version)) throw IOException("Couldn't read yt-dlp's newest version")
        return version
    }

    private companion object {
        const val RELEASES = "https://github.com/yt-dlp/yt-dlp/releases"
    }
}
