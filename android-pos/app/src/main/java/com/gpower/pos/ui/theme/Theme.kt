package com.gpower.pos.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val GpowerBlue = Color(0xFF1D4ED8)
val GpowerNavy = Color(0xFF0F172A)
val GpowerEmerald = Color(0xFF059669)
val GpowerAmber = Color(0xFFD97706)
val GpowerRed = Color(0xFFDC2626)
val GpowerSurface = Color(0xFFF8FAFC)

private val LightColors = lightColorScheme(
    primary = GpowerBlue,
    onPrimary = Color.White,
    secondary = GpowerEmerald,
    onSecondary = Color.White,
    tertiary = GpowerAmber,
    background = GpowerSurface,
    surface = Color.White,
    onBackground = GpowerNavy,
    onSurface = GpowerNavy,
    error = GpowerRed,
)

@Composable
fun GpowerPosTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LightColors,
        content = content,
    )
}
