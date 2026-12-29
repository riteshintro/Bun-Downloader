package io.github.riteshintro.bundownloader.ui.home

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.data.model.TorrentChoice
import io.github.riteshintro.bundownloader.engine.VideoInfo
import io.github.riteshintro.bundownloader.engine.YtDlpOutput
import io.github.riteshintro.bundownloader.torrent.TorrentEngine
import io.github.riteshintro.bundownloader.util.Links
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import java.util.UUID

/** The link box and what it found. */
class HomeViewModel(private val app: AppContainer) : ViewModel() {
    sealed interface Found {
        data object Nothing : Found
        data class Looking(val target: String) : Found
        data class Video(val info: VideoInfo, val url: String, val file: String) : Found
        data class Listing(val title: String, val entries: List<VideoInfo.Entry>, val search: Boolean) : Found
        data class Torrent(val listing: TorrentEngine.Listing, val source: String, val picked: Set<Int>) : Found
        data class Failed(val message: String) : Found
    }

    val text = MutableStateFlow("")
    private val result = MutableStateFlow<Found>(Found.Nothing)
    val found = result.asStateFlow()
    private var looking: Job? = null

    /** What the last search was, to try it once more. */
    private var last: () -> Unit = {}

    private val said = Channel<String>(Channel.BUFFERED)
    /** Short messages, each shown once. */
    val messages = said.receiveAsFlow()

    fun say(message: String) {
        said.trySend(message)
    }

    /** A link from another app or the YouTube tabs: looked up at once. */
    fun share(shared: String) {
        text.value = Links.target(shared).takeUnless(Links::isSearch) ?: shared
        look()
    }

    fun look(input: String = text.value) {
        if (input.isBlank()) return
        val target = Links.target(input)
        find(target) { if (Links.isTorrent(target)) torrent(target) else videos(target) }
    }

    /** A .torrent file on this phone. */
    fun openTorrent(file: Uri) = find(file.toString()) { torrent(file.toString()) }

    private fun find(target: String, work: suspend () -> Found) {
        last = { find(target, work) }
        looking?.cancel()
        result.value = Found.Looking(target)
        looking = viewModelScope.launch {
            result.value = try {
                work()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Found.Failed(YtDlpOutput.friendly(e.message ?: e.toString()))
            }
        }
    }

    private suspend fun videos(target: String): Found {
        val lookup = app.engine.lookup(target, app.settings.value.connections)
        val info = lookup.info
        val entries = info.entries.orEmpty().filterNotNull().filter { it.url != null }
        return when {
            info.isList && entries.isEmpty() -> Found.Failed("Nothing found.")
            info.isList -> Found.Listing(info.title ?: "Videos", entries, Links.isSearch(target))
            else -> Found.Video(info, info.pageUrl ?: target, lookup.file.path)
        }
    }

    private suspend fun torrent(source: String): Found {
        val listing = app.torrents.inspect(source)
        return Found.Torrent(listing, source, listing.files.map { it.index }.toSet())
    }

    fun again() = last()

    fun close() {
        looking?.cancel()
        result.value = Found.Nothing
    }

    fun download(video: Found.Video, quality: Quality) {
        val info = video.info
        val live = info.isLive == true
        val new = Download(
            id = UUID.randomUUID().toString(),
            url = video.url,
            title = info.title ?: video.url,
            quality = quality,
            thumbnail = info.thumbnail,
            artist = info.by,
            duration = info.duration,
            infoFile = if (live) null else video.file, // stale at once for a live stream
            addedAt = System.currentTimeMillis(),
            live = live,
        )
        add(listOf(new), quality)
    }

    fun downloadAll(listing: Found.Listing, quality: Quality) = add(
        listing.entries.map {
            Download(
                id = UUID.randomUUID().toString(),
                url = it.url!!,
                title = it.title ?: it.url,
                quality = quality,
                thumbnail = it.picture,
                artist = it.by,
                duration = it.duration,
                addedAt = System.currentTimeMillis(),
            )
        },
        quality,
    )

    /** From a YouTube tab, without a lookup first: the title comes when it starts. */
    fun downloadNow(url: String, quality: Quality) {
        app.settings.update { it.copy(quality = quality) }
        val new = Download(id = UUID.randomUUID().toString(), url = url, title = url, quality = quality, addedAt = System.currentTimeMillis())
        say(if (app.downloads.add(listOf(new)) > 0) "Added to your downloads" else "This is in your downloads already")
    }

    fun pick(index: Int, on: Boolean) {
        val torrent = result.value as? Found.Torrent ?: return
        result.value = torrent.copy(picked = if (on) torrent.picked + index else torrent.picked - index)
    }

    fun pickAll(on: Boolean) {
        val torrent = result.value as? Found.Torrent ?: return
        result.value = torrent.copy(picked = if (on) torrent.listing.files.map { it.index }.toSet() else emptySet())
    }

    fun download(torrent: Found.Torrent) {
        val new = Download(
            id = UUID.randomUUID().toString(),
            url = torrent.source,
            title = torrent.listing.name,
            addedAt = System.currentTimeMillis(),
            torrent = TorrentChoice(torrent.listing.hash, torrent.picked.sorted()),
        )
        finish(listOf(new))
    }

    private fun add(new: List<Download>, quality: Quality) {
        app.settings.update { it.copy(quality = quality) } // the next video starts with the same choice
        finish(new)
    }

    private fun finish(new: List<Download>) {
        if (app.downloads.add(new) == 0) say("This is in your downloads already")
        text.value = ""
        close()
    }
}
