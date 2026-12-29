package io.github.riteshintro.bundownloader.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class YtDlpVersionsTest {
    @get:Rule val folder = TemporaryFolder()
    private val versions by lazy { YtDlpVersions(File(folder.root, "yt-dlp")) }

    private fun release(vararg files: Pair<String, String>) = ByteArrayOutputStream().apply {
        write("#!/usr/bin/env python3\n".toByteArray())
        ZipOutputStream(this).use { zip ->
            files.forEach { (name, text) -> zip.putNextEntry(ZipEntry(name)); zip.write(text.toByteArray()) }
        }
    }.toByteArray().inputStream()

    @Test fun `unpacks behind the first line and keeps the version in use`() {
        assertNull(versions.newest)
        versions.install("2026.12.12", release("__main__.py" to "main", "yt_dlp/version.py" to "v"))
        assertEquals("v", File(versions.folder("2026.12.12"), "yt_dlp/version.py").readText())
        versions.install("2026.12.12.1", release("__main__.py" to "newer"))
        assertEquals("2026.12.12.1", versions.newest)
        assertTrue(versions.folder("2026.12.12").exists()) // a download may still run from it
        versions.removeOld()
        assertFalse(versions.folder("2026.12.12").exists())
        assertTrue(versions.folder("2026.12.12.1").exists())
    }

    @Test fun `a file can't be put outside the folder`() {
        assertThrows(IOException::class.java) {
            versions.install("2026.12.12", release("__main__.py" to "", "../../evil.py" to "x"))
        }
        assertFalse(File(folder.root, "evil.py").exists())
        assertNull(versions.newest)
    }

    @Test fun `damaged files and odd names are refused`() {
        assertThrows(IOException::class.java) { versions.install("2026.12.12", "#!x\nnot a zip".byteInputStream()) }
        assertThrows(IOException::class.java) { versions.install("2026.12.12", ByteArray(0).inputStream()) }
        assertThrows(IllegalArgumentException::class.java) { versions.install("../x", release()) }
        assertNull(versions.newest)
    }

    @Test fun `versions compare by number`() {
        assertTrue(YtDlpVersions.compare("2026.12.12.1", "2026.12.12") > 0)
        assertTrue(YtDlpVersions.compare("2026.09.30", "2026.12.01") < 0)
        assertEquals(0, YtDlpVersions.compare("2026.12.12", "2026.12.12"))
    }
}
