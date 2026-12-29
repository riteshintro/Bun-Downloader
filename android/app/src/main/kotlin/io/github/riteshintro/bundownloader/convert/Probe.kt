package io.github.riteshintro.bundownloader.convert

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** What ffprobe says is in a file. */
@Serializable
data class Probe(val streams: List<Stream> = emptyList(), val format: Container = Container()) {
    @Serializable
    data class Container(val duration: Double? = null, @SerialName("bit_rate") val bitRate: Double? = null)

    @Serializable
    data class Stream(
        val index: Int,
        @SerialName("codec_type") val type: String? = null,
        @SerialName("codec_name") val codec: String? = null,
        val width: Int = 0,
        val height: Int = 0,
        @SerialName("pix_fmt") val pixels: String? = null,
        @SerialName("sample_rate") val rate: Int? = null,
        val channels: Int = 2,
        @SerialName("sample_fmt") val sampleFormat: String? = null,
        @SerialName("bits_per_raw_sample") val rawBits: Int? = null,
        val disposition: Map<String, Int> = emptyMap(),
    ) {
        val isCover get() = disposition["attached_pic"] == 1
        val shortSide get() = minOf(width, height)
    }

    /** Album art looks like a video of one picture; it is none. */
    val video get() = streams.find { it.type == "video" && !it.isCover && it.shortSide > 0 }
    val audio get() = streams.filter { it.type == "audio" }
    val cover get() = streams.find { it.type == "video" && it.isCover }
    val subtitles get() = streams.filter { it.type == "subtitle" }

    companion object {
        // Lenient: ffprobe writes many numbers as text ("44100").
        private val JSON = Json { ignoreUnknownKeys = true; coerceInputValues = true; isLenient = true }
        fun parse(text: String): Probe = JSON.decodeFromString(text)
    }
}
