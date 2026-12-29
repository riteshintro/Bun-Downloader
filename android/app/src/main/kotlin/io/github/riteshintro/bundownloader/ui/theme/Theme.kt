package io.github.riteshintro.bundownloader.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// The Windows app's colours (src/index.css there): the icon's cream, its dark-roast outline, fries orange.
private val Ink = Color(0xFF2B1A12)
private val Orange = Color(0xFFFF8A3D)

private val Light = lightColorScheme(
    primary = Orange, onPrimary = Ink,
    primaryContainer = Color(0xFFFFE0CC), onPrimaryContainer = Ink,
    secondary = Color(0xFFB8350F), onSecondary = Color.White,
    secondaryContainer = Orange, onSecondaryContainer = Ink,
    background = Color(0xFFFFF7EC), onBackground = Ink,
    surface = Color(0xFFFFF7EC), onSurface = Ink,
    surfaceVariant = Color(0xFFFBEFDD), onSurfaceVariant = Color(0xFF6B5446),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color.White, surfaceContainer = Color.White,
    surfaceContainerHigh = Color(0xFFFBEFDD), surfaceContainerHighest = Color(0xFFF6E6D0),
    outline = Color(0xFF6B5446), outlineVariant = Color(0xFFE9D8C2),
    error = Color(0xFFB3261E), onError = Color.White,
)

private val Dark = darkColorScheme(
    primary = Orange, onPrimary = Ink,
    primaryContainer = Color(0xFF50301F), onPrimaryContainer = Color(0xFFFFF1E3),
    secondary = Orange, onSecondary = Ink,
    secondaryContainer = Orange, onSecondaryContainer = Ink,
    background = Color(0xFF17110D), onBackground = Color(0xFFFFF1E3),
    surface = Color(0xFF17110D), onSurface = Color(0xFFFFF1E3),
    surfaceVariant = Color(0xFF2E221C), onSurfaceVariant = Color(0xFFD2BCA8),
    surfaceContainerLowest = Color(0xFF17110D), surfaceContainerLow = Color(0xFF231915), surfaceContainer = Color(0xFF231915),
    surfaceContainerHigh = Color(0xFF2E221C), surfaceContainerHighest = Color(0xFF3A2B24),
    outline = Color(0xFFD2BCA8), outlineVariant = Color(0xFF3A2B24),
    error = Color(0xFFFF8A80), onError = Ink,
)

/** What Material has no name for. */
@Immutable
data class BunColors(val outline: Color, val success: Color)

val LocalBunColors = staticCompositionLocalOf { BunColors(Ink, Color(0xFF2E7D32)) }

@Composable
fun BunTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val bun = if (dark) BunColors(Color(0xFF050302), Color(0xFF7DD382)) else BunColors(Ink, Color(0xFF2E7D32))
    CompositionLocalProvider(LocalBunColors provides bun) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, typography = BunTypography, content = content)
    }
}
