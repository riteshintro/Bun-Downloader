package io.github.riteshintro.bundownloader.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * One value kept in one JSON file. Changes show at once and are written at most twice a second.
 * ponytail: the whole file is rewritten each time; move to Room when a library grows past some thousand entries.
 */
class JsonStore<T : Any>(
    private val file: File,
    private val serializer: KSerializer<T>,
    default: T,
    scope: CoroutineScope,
) {
    private val state = MutableStateFlow(read() ?: default)
    val flow: StateFlow<T> = state.asStateFlow()
    val value: T get() = state.value

    init {
        var saved = state.value
        scope.launch(Dispatchers.IO) {
            state.collect {
                if (it !== saved) {
                    write(it)
                    saved = it
                    delay(500)
                }
            }
        }
    }

    fun update(change: (T) -> T) = state.update(change)

    private fun read(): T? {
        if (!file.exists()) return null
        return runCatching { JSON.decodeFromString(serializer, file.readText()) }
            .onFailure { file.renameTo(File(file.path + ".broken")) } // kept, not overwritten
            .getOrNull()
    }

    // To a second file first, so a phone that turns off in the middle leaves the old one whole.
    private fun write(value: T) {
        val next = File(file.path + ".new")
        next.writeText(JSON.encodeToString(serializer, value))
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    private companion object {
        val JSON = Json { ignoreUnknownKeys = true; coerceInputValues = true }
    }
}
