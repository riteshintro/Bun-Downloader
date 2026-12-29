package io.github.riteshintro.bundownloader.engine

import java.io.File
import java.io.IOException

/** Runs FFmpeg by itself, for conversions and recordings. Downloads leave it to yt-dlp. */
class Ffmpeg(private val engine: YtDlpEngine) {
    suspend fun run(args: List<String>, onLine: (String) -> Unit = {}) {
        val result = ProgramRunner(engine.prepare()).program("ffmpeg", args, onLine)
        if (result.code != 0) throw IOException(reason(result.stderr))
    }

    /** What is in a file, as ffprobe's JSON. */
    suspend fun probe(file: File): String {
        val answer = StringBuilder()
        val args = listOf("-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", file.path)
        val result = ProgramRunner(engine.prepare()).program("ffprobe", args) { answer.appendLine(it) }
        if (result.code != 0) throw IOException("Couldn't read this file. Is it a video or a song?")
        return answer.toString()
    }

    companion object {
        private val GENERAL = Regex("^(Conversion failed|Error (opening output|while|closing)|Terminating thread|Nothing was written)", RegexOption.IGNORE_CASE)

        /** The first line that names the cause; later ones mostly repeat it in general words. */
        fun reason(stderr: String): String {
            val lines = stderr.lines().map { it.trim().replace(Regex("""^(\[[^]]+]\s*)+"""), "") }.filter { it.isNotEmpty() }
            return lines.firstOrNull { !GENERAL.containsMatchIn(it) } ?: lines.firstOrNull() ?: "FFmpeg failed"
        }
    }
}
