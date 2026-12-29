package io.github.riteshintro.bundownloader.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinksTest {
    @Test fun `finds the link among other words`() {
        assertEquals("https://youtu.be/abc?si=x", Links.target("Watch this! https://youtu.be/abc?si=x"))
        assertEquals("https://a.com/v", Links.target("(https://a.com/v)."))
        assertEquals("https://youtube.com/watch?v=1", Links.target(" youtube.com/watch?v=1 "))
    }

    @Test fun `everything else is a search`() {
        assertTrue(Links.isSearch(Links.target("lofi beats")))
        assertTrue(Links.isSearch(Links.target("AC/DC live"))) // a slash alone makes no link
    }

    @Test fun `tells torrents and YouTube apart`() {
        val magnet = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel"
        assertEquals(magnet, Links.target("get $magnet now"))
        assertTrue(Links.isTorrent(magnet))
        assertTrue(Links.isTorrent("https://example.com/a.torrent?x=1"))
        assertFalse(Links.isTorrent("https://example.com/a.torrent.html"))
        assertFalse(Links.isTorrent(Links.target("film.torrent")))
        assertTrue(Links.isYouTube("https://music.youtube.com/watch?v=1"))
        assertTrue(Links.isYouTube(Links.target("lofi beats")))
        assertFalse(Links.isYouTube("https://notyoutube.com/watch"))
        assertFalse(Links.isYouTube("https://evil.com/youtube.com/"))
    }

    @Test fun `names the site`() {
        assertEquals("youtube.com", Links.site("https://m.youtube.com/watch?v=1"))
        assertNull(Links.site("ytsearch20:x"))
    }

    @Test fun `durations and sizes`() {
        assertEquals("1:02:03", formatDuration(3723.4))
        assertEquals("0:19", formatDuration(19.0))
        assertNull(formatDuration(0.0))
        assertEquals("1.5 MB", formatBytes(1.5 * 1024 * 1024))
        assertEquals("512 B", formatBytes(512))
        assertNull(formatBytes(null))
    }
}
