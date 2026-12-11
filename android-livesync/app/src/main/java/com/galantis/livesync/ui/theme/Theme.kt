package com.galantis.livesync.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object GalantisColors {
    val Obsidian = Color(0xFF050505)
    val Surface = Color(0xFF101012)
    val SurfaceElevated = Color(0xFF18181B)
    val Border = Color(0xFF27272A)
    val TextPrimary = Color(0xFFFAFAFA)
    val TextSecondary = Color(0xFFA1A1AA)
    val AccentWhite = Color(0xFFFFFFFF)
    val LiveGreen = Color(0xFF22C55E)
    val WarnAmber = Color(0xFFF59E0B)
    val DangerRed = Color(0xFFEF4444)
    val InfoBlue = Color(0xFF38BDF8)
}

private val GalantisDarkColorScheme = darkColorScheme(
    primary = GalantisColors.AccentWhite,
    onPrimary = GalantisColors.Obsidian,
    secondary = GalantisColors.LiveGreen,
    onSecondary = GalantisColors.Obsidian,
    background = GalantisColors.Obsidian,
    onBackground = GalantisColors.TextPrimary,
    surface = GalantisColors.Surface,
    onSurface = GalantisColors.TextPrimary,
    surfaceVariant = GalantisColors.SurfaceElevated,
    onSurfaceVariant = GalantisColors.TextSecondary,
    outline = GalantisColors.Border,
    error = GalantisColors.DangerRed,
    onError = Color.White
)

@Composable
fun GalantisTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = GalantisDarkColorScheme,
        content = content
    )
}
