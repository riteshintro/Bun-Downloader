package io.github.riteshintro.bundownloader.convert

import io.github.riteshintro.bundownloader.data.model.ConvertOptions
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.SoundQuality
import io.github.riteshintro.bundownloader.data.model.VideoSize
import io.github.riteshintro.bundownloader.engine.Ffmpeg
import io.github.riteshintro.bundownloader.util.parseClock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConvertPlanTest {
    // As ffprobe writes it: many numbers as text.
    private fun probe(video: String = "h264", audio: String = "aac", width: Int = 1920, height: Int = 1080) = Probe.parse(
        """{"streams":[
            {"index":0,"codec_type":"video","codec_name":"$video","width":$width,"height":$height,"pix_fmt":"yuv420p","disposition":{"attached_pic":0}},
            {"index":1,"codec_type":"audio","codec_name":"$audio","sample_rate":"44100","channels":2,"sample_fmt":"fltp"},
            {"index":2,"codec_type":"data"}
        ],"format":{"duration":"100.5","bit_rate":"900000"}}""",
    )
    private val song = Probe.parse(
        """{"streams":[
            {"index":0,"codec_type":"audio","codec_name":"flac","sample_rate":"96000","channels":2,"sample_fmt":"s32","bits_per_raw_sample":"24"},
            {"index":1,"codec_type":"video","codec_name":"mjpeg","width":500,"height":500,"disposition":{"attached_pic":1}}
        ],"format":{"duration":"200"}}""",
    )
    private fun args(p: Probe, o: ConvertOptions, out: String = "/o/a.mp4") = ConvertPlan.args(p, o, "/i/input", out)
    private fun List<String>.after(option: String) = this[indexOf(option) + 1]

    @Test fun `what plays everywhere already is copied`() {
        val a = args(probe(), ConvertOptions())
        assertEquals("copy", a.after("-c:v"))
        assertEquals("copy", a.after("-c:a:0"))
        assertFalse("0:2" in a) // no data track
        assertEquals("/o/a.mp4", a.last())
    }

    @Test fun `other videos are converted, and only made smaller`() {
        assertEquals("libx264", args(probe("vp9", "opus"), ConvertOptions()).after("-c:v"))
        assertTrue(args(probe(), ConvertOptions(maxHeight = 720)).after("-vf").contains("720"))
        assertFalse(args(probe("vp9", height = 480, width = 640), ConvertOptions(maxHeight = 720)).after("-vf").contains("720"))
        assertEquals("28", args(probe(), ConvertOptions(size = VideoSize.SMALL)).after("-crf"))
    }

    @Test fun `a wished size is kept`() {
        val a = args(probe(), ConvertOptions(size = VideoSize.FIT, fitMb = 16))
        val kbps = a.after("-b:v").removeSuffix("k").toInt() + a.after("-b:a:0").removeSuffix("k").toInt()
        assertTrue("$kbps kbit/s", kbps * 1000 / 8 * 100.5 < 16_000_000)
        assertTrue(a.after("-vf").contains("480")) // too few bits for a bigger picture
    }

    @Test fun `songs keep their cover and their depth`() {
        val mp3 = args(song, ConvertOptions(ConvertTarget.MP3), "/o/a.mp3")
        assertEquals("libmp3lame", mp3.after("-c:a"))
        assertTrue("0:1" in mp3 && "attached_pic" in mp3)
        val wav = args(song, ConvertOptions(ConvertTarget.WAV), "/o/a.wav")
        assertEquals("pcm_s24le", wav.after("-c:a"))
        assertFalse("0:1" in wav)
        assertEquals("48000", args(song, ConvertOptions(ConvertTarget.MP3, loud = true), "/o/a.mp3").after("-ar"))
        assertEquals("copy", args(probe(), ConvertOptions(ConvertTarget.M4A), "/o/a.m4a").after("-c:a"))
        assertEquals("aac", args(probe(), ConvertOptions(ConvertTarget.M4A, sound = SoundQuality.SMALL), "/o/a.m4a").after("-c:a"))
    }

    @Test fun `cuts only inside the file`() {
        val o = ConvertOptions(ConvertTarget.CUT, start = 10.0, end = 500.0)
        assertEquals(10.0 to 100.5, ConvertPlan.cut(probe(), o))
        val a = args(probe(), o, "/o/a.MKV")
        assertTrue(a.indexOf("-ss") < a.indexOf("-i"))
        assertEquals("10.000", a.after("-ss"))
        assertEquals("copy", a.after("-c"))
        assertNull(ConvertPlan.cut(probe(), ConvertOptions(start = 0.0, end = 100.5)))
        assertNull(ConvertPlan.cut(probe(), ConvertOptions(start = 50.0, end = 20.0)))
        assertEquals(90.5, ConvertPlan.length(probe(), o), 0.01)
        assertEquals("libx264", args(probe(), o.copy(target = ConvertTarget.MP4)).after("-c:v")) // exact, so not a copy
    }

    @Test fun `reads times and names the cause of an error`() {
        assertEquals(90.0, parseClock("1:30"))
        assertEquals(3723.5, parseClock("1:02:03.5"))
        for (bad in listOf("", "a", "1:", ":5", "1:2:3:4", "-5", "1e9")) assertNull(bad, parseClock(bad))
        val stderr = "[vist#0:0/h264 @ 0x7f] Unknown encoder 'x'\nError opening output file a.mp4.\nConversion failed!\n"
        assertEquals("Unknown encoder 'x'", Ffmpeg.reason(stderr))
        assertEquals("Conversion failed!", Ffmpeg.reason("Conversion failed!"))
    }
}
