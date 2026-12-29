package io.github.riteshintro.bundownloader.update

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** android.json beside the APKs on GitHub (made by tools/release.ts). */
@Serializable
data class Release(val code: Int, val version: String, val files: Map<String, Apk>) {
    @Serializable
    data class Apk(val name: String, val sha256: String)

    /** The APK for this phone; [abis] are its processor kinds, best first. */
    fun fileFor(abis: List<String>): Apk? =
        abis.firstNotNullOfOrNull { files[it] }?.takeIf { NAME.matches(it.name) && HASH.matches(it.sha256) }

    companion object {
        private val JSON = Json { ignoreUnknownKeys = true }
        private val NAME = Regex("""[A-Za-z0-9][A-Za-z0-9._-]*\.apk""")
        private val HASH = Regex("[0-9a-f]{64}")

        fun parse(text: String): Release = JSON.decodeFromString(text)
    }
}
