package io.github.riteshintro.bundownloader.update

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import io.github.riteshintro.bundownloader.BuildConfig
import io.github.riteshintro.bundownloader.util.Http
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * New versions of the app itself, from its page on GitHub. Android asks before it installs one, and refuses a file that
 * isn't signed with the installed app's key.
 */
class AppUpdater(private val context: Context) {
    data class State(val found: Release? = null, val percent: Int? = null, val error: String? = null)

    private val current = MutableStateFlow(State())
    val state = current.asStateFlow()

    /** Whether there is a newer version. */
    suspend fun check(): Boolean = withContext(Dispatchers.IO) {
        val page = Http.open("$PAGE/android.json")
        val release = Release.parse(page.inputStream.bufferedReader().use { it.readText() })
        val newer = release.takeIf { it.code > BuildConfig.VERSION_CODE && it.fileFor(Build.SUPPORTED_ABIS.toList()) != null }
        current.update { if (it.percent == null) State(newer) else it }
        newer != null
    }

    suspend fun install() {
        val release = current.value.found ?: return
        if (current.value.percent != null) return
        current.value = State(release, percent = 0)
        try {
            withContext(Dispatchers.IO) {
                val apk = fetch(checkNotNull(release.fileFor(Build.SUPPORTED_ABIS.toList())))
                try {
                    hand(apk)
                } finally {
                    apk.delete()
                }
            }
            current.value = State(release)
        } catch (e: CancellationException) {
            current.value = State(release)
            throw e
        } catch (e: Exception) {
            current.value = State(release, error = "Couldn't update: ${e.message ?: e}")
        }
    }

    /** What Android said after it was asked to install (UpdateReceiver). */
    fun refused(message: String) = current.update { it.copy(error = message) }

    private suspend fun fetch(file: Release.Apk): File = withContext(Dispatchers.IO) {
        val apk = File(context.cacheDir, "update.apk")
        val digest = MessageDigest.getInstance("SHA-256")
        val page = Http.open("$PAGE/${file.name}")
        val total = page.contentLengthLong
        var done = 0L
        page.inputStream.use { from ->
            apk.outputStream().use { to ->
                val buffer = ByteArray(1 shl 17)
                while (true) {
                    ensureActive()
                    val n = from.read(buffer)
                    if (n < 0) break
                    to.write(buffer, 0, n)
                    digest.update(buffer, 0, n)
                    done += n
                    if (total > 0) current.update { it.copy(percent = (done * 100 / total).toInt()) }
                }
            }
        }
        if (Http.hex(digest.digest()) != file.sha256) {
            apk.delete()
            throw IOException("the file arrived damaged. Try again.")
        }
        apk
    }

    private fun hand(apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("app", 0, apk.length()).use { to ->
                apk.inputStream().use { it.copyTo(to) }
                session.fsync(to)
            }
            // Mutable: Android writes its answer into it. It names this app's own receiver, so no other app gets it.
            val answer = PendingIntent.getBroadcast(
                context, id, Intent(context, UpdateReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0,
            )
            session.commit(answer.intentSender)
        }
    }

    companion object {
        // A release of its own that each Android version replaces: "latest" stays the Windows app's, whose updater reads it.
        const val PAGE = "https://github.com/riteshintro/Bun-Downloader/releases/download/android"
    }
}
