package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.Serializable

@Serializable
data class Settings(
    val quality: Quality = Quality.P1080,
    val parallel: Int = 2, // downloads at once
    val connections: Int = 4, // pieces of one video fetched at once
    val subtitles: Boolean = false, // in the phone's language, inside the video
    val sponsorBlock: Boolean = false, // cut paid spots out
    val blockAds: Boolean = true, // on the YouTube tabs
    val useSignIn: Boolean = false, // downloads use the YouTube tab's sign-in
    val engineCheckedAt: Long = 0, // the last look for a newer yt-dlp
)
