package io.github.riteshintro.bundownloader.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import io.github.riteshintro.bundownloader.R

// Both are variable fonts: one file holds every weight.
@OptIn(ExperimentalTextApi::class)
private fun font(id: Int, weight: FontWeight) =
    Font(id, weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))

private val Geist = FontFamily(
    font(R.font.geist, FontWeight.Normal),
    font(R.font.geist, FontWeight.Medium),
    font(R.font.geist, FontWeight.SemiBold),
)
private val Fredoka = FontFamily(font(R.font.fredoka, FontWeight.SemiBold))

val BunTypography = Typography().run {
    copy(
        headlineMedium = headlineMedium.copy(fontFamily = Fredoka, fontWeight = FontWeight.SemiBold),
        headlineSmall = headlineSmall.copy(fontFamily = Fredoka, fontWeight = FontWeight.SemiBold),
        titleLarge = titleLarge.copy(fontFamily = Fredoka, fontWeight = FontWeight.SemiBold),
        titleMedium = titleMedium.copy(fontFamily = Geist, fontWeight = FontWeight.SemiBold),
        titleSmall = titleSmall.copy(fontFamily = Geist, fontWeight = FontWeight.SemiBold),
        bodyLarge = bodyLarge.copy(fontFamily = Geist),
        bodyMedium = bodyMedium.copy(fontFamily = Geist),
        bodySmall = bodySmall.copy(fontFamily = Geist),
        labelLarge = labelLarge.copy(fontFamily = Fredoka, fontWeight = FontWeight.SemiBold, fontSize = bodyLarge.fontSize),
        labelMedium = labelMedium.copy(fontFamily = Geist, fontWeight = FontWeight.Medium),
        labelSmall = labelSmall.copy(fontFamily = Geist, fontWeight = FontWeight.Medium),
    )
}
