package io.github.riteshintro.bundownloader.engine

import io.github.riteshintro.bundownloader.data.model.Quality
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YtDlpArgsTest {
    private val tools = EngineTools("python", "/lib/libqjs.so", "/bin", "/cache", emptyMap())
    private val request = YtDlpArgs.Request("https://example.com/v", Quality.BEST, "/out", connections = 4)
    private fun download(quality: Quality, connections: Int = 4, info: String? = null) =
        YtDlpArgs.download(tools, request.copy(quality = quality, connections = connections, infoFile = info))

    @Test fun `a link can never be read as an option`() {
        assertEquals(listOf("--", "--exec=evil"), YtDlpArgs.lookup(tools, "--exec=evil", 1).takeLast(2))
        assertEquals(listOf("--", "https://example.com/v"), download(Quality.BEST).takeLast(2))
    }

    @Test fun `a saved answer replaces the link`() {
        val args = download(Quality.P720, info = "/lookups/1.json")
        assertEquals(listOf("--load-info-json", "/lookups/1.json"), args.takeLast(2))
        assertFalse("https://example.com/v" in args)
    }

    @Test fun `only QuickJS solves the scripts`() {
        val args = YtDlpArgs.lookup(tools, "x", 1)
        assertEquals("quickjs:/lib/libqjs.so", args[args.indexOf("--js-runtimes") + 1])
        assertTrue("--no-js-runtimes" in args)
    }

    @Test fun `quality decides the format`() {
        assertTrue("res:720,fps,vcodec:h264,acodec:aac" in download(Quality.P720))
        assertTrue("res,fps,vcodec:h264,acodec:aac" in download(Quality.BEST))
        assertTrue(download(Quality.MP3).containsAll(listOf("-x", "mp3", "--embed-thumbnail")))
        assertFalse("--embed-thumbnail" in download(Quality.BEST))
    }

    @Test fun `extras only when asked for`() {
        val plain = download(Quality.BEST)
        for (option in listOf("--embed-subs", "--sponsorblock-remove", "--cookies")) assertFalse(option, option in plain)
        val all = YtDlpArgs.download(tools, request.copy(subtitles = "de", sponsorBlock = true), cookies = "/c.txt")
        assertEquals("de", all[all.indexOf("--sub-langs") + 1])
        assertEquals("/c.txt", all[all.indexOf("--cookies") + 1])
        assertTrue("--sponsorblock-remove" in all)
        assertFalse("--embed-subs" in YtDlpArgs.download(tools, request.copy(quality = Quality.MP3, subtitles = "de")))
    }

    @Test fun `one connection leaves the streams whole`() {
        assertFalse("youtube:formats=dashy" in download(Quality.BEST, connections = 1))
        assertTrue("youtube:formats=dashy" in download(Quality.BEST, connections = 4))
    }
}
