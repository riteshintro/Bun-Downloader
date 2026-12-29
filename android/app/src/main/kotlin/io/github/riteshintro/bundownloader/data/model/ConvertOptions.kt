package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.Serializable

@Serializable
enum class ConvertTarget(val label: String, val extension: String?, val audio: Boolean, val help: String) {
    MP4("MP4", "mp4", false, "H.264 video with AAC sound. Plays on phones, TVs and in any video editor."),
    MP3("MP3", "mp3", true, "Sound only. Small, and plays on everything."),
    M4A("M4A", "m4a", true, "Sound only. A bit better than MP3 at the same size."),
    WAV("WAV", "wav", true, "Uncompressed sound, best for editing. Files get big."),
    FLAC("FLAC", "flac", true, "Lossless sound, at about half the size of WAV."),
    CUT("Just cut", null, false, "Keeps the format and full quality, cut to the part you choose. A video may start a few seconds early."),
}

@Serializable
enum class VideoSize(val label: String) { BEST("Best quality"), BALANCED("Balanced"), SMALL("Small"), FIT("Fit a size") }

@Serializable
enum class SoundQuality(val label: String) { HIGH("High"), STANDARD("Standard"), SMALL("Small") }

@Serializable
data class ConvertOptions(
    val target: ConvertTarget = ConvertTarget.MP4,
    val maxHeight: Int? = null, // the picture's short side
    val size: VideoSize = VideoSize.BALANCED,
    val fitMb: Int = 16, // with FIT: at most this big
    val sound: SoundQuality = SoundQuality.HIGH, // MP3 and M4A
    val loud: Boolean = false, // MP3 and M4A: evens out the loudness
    val start: Double? = null, // seconds; the part to keep
    val end: Double? = null,
)
