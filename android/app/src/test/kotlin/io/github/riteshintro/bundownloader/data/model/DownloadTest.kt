package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DownloadTest {
    @Test fun `old history does not claim the requested resolution`() {
        val old = Json.decodeFromString<Download>(
            """{"id":"1","url":"https://example.com/video","title":"Clip","quality":"P1080","status":"DONE"}""",
        )

        assertNull(old.videoResolution)
        assertEquals(Quality.P1080, old.quality)
        assertEquals("Video", old.savedDetails)
        assertEquals("MP3", old.copy(quality = Quality.MP3).savedDetails)
    }

    @Test fun `saved dimensions survive reopening history`() {
        val download = Download(
            id = "1",
            url = "https://example.com/video",
            title = "Clip",
            quality = Quality.P1080,
            status = DownloadStatus.DONE,
            videoResolution = VideoResolution(320, 240),
        )

        val restored = Json.decodeFromString<Download>(Json.encodeToString(download))
        assertEquals("320×240", restored.savedDetails)
        assertEquals("Live recording · 320×240", restored.copy(live = true).savedDetails)
    }
}
