package com.galantis.livesync.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.filled.AddPhotoAlternate
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SignalCellularAlt
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galantis.livesync.model.LiveSyncState
import com.galantis.livesync.model.NetworkRouteStatus
import com.galantis.livesync.model.UploadJobStatus
import com.galantis.livesync.model.UploadLogEntry
import com.galantis.livesync.ui.theme.GalantisColors

@Composable
fun LiveDashboardScreen(
    state: LiveSyncState,
    hasOverlayPermission: Boolean,
    onRequestOverlayPermission: () -> Unit,
    onOpenSonyIem: () -> Unit,
    onSyncTodayPhotos: () -> Unit,
    onTogglePause: () -> Unit,
    onOpenRecalibrate: () -> Unit,
    onUseLatestFolderPhotoForCalibration: () -> Unit,
    onPickPhotoForCalibration: () -> Unit,
    onManualUploadPhoto: () -> Unit,
    onRetryFailed: () -> Unit,
    onStopSession: () -> Unit
) {
    val (netLabel, netColor, netIcon) = when (state.networkStatus) {
        NetworkRouteStatus.CELLULAR_DUAL_MODE -> Triple("4G/5G + Wi-Fi Câmera", GalantisColors.LiveGreen, Icons.Default.SignalCellularAlt)
        NetworkRouteStatus.WIFI_INTERNET -> Triple("Wi-Fi Internet", GalantisColors.InfoBlue, Icons.Default.Wifi)
        NetworkRouteStatus.CELLULAR_ONLY -> Triple("4G/5G Ativo", GalantisColors.LiveGreen, Icons.Default.SignalCellularAlt)
        NetworkRouteStatus.OFFLINE -> Triple("Sem Internet (Fila Local)", GalantisColors.WarnAmber, Icons.Default.WifiOff)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(GalantisColors.Obsidian)
            .padding(horizontal = 18.dp, vertical = 14.dp)
    ) {
        // Status & Event header
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .clip(CircleShape)
                        .background(
                            when {
                                state.isPaused -> GalantisColors.WarnAmber
                                state.awaitingCalibration -> GalantisColors.WarnAmber
                                else -> GalantisColors.LiveGreen
                            }
                        )
                )
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        text = when {
                            state.awaitingCalibration -> "MODO CALIBRAÇÃO"
                            state.isPaused -> "PAUSADO"
                            else -> "AO VIVO • AUTOMÁTICO"
                        },
                        color = if (state.isPaused || state.awaitingCalibration) GalantisColors.WarnAmber else GalantisColors.LiveGreen,
                        fontSize = 11.sp,
                        letterSpacing = 1.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = state.eventTitle,
                        color = Color.White,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            // Network route badge
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(99.dp))
                    .background(netColor.copy(alpha = 0.14f))
                    .border(1.dp, netColor.copy(alpha = 0.45f), RoundedCornerShape(99.dp))
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = netIcon,
                    contentDescription = null,
                    tint = netColor,
                    modifier = Modifier.size(14.dp)
                )
                Spacer(modifier = Modifier.width(5.dp))
                Text(
                    text = netLabel,
                    color = netColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Sony IEM Foreground Helper Banner (prevents IEM from closing when switching apps!)
        if (!hasOverlayPermission) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(GalantisColors.InfoBlue.copy(alpha = 0.14f))
                    .border(1.dp, GalantisColors.InfoBlue.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                    .padding(12.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "Ative a Bolha Flutuante para ficar 100% dentro do IEM sem a Sony desconectar.",
                        color = Color(0xFFBAE6FD),
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = onRequestOverlayPermission,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = GalantisColors.InfoBlue,
                            contentColor = Color.Black
                        ),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Ativar", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        } else {
            Button(
                onClick = onOpenSonyIem,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color.White,
                    contentColor = Color.Black
                ),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(46.dp)
            ) {
                Text(
                    text = "ABRIR IMAGING EDGE MOBILE (COM BOLHA AO VIVO)",
                    fontSize = 11.sp,
                    letterSpacing = 0.6.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
        }

        // If awaiting 1st photo from Sony a6400, show big clear calibration banner
        if (state.awaitingCalibration) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(GalantisColors.WarnAmber.copy(alpha = 0.12f))
                    .border(1.dp, GalantisColors.WarnAmber.copy(alpha = 0.5f), RoundedCornerShape(16.dp))
                    .padding(16.dp)
            ) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(
                            color = GalantisColors.WarnAmber,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Aguardando 1ª foto da Sony a6400...",
                            color = Color(0xFFFDE68A),
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "Dispare 1 foto na câmera com o Imaging Edge Mobile conectado. Assim que cair na pasta \"${state.watchedFolder}\", o editor abre sozinho para você calibrar o preset.",
                        color = Color(0xFFE4E4E7),
                        fontSize = 12.sp,
                        lineHeight = 17.sp
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = onUseLatestFolderPhotoForCalibration,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = GalantisColors.WarnAmber,
                                contentColor = Color.Black
                            ),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Última da pasta IEM", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = onPickPhotoForCalibration,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Escolher da galeria", color = Color.White, fontSize = 11.sp)
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
        }

        // Telemetry metrics row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            MetricCard(
                label = "NO AR",
                value = state.sentCount.toString(),
                accent = GalantisColors.LiveGreen,
                modifier = Modifier.weight(1f)
            )
            MetricCard(
                label = "NA FILA",
                value = state.queueCount.toString(),
                accent = GalantisColors.InfoBlue,
                modifier = Modifier.weight(1f)
            )
            MetricCard(
                label = "FALHAS",
                value = state.failedCount.toString(),
                accent = if (state.failedCount > 0) GalantisColors.DangerRed else GalantisColors.TextSecondary,
                modifier = Modifier.weight(1f)
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Active preset + watched folder info bar
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(GalantisColors.Surface)
                .border(1.dp, GalantisColors.Border, RoundedCornerShape(12.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Preset ativo: ${state.activePreset.name}",
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Text(
                        text = buildString {
                            append("Pasta monitorada: ${state.watchedFolder}")
                            if (state.skippedDuplicatesCount > 0) {
                                append(" • ${state.skippedDuplicatesCount} repetida(s) ignorada(s)")
                            }
                        },
                        color = GalantisColors.TextSecondary,
                        fontSize = 11.sp
                    )
                }
                OutlinedButton(
                    onClick = onOpenRecalibrate,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.height(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Tune,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Reajustar", color = Color.White, fontSize = 11.sp)
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Control buttons row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(
                onClick = onTogglePause,
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (state.isPaused) GalantisColors.LiveGreen else GalantisColors.SurfaceElevated,
                    contentColor = if (state.isPaused) Color.Black else Color.White
                ),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .height(46.dp)
            ) {
                Icon(
                    imageVector = if (state.isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = if (state.isPaused) "Retomar" else "Pausar",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
            }

            OutlinedButton(
                onClick = onSyncTodayPhotos,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .height(46.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Refresh,
                    contentDescription = null,
                    tint = GalantisColors.InfoBlue,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(5.dp))
                Text("Sync hoje", color = Color.White, fontSize = 12.sp)
            }

            OutlinedButton(
                onClick = onManualUploadPhoto,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .height(46.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.AddPhotoAlternate,
                    contentDescription = "Enviar foto manual",
                    tint = Color.White,
                    modifier = Modifier.size(18.dp)
                )
            }

            if (state.failedCount > 0) {
                Button(
                    onClick = onRetryFailed,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = GalantisColors.WarnAmber,
                        contentColor = Color.Black
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.height(46.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Reenviar falhas",
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        Text(
            text = "ATIVIDADE EM TEMPO REAL",
            color = GalantisColors.TextSecondary,
            fontSize = 11.sp,
            letterSpacing = 1.4.sp,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(modifier = Modifier.height(8.dp))

        // Live logs list
        if (state.logs.isEmpty()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(GalantisColors.Surface)
                    .border(1.dp, GalantisColors.Border, RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.padding(24.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.CloudUpload,
                        contentDescription = null,
                        tint = GalantisColors.TextSecondary,
                        modifier = Modifier.size(32.dp)
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = state.statusText,
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Cada foto recebida da Sony a6400 será tratada, receberá marca d'água e entrará no site em segundos.",
                        color = GalantisColors.TextSecondary,
                        fontSize = 12.sp
                    )
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(state.logs, key = { it.id }) { entry ->
                    LogRow(entry = entry)
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        OutlinedButton(
            onClick = onStopSession,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
        ) {
            Icon(
                imageVector = Icons.Default.Stop,
                contentDescription = null,
                tint = GalantisColors.DangerRed,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "ENCERRAR SESSÃO AO VIVO",
                color = GalantisColors.DangerRed,
                fontSize = 12.sp,
                letterSpacing = 1.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

@Composable
private fun MetricCard(
    label: String,
    value: String,
    accent: Color,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(GalantisColors.Surface)
            .border(1.dp, GalantisColors.Border, RoundedCornerShape(14.dp))
            .padding(vertical = 12.dp, horizontal = 10.dp)
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
            Text(
                text = value,
                color = accent,
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = label,
                color = GalantisColors.TextSecondary,
                fontSize = 10.sp,
                letterSpacing = 1.2.sp
            )
        }
    }
}

@Composable
private fun LogRow(entry: UploadLogEntry) {
    val (statusColor, icon) = when (entry.status) {
        UploadJobStatus.DONE -> GalantisColors.LiveGreen to Icons.Default.CheckCircle
        UploadJobStatus.FAILED -> GalantisColors.DangerRed to Icons.Default.ErrorOutline
        else -> GalantisColors.InfoBlue to Icons.Default.CloudUpload
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(GalantisColors.Surface)
            .border(1.dp, GalantisColors.Border, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (entry.status == UploadJobStatus.PROCESSING || entry.status == UploadJobStatus.UPLOADING) {
            CircularProgressIndicator(
                color = GalantisColors.InfoBlue,
                strokeWidth = 2.dp,
                modifier = Modifier.size(18.dp)
            )
        } else {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = statusColor,
                modifier = Modifier.size(18.dp)
            )
        }
        Spacer(modifier = Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = entry.fileName,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = entry.message,
                color = if (entry.status == UploadJobStatus.FAILED) Color(0xFFFCA5A5) else GalantisColors.TextSecondary,
                fontSize = 11.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
