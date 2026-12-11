package com.galantis.livesync.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galantis.livesync.imaging.PhotoProcessor
import com.galantis.livesync.model.EditPreset
import com.galantis.livesync.ui.theme.GalantisColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.util.Locale

@Composable
fun CalibrationEditorScreen(
    photoUriString: String,
    photoName: String,
    initialPreset: EditPreset,
    customPresets: List<EditPreset>,
    isFirstCalibration: Boolean,
    onSaveCustomPreset: (EditPreset) -> Unit,
    onConfirmPreset: (EditPreset) -> Unit,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    var preset by remember { mutableStateOf(initialPreset) }
    var baseBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var previewBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var showOriginal by remember { mutableStateOf(false) }
    var isLoadingPhoto by remember { mutableStateOf(true) }
    var showSaveDialog by remember { mutableStateOf(false) }
    var newPresetName by remember { mutableStateOf("") }

    // Load EXIF-corrected preview bitmap (max 960px for instant real-time slider rendering)
    LaunchedEffect(photoUriString) {
        isLoadingPhoto = true
        val decoded = withContext(Dispatchers.IO) {
            runCatching {
                PhotoProcessor.decodeBitmapWithExif(context, Uri.parse(photoUriString), maxLongEdge = 960)
            }.getOrNull()
        }
        baseBitmap = decoded
        isLoadingPhoto = false
    }

    // Re-render preview smoothly whenever sliders move
    LaunchedEffect(baseBitmap, preset) {
        val src = baseBitmap ?: return@LaunchedEffect
        delay(25L) // Lightweight debounce while dragging slider
        val rendered = withContext(Dispatchers.Default) {
            PhotoProcessor.applyPreset(src, preset)
        }
        val old = previewBitmap
        previewBitmap = rendered
        if (old != null && old !== src && old !== rendered) {
            old.recycle()
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            previewBitmap?.let { if (it !== baseBitmap) it.recycle() }
            baseBitmap?.recycle()
        }
    }

    val allPresets = remember(customPresets) {
        customPresets + EditPreset.BUILT_IN_PRESETS
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(GalantisColors.Obsidian)
    ) {
        // Top bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Voltar",
                        tint = Color.White
                    )
                }
                Column {
                    Text(
                        text = if (isFirstCalibration) "Calibração • 1ª Foto" else "Reajustar Preset Ao Vivo",
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = photoName,
                        color = GalantisColors.TextSecondary,
                        fontSize = 11.sp
                    )
                }
            }

            IconButton(
                onClick = { preset = EditPreset(name = "Original") }
            ) {
                Icon(
                    imageVector = Icons.Default.RestartAlt,
                    contentDescription = "Resetar ajustes",
                    tint = Color.White
                )
            }
        }

        // Live photo preview (press & hold to compare Original vs Edited)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(0.46f)
                .background(Color.Black)
                .pointerInput(Unit) {
                    detectTapGestures(
                        onPress = {
                            showOriginal = true
                            tryAwaitRelease()
                            showOriginal = false
                        }
                    )
                },
            contentAlignment = Alignment.Center
        ) {
            val displayBmp = if (showOriginal) baseBitmap else (previewBitmap ?: baseBitmap)
            if (isLoadingPhoto || displayBmp == null) {
                CircularProgressIndicator(color = Color.White)
            } else {
                Image(
                    bitmap = displayBmp.asImageBitmap(),
                    contentDescription = "Prévia do tratamento",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize()
                )
            }

            // Before/After badge
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(12.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color.Black.copy(alpha = 0.72f))
                    .border(1.dp, Color.White.copy(alpha = 0.2f), RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 5.dp)
            ) {
                Text(
                    text = if (showOriginal) "ORIGINAL" else "EDITADA • Segure na foto para comparar",
                    color = if (showOriginal) GalantisColors.WarnAmber else Color.White,
                    fontSize = 10.sp,
                    letterSpacing = 0.8.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        // Presets strip
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(GalantisColors.Surface)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Save current preset button
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(10.dp))
                    .background(GalantisColors.SurfaceElevated)
                    .border(1.dp, GalantisColors.LiveGreen.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                    .clickable {
                        newPresetName = ""
                        showSaveDialog = true
                    }
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Default.Add,
                    contentDescription = null,
                    tint = GalantisColors.LiveGreen,
                    modifier = Modifier.size(14.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = "Salvar",
                    color = GalantisColors.LiveGreen,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            allPresets.forEach { item ->
                val active = preset.name == item.name
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (active) Color.White else GalantisColors.SurfaceElevated)
                        .border(
                            1.dp,
                            if (active) Color.White else GalantisColors.Border,
                            RoundedCornerShape(10.dp)
                        )
                        .clickable { preset = item }
                        .padding(horizontal = 12.dp, vertical = 7.dp)
                ) {
                    Text(
                        text = item.name,
                        color = if (active) Color.Black else Color.White,
                        fontSize = 12.sp,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                    )
                }
            }
        }

        // Sliders panel
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .weight(0.54f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            AdjustmentSlider(
                label = "Exposição",
                value = preset.exposure,
                range = -2f..2f,
                valueLabel = String.format(Locale.US, "%+.2f EV", preset.exposure),
                onChange = { preset = preset.copy(name = "Personalizado", exposure = it) },
                onReset = { preset = preset.copy(exposure = 0f) }
            )
            AdjustmentSlider(
                label = "Contraste",
                value = preset.contrast,
                range = -100f..100f,
                valueLabel = "${preset.contrast.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", contrast = it) },
                onReset = { preset = preset.copy(contrast = 0f) }
            )
            AdjustmentSlider(
                label = "Realces (Highlights)",
                value = preset.highlights,
                range = -100f..100f,
                valueLabel = "${preset.highlights.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", highlights = it) },
                onReset = { preset = preset.copy(highlights = 0f) }
            )
            AdjustmentSlider(
                label = "Sombras (Shadows)",
                value = preset.shadows,
                range = -100f..100f,
                valueLabel = "${preset.shadows.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", shadows = it) },
                onReset = { preset = preset.copy(shadows = 0f) }
            )
            AdjustmentSlider(
                label = "Temperatura (Frio / Quente)",
                value = preset.temperature,
                range = -100f..100f,
                valueLabel = "${preset.temperature.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", temperature = it) },
                onReset = { preset = preset.copy(temperature = 0f) }
            )
            AdjustmentSlider(
                label = "Matiz (Verde / Magenta)",
                value = preset.tint,
                range = -100f..100f,
                valueLabel = "${preset.tint.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", tint = it) },
                onReset = { preset = preset.copy(tint = 0f) }
            )
            AdjustmentSlider(
                label = "Vibração",
                value = preset.vibrance,
                range = -100f..100f,
                valueLabel = "${preset.vibrance.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", vibrance = it) },
                onReset = { preset = preset.copy(vibrance = 0f) }
            )
            AdjustmentSlider(
                label = "Saturação",
                value = preset.saturation,
                range = -100f..100f,
                valueLabel = "${preset.saturation.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", saturation = it) },
                onReset = { preset = preset.copy(saturation = 0f) }
            )
            AdjustmentSlider(
                label = "Nitidez",
                value = preset.sharpen,
                range = 0f..100f,
                valueLabel = "${preset.sharpen.toInt()}",
                onChange = { preset = preset.copy(name = "Personalizado", sharpen = it) },
                onReset = { preset = preset.copy(sharpen = 0f) }
            )
            Spacer(modifier = Modifier.height(8.dp))
        }

        // Sticky confirm CTA
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(GalantisColors.Surface)
                .border(1.dp, GalantisColors.Border)
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Button(
                onClick = { onConfirmPreset(preset) },
                colors = ButtonDefaults.buttonColors(
                    containerColor = GalantisColors.LiveGreen,
                    contentColor = Color.Black
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Check,
                    contentDescription = null,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = if (isFirstCalibration) {
                        "OK — ATIVAR MODO AO VIVO"
                    } else {
                        "APLICAR NAS PRÓXIMAS FOTOS"
                    },
                    fontSize = 13.sp,
                    letterSpacing = 1.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }

    if (showSaveDialog) {
        AlertDialog(
            onDismissRequest = { showSaveDialog = false },
            containerColor = GalantisColors.SurfaceElevated,
            title = { Text("Salvar Preset", color = Color.White) },
            text = {
                OutlinedTextField(
                    value = newPresetName,
                    onValueChange = { newPresetName = it },
                    singleLine = true,
                    label = { Text("Ex: Casamento Salão") },
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val cleaned = newPresetName.trim()
                        if (cleaned.isNotBlank()) {
                            val named = preset.copy(name = cleaned)
                            preset = named
                            onSaveCustomPreset(named)
                        }
                        showSaveDialog = false
                    }
                ) {
                    Text("Salvar", color = GalantisColors.LiveGreen, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showSaveDialog = false }) {
                    Text("Cancelar", color = GalantisColors.TextSecondary)
                }
            }
        )
    }
}

@Composable
private fun AdjustmentSlider(
    label: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    valueLabel: String,
    onChange: (Float) -> Unit,
    onReset: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                color = GalantisColors.TextPrimary,
                fontSize = 12.sp,
                modifier = Modifier.clickable { onReset() }
            )
            Text(
                text = valueLabel,
                color = if (value == 0f) GalantisColors.TextSecondary else GalantisColors.LiveGreen,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clickable { onReset() }
            )
        }
        Slider(
            value = value,
            onValueChange = onChange,
            valueRange = range,
            colors = SliderDefaults.colors(
                thumbColor = Color.White,
                activeTrackColor = Color.White,
                inactiveTrackColor = GalantisColors.Border
            ),
            modifier = Modifier.height(34.dp)
        )
    }
}
