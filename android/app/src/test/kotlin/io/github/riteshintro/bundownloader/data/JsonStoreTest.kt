package io.github.riteshintro.bundownloader.data

import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.data.model.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class JsonStoreTest {
    @get:Rule val folder = TemporaryFolder()
    private val scope = CoroutineScope(Dispatchers.Default)
    private val file by lazy { File(folder.root, "settings.json") }
    private fun open() = JsonStore(file, Settings.serializer(), Settings(), scope)

    @After fun end() = scope.cancel()

    @Test fun `a change is there after a restart`() = runBlocking {
        val store = open()
        store.update { it.copy(quality = Quality.MP3) }
        store.update { it.copy(parallel = 4) }
        withTimeout(5000) { while (open().value != Settings(Quality.MP3, parallel = 4)) delay(50) }
    }

    @Test fun `unknown and wrong values fall back, a broken file is kept aside`() {
        file.writeText("""{"quality":"P9999","parallel":3,"later":true}""")
        assertEquals(Settings(parallel = 3), open().value)
        file.writeText("{broken")
        assertEquals(Settings(), open().value)
        assertTrue(File(file.path + ".broken").exists())
    }
}
