package io.github.riteshintro.bundownloader.download

import android.content.Context
import android.net.Uri
import android.util.Log
import io.github.riteshintro.bundownloader.convert.Converter
import io.github.riteshintro.bundownloader.data.JsonStore
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.DownloadStatus
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.data.model.Settings
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.data.model.VideoResolution
import io.github.riteshintro.bundownloader.engine.YtDlpArgs
import io.github.riteshintro.bundownloader.engine.YtDlpOutput
import io.github.riteshintro.bundownloader.torrent.TorrentEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import java.io.File
import java.io.IOException

/** The queue: runs a few downloads at once and the next one when one ends, and puts what they made in the library. */
class DownloadManager(
    private val context: Context,
    private val videos: VideoWorker,
    private val torrents: TorrentEngine,
    private val converter: Converter,
    private val saver: MediaSaver,
    private val notifications: DownloadNotifications,
    private val downloads: JsonStore<List<Download>>,
    private val library: JsonStore<List<Track>>,
    private val settings: JsonStore<Settings>,
    private val scope: CoroutineScope,
) {
    private class Running(val job: Job, val lane: Lane)
    private enum class Lane { DOWNLOAD, LIVE, CONVERT }

    /** A finished file, and its folder below "Bun Downloader". */
    private class Made(val file: File, val path: String = "")
    private class Saved(val track: Track, val videoResolution: VideoResolution?)

    private val running = HashMap<String, Running>() // guarded by this
    private val folders = File(context.noBackupFilesDir, "downloads")
    private val covers = File(context.filesDir, "covers").apply { mkdirs() }

    init {
        // The app was closed in the middle: these wait again, and go on with the parts they have.
        downloads.update { list -> list.map { if (it.isActive) it.copy(status = DownloadStatus.QUEUED) else it } }
        scope.launch(Dispatchers.IO) { readSavedResolutions() }
    }

    /** Fills in history from older builds when the saved video is still in the library. */
    private fun readSavedResolutions() {
        val tracks = library.value.filterNot { it.audio }.associateBy { it.id }
        val resolutions = buildMap {
            for (d in downloads.value) {
                if (d.status != DownloadStatus.DONE || d.videoResolution != null) continue
                val track = tracks[d.id] ?: continue
                val resolution = MediaInfo.read(context, Uri.parse(track.uri))?.videoResolution ?: continue
                put(d.id, resolution)
            }
        }
        if (resolutions.isEmpty()) return
        downloads.update { list ->
            list.map { d ->
                val resolution = resolutions[d.id]
                if (d.status == DownloadStatus.DONE && d.videoResolution == null && resolution != null) {
                    d.copy(videoResolution = resolution)
                } else d
            }
        }
    }

    /** Leaves out what is in the list already and still works or waits. Returns how many are new. */
    fun add(new: List<Download>): Int {
        val here = downloads.value.filter { it.isActive || it.status == DownloadStatus.PAUSED }.map(::sameness).toSet()
        val fresh = new.filter { it.convert != null || sameness(it) !in here }
        downloads.update { fresh.asReversed() + it } // newest first
        startWaiting()
        return fresh.size
    }

    private fun sameness(d: Download) = Triple(d.torrent?.hash ?: d.url, d.quality, d.convert)

    /** Starts what waits while there is room. Android allows it from the background only while something still runs. */
    @Synchronized
    fun startWaiting() {
        // A live stream doesn't wait, and conversions, which use the whole processor, go one by one.
        val room = mutableMapOf(Lane.DOWNLOAD to settings.value.parallel, Lane.LIVE to Int.MAX_VALUE, Lane.CONVERT to 1)
        running.values.forEach { room[it.lane] = room.getValue(it.lane) - 1 }
        for (d in downloads.value.asReversed()) {
            val lane = if (d.convert != null) Lane.CONVERT else if (d.live) Lane.LIVE else Lane.DOWNLOAD
            if (d.status != DownloadStatus.QUEUED || d.id in running || room.getValue(lane) <= 0) continue
            room[lane] = room.getValue(lane) - 1
            running[d.id] = Running(scope.launch(Dispatchers.IO) { run(d.id) }, lane)
        }
        if (running.isNotEmpty()) DownloadService.start(context)
    }

    /** A live recording can't pause, as the stream goes on without it: it is saved instead. */
    fun pause(id: String) {
        val d = downloads.value.find { it.id == id } ?: return
        if (d.live && d.status == DownloadStatus.DOWNLOADING) return videos.stopAndSave(id)
        change(id) {
            val stops = it.status == DownloadStatus.QUEUED || it.status == DownloadStatus.DOWNLOADING // saving takes a moment only
            if (stops) it.copy(status = DownloadStatus.PAUSED, bytesPerSecond = null, secondsLeft = null, peers = null) else it
        }
        if (downloads.value.any { it.id == id && it.status == DownloadStatus.PAUSED }) job(id)?.cancel()
    }

    fun pauseAll() = downloads.value.filter { it.isActive }.forEach { pause(it.id) }

    /** Goes on with a paused one, or tries a failed one again. */
    fun resume(id: String) {
        change(id) { it.copy(status = DownloadStatus.QUEUED, error = null) }
        startWaiting()
    }

    /** Takes it off the list. A finished file stays, here and in the library. */
    fun remove(id: String) {
        val job = job(id)
        val removed = downloads.value.find { it.id == id }
        downloads.update { list -> list.filter { it.id != id } }
        scope.launch(Dispatchers.IO) {
            job?.cancelAndJoin()
            folder(id).deleteRecursively()
            removed?.let(::forget)
        }
    }

    fun clearFinished(conversions: Boolean) =
        downloads.update { list -> list.filter { it.status != DownloadStatus.DONE || (it.convert != null) != conversions } }

    fun deleteTrack(track: Track) {
        library.update { list -> list.filter { it.id != track.id } }
        scope.launch(Dispatchers.IO) {
            saver.delete(track.uri)
            track.cover?.let { File(it).delete() }
        }
    }

    private suspend fun run(id: String) {
        try {
            val d = downloads.value.find { it.id == id } ?: return
            change(id) { if (it.status == DownloadStatus.QUEUED) it.copy(status = DownloadStatus.DOWNLOADING) else it }
            val folder = folder(id).apply { mkdirs() }
            val made = work(d, folder)
            change(id) {
                if (it.status != DownloadStatus.DOWNLOADING) it // paused in this very moment
                else it.copy(status = DownloadStatus.SAVING, percent = 100f, bytesPerSecond = null, secondsLeft = null, peers = null)
            }
            val now = downloads.value.find { it.id == id } ?: d
            val saved = made.mapIndexedNotNull { i, one -> save(now, one, if (made.size == 1) id else "$id-$i", folder) }
            val tracks = saved.map { it.track }
            library.update { list -> tracks + list.filter { old -> tracks.none { it.id == old.id } } }
            val resolution = if (made.size == 1) saved.singleOrNull()?.videoResolution else null
            change(id) { it.copy(status = DownloadStatus.DONE, videoResolution = resolution) }
            folder.deleteRecursively()
            forget(now)
            notifications.finished(now, inLibrary = tracks.isNotEmpty())
        } catch (e: CancellationException) {
            throw e // pause and remove have set what the list shows
        } catch (e: Exception) {
            Log.w("BunDownloader", "Download failed", e)
            val message = YtDlpOutput.friendly(e.message ?: e.toString())
            change(id) { it.copy(status = DownloadStatus.FAILED, error = message, infoFile = null, bytesPerSecond = null, secondsLeft = null, peers = null) }
        } finally {
            synchronized(this) { running.remove(id) }
            startWaiting()
        }
    }

    private suspend fun work(d: Download, folder: File): List<Made> {
        val change = VideoWorker.Change { how -> change(d.id) { if (it.status == DownloadStatus.DOWNLOADING) how(it) else it } }
        return when {
            d.convert != null -> listOf(Made(converter.convert(d, folder) { percent, left -> change { it.copy(percent = percent, secondsLeft = left) } }))
            d.torrent != null -> torrents.download(d.torrent, folder) { p ->
                change {
                    val left = if (p.bytesPerSecond > 0) (p.total - p.done).toDouble() / p.bytesPerSecond else null
                    val percent = if (p.total > 0) p.done * 100f / p.total else 0f
                    it.copy(percent = percent, bytesPerSecond = p.bytesPerSecond.toDouble(), secondsLeft = left, peers = p.peers)
                }
            }.map { Made(it.file, it.path) }
            d.live -> listOf(Made(videos.record(d, folder, change)))
            else -> try {
                listOf(Made(videos.download(d, folder, change)))
            } catch (_: VideoWorker.IsLive) {
                change { it.copy(live = true, quality = if (it.audio) Quality.BEST else it.quality) } // from now on it stops with "Stop and save"
                folder.listFiles()?.forEach { it.delete() }
                val now = downloads.value.find { it.id == d.id } ?: d
                listOf(Made(videos.record(now, folder, change)))
            }
        }
    }

    /** Copies a finished file to the phone's folders and returns its library information if it is playable. */
    private suspend fun save(d: Download, made: Made, id: String, folder: File): Saved? {
        val file = made.file
        val torrent = d.torrent != null
        val info = if (MediaInfo.plays(file)) MediaInfo.read(context, Uri.fromFile(file)) else null
        val plays = info != null || !torrent && d.convert == null // a new format this phone can't read yet still belongs there
        val audio = if (torrent || d.convert != null) info?.hasVideo == false else d.audio
        val cover = File(covers, "$id.jpg").takeIf { to ->
            plays && (File(folder, "${YtDlpArgs.COVER}.jpg").let { it.exists() && it.renameTo(to) } || MediaInfo.saveCover(file, to))
        }
        val place = when {
            torrent -> MediaSaver.Place.FILES // its files stay together
            audio -> MediaSaver.Place.SONGS
            else -> MediaSaver.Place.VIDEOS
        }
        val uri = saver.save(file, place, made.path)
        // ponytail: when the app is ended in the middle of a torrent's files, those already copied come a second time.
        if (!file.delete()) throw IOException("Couldn't clear up after ${file.name}")
        if (!plays) return null
        val track = Track(
            id = id,
            uri = uri.toString(),
            title = if (torrent) info?.title ?: file.nameWithoutExtension else if (d.convert != null) file.nameWithoutExtension else d.title,
            audio = audio,
            url = d.url,
            artist = d.artist ?: info?.artist,
            duration = info?.duration ?: d.duration,
            cover = cover?.path,
            addedAt = System.currentTimeMillis(),
        )
        return Saved(track, info?.videoResolution)
    }

    private fun forget(d: Download) {
        if (d.torrent != null && downloads.value.none { it.id != d.id && it.torrent?.hash == d.torrent.hash }) torrents.forget(d.torrent.hash)
    }

    private fun folder(id: String) = File(folders, id)

    @Synchronized
    private fun job(id: String) = running[id]?.job

    private fun change(id: String, how: (Download) -> Download) =
        downloads.update { list -> list.map { if (it.id == id) how(it) else it } }
}
