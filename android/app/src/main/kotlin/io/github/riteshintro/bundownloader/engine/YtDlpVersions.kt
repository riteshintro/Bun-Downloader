package io.github.riteshintro.bundownloader.engine

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipInputStream

/**
 * yt-dlp, unpacked, each version in a folder of its own. A new version never touches one that is running: a run takes
 * the newest folder when it starts, and older ones go away at the next start of the app. Unpacked, because Python then
 * keeps its compiled files next to the code and starts faster from the second run on.
 */
class YtDlpVersions(private val root: File) {
    /** The newest version here, or null before the first install. */
    val newest: String? get() = root.list()?.filter { isVersion(it) }?.maxWithOrNull(::compare)

    fun folder(version: String) = File(root, version)

    /** Unpacks yt-dlp's release file: a Python program zipped behind one "#!" line. */
    fun install(version: String, release: InputStream) {
        require(isVersion(version)) { "Not a yt-dlp version: $version" }
        val whole = folder(version)
        if (whole.exists()) return
        val part = File(root, "$version.part").apply { deleteRecursively(); mkdirs() }
        val inside = part.canonicalPath + File.separator
        release.buffered().use { input ->
            while (true) if (input.read().also { if (it < 0) throw IOException("yt-dlp's file is empty") } == '\n'.code) break
            val zip = ZipInputStream(input)
            generateSequence { zip.nextEntry }.forEach { entry ->
                val file = File(part, entry.name)
                if (!file.canonicalPath.startsWith(inside)) throw IOException("Unexpected path in yt-dlp's file: ${entry.name}")
                if (entry.isDirectory) return@forEach
                file.parentFile?.mkdirs()
                file.outputStream().use { zip.copyTo(it) }
            }
        }
        if (!File(part, "__main__.py").exists()) throw IOException("yt-dlp's file is damaged")
        if (!part.renameTo(whole)) throw IOException("Couldn't put yt-dlp $version in place")
    }

    /** Call it only while nothing runs: at the start of the app. */
    fun removeOld() {
        val keep = newest
        root.listFiles()?.filter { it.name != keep }?.forEach { it.deleteRecursively() }
    }

    companion object {
        private val VERSION = Regex("""\d{4}\.\d{2}\.\d{2}(\.\d+)?""")

        fun isVersion(name: String) = VERSION.matches(name)

        /** "2026.12.12.1" is newer than "2026.12.12". */
        fun compare(a: String, b: String): Int {
            val (x, y) = listOf(a, b).map { v -> v.split('.').map(String::toInt) + 0 }
            return x.zip(y).map { (l, r) -> l.compareTo(r) }.firstOrNull { it != 0 } ?: 0
        }
    }
}
