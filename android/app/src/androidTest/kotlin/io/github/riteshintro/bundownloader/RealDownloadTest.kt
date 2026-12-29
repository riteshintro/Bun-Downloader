package io.github.riteshintro.bundownloader

import android.net.Uri
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.riteshintro.bundownloader.convert.Converter
import io.github.riteshintro.bundownloader.data.model.ConvertOptions
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.data.model.TorrentChoice
import io.github.riteshintro.bundownloader.data.model.VideoSize
import io.github.riteshintro.bundownloader.download.MediaInfo
import io.github.riteshintro.bundownloader.download.MediaSaver
import io.github.riteshintro.bundownloader.engine.Ffmpeg
import io.github.riteshintro.bundownloader.engine.YtDlpArgs
import io.github.riteshintro.bundownloader.engine.YtDlpEngine
import io.github.riteshintro.bundownloader.torrent.TorrentEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters
import java.io.File
import kotlin.system.measureTimeMillis

/** On a phone, with the internet: the whole way from a link to a file other apps can see. Times go to the log. */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class RealDownloadTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val engine = YtDlpEngine(context, cookies = { null })
    private val folder = File(context.cacheDir, "test").apply { deleteRecursively(); mkdirs() }
    private val video = "https://www.youtube.com/watch?v=jNQXAC9IVRw" // YouTube's first video, 19 seconds

    private suspend fun <T> timed(name: String, work: suspend () -> T): T {
        val start = System.currentTimeMillis()
        return work().also { Log.i("BunTest", "$name: ${System.currentTimeMillis() - start} ms") }
    }

    @Test fun a_downloadsAndConverts() = runBlocking {
        timed("prepare") { engine.prepare() }
        val lookup = timed("first lookup") { engine.lookup(video, 4) }
        timed("second lookup") { engine.lookup(video, 4) }
        assertEquals("Me at the zoo", lookup.info.title)

        val saver = MediaSaver(context)
        val converter = Converter(context, Ffmpeg(engine))
        for ((quality, place) in listOf(Quality.P480 to MediaSaver.Place.VIDEOS, Quality.MP3 to MediaSaver.Place.SONGS)) {
            val to = File(folder, quality.name).apply { mkdirs() }
            val request = YtDlpArgs.Request(video, quality, to.path, 4, lookup.file.path)
            val file = timed("download ${quality.label}") { engine.download(request) { Log.i("BunTest", "$it") } }
            assertTrue("${file.name} is too small", file.length() > 100_000)
            assertEquals(!quality.audio, MediaInfo.read(context, Uri.fromFile(file))?.hasVideo)
            val uri = saver.save(file, place).toString()
            assertTrue(saver.exists(uri))
            if (!quality.audio) {
                for (how in listOf(ConvertOptions(size = VideoSize.SMALL), ConvertOptions(ConvertTarget.MP3), ConvertOptions(ConvertTarget.CUT, start = 5.0, end = 10.0))) {
                    val work = File(folder, how.target.name).apply { mkdirs() }
                    val made = timed("convert ${how.target}") { converter.convert(Download("t", uri, "zoo.mp4", convert = how), work) { _, _ -> } }
                    assertNotNull("${how.target} doesn't play", MediaInfo.read(context, Uri.fromFile(made)))
                }
            }
            saver.delete(uri)
            assertFalse(saver.exists(uri))
        }
    }

    @Test fun b_stopEndsEverything() = runBlocking {
        engine.prepare()
        val job = launch(Dispatchers.IO) { engine.lookup(video, 4) }
        delay(3000)
        val took = measureTimeMillis { job.cancel(); job.join() }
        assertTrue("Stopping took $took ms", took < 1000)
    }

    /** Blender's free film "Sintel" (CC BY): only its subtitle files, some KB each. */
    @Test fun c_downloadsPartOfATorrent() = runBlocking {
        val torrents = TorrentEngine(context)
        val listing = timed("torrent list") { torrents.inspect("https://webtorrent.io/torrents/sintel.torrent") }
        val small = listing.files.filter { it.path.endsWith(".srt") }
        assertTrue(small.isNotEmpty())
        val made = timed("torrent") { torrents.download(TorrentChoice(listing.hash, small.map { it.index }), File(folder, "torrent").apply { mkdirs() }) {} }
        assertEquals(small.map { it.size }.sorted(), made.map { it.file.length() }.sorted())
        torrents.forget(listing.hash)
    }
}
