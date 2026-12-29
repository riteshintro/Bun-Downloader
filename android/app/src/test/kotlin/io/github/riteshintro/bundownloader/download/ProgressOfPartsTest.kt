package io.github.riteshintro.bundownloader.download

import io.github.riteshintro.bundownloader.engine.YtDlpEvent
import org.junit.Assert.assertEquals
import org.junit.Test

class ProgressOfPartsTest {
    private fun at(stream: String, percent: Float) = YtDlpEvent.Progress(stream, percent, null, null)

    @Test fun `two streams make one bar`() {
        val video = ProgressOfParts(audio = false)
        assertEquals(45f, video.of(at("a.mp4", 50f)))
        assertEquals(95f, video.of(at("a.m4a", 50f)))
        assertEquals(50f, ProgressOfParts(audio = true).of(at("a.m4a", 50f)))
    }
}
