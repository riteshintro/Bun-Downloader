package io.github.riteshintro.bundownloader.engine

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import kotlin.concurrent.thread

/** Runs a program to its end. Cancelling the coroutine stops it, together with everything it started. */
class ProgramRunner(private val tools: EngineTools) {
    class Result(val code: Int, val stderr: String)

    suspend fun python(program: File, args: List<String>, onLine: (String) -> Unit) =
        run(listOf(tools.python, "-u", "-c", START, program.path) + args, saysGroup = true, onLine)

    /** "ffmpeg" or "ffprobe": they start nothing else. */
    suspend fun program(name: String, args: List<String>, onLine: (String) -> Unit) =
        run(listOf("${tools.ffmpegDir}/$name") + args, saysGroup = false, onLine)

    private suspend fun run(command: List<String>, saysGroup: Boolean, onLine: (String) -> Unit): Result = coroutineScope {
        val running = Running(saysGroup)
        // The reading blocks its thread and can't be cancelled; stopping the program ends it. The scope waits for that,
        // so once this returns nothing writes to the download's folder any more.
        val work = async(Dispatchers.IO) { running.start(command, onLine) }
        try {
            work.await()
        } catch (e: CancellationException) {
            running.stop()
            throw e
        }
    }

    private inner class Running(private val saysGroup: Boolean) {
        private var process: Process? = null
        private var group = 0
        private var stopped = false

        fun start(command: List<String>, onLine: (String) -> Unit): Result {
            val process = synchronized(this) {
                if (stopped) throw InterruptedIOException()
                ProcessBuilder(command).apply { environment().putAll(tools.environment) }.start().also { process = it }
            }
            val stderr = StringBuilder()
            val errors = thread(name = "program errors") {
                try {
                    process.errorStream.bufferedReader().forEachLine { stderr.appendLine(it) }
                } catch (_: IOException) {
                    // closed because it was stopped
                }
            }
            try {
                process.inputStream.bufferedReader().use { out ->
                    if (saysGroup) out.readLine()?.toIntOrNull()?.let { pid -> synchronized(this) { group = pid; if (stopped) kill() } }
                    out.forEachLine(onLine)
                }
            } catch (e: Exception) {
                if (!synchronized(this) { stopped }) { // else: the stream closed because it was stopped
                    stop()
                    process.waitFor()
                    throw e
                }
            }
            val code = process.waitFor()
            errors.join()
            return Result(code, stderr.toString())
        }

        @Synchronized
        fun stop() {
            stopped = true
            kill()
        }

        private fun kill() {
            try {
                if (group > 0) Os.kill(-group, OsConstants.SIGKILL) // minus: the whole group, FFmpeg too
            } catch (_: ErrnoException) {
                // ended by itself meanwhile
            }
            process?.destroyForcibly()
        }
    }

    private companion object {
        // Puts the program and all it starts into a process group of its own, and says its number in the first line.
        val START = """
            import os, runpy, sys
            os.setsid()
            print(os.getpid(), flush=True)
            sys.argv = sys.argv[1:]
            runpy.run_path(sys.argv[0], run_name='__main__')
        """.trimIndent()
    }
}
