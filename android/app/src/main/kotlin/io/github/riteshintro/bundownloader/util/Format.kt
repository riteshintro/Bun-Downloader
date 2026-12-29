package io.github.riteshintro.bundownloader.util

import java.util.Locale

fun formatDuration(seconds: Double?): String? {
    val all = seconds?.toLong()?.takeIf { it > 0 } ?: return null
    val (h, m, s) = Triple(all / 3600, all % 3600 / 60, all % 60)
    return if (h > 0) "%d:%02d:%02d".format(Locale.ROOT, h, m, s) else "%d:%02d".format(Locale.ROOT, m, s)
}

/** "1:02:03", "2:30.5" or "90" as seconds; null when it is no time. */
fun parseClock(text: String): Double? {
    val parts = text.trim().split(':')
    if (parts.size > 3 || !parts.all { CLOCK_PART.matches(it) }) return null
    return parts.fold(0.0) { sum, part -> sum * 60 + part.toDouble() }
}

fun formatBytes(bytes: Number?): String? {
    var n = bytes?.toDouble()?.takeIf { it > 0 } ?: return null
    var unit = 0
    while (n >= 1024 && unit < UNITS.lastIndex) {
        n /= 1024
        unit++
    }
    return (if (n >= 100 || unit == 0) "%.0f %s" else "%.1f %s").format(Locale.ROOT, n, UNITS[unit])
}

private val UNITS = listOf("B", "KB", "MB", "GB", "TB")
private val CLOCK_PART = Regex("""\d{1,6}(\.\d{1,3})?""")
