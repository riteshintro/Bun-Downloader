package io.github.riteshintro.bundownloader.ui.convert

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.data.model.ConvertOptions
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.download.MediaInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** The files to convert, and into what. */
class ConvertViewModel(private val app: AppContainer, private val context: Application) : ViewModel() {
    /** [info]: null when Android can't read the file. FFmpeg knows more kinds, so it may still work. */
    class Picked(val uri: String, val name: String, val info: MediaInfo?)

    private val chosen = MutableStateFlow<List<Picked>>(emptyList())
    val picked = chosen.asStateFlow()
    val options = MutableStateFlow(ConvertOptions())

    fun pick(files: List<Uri>) {
        if (files.isEmpty()) return
        viewModelScope.launch {
            val new = withContext(Dispatchers.IO) { files.map { Picked(it.toString(), name(it), MediaInfo.read(context, it)) } }
            val sound = new.all { it.info?.hasVideo == false }
            chosen.value = new
            options.update {
                it.copy(start = null, end = null, target = if (sound && it.target == ConvertTarget.MP4) ConvertTarget.MP3 else it.target)
            }
        }
    }

    fun close() {
        chosen.value = emptyList()
    }

    fun start() {
        val how = options.value
        app.downloads.add(
            chosen.value.map {
                Download(
                    id = UUID.randomUUID().toString(),
                    url = it.uri,
                    title = it.name,
                    artist = it.info?.artist,
                    duration = it.info?.duration,
                    addedAt = System.currentTimeMillis(),
                    convert = how,
                )
            },
        )
        close()
    }

    private fun name(file: Uri): String {
        try {
            // So the file still opens after a restart of the app. Those from the library are its own anyway.
            context.contentResolver.takePersistableUriPermission(file, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            // not offered for this file: it opens as long as the app stays open
        }
        val name = context.contentResolver.query(file, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
        return name ?: file.lastPathSegment ?: "File"
    }
}
