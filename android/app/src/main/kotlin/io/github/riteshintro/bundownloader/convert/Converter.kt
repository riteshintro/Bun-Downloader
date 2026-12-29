package io.github.riteshintro.bundownloader.convert

import android.content.Context
import android.net.Uri
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.engine.Ffmpeg
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/** Converts one file with FFmpeg. */
class Converter(private val context: Context, private val ffmpeg: Ffmpeg) {
    /** Works in [folder] and returns the finished file. The original stays as it is. */
    suspend fun convert(d: Download, folder: File, onProgress: (percent: Float, secondsLeft: Double?) -> Unit): File {
        val options = checkNotNull(d.convert)
        // ponytail: FFmpeg can't open Android's file addresses, so it gets a copy, which needs that much free space.
        val input = File(folder, "input").also { copyIn(Uri.parse(d.url), it) }
        val probe = Probe.parse(ffmpeg.probe(input))
        if (options.target.audio && probe.audio.isEmpty()) throw IOException("This file has no sound to convert.")
        if (options.target == ConvertTarget.MP4 && probe.video == null) throw IOException("This file has no video to convert.")

        val out = File(folder, "out").apply { deleteRecursively(); mkdirs() }
        val name = d.title.substringBeforeLast('.').replace(Regex("""[\\/:*?"<>|\p{Cntrl}]"""), "_").trim().take(120).ifEmpty { "Converted" }
        val extension = options.target.extension ?: d.title.substringAfterLast('.', "mkv").lowercase()
        val file = File(out, "$name.$extension")
        val length = ConvertPlan.length(probe, options)
        var at = 0.0
        ffmpeg.run(ConvertPlan.args(probe, options, input.path, file.path)) { line ->
            val value = line.substringAfter('=').trim()
            when (line.substringBefore('=')) {
                "out_time_us" -> at = (value.toDoubleOrNull() ?: 0.0) / 1_000_000
                "speed" -> if (length > 0) { // "2.41x"
                    val speed = value.removeSuffix("x").toDoubleOrNull() ?: 0.0
                    onProgress((at / length * 100).coerceIn(0.0, 100.0).toFloat(), if (speed > 0) (length - at).coerceAtLeast(0.0) / speed else null)
                }
            }
        }
        input.delete()
        if (file.length() == 0L) throw IOException("FFmpeg made an empty file")
        return file
    }

    private suspend fun copyIn(from: Uri, to: File) = withContext(Dispatchers.IO) {
        val source = try {
            context.contentResolver.openInputStream(from)
        } catch (e: Exception) { // gone, or the permission for it is
            throw IOException("This file can't be opened any more. Choose it again.", e)
        } ?: throw IOException("This file can't be opened any more. Choose it again.")
        source.use { input ->
            to.outputStream().use { output ->
                val buffer = ByteArray(1 shl 18)
                while (true) {
                    ensureActive()
                    val n = input.read(buffer)
                    if (n < 0) break
                    output.write(buffer, 0, n)
                }
            }
        }
    }
}
