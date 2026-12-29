package io.github.riteshintro.bundownloader.download

import io.github.riteshintro.bundownloader.data.JsonStore
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.Settings
import io.github.riteshintro.bundownloader.engine.Ffmpeg
import io.github.riteshintro.bundownloader.engine.YtDlpArgs
import io.github.riteshintro.bundownloader.engine.YtDlpEngine
import io.github.riteshintro.bundownloader.engine.YtDlpEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/** Gets videos and songs, and records live streams. [Change] is what the list shows meanwhile. */
class VideoWorker(private val engine: YtDlpEngine, private val ffmpeg: Ffmpeg, private val settings: JsonStore<Settings>) {
    fun interface Change { operator fun invoke(how: (Download) -> Download) }

    /** It turned out to be a live stream, which needs [record]. Known in advance only after a lookup. */
    class IsLive : Exception()

    private val recordings = ConcurrentHashMap<String, CompletableDeferred<Unit>>()

    suspend fun download(d: Download, folder: File, change: Change): File {
        val s = settings.value
        val progress = ProgressOfParts(d.quality.audio)
        var request = YtDlpArgs.Request(
            url = d.url,
            quality = d.quality,
            folder = folder.path,
            connections = s.connections,
            // YouTube's addresses in a saved answer run out after some hours.
            infoFile = d.infoFile?.let(::File)?.takeIf { it.exists() && System.currentTimeMillis() - it.lastModified() < INFO_MAX_AGE }?.path,
            subtitles = if (s.subtitles) Locale.getDefault().language else null,
            sponsorBlock = s.sponsorBlock,
        )
        while (true) {
            try {
                return engine.download(request) { event ->
                    change { it.with(event, progress) }
                    if (event is YtDlpEvent.Meta && event.live) throw IsLive()
                }
            } catch (e: IOException) {
                val extras = request.subtitles != null || request.sponsorBlock
                request = when {
                    // These are extras: when they fail, the video still comes.
                    extras && EXTRAS.containsMatchIn(e.message.orEmpty()) -> request.copy(subtitles = null, sponsorBlock = false)
                    request.infoFile != null -> request.copy(infoFile = null) // the saved answer is stale: ask again
                    else -> throw e
                }
            }
        }
    }

    /** Records until the stream ends, or [stopAndSave]. What an earlier, cut off recording left is saved instead. */
    suspend fun record(d: Download, folder: File, change: Change): File {
        if (part(folder) != null) return saveRecording(folder)
        val stop = CompletableDeferred<Unit>()
        recordings[d.id] = stop
        try {
            return coroutineScope {
                // A live stream comes in order, one piece at a time.
                val request = YtDlpArgs.Request(d.url, d.quality, folder.path)
                val work = async {
                    try {
                        engine.download(request) { event -> change { it.with(event, null) } }
                    } catch (e: IOException) {
                        if (part(folder) == null) throw e
                        null // the connection broke: what is there gets saved
                    }
                }
                val size = launch {
                    while (true) {
                        delay(1000)
                        val bytes = part(folder)?.length() ?: continue
                        change { it.copy(bytes = bytes, liveSince = if (it.liveSince == 0L) System.currentTimeMillis() else it.liveSince) }
                    }
                }
                val whole = select { work.onAwait { it }; stop.onAwait { null } }
                size.cancel()
                work.cancelAndJoin()
                whole ?: saveRecording(folder)
            }
        } finally {
            recordings.remove(d.id)
        }
    }

    fun stopAndSave(id: String) {
        recordings[id]?.complete(Unit)
    }

    // yt-dlp records into "….part" as MPEG-TS, which can end anywhere. Its video and sound move unchanged into an MP4.
    private suspend fun saveRecording(folder: File): File {
        val part = part(folder) ?: throw IOException("Nothing was recorded yet.")
        val file = File(folder, part.name.removeSuffix(".part").substringBeforeLast('.') + ".saved.mp4")
        ffmpeg.run(
            listOf("-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", part.path) +
                listOf("-map", "0:v?", "-map", "0:a?", "-c", "copy", "-movflags", "+faststart", file.path),
        )
        if (file.length() == 0L) throw IOException("The recording has nothing to play yet.")
        val whole = File(folder, file.name.removeSuffix(".saved.mp4") + ".mp4")
        if (!file.renameTo(whole)) throw IOException("Couldn't save the recording")
        return whole
    }

    private fun part(folder: File) = folder.listFiles()?.filter { it.name.endsWith(".part") && it.length() > 0 }?.maxByOrNull { it.length() }

    private fun Download.with(event: YtDlpEvent, progress: ProgressOfParts?) = when (event) {
        is YtDlpEvent.Progress ->
            if (progress == null) this
            else copy(percent = progress.of(event), bytesPerSecond = event.bytesPerSecond, secondsLeft = event.secondsLeft)
        is YtDlpEvent.Meta -> copy(
            title = event.title ?: title,
            artist = event.artist ?: artist,
            duration = event.duration ?: duration,
            thumbnail = thumbnail ?: event.thumbnail,
        )
        is YtDlpEvent.Step -> copy(bytesPerSecond = null, secondsLeft = null)
        is YtDlpEvent.Saved -> this
    }

    private companion object {
        const val INFO_MAX_AGE = 60 * 60_000L
        val EXTRAS = Regex("subtitles|sponsorblock", RegexOption.IGNORE_CASE)
    }
}

/**
 * One bar for a video's two streams, which arrive one after the other.
 * ponytail: the picture counts as the first 90 percent, whatever the real sizes are.
 */
class ProgressOfParts(private val audio: Boolean) {
    private val streams = LinkedHashSet<String?>()

    fun of(event: YtDlpEvent.Progress): Float {
        streams += event.stream
        return when {
            audio -> event.percent
            streams.size == 1 -> event.percent * 0.9f
            else -> 90 + event.percent * 0.1f
        }
    }
}
