package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.Serializable

/** A saved video or song in the offline library. Clearing the downloads list leaves it here. */
@Serializable
data class Track(
    val id: String, // the download's
    val uri: String, // where Android keeps the file (MediaStore)
    val title: String,
    val audio: Boolean,
    val url: String,
    val artist: String? = null,
    val duration: Double? = null, // seconds
    val cover: String? = null, // a picture on this phone
    val addedAt: Long = 0,
    val position: Long = 0, // where a video was left, in milliseconds
)
