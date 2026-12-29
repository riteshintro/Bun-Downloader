package io.github.riteshintro.bundownloader.torrent

import android.content.Context
import android.net.Uri
import io.github.riteshintro.bundownloader.data.model.TorrentChoice
import io.github.riteshintro.bundownloader.util.Http
import io.github.riteshintro.bundownloader.util.formatBytes
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.libtorrent4j.AlertListener
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.SessionParams
import org.libtorrent4j.SettingsPack
import org.libtorrent4j.Sha1Hash
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import org.libtorrent4j.alerts.Alert
import org.libtorrent4j.alerts.AlertType
import org.libtorrent4j.alerts.CacheFlushedAlert
import org.libtorrent4j.swig.torrent_flags_t
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * Torrents and magnet links, with libtorrent. As in the Windows app: it talks to other people's computers only while a
 * torrent is looked up or downloads, and a finished torrent stops, with no sharing afterwards.
 */
class TorrentEngine(private val context: Context) {
    class Listing(val hash: String, val name: String, val files: List<ListedFile>)
    class ListedFile(val index: Int, val path: String, val size: Long)
    class Progress(val done: Long, val total: Long, val bytesPerSecond: Int, val peers: Int)
    class Finished(val file: File, val path: String)

    private val folder = File(context.filesDir, "torrents")
    private val session by lazy { SessionManager() }
    private val lock = Mutex()
    private var users = 0

    /** The files of a magnet link, or of a .torrent file by link or on this phone. Downloads nothing yet. */
    suspend fun inspect(source: String): Listing = withContext(Dispatchers.IO) {
        val bytes = when {
            source.startsWith("magnet:", ignoreCase = true) -> running {
                runInterruptible { it.fetchMagnet(source, LIST_SECONDS, context.cacheDir) }
                    ?: throw IOException("No one sent this torrent's file list. The link may be dead, or this network blocks torrents.")
            }
            source.startsWith("http", ignoreCase = true) -> Http.open(source).inputStream.use(::limited)
            else -> (context.contentResolver.openInputStream(Uri.parse(source)) ?: throw IOException("Couldn't open the file")).use(::limited)
        }
        val info = try {
            TorrentInfo(bytes)
        } catch (e: IllegalArgumentException) {
            throw IOException("This isn't a torrent file.", e)
        }
        val hash = info.infoHash().toHex()
        folder.mkdirs()
        file(hash).writeBytes(bytes)
        val files = info.files()
        Listing(hash, info.name(), (0 until info.numFiles()).filter { !files.padFileAt(it) }.map { ListedFile(it, files.filePath(it), files.fileSize(it)) })
    }

    /** Downloads into [to]; a stopped one goes on from there. */
    suspend fun download(choice: TorrentChoice, to: File, onProgress: (Progress) -> Unit): List<Finished> = withContext(Dispatchers.IO) {
        val info = TorrentInfo(file(choice.hash))
        val files = info.files()
        val wanted = choice.files.filter { it in 0 until info.numFiles() }.toSet()
        // Finished files are copied out one by one, so the biggest one needs its space twice.
        val sizes = wanted.map { files.fileSize(it) }
        val here = to.walkBottomUp().filter { it.isFile }.sumOf { it.length() }
        val needed = sizes.sum() + (sizes.maxOrNull() ?: 0) - here
        if (to.usableSpace < needed) throw IOException("The phone's storage is too full: this needs ${formatBytes(needed)} free.")

        running { session ->
            val hash = info.infoHash()
            val priorities = Array(info.numFiles()) { if (it in wanted) Priority.DEFAULT else Priority.IGNORE }
            session.download(info, to, null, priorities, null, torrent_flags_t())
            val handle = withTimeoutOrNull(30_000) {
                while (session.find(hash) == null) delay(100)
                session.find(hash)
            } ?: throw IOException("The torrent didn't start")
            try {
                while (true) {
                    val s = handle.status()
                    if (s.errorCode().isError) throw IOException(s.errorCode().message)
                    onProgress(Progress(s.totalWantedDone(), s.totalWanted(), s.downloadPayloadRate(), s.numPeers()))
                    if (s.isFinished) break
                    delay(1000)
                }
                flush(session, handle, hash)
            } finally {
                withContext(NonCancellable) { remove(session, handle, hash) }
            }
        }
        val inside = to.canonicalPath + File.separator
        wanted.sorted().map { i ->
            val file = File(files.filePath(i, to.path))
            if (!file.canonicalPath.startsWith(inside) || file.length() != files.fileSize(i)) throw IOException("${file.name} is incomplete")
            Finished(file, files.filePath(i).substringBeforeLast('/', ""))
        }
    }

    /** The torrent's own file isn't needed any more. */
    fun forget(hash: String) {
        file(hash).delete()
    }

    private fun file(hash: String): File {
        require(HASH.matches(hash)) { "Not a torrent" }
        return File(folder, "$hash.torrent")
    }

    // Runs from the first user to the last.
    private suspend fun <T> running(work: suspend (SessionManager) -> T): T {
        lock.withLock { if (users++ == 0) session.start(SessionParams(SettingsPack().apply { maxMetadataSize = MAX_FILE })) }
        try {
            return work(session)
        } finally {
            withContext(NonCancellable) { lock.withLock { if (--users == 0) session.stop() } }
        }
    }

    // Everything on the disk before the files are read.
    private suspend fun flush(session: SessionManager, handle: TorrentHandle, hash: Sha1Hash) {
        val flushed = CompletableDeferred<Unit>()
        val listener = object : AlertListener {
            override fun types() = intArrayOf(AlertType.CACHE_FLUSHED.swig())
            override fun alert(alert: Alert<*>) {
                if ((alert as CacheFlushedAlert).handle().infoHash() == hash) flushed.complete(Unit)
            }
        }
        session.addListener(listener)
        try {
            handle.flushCache()
            withTimeoutOrNull(30_000) { flushed.await() } // the sizes are checked in any case
        } finally {
            session.removeListener(listener)
        }
    }

    // It goes a moment later; until then the same torrent couldn't start again.
    private suspend fun remove(session: SessionManager, handle: TorrentHandle, hash: Sha1Hash) {
        session.remove(handle)
        withTimeoutOrNull(5_000) { while (session.find(hash) != null) delay(50) }
    }

    private fun limited(input: InputStream): ByteArray {
        val bytes = ByteArrayOutputStream()
        val buffer = ByteArray(1 shl 16)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) return bytes.toByteArray()
            bytes.write(buffer, 0, n)
            if (bytes.size() > MAX_FILE) throw IOException("This file is too big to be a torrent file.")
        }
    }

    private companion object {
        const val LIST_SECONDS = 90
        const val MAX_FILE = 10 shl 20
        val HASH = Regex("[0-9a-f]{40}")
    }
}
