package io.github.riteshintro.bundownloader.convert

import io.github.riteshintro.bundownloader.data.model.ConvertOptions
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.SoundQuality
import io.github.riteshintro.bundownloader.data.model.VideoSize
import java.util.Locale

/**
 * FFmpeg's options for one conversion. Plain functions, so tests can check them.
 * The rule, as in the Windows app: what can stay as it is, is copied, never converted again.
 */
object ConvertPlan {
    private val TEXT_SUBTITLES = setOf("subrip", "ass", "ssa", "webvtt", "mov_text", "text") // MP4 can't hold pictures
    private val HOLDS_COVER = setOf("mp3", "m4a", "flac", "mp4", "m4v", "mov", "mkv")

    /** The part to keep, or null for all of it. */
    fun cut(p: Probe, o: ConvertOptions): Pair<Double, Double>? {
        val length = p.format.duration ?: Double.MAX_VALUE
        val start = (o.start ?: 0.0).coerceAtLeast(0.0)
        val end = (o.end ?: length).coerceAtMost(length)
        return if (end > start && (start > 0 || end < length)) start to end else null
    }

    /** Seconds the result lasts, for the progress. */
    fun length(p: Probe, o: ConvertOptions): Double = cut(p, o)?.let { (from, to) -> to - from } ?: p.format.duration ?: 0.0

    fun args(p: Probe, o: ConvertOptions, input: String, output: String): List<String> = buildList {
        addAll(listOf("-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-progress", "pipe:1", "-nostats"))
        // Before -i: fast, and exact when it converts. A copied video starts at the full picture before the start.
        cut(p, o)?.let { (from, to) -> addAll(listOf("-ss", number(from), "-to", number(to))) }
        addAll(listOf("-i", input))
        addAll(
            when (o.target) {
                ConvertTarget.CUT -> copy(p, output.substringAfterLast('.').lowercase())
                ConvertTarget.MP4 -> video(p, o)
                else -> sound(p, o)
            },
        )
        add(output)
    }

    private fun copy(p: Probe, extension: String) = buildList {
        addAll(listOf("-map", "0", "-dn", "-ignore_unknown")) // no data tracks: some formats refuse them
        if (p.video == null && extension !in HOLDS_COVER) add("-vn")
        addAll(listOf("-c", "copy", "-avoid_negative_ts", "make_zero"))
        if (extension == "flac") addAll(listOf("-c:a", "flac")) // copied, it would still claim its old length; nothing is lost
    }

    private fun video(p: Probe, o: ConvertOptions) = buildList {
        val v = checkNotNull(p.video) { "This file has no video to convert." }
        val fit = o.size == VideoSize.FIT
        val sounds = if (fit) p.audio.take(1) else p.audio
        val subtitles = p.subtitles.filter { it.codec in TEXT_SUBTITLES }
        (listOf(v) + sounds + subtitles).forEach { addAll(listOf("-map", "0:${it.index}")) }

        val soundKbps = if (fit) FIT_SOUND_KBPS else 0
        val seconds = length(p, o).coerceAtLeast(1.0)
        // 8% below the limit: the container needs room, and x264 only comes close to what it is told.
        val fitKbps = ((o.fitMb * 8000 * 0.92) / seconds - soundKbps).coerceAtLeast(80.0).toInt()
        // At a low bitrate a smaller picture looks better than a blocky big one.
        val fitHeight = when {
            !fit || fitKbps >= 4500 -> null
            fitKbps >= 2500 -> 1080
            fitKbps >= 1200 -> 720
            fitKbps >= 600 -> 480
            else -> 360
        }
        val height = listOfNotNull(o.maxHeight, fitHeight).minOrNull()?.takeIf { it < v.shortSide }
        // H.264 of the usual kind plays everywhere already. A copy can't start at an exact time, though: that is "Just cut".
        val plays = v.codec == "h264" && (v.pixels == "yuv420p" || v.pixels == "yuvj420p")
        if (plays && height == null && cut(p, o) == null && (o.size == VideoSize.BEST || o.size == VideoSize.BALANCED)) {
            addAll(listOf("-c:v", "copy"))
        } else {
            // Decided on the picture as it is shown: phones save an upright video lying down, with a note to turn it.
            // Always even numbers, which H.264 needs.
            val scale = if (height == null) "scale=trunc(iw/2)*2:trunc(ih/2)*2"
            else "scale='if(gte(iw,ih),-2,$height)':'if(gte(iw,ih),$height,-2)'"
            addAll(listOf("-vf", scale, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p"))
            when (o.size) {
                VideoSize.BEST -> addAll(listOf("-crf", "18"))
                VideoSize.BALANCED -> addAll(listOf("-crf", "23"))
                VideoSize.SMALL -> addAll(listOf("-crf", "28"))
                VideoSize.FIT -> addAll(listOf("-b:v", "${fitKbps}k", "-maxrate", "${fitKbps}k", "-bufsize", "${fitKbps * 2}k"))
            }
        }
        sounds.forEachIndexed { i, a ->
            if (!fit && a.codec == "aac") addAll(listOf("-c:a:$i", "copy"))
            else addAll(listOf("-c:a:$i", "aac", "-b:a:$i", "${if (fit) soundKbps else (96 * a.channels).coerceAtMost(640)}k"))
        }
        if (fit) addAll(listOf("-ac", "2"))
        if (subtitles.isNotEmpty()) addAll(listOf("-c:s", "mov_text"))
        addAll(listOf("-movflags", "+faststart"))
    }

    private fun sound(p: Probe, o: ConvertOptions) = buildList {
        val a = checkNotNull(p.audio.firstOrNull()) { "This file has no sound to convert." }
        val cover = p.cover?.takeIf { o.target != ConvertTarget.WAV }
        addAll(listOf("-map", "0:${a.index}"))
        cover?.let { addAll(listOf("-map", "0:${it.index}")) }

        val loud = o.loud && (o.target == ConvertTarget.MP3 || o.target == ConvertTarget.M4A)
        val untouched = o.sound == SoundQuality.HIGH && !loud
        // loudnorm works at 192 kHz inside: back to the source's own rate (MP3 ends at 48 kHz).
        if (loud) addAll(listOf("-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "${a.rate?.takeIf { it <= 48000 } ?: 48000}"))
        when (o.target) {
            ConvertTarget.MP3 -> when {
                a.codec == "mp3" && untouched -> addAll(listOf("-c:a", "copy"))
                o.sound == SoundQuality.HIGH -> addAll(listOf("-c:a", "libmp3lame", "-q:a", "0"))
                else -> addAll(listOf("-c:a", "libmp3lame", "-b:a", if (o.sound == SoundQuality.STANDARD) "192k" else "128k"))
            }
            ConvertTarget.M4A -> {
                val perChannel = when (o.sound) { SoundQuality.HIGH -> 128; SoundQuality.STANDARD -> 96; SoundQuality.SMALL -> 64 }
                if (a.codec == "aac" && untouched) addAll(listOf("-c:a", "copy"))
                else addAll(listOf("-c:a", "aac", "-b:a", "${perChannel * a.channels}k"))
            }
            ConvertTarget.WAV -> addAll(listOf("-c:a", pcm(a)))
            else -> addAll(listOf("-c:a", "flac"))
        }
        cover?.let {
            val asItIs = it.codec == "mjpeg" || it.codec == "png"
            addAll(listOf("-c:v", if (asItIs) "copy" else "mjpeg", "-disposition:v:0", "attached_pic"))
        }
    }

    // At the source's own depth, so nothing is lost.
    private fun pcm(a: Probe.Stream): String {
        val format = a.sampleFormat.orEmpty()
        val bits = a.rawBits?.takeIf { it > 0 } ?: if (format.startsWith("s32")) 32 else 16
        return when {
            format.startsWith("flt") || format.startsWith("dbl") -> "pcm_f32le"
            bits > 24 -> "pcm_s32le"
            bits > 16 -> "pcm_s24le"
            else -> "pcm_s16le"
        }
    }

    private fun number(seconds: Double) = "%.3f".format(Locale.ROOT, seconds)

    private const val FIT_SOUND_KBPS = 96
}
