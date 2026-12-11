package com.galantis.livesync.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galantis.livesync.model.EditPreset
import com.galantis.livesync.model.FotoLinkEvent
import com.galantis.livesync.ui.theme.GalantisColors

@Composable
fun EventSetupScreen(
    userName: String,
    events: List<FotoLinkEvent>,
    selectedEventId: String?,
    watchedFolder: String,
    activePreset: EditPreset,
    isLoadingEvents: Boolean,
    errorMessage: String?,
    hasMediaPermission: Boolean,
    hasOverlayPermission: Boolean,
    onRequestPermissions: () -> Unit,
    onRequestOverlayPermission: () -> Unit,
    onRefreshEvents: () -> Unit,
    onSelectEvent: (FotoLinkEvent) -> Unit,
    onFolderChange: (String) -> Unit,
    onDetectFolderFromGallery: () -> Unit,
    onStartLiveSync: (event: FotoLinkEvent, folder: String, calibrateFirstPhoto: Boolean, launchIem: Boolean) -> Unit,
    onLogout: () -> Unit
) {
    var calibrateOnFirstPhoto by remember { mutableStateOf(true) }
    val selectedEvent = events.firstOrNull { it.id == selectedEventId } ?: events.firstOrNull()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(GalantisColors.Obsidian)
            .padding(horizontal = 20.dp, vertical = 16.dp)
    ) {
        // Header bar
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "LIVESYNC",
                    color = Color.White,
                    fontSize = 18.sp,
                    fontFamily = FontFamily.Serif,
                    letterSpacing = 3.sp
                )
                Text(
                    text = "Olá, $userName • Pronto para evento",
                    color = GalantisColors.TextSecondary,
                    fontSize = 12.sp
                )
            }
            Row {
                IconButton(onClick = onRefreshEvents) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Atualizar eventos",
                        tint = Color.White
                    )
                }
                IconButton(onClick = onLogout) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Logout,
                        contentDescription = "Sair",
                        tint = GalantisColors.TextSecondary
                    )
                }
            }
        }

        if (!hasMediaPermission) {
            Spacer(modifier = Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(GalantisColors.WarnAmber.copy(alpha = 0.14f))
                    .border(1.dp, GalantisColors.WarnAmber.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
                    .padding(14.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "Precisamos de acesso às fotos para ler a pasta do Imaging Edge Mobile.",
                        color = Color(0xFFFDE68A),
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Button(
                        onClick = onRequestPermissions,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = GalantisColors.WarnAmber,
                            contentColor = Color.Black
                        ),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Liberar", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        if (!hasOverlayPermission) {
            Spacer(modifier = Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(GalantisColors.InfoBlue.copy(alpha = 0.14f))
                    .border(1.dp, GalantisColors.InfoBlue.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                    .padding(14.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "Ative a Bolha Flutuante para calibrar e enviar POR CIMA do IEM sem desconectar a Sony a6400.",
                        color = Color(0xFFBAE6FD),
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Button(
                        onClick = onRequestOverlayPermission,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = GalantisColors.InfoBlue,
                            contentColor = Color.Black
                        ),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Ativar", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Step 1: Watched IEM folder config
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(GalantisColors.Surface)
                .border(1.dp, GalantisColors.Border, RoundedCornerShape(16.dp))
                .padding(14.dp)
        ) {
            Column {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "1. PASTA DA CÂMERA (IEM)",
                        color = GalantisColors.TextSecondary,
                        fontSize = 11.sp,
                        letterSpacing = 1.4.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    OutlinedButton(
                        onClick = onDetectFolderFromGallery,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.height(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.FolderOpen,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Detectar por 1 foto", color = Color.White, fontSize = 11.sp)
                    }
                }
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedTextField(
                    value = watchedFolder,
                    onValueChange = onFolderChange,
                    singleLine = true,
                    placeholder = { Text("Imaging Edge Mobile") },
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Color.White,
                        unfocusedBorderColor = GalantisColors.Border,
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedContainerColor = GalantisColors.SurfaceElevated,
                        unfocusedContainerColor = GalantisColors.SurfaceElevated
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(modifier = Modifier.height(10.dp))

                // Toggle: Calibrate on 1st photo vs instant auto
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Tune,
                            contentDescription = null,
                            tint = GalantisColors.LiveGreen,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Column {
                            Text(
                                text = "Calibrar preset na 1ª foto",
                                color = Color.White,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium
                            )
                            Text(
                                text = if (calibrateOnFirstPhoto) {
                                    "Tira a 1ª foto -> você ajusta -> dá OK -> resto automático"
                                } else {
                                    "Envia na hora usando preset \"${activePreset.name}\""
                                },
                                color = GalantisColors.TextSecondary,
                                fontSize = 11.sp
                            )
                        }
                    }
                    Switch(
                        checked = calibrateOnFirstPhoto,
                        onCheckedChange = { calibrateOnFirstPhoto = it },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = Color.Black,
                            checkedTrackColor = GalantisColors.LiveGreen
                        )
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        Text(
            text = "2. ESCOLHA O EVENTO DE DESTINO",
            color = GalantisColors.TextSecondary,
            fontSize = 11.sp,
            letterSpacing = 1.4.sp,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(modifier = Modifier.height(8.dp))

        if (!errorMessage.isNullOrBlank()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(GalantisColors.DangerRed.copy(alpha = 0.14f))
                    .padding(12.dp)
            ) {
                Text(text = errorMessage, color = Color(0xFFFCA5A5), fontSize = 12.sp)
            }
            Spacer(modifier = Modifier.height(8.dp))
        }

        if (isLoadingEvents) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentAlignment = Alignment.Center
            ) {
                CircularProgressIndicator(color = Color.White)
            }
        } else if (events.isEmpty()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "Nenhum evento encontrado no FotoLink.\nCrie um evento no painel Admin do site e toque em Atualizar.",
                    color = GalantisColors.TextSecondary,
                    fontSize = 13.sp
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(events, key = { it.id }) { event ->
                    val isSelected = selectedEvent?.id == event.id
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (isSelected) GalantisColors.SurfaceElevated else GalantisColors.Surface)
                            .border(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) Color.White else GalantisColors.Border,
                                shape = RoundedCornerShape(14.dp)
                            )
                            .clickable { onSelectEvent(event) }
                            .padding(14.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = event.title,
                                    color = Color.White,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Spacer(modifier = Modifier.height(3.dp))
                                Text(
                                    text = listOf(event.category, event.date, "${event.photoCount} fotos")
                                        .filter { it.isNotBlank() }
                                        .joinToString(" • "),
                                    color = GalantisColors.TextSecondary,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            if (isSelected) {
                                Spacer(modifier = Modifier.width(8.dp))
                                Icon(
                                    imageVector = Icons.Default.CheckCircle,
                                    contentDescription = "Selecionado",
                                    tint = GalantisColors.LiveGreen,
                                    modifier = Modifier.size(22.dp)
                                )
                            } else {
                                Box(
                                    modifier = Modifier
                                        .size(20.dp)
                                        .clip(CircleShape)
                                        .border(1.dp, GalantisColors.Border, CircleShape)
                                )
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        Button(
            onClick = {
                if (!hasMediaPermission) {
                    onRequestPermissions()
                } else if (selectedEvent != null) {
                    onStartLiveSync(selectedEvent, watchedFolder, calibrateOnFirstPhoto, hasOverlayPermission)
                }
            },
            enabled = selectedEvent != null,
            colors = ButtonDefaults.buttonColors(
                containerColor = GalantisColors.LiveGreen,
                contentColor = Color.Black,
                disabledContainerColor = Color(0xFF27272A),
                disabledContentColor = Color(0xFF71717A)
            ),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
        ) {
            Icon(
                imageVector = Icons.Default.PlayArrow,
                contentDescription = null,
                modifier = Modifier.size(22.dp)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = when {
                    hasOverlayPermission && calibrateOnFirstPhoto -> "INICIAR E ABRIR IEM (BOLHA AO VIVO)"
                    hasOverlayPermission -> "INICIAR AO VIVO + ABRIR IEM"
                    calibrateOnFirstPhoto -> "INICIAR • CALIBRAR NA 1ª FOTO"
                    else -> "INICIAR ENVIO AO VIVO"
                },
                fontSize = 12.sp,
                letterSpacing = 0.8.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}
