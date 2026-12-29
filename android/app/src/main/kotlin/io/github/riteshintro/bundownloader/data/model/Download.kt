package io.github.riteshintro.bundownloader.data.model

import kotlinx.serialization.Serializable

@Serializable
enum class DownloadStatus { QUEUED, DOWNLOADING, SAVING, PAUSED, DONE, FAILED }

/** Something the app works on in the background: a video or song, a live recording, a torrent, or a file to convert. */
@Serializable
data class Download(
    val id: String,
    val url: String, // for a conversion, where the file is on this phone
    val title: String,
    val quality: Quality = Quality.BEST,
    val status: DownloadStatus = DownloadStatus.QUEUED,
    val thumbnail: String? = null,
    val artist: String? = null,
    val duration: Double? = null, // seconds
    val percent: Float = 0f,
    val bytesPerSecond: Double? = null,
    val secondsLeft: Double? = null,
    val error: String? = null,
    val infoFile: String? = null, // the lookup's saved answer, used while fresh so the download starts faster
    val addedAt: Long = 0,
    val live: Boolean = false, // recorded until "Stop and save" or the stream's end
    val liveSince: Long = 0,
    val bytes: Long? = null, // a recording has no percent: how much is there
    val torrent: TorrentChoice? = null,
    val peers: Int? = null,
    val convert: ConvertOptions? = null,
    val videoResolution: VideoResolution? = null,
) {
    val isActive
        get() = status == DownloadStatus.QUEUED || status == DownloadStatus.DOWNLOADING || status == DownloadStatus.SAVING
    val audio get() = convert?.target?.audio ?: (torrent == null && quality.audio)
    val savedDetails: String
        get() {
            val kind = when {
                convert != null -> convert.target.label
                torrent != null -> "Torrent"
                live -> "Live recording"
                audio -> quality.label
                else -> null
            }
            val resolution = videoResolution?.let { "${it.width}×${it.height}" }
            return listOfNotNull(kind, resolution).joinToString(" · ").ifEmpty { "Video" }
        }

    /** Whether a library entry came from this one. A torrent can bring several. */
    fun made(track: Track) = track.id == id || track.id.startsWith("$id-")
}

@Serializable
data class VideoResolution(val width: Int, val height: Int)

/** A torrent by its hash, and which of its files to get (their numbers in it). Its own file is kept by TorrentEngine. */
@Serializable
data class TorrentChoice(val hash: String, val files: List<Int>)
