package io.github.riteshintro.bundownloader.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReleaseTest {
    private val hash = "a".repeat(64)
    private fun release(name: String = "Bun-Downloader-arm64-v8a.apk", sha: String = hash) =
        Release.parse("""{"code":2,"version":"0.2.0","new":1,"files":{"arm64-v8a":{"name":"$name","sha256":"$sha"}}}""")

    @Test fun `picks this phone's file`() {
        assertEquals("Bun-Downloader-arm64-v8a.apk", release().fileFor(listOf("arm64-v8a", "armeabi-v7a"))?.name)
        assertNull(release().fileFor(listOf("x86_64")))
    }

    @Test fun `refuses a name that leads elsewhere or a missing checksum`() {
        assertNull(release(name = "../../other/download/x.apk").fileFor(listOf("arm64-v8a")))
        assertNull(release(sha = "").fileFor(listOf("arm64-v8a")))
    }
}
