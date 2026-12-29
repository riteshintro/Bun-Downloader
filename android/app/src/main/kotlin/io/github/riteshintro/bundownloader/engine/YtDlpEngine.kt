package io.github.riteshintro.bundownloader.engine

import android.content.Context
import io.github.riteshintro.bundownloader.BuildConfig
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.util.Links
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID

/** Looks links up and downloads them with yt-dlp. [cookies]: the YouTube sign-in as a file, when it is to be used. */
class YtDlpEngine(private val context: Context, private val cookies: () -> String?) {
    /** [file]: the whole answer, which a download can start from without asking the website again. */
    class Lookup(val info: VideoInfo, val file: File)

    private val versions = YtDlpVersions(File(context.noBackupFilesDir, "engine/yt-dlp"))
    private val updater = YtDlpUpdater(versions)
    private val lookups = File(context.cacheDir, "lookups")
    private val preparing = Mutex()
    private var prepared: EngineTools? = null

    val version: String? get() = versions.newest

    /** Unpacks what is needed. Quick when it's done already. */
    suspend fun prepare(): EngineTools = preparing.withLock {
        prepared ?: withContext(Dispatchers.IO) {
            val tools = EngineTools.install(context)
            val here = versions.newest
            if (here == null || YtDlpVersions.compare(BuildConfig.YT_DLP_VERSION, here) > 0) {
                versions.install(BuildConfig.YT_DLP_VERSION, context.resources.openRawResource(R.raw.ytdlp))
            }
            versions.removeOld()
            lookups.deleteRecursively()
            lookups.mkdirs()
            tools.also { prepared = it }
        }
    }

    suspend fun update(): String? {
        prepare()
        return updater.update()
    }

    suspend fun lookup(target: String, connections: Int): Lookup {
        val tools = prepare()
        val answer = StringBuilder()
        withCookies(target) { cookies ->
            run(tools, YtDlpArgs.lookup(tools, target, connections, cookies)) { answer.append(it) }
        }
        return withContext(Dispatchers.IO) {
            val file = File(lookups, "${UUID.randomUUID()}.json")
            file.writeText(answer.toString())
            Lookup(YtDlpOutput.info(answer.toString()), file)
        }
    }

    /** Downloads into the request's folder, where a stopped download goes on from later. Returns the finished file. */
    suspend fun download(request: YtDlpArgs.Request, onEvent: (YtDlpEvent) -> Unit): File {
        val tools = prepare()
        var saved: File? = null
        withCookies(request.url) { cookies ->
            run(tools, YtDlpArgs.download(tools, request, cookies)) { line ->
                YtDlpOutput.parse(line)?.let { event ->
                    if (event is YtDlpEvent.Saved) saved = File(event.path) else onEvent(event)
                }
            }
        }
        return saved?.takeIf { it.exists() } ?: throw IOException("yt-dlp finished without a file")
    }

    private suspend fun run(tools: EngineTools, args: List<String>, onLine: (String) -> Unit) {
        val program = versions.folder(checkNotNull(versions.newest))
        val result = ProgramRunner(tools).python(program, args, onLine)
        if (result.code != 0) throw IOException(YtDlpOutput.lastError(result.stderr))
    }

    // Each run gets a file of its own, as yt-dlp writes it back when it ends. It is gone right after; should the app be
    // ended meanwhile, the next start clears the folder.
    private suspend fun withCookies(target: String, work: suspend (path: String?) -> Unit) {
        val text = (if (Links.isYouTube(target)) cookies() else null) ?: return work(null)
        val file = File(lookups, "${UUID.randomUUID()}.txt")
        try {
            file.writeText(text)
            work(file.path)
        } finally {
            file.delete()
        }
    }
}
