package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.Serializable

/** What a download becomes. [maxHeight]: the short side of the picture, so an upright video counts the same way. */
@Serializable
enum class Quality(val label: String, val note: String, val audio: Boolean = false, val maxHeight: Int? = null) {
    BEST("Best", "The highest quality there is"),
    P1080("1080p", "Full HD", maxHeight = 1080),
    P720("720p", "Good on a phone, smaller", maxHeight = 720),
    P480("480p", "Saves mobile data", maxHeight = 480),
    M4A("M4A", "Sound only, not converted", audio = true),
    MP3("MP3", "Sound only, plays everywhere", audio = true),
}
