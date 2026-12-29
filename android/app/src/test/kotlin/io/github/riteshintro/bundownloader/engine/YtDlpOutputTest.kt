package io.github.riteshintro.bundownloader.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class YtDlpOutputTest {
    private fun progress(json: String, size: String = "") =
        YtDlpOutput.parse("${YtDlpArgs.PROGRESS}$json\t$size") as YtDlpEvent.Progress

    @Test fun `progress uses the exact size before yt-dlp's estimate`() {
        val p = progress("""{"status":"downloading","filename":"a","downloaded_bytes":500,"total_bytes_estimate":9000,"speed":100.0,"eta":85}""", "1000")
        assertEquals(50f, p.percent)
        assertEquals(5.0, p.secondsLeft!!, 0.01)
    }

    @Test fun `progress copes with missing and odd values`() {
        assertEquals(0f, progress("""{"status":"downloading","speed":null}""").percent)
        assertEquals(100f, progress("""{"status":"downloading","downloaded_bytes":1200,"total_bytes":1000}""").percent)
        assertEquals(100f, progress("""{"status":"finished"}""").percent)
        assertNull(YtDlpOutput.parse("${YtDlpArgs.PROGRESS}not json"))
        assertNull(YtDlpOutput.parse("[download] Destination: x"))
    }

    @Test fun `details and the finished file`() {
        val meta = YtDlpOutput.parse("""${YtDlpArgs.META}{"title":"Söng 🎵","channel":"C","duration":19}""") as YtDlpEvent.Meta
        assertEquals("Söng 🎵" to "C", meta.title to meta.artist)
        assertFalse(meta.live)
        assertTrue((YtDlpOutput.parse("""${YtDlpArgs.META}{"title":"T","is_live":true}""") as YtDlpEvent.Meta).live)
        assertEquals(YtDlpEvent.Saved("/a b/c.mp4"), YtDlpOutput.parse("${YtDlpArgs.FILE}/a b/c.mp4"))
    }

    @Test fun `errors say what to do`() {
        val stderr = "WARNING: HTTP Error 429: Too Many Requests\nERROR: [youtube] abc: Something failed\n"
        assertTrue(YtDlpOutput.friendly(YtDlpOutput.lastError(stderr)).contains("limiting requests"))
        assertEquals("boom", YtDlpOutput.friendly(YtDlpOutput.lastError("ERROR: boom")))
        assertTrue(YtDlpOutput.friendly("Sign in to confirm you’re not a bot").contains("sign-in"))
        assertEquals("The download failed", YtDlpOutput.lastError(""))
    }
}
