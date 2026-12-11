package com.galantis.livesync

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.galantis.livesync.data.LiveSyncPrefs
import com.galantis.livesync.model.FotoLinkEvent
import com.galantis.livesync.service.LiveSyncEngine
import com.galantis.livesync.ui.CalibrationEditorScreen
import com.galantis.livesync.ui.EventSetupScreen
import com.galantis.livesync.ui.LiveDashboardScreen
import com.galantis.livesync.ui.LoginScreen
import com.galantis.livesync.ui.theme.GalantisColors
import com.galantis.livesync.ui.theme.GalantisTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        LiveSyncEngine.ensureInitialized(this)

        setContent {
            GalantisTheme {
                Surface(
                    color = GalantisColors.Obsidian,
                    modifier = Modifier
                        .fillMaxSize()
                        .safeDrawingPadding()
                ) {
                    GalantisLiveSyncApp()
                }
            }
        }
    }
}

private fun launchSonyIemApp(context: Context): Boolean {
    val packages = listOf(
        "com.sony.playmemories.mobile",      // Sony Imaging Edge Mobile (IEM)
        "jp.co.sony.imaging.creatorsapp"     // Sony Creators' App
    )
    for (pkg in packages) {
        val intent = context.packageManager.getLaunchIntentForPackage(pkg)
        if (intent != null) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            return true
        }
    }
    Toast.makeText(
        context,
        "Imaging Edge Mobile não encontrado automaticamente. Abra o IEM — a bolha flutuante já está ativa!",
        Toast.LENGTH_LONG
    ).show()
    return false
}

@Composable
private fun GalantisLiveSyncApp() {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val prefs = remember { LiveSyncPrefs(context) }
    val apiClient = remember { LiveSyncEngine.getApiClient(context) }
    val engineState by LiveSyncEngine.state.collectAsState()

    var authToken by remember { mutableStateOf(prefs.authToken) }
    var userName by remember { mutableStateOf(prefs.userName.ifBlank { "Admin" }) }
    var isLoggingIn by remember { mutableStateOf(false) }
    var loginError by remember { mutableStateOf<String?>(null) }

    var events by remember { mutableStateOf<List<FotoLinkEvent>>(emptyList()) }
    var isLoadingEvents by remember { mutableStateOf(false) }
    var eventsError by remember { mutableStateOf<String?>(null) }
    var selectedEventId by remember { mutableStateOf(prefs.selectedEventId) }
    var watchedFolder by remember { mutableStateOf(prefs.watchedFolder) }
    var customPresets by remember { mutableStateOf(prefs.getCustomPresets()) }

    var recalibrateUri by remember { mutableStateOf<Pair<String, String>?>(null) }

    fun checkMediaPermission(): Boolean {
        val perm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Manifest.permission.READ_MEDIA_IMAGES
        } else {
            Manifest.permission.READ_EXTERNAL_STORAGE
        }
        return ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
    }

    var hasMediaPermission by remember { mutableStateOf(checkMediaPermission()) }
    var hasOverlayPermission by remember { mutableStateOf(Settings.canDrawOverlays(context)) }

    // Re-check overlay & media permissions every time user returns from Android Settings
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                hasMediaPermission = checkMediaPermission()
                hasOverlayPermission = Settings.canDrawOverlays(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        hasMediaPermission = checkMediaPermission()
    }

    fun requestRequiredPermissions() {
        val perms = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.READ_MEDIA_IMAGES)
                add(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }
        permissionLauncher.launch(perms.toTypedArray())
    }

    fun requestOverlayPermission() {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${context.packageName}")
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    val detectFolderPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri != null) {
            val detected = LiveSyncEngine.detectFolderFromUri(context, uri)
            if (!detected.isNullOrBlank()) {
                watchedFolder = detected
                prefs.watchedFolder = detected
                Toast.makeText(context, "Pasta detectada: $detected", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, "Não foi possível ler a pasta; digite o nome manualmente.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    val manualUploadPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri != null) {
            LiveSyncEngine.enqueueManualPhoto(context, uri)
        }
    }

    val calibrationGalleryPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri != null) {
            recalibrateUri = uri.toString() to "Foto de Calibração"
        }
    }

    fun loadEvents() {
        val token = authToken ?: return
        scope.launch {
            isLoadingEvents = true
            eventsError = null
            try {
                val list = apiClient.listEvents(prefs.serverUrl, token)
                events = list
                if (selectedEventId == null && list.isNotEmpty()) {
                    selectedEventId = list.first().id
                }
            } catch (err: Exception) {
                eventsError = err.message ?: "Erro ao carregar eventos."
            } finally {
                isLoadingEvents = false
            }
        }
    }

    LaunchedEffect(authToken) {
        if (!authToken.isNullOrBlank()) {
            loadEvents()
        }
    }

    // 1. Login screen
    if (authToken.isNullOrBlank()) {
        LoginScreen(
            initialServerUrl = prefs.serverUrl,
            initialPhone = prefs.userPhone,
            isLoading = isLoggingIn,
            errorMessage = loginError,
            onLogin = { serverUrl, phone, password ->
                scope.launch {
                    isLoggingIn = true
                    loginError = null
                    try {
                        prefs.serverUrl = serverUrl
                        val result = apiClient.loginAdmin(prefs.serverUrl, phone, password)
                        prefs.authToken = result.token
                        prefs.userName = result.user.name
                        prefs.userPhone = result.user.phone
                        authToken = result.token
                        userName = result.user.name
                        requestRequiredPermissions()
                    } catch (err: Exception) {
                        loginError = err.message ?: "Erro ao conectar ao servidor."
                    } finally {
                        isLoggingIn = false
                    }
                }
            }
        )
        return
    }

    // 2. Full-screen Calibration Editor (when opened inside LiveSync directly)
    val activeCalibrationUri = recalibrateUri?.first
        ?: if (engineState.isServiceRunning && engineState.awaitingCalibration) engineState.pendingCalibrationUri else null
    val activeCalibrationName = recalibrateUri?.second
        ?: engineState.pendingCalibrationName
        ?: "Foto Sony a6400"

    if (activeCalibrationUri != null) {
        val isFirst = engineState.awaitingCalibration
        CalibrationEditorScreen(
            photoUriString = activeCalibrationUri,
            photoName = activeCalibrationName,
            initialPreset = engineState.activePreset,
            customPresets = customPresets,
            isFirstCalibration = isFirst,
            onSaveCustomPreset = { saved ->
                customPresets = prefs.saveCustomPreset(saved)
                Toast.makeText(context, "Preset \"${saved.name}\" salvo!", Toast.LENGTH_SHORT).show()
            },
            onConfirmPreset = { confirmed ->
                if (isFirst) {
                    LiveSyncEngine.confirmPresetAndGoLive(context, confirmed)
                } else {
                    LiveSyncEngine.updatePresetLive(context, confirmed)
                }
                recalibrateUri = null
            },
            onBack = {
                recalibrateUri = null
                if (isFirst && engineState.pendingCalibrationUri != null) {
                    LiveSyncEngine.stopSession(context)
                }
            }
        )
        return
    }

    // 3. Live Dashboard
    if (engineState.isServiceRunning) {
        LiveDashboardScreen(
            state = engineState,
            hasOverlayPermission = hasOverlayPermission,
            onRequestOverlayPermission = { requestOverlayPermission() },
            onOpenSonyIem = { launchSonyIemApp(context) },
            onSyncTodayPhotos = {
                LiveSyncEngine.syncTodayPhotosNow(context)
                Toast.makeText(context, "Buscando fotos novas de hoje na pasta IEM...", Toast.LENGTH_SHORT).show()
            },
            onTogglePause = { LiveSyncEngine.togglePause() },
            onOpenRecalibrate = {
                val latest = engineState.lastProcessedUri
                if (!latest.isNullOrBlank()) {
                    recalibrateUri = latest to "Última foto enviada"
                } else {
                    val found = LiveSyncEngine.loadLatestPhotoFromWatchedFolderForCalibration(context)
                    if (found != null) {
                        recalibrateUri = found.first.toString() to found.second
                    } else {
                        calibrationGalleryPicker.launch("image/*")
                    }
                }
            },
            onUseLatestFolderPhotoForCalibration = {
                val found = LiveSyncEngine.loadLatestPhotoFromWatchedFolderForCalibration(context)
                if (found == null) {
                    Toast.makeText(
                        context,
                        "Nenhuma foto encontrada na pasta \"${engineState.watchedFolder}\". Escolha da galeria.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            },
            onPickPhotoForCalibration = {
                calibrationGalleryPicker.launch("image/*")
            },
            onManualUploadPhoto = {
                manualUploadPicker.launch("image/*")
            },
            onRetryFailed = {
                LiveSyncEngine.retryFailedPhotos()
            },
            onStopSession = {
                LiveSyncEngine.stopSession(context)
            }
        )
        return
    }

    // 4. Event & Folder Setup screen
    EventSetupScreen(
        userName = userName,
        events = events,
        selectedEventId = selectedEventId,
        watchedFolder = watchedFolder,
        activePreset = engineState.activePreset,
        isLoadingEvents = isLoadingEvents,
        errorMessage = eventsError,
        hasMediaPermission = hasMediaPermission,
        hasOverlayPermission = hasOverlayPermission,
        onRequestPermissions = { requestRequiredPermissions() },
        onRequestOverlayPermission = { requestOverlayPermission() },
        onRefreshEvents = { loadEvents() },
        onSelectEvent = { ev ->
            selectedEventId = ev.id
            prefs.selectedEventId = ev.id
            prefs.selectedEventTitle = ev.title
        },
        onFolderChange = { folder ->
            watchedFolder = folder
            prefs.watchedFolder = folder
        },
        onDetectFolderFromGallery = {
            detectFolderPicker.launch("image/*")
        },
        onStartLiveSync = { event, folder, calibrateFirst, launchIem ->
            LiveSyncEngine.startSession(
                context = context,
                eventId = event.id,
                eventTitle = event.title,
                watchedFolder = folder,
                calibrateOnFirstPhoto = calibrateFirst
            )
            if (launchIem) {
                launchSonyIemApp(context)
            }
        },
        onLogout = {
            LiveSyncEngine.stopSession(context)
            prefs.clearSession()
            authToken = null
        }
    )
}
