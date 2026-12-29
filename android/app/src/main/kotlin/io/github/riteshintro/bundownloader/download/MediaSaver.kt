package io.github.riteshintro.bundownloader.download

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/**
 * Copies finished files to where the phone's other apps see them, in a "Bun Downloader" folder each. The app may do
 * that without asking for a permission.
 */
class MediaSaver(private val context: Context) {
    enum class Place(val folder: String) {
        VIDEOS(Environment.DIRECTORY_MOVIES), SONGS(Environment.DIRECTORY_MUSIC), FILES(Environment.DIRECTORY_DOWNLOADS)
    }

    private val resolver get() = context.contentResolver

    /** [path]: folders below "Bun Downloader", for a torrent with many files. */
    suspend fun save(file: File, place: Place, path: String = ""): Uri = withContext(Dispatchers.IO) {
        val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val collection = when (place) {
            Place.VIDEOS -> MediaStore.Video.Media.getContentUri(volume)
            Place.SONGS -> MediaStore.Audio.Media.getContentUri(volume)
            Place.FILES -> MediaStore.Downloads.getContentUri(volume)
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType(file.extension, place))
            put(MediaStore.MediaColumns.RELATIVE_PATH, listOf(place.folder, FOLDER, path).filter { it.isNotEmpty() }.joinToString("/"))
            put(MediaStore.MediaColumns.IS_PENDING, 1) // hidden from other apps until it is whole
        }
        val uri = resolver.insert(collection, values) ?: throw IOException("Couldn't create the file in ${place.folder}")
        try {
            val out = resolver.openOutputStream(uri, "w") ?: throw IOException("Couldn't open the file in ${place.folder}")
            out.use { to ->
                file.inputStream().use { from ->
                    val buffer = ByteArray(1 shl 18)
                    while (true) {
                        ensureActive()
                        val n = from.read(buffer)
                        if (n < 0) break
                        to.write(buffer, 0, n)
                    }
                }
            }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            uri
        } catch (e: Throwable) {
            resolver.delete(uri, null, null)
            throw e
        }
    }

    fun exists(uri: String): Boolean =
        runCatching { resolver.openFileDescriptor(Uri.parse(uri), "r")?.use { true } }.getOrNull() ?: false

    fun delete(uri: String) {
        try {
            resolver.delete(Uri.parse(uri), null, null)
        } catch (_: SecurityException) {
            // not this app's any more (it was installed again): the gallery can delete it
        }
    }

    companion object {
        const val FOLDER = "Bun Downloader"

        /** MediaStore takes only "audio/…" among songs and "video/…" among videos, whatever a file's usual kind is. */
        private fun mimeType(extension: String, place: Place): String {
            val usual = when (val name = extension.lowercase()) {
                "mkv" -> "video/x-matroska"
                "m4a" -> "audio/mp4"
                "opus", "ogg" -> "audio/ogg"
                else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(name) ?: "application/octet-stream"
            }
            return when (place) {
                Place.SONGS -> "audio/" + usual.substringAfter('/')
                Place.VIDEOS -> "video/" + usual.substringAfter('/')
                Place.FILES -> usual
            }
        }
    }
}
