package io.github.riteshintro.bundownloader.convert

import io.github.riteshintro.bundownloader.data.model.*
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class TempRealConvertTest {
    @get:Rule val temp = TemporaryFolder()
    private val probeExe = System.getenv("BUN_ANDROID_TEST_FFPROBE") ?: "ffprobe"
    private fun run(cmd: List<String>): Pair<Int, String> {
        val p = ProcessBuilder(cmd).redirectErrorStream(true).start()
        val text = p.inputStream.bufferedReader().readText()
        return p.waitFor() to text
    }
    private fun probe(f: File) = Probe.parse(run(listOf(probeExe, "-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", f.path)).second)

    @Test fun all() {
        val fixturePath = System.getenv("BUN_ANDROID_CONVERSION_FIXTURES")
        assumeTrue("Set BUN_ANDROID_CONVERSION_FIXTURES to run the host FFmpeg tests", !fixturePath.isNullOrBlank())
        val dir = File(checkNotNull(fixturePath))
        val output = temp.newFolder("out")
        val T = ConvertTarget.entries
        val cases = buildList {
            for (f in listOf("a.mp4", "b.mkv", "c.mp4")) {
                for (s in VideoSize.entries) add(f to ConvertOptions(size = s, fitMb = 1))
                add(f to ConvertOptions(maxHeight = 360))
                add(f to ConvertOptions(start = 1.0, end = 2.5))
                add(f to ConvertOptions(ConvertTarget.CUT, start = 1.0))
            }
            for (f in listOf("a.mp4", "b.mkv", "d.flac")) for (t in listOf(ConvertTarget.MP3, ConvertTarget.M4A, ConvertTarget.WAV, ConvertTarget.FLAC)) {
                add(f to ConvertOptions(t)); add(f to ConvertOptions(t, sound = SoundQuality.SMALL, loud = true, start = 1.0, end = 3.0))
            }
            add("d.flac" to ConvertOptions(ConvertTarget.CUT, end = 2.0))
        }
        val bad = mutableListOf<String>()
        cases.forEachIndexed { i, (name, o) ->
            val f = File(dir, name); val p = probe(f)
            val out = File(output, "$i.${o.target.extension ?: f.extension}")
            val (code, text) = run(listOf("ffmpeg") + ConvertPlan.args(p, o, f.path, out.path))
            if (code != 0) { bad += "$i $name $o\n$text"; return@forEachIndexed }
            val r = probe(out)
            val want = ConvertPlan.length(p, o); val got = r.format.duration ?: 0.0
            println("$i $name ${o.target} ${o.size} h=${o.maxHeight} -> ${r.streams.map { "${it.type}:${it.codec}:${it.width}x${it.height}:${it.pixels}" }} $got s (want $want) ${out.length()}")
            if (o.target != ConvertTarget.CUT && Math.abs(want - got) > 0.3) bad += "$i $name $o length $got, wanted $want"
            if ("out_time_us" !in text || "speed" !in text) bad += "$i no progress"
        }
        assertEquals(emptyList<String>(), bad)
    }
}
