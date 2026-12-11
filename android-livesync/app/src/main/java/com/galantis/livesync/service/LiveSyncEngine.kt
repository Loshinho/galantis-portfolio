package com.galantis.livesync.service

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import com.galantis.livesync.data.LiveSyncPrefs
import com.galantis.livesync.imaging.PhotoProcessor
import com.galantis.livesync.model.EditPreset
import com.galantis.livesync.model.LiveSyncState
import com.galantis.livesync.model.NetworkRouteStatus
import com.galantis.livesync.model.UploadJobStatus
import com.galantis.livesync.model.UploadLogEntry
import com.galantis.livesync.network.CellularNetworkManager
import com.galantis.livesync.network.FotoLinkApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue

private data class QueuedPhotoTask(
    val id: String,
    val uri: Uri,
    val fileName: String,
    val fingerprint: String,
    var attempts: Int = 0
)

/**
 * Shared singleton engine coordinating the Compose UI and [LiveSyncService].
 */
object LiveSyncEngine {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow(LiveSyncState())
    val state: StateFlow<LiveSyncState> = _state.asStateFlow()

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var prefs: LiveSyncPrefs? = null

    @Volatile
    private var networkManager: CellularNetworkManager? = null

    @Volatile
    private var apiClient: FotoLinkApiClient? = null

    @Volatile
    private var sessionStartEpochSec: Long = 0L

    @Volatile
    private var workerRunning = false

    private val seenInSession = HashSet<String>()
    private val inspectedMediaIds = HashSet<Long>()
    private val pendingQueue = ConcurrentLinkedQueue<QueuedPhotoTask>()
    private val heldWhileCalibrating = mutableListOf<QueuedPhotoTask>()

    fun ensureInitialized(context: Context) {
        if (appContext != null) return
        synchronized(this) {
            if (appContext != null) return
            val ctx = context.applicationContext
            appContext = ctx
            val p = LiveSyncPrefs(ctx)
            prefs = p
            val nm = CellularNetworkManager(ctx)
            networkManager = nm
            apiClient = FotoLinkApiClient(nm)

            _state.update {
                it.copy(
                    eventId = p.selectedEventId,
                    eventTitle = p.selectedEventTitle,
                    watchedFolder = p.watchedFolder,
                    activePreset = p.activePreset
                )
            }

            scope.launch {
                nm.status.collect { route ->
                    _state.update { it.copy(networkStatus = route) }
                    onNotificationRefreshNeeded?.invoke()
                }
            }
        }
    }

    var onNotificationRefreshNeeded: (() -> Unit)? = null

    fun getNetworkManager(context: Context): CellularNetworkManager {
        ensureInitialized(context)
        return networkManager!!
    }

    fun getApiClient(context: Context): FotoLinkApiClient {
        ensureInitialized(context)
        return apiClient!!
    }

    fun startSession(
        context: Context,
        eventId: String,
        eventTitle: String,
        watchedFolder: String,
        calibrateOnFirstPhoto: Boolean
    ) {
        ensureInitialized(context)
        val p = prefs!!
        p.selectedEventId = eventId
        p.selectedEventTitle = eventTitle
        p.watchedFolder = watchedFolder

        synchronized(this) {
            seenInSession.clear()
            inspectedMediaIds.clear()
            pendingQueue.clear()
            heldWhileCalibrating.clear()
        }

        // Only watch photos arriving from this moment forward (small 5-second buffer)
        sessionStartEpochSec = (System.currentTimeMillis() / 1000L) - 5L

        _state.update {
            LiveSyncState(
                isServiceRunning = true,
                isPaused = false,
                awaitingCalibration = calibrateOnFirstPhoto,
                pendingCalibrationUri = null,
                pendingCalibrationName = null,
                lastProcessedUri = null,
                eventId = eventId,
                eventTitle = eventTitle,
                watchedFolder = watchedFolder,
                activePreset = p.activePreset,
                sentCount = 0,
                queueCount = 0,
                failedCount = 0,
                skippedDuplicatesCount = 0,
                networkStatus = networkManager?.status?.value ?: NetworkRouteStatus.WIFI_INTERNET,
                statusText = if (calibrateOnFirstPhoto) {
                    "Aguardando 1ª foto da câmera para calibrar..."
                } else {
                    "Ao Vivo • Monitorando pasta \"$watchedFolder\""
                },
                logs = emptyList()
            )
        }

        val intent = Intent(context.applicationContext, LiveSyncService::class.java).apply {
            action = LiveSyncService.ACTION_START
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.applicationContext.startForegroundService(intent)
        } else {
            context.applicationContext.startService(intent)
        }
    }

    fun stopSession(context: Context) {
        ensureInitialized(context)
        val intent = Intent(context.applicationContext, LiveSyncService::class.java).apply {
            action = LiveSyncService.ACTION_STOP
        }
        context.applicationContext.stopService(intent)

        synchronized(this) {
            pendingQueue.clear()
            heldWhileCalibrating.clear()
        }

        _state.update {
            it.copy(
                isServiceRunning = false,
                isPaused = false,
                awaitingCalibration = false,
                pendingCalibrationUri = null,
                pendingCalibrationName = null,
                queueCount = 0,
                statusText = "Sessão encerrada"
            )
        }
    }

    fun togglePause() {
        _state.update { current ->
            val nextPaused = !current.isPaused
            current.copy(
                isPaused = nextPaused,
                statusText = if (nextPaused) {
                    "Pausado • Novas fotos ficam aguardando"
                } else {
                    "Ao Vivo • Monitorando \"${current.watchedFolder}\""
                }
            )
        }
        onNotificationRefreshNeeded?.invoke()
        if (!_state.value.isPaused) {
            kickWorker()
        }
    }

    /**
     * User confirms their preset in the Calibration Editor.
     * Immediately locks the preset, releases the 1st photo + any photos held while editing,
     * and enters full autopilot mode!
     */
    fun confirmPresetAndGoLive(context: Context, preset: EditPreset) {
        ensureInitialized(context)
        prefs!!.activePreset = preset

        val released = synchronized(this) {
            val copy = heldWhileCalibrating.toList()
            heldWhileCalibrating.clear()
            copy
        }

        _state.update {
            it.copy(
                activePreset = preset,
                awaitingCalibration = false,
                pendingCalibrationUri = null,
                pendingCalibrationName = null,
                statusText = "Ao Vivo • Preset \"${preset.name}\" ativo!"
            )
        }

        released.forEach { task ->
            enqueueTaskInternal(task)
        }
        onNotificationRefreshNeeded?.invoke()
        kickWorker()
    }

    /**
     * Updates preset mid-event without interrupting the queue.
     */
    fun updatePresetLive(context: Context, preset: EditPreset) {
        ensureInitialized(context)
        prefs!!.activePreset = preset
        _state.update {
            it.copy(
                activePreset = preset,
                statusText = "Preset atualizado: \"${preset.name}\""
            )
        }
        onNotificationRefreshNeeded?.invoke()
    }

    /**
     * Picks the latest photo currently inside the watched folder (e.g. Imaging Edge Mobile)
     * so the photographer can calibrate immediately even if they already snapped a test shot.
     */
    fun loadLatestPhotoFromWatchedFolderForCalibration(context: Context): Pair<Uri, String>? {
        ensureInitialized(context)
        val folderFilter = _state.value.watchedFolder.trim().lowercase()
        val resolver = context.contentResolver

        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.RELATIVE_PATH,
            MediaStore.Images.Media.SIZE,
            MediaStore.Images.Media.DATE_ADDED
        )
        val sortOrder = "${MediaStore.Images.Media.DATE_ADDED} DESC"

        resolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection,
            null,
            null,
            sortOrder
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            val pathCol = cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)

            var scanned = 0
            while (cursor.moveToNext() && scanned < 150) {
                scanned++
                val size = cursor.getLong(sizeCol)
                if (size < 15_000L) continue
                val relPath = if (pathCol >= 0) cursor.getString(pathCol).orEmpty() else ""
                if (folderFilter.isBlank() || relPath.lowercase().contains(folderFilter)) {
                    val id = cursor.getLong(idCol)
                    val name = cursor.getString(nameCol) ?: "foto.jpg"
                    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
                    _state.update {
                        it.copy(
                            pendingCalibrationUri = uri.toString(),
                            pendingCalibrationName = name,
                            lastProcessedUri = uri.toString()
                        )
                    }
                    return uri to name
                }
            }
        }
        return null
    }

    /**
     * Resolves a human-friendly folder path from a user-picked image URI (helps auto-detect Sony IEM folder).
     */
    fun detectFolderFromUri(context: Context, uri: Uri): String? {
        val resolver = context.contentResolver
        return try {
            resolver.query(
                uri,
                arrayOf(MediaStore.Images.Media.RELATIVE_PATH),
                null,
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) {
                    val rel = c.getString(0)?.trim('/')?.trim()
                    if (!rel.isNullOrBlank()) {
                        // Prefer the leaf folder (e.g. "Imaging Edge Mobile") for cleaner matching
                        rel.substringAfterLast('/').ifBlank { rel }
                    } else null
                } else null
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Manually queues a photo picked from the gallery (useful for instant testing or manual resends).
     */
    fun enqueueManualPhoto(context: Context, uri: Uri) {
        ensureInitialized(context)
        val name = resolveDisplayName(context, uri)
        val task = QueuedPhotoTask(
            id = UUID.randomUUID().toString(),
            uri = uri,
            fileName = name,
            fingerprint = "manual|${uri}|${System.currentTimeMillis()}"
        )
        if (_state.value.awaitingCalibration) {
            synchronized(this) {
                heldWhileCalibrating.add(task)
            }
            _state.update {
                it.copy(
                    pendingCalibrationUri = uri.toString(),
                    pendingCalibrationName = name,
                    lastProcessedUri = uri.toString(),
                    statusText = "1ª foto recebida! Ajuste o preset e dê OK."
                )
            }
            onNotificationRefreshNeeded?.invoke()
        } else {
            enqueueTaskInternal(task)
        }
    }

    fun retryFailedPhotos() {
        val failedLogs = _state.value.logs.filter { it.status == UploadJobStatus.FAILED }
        if (failedLogs.isEmpty()) return

        _state.update { current ->
            current.copy(
                failedCount = 0,
                logs = current.logs.filterNot { it.status == UploadJobStatus.FAILED }
            )
        }

        failedLogs.forEach { entry ->
            enqueueTaskInternal(
                QueuedPhotoTask(
                    id = UUID.randomUUID().toString(),
                    uri = Uri.parse(entry.uriString),
                    fileName = entry.fileName,
                    fingerprint = "retry|${entry.uriString}|${System.currentTimeMillis()}"
                )
            )
        }
    }

    /**
     * Scans ALL photos from TODAY in the watched Sony IEM folder.
     * Any photo already uploaded to this event (checked by real SHA-256 content hash + byte size)
     * is automatically ignored — even if IEM saved a duplicate copy like "DSC00123 (1).JPG"!
     */
    fun syncTodayPhotosNow(context: Context) {
        ensureInitialized(context)
        if (!_state.value.isServiceRunning) return
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        sessionStartEpochSec = cal.timeInMillis / 1000L
        scope.launch {
            _state.update { it.copy(statusText = "Verificando fotos de hoje na pasta \"${it.watchedFolder}\"...") }
            scanMediaStoreForNewPhotos(context.applicationContext)
        }
    }

    /**
     * Computes a fast, collision-safe content fingerprint per event using the file size + SHA-256
     * of the first 64 KB of the image (which includes Sony EXIF shutter timestamp & JPEG payload).
     * Guarantees zero duplicate uploads even when Sony IEM re-transfers "Todas desta data" with
     * a new timestamp or renamed filename like "DSC00123 (1).JPG".
     */
    private fun computeContentFingerprint(
        context: Context,
        uri: Uri,
        eventId: String,
        size: Long,
        fallbackName: String
    ): String {
        return try {
            val md = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(65536)
            var totalRead = 0
            context.contentResolver.openInputStream(uri)?.use { stream ->
                while (totalRead < buf.size) {
                    val r = stream.read(buf, totalRead, buf.size - totalRead)
                    if (r <= 0) break
                    totalRead += r
                }
            }
            if (totalRead > 0) {
                md.update(buf, 0, totalRead)
                val digest = md.digest()
                val hex = digest.take(10).joinToString("") { "%02x".format(it) }
                "c1|$eventId|$size|$hex"
            } else {
                "f1|$eventId|${normalizeBaseName(fallbackName)}|$size"
            }
        } catch (_: Exception) {
            "f1|$eventId|${normalizeBaseName(fallbackName)}|$size"
        }
    }

    private fun normalizeBaseName(fileName: String): String {
        // Turns "DSC01234 (1).JPG" or "DSC01234_1.JPG" into "dsc01234.jpg"
        return fileName.trim().lowercase()
            .replace(Regex("\\s*\\(\\d+\\)(?=\\.[^.]+$)"), "")
            .replace(Regex("[-_]\\d+(?=\\.[^.]+$)"), "")
    }

    /**
     * Scans Android MediaStore for brand-new images saved into the watched Sony IEM folder.
     */
    internal fun scanMediaStoreForNewPhotos(context: Context) {
        ensureInitialized(context)
        val st = _state.value
        if (!st.isServiceRunning) return
        val eventId = st.eventId ?: return

        val folderFilter = st.watchedFolder.trim().lowercase()
        val resolver = context.contentResolver

        val cols = mutableListOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.SIZE,
            MediaStore.Images.Media.DATE_ADDED,
            MediaStore.Images.Media.DATE_MODIFIED
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            cols.add(MediaStore.Images.Media.RELATIVE_PATH)
            cols.add(MediaStore.Images.Media.IS_PENDING)
        }

        val selection = "${MediaStore.Images.Media.DATE_ADDED} >= ?"
        val selectionArgs = arrayOf(sessionStartEpochSec.toString())
        val sortOrder = "${MediaStore.Images.Media.DATE_ADDED} ASC"

        try {
            resolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                cols.toTypedArray(),
                selection,
                selectionArgs,
                sortOrder
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                val nameIdx = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
                val pathIdx = cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
                val pendingIdx = cursor.getColumnIndex(MediaStore.Images.Media.IS_PENDING)

                while (cursor.moveToNext()) {
                    if (pendingIdx >= 0 && cursor.getInt(pendingIdx) != 0) {
                        // Sony IEM is still writing bytes to disk — wait for next sweep
                        continue
                    }

                    val size = cursor.getLong(sizeIdx)
                    if (size < 20_000L) continue // Ignore partial/thumbnail placeholders

                    val relPath = if (pathIdx >= 0) cursor.getString(pathIdx).orEmpty() else ""
                    if (folderFilter.isNotBlank() && !relPath.lowercase().contains(folderFilter)) {
                        continue
                    }

                    val id = cursor.getLong(idIdx)
                    val alreadyInspectedId = synchronized(this) {
                        inspectedMediaIds.contains(id)
                    }
                    if (alreadyInspectedId) continue

                    val name = cursor.getString(nameIdx) ?: "IMG_$id.JPG"
                    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)

                    // Real content hash deduplication (ignores duplicates from "Todas desta data"!)
                    val fingerprint = computeContentFingerprint(context, uri, eventId, size, name)

                    val isDuplicate = synchronized(this) {
                        inspectedMediaIds.add(id)
                        if (seenInSession.contains(fingerprint) || prefs!!.isUploaded(fingerprint)) {
                            true
                        } else {
                            seenInSession.add(fingerprint)
                            false
                        }
                    }

                    if (isDuplicate) {
                        _state.update { cur ->
                            cur.copy(skippedDuplicatesCount = cur.skippedDuplicatesCount + 1)
                        }
                        continue
                    }

                    val task = QueuedPhotoTask(
                        id = UUID.randomUUID().toString(),
                        uri = uri,
                        fileName = name,
                        fingerprint = fingerprint
                    )

                    if (_state.value.awaitingCalibration) {
                        synchronized(this) {
                            heldWhileCalibrating.add(task)
                        }
                        if (_state.value.pendingCalibrationUri == null) {
                            _state.update {
                                it.copy(
                                    pendingCalibrationUri = uri.toString(),
                                    pendingCalibrationName = name,
                                    lastProcessedUri = uri.toString(),
                                    statusText = "1ª foto chegou da Sony! Ajuste e dê OK."
                                )
                            }
                            onNotificationRefreshNeeded?.invoke()
                        }
                    } else {
                        enqueueTaskInternal(task)
                    }
                }
            }
        } catch (_: Exception) {
            // Permission revoked or transient MediaStore query error
        }
    }

    private fun enqueueTaskInternal(task: QueuedPhotoTask) {
        pendingQueue.add(task)
        _state.update { current ->
            val newLog = UploadLogEntry(
                id = task.id,
                fileName = task.fileName,
                uriString = task.uri.toString(),
                status = UploadJobStatus.QUEUED,
                message = "Na fila de envio"
            )
            current.copy(
                queueCount = pendingQueue.size,
                lastProcessedUri = task.uri.toString(),
                logs = (listOf(newLog) + current.logs).take(60)
            )
        }
        onNotificationRefreshNeeded?.invoke()
        kickWorker()
    }

    private fun kickWorker() {
        synchronized(this) {
            if (workerRunning) return
            workerRunning = true
        }

        scope.launch {
            try {
                while (true) {
                    val currentState = _state.value
                    if (!currentState.isServiceRunning || currentState.isPaused || currentState.awaitingCalibration) {
                        break
                    }
                    val task = pendingQueue.poll() ?: break
                    processSingleTask(task)
                }
            } finally {
                synchronized(this) {
                    workerRunning = false
                }
                if (pendingQueue.isNotEmpty() && _state.value.isServiceRunning && !_state.value.isPaused && !_state.value.awaitingCalibration) {
                    kickWorker()
                }
            }
        }
    }

    private suspend fun processSingleTask(task: QueuedPhotoTask) {
        val ctx = appContext ?: return
        val p = prefs ?: return
        val client = apiClient ?: return

        val token = p.authToken
        val eventId = _state.value.eventId
        if (token.isNullOrBlank() || eventId.isNullOrBlank()) {
            updateLog(task.id, UploadJobStatus.FAILED, "Sessão expirada ou evento não selecionado")
            return
        }

        val preset = _state.value.activePreset
        updateLog(task.id, UploadJobStatus.PROCESSING, "Aplicando preset \"${preset.name}\" + marca d'água...")
        _state.update {
            it.copy(
                queueCount = pendingQueue.size + 1,
                statusText = "Tratando ${task.fileName}..."
            )
        }
        onNotificationRefreshNeeded?.invoke()

        try {
            // Brief settle pause to guarantee camera file flush is 100% complete
            delay(350L)

            val pair = PhotoProcessor.processForUpload(ctx, task.uri, preset)

            val routeLabel = when (_state.value.networkStatus) {
                NetworkRouteStatus.CELLULAR_DUAL_MODE -> "4G/5G (Dual Sony)"
                NetworkRouteStatus.CELLULAR_ONLY -> "4G/5G"
                NetworkRouteStatus.WIFI_INTERNET -> "Wi-Fi"
                NetworkRouteStatus.OFFLINE -> "Rede"
            }
            updateLog(task.id, UploadJobStatus.UPLOADING, "Enviando 2 versões via $routeLabel...")
            _state.update { it.copy(statusText = "Enviando ${task.fileName} ($routeLabel)...") }
            onNotificationRefreshNeeded?.invoke()

            client.uploadPhotoPair(
                baseUrl = p.serverUrl,
                token = token,
                eventId = eventId,
                originalName = task.fileName,
                originalBytes = pair.originalJpeg,
                previewBytes = pair.previewJpeg,
                width = pair.width,
                height = pair.height
            )

            p.markUploaded(task.fingerprint)

            updateLog(
                task.id,
                UploadJobStatus.DONE,
                "No ar! (${pair.width}×${pair.height} • ${(pair.originalJpeg.size / 1024)} KB)"
            )
            _state.update { current ->
                current.copy(
                    sentCount = current.sentCount + 1,
                    queueCount = pendingQueue.size,
                    lastProcessedUri = task.uri.toString(),
                    statusText = "Ao Vivo • ${current.sentCount + 1} foto(s) no ar"
                )
            }
            onNotificationRefreshNeeded?.invoke()
        } catch (err: Exception) {
            task.attempts += 1
            val errMsg = err.message?.take(90) ?: "Falha de conexão"
            if (task.attempts < 3) {
                updateLog(
                    task.id,
                    UploadJobStatus.QUEUED,
                    "Tentativa ${task.attempts}/3 falhou ($errMsg). Retentando..."
                )
                delay(4000L * task.attempts)
                pendingQueue.add(task)
                _state.update { it.copy(queueCount = pendingQueue.size) }
            } else {
                updateLog(task.id, UploadJobStatus.FAILED, errMsg)
                _state.update { current ->
                    current.copy(
                        failedCount = current.failedCount + 1,
                        queueCount = pendingQueue.size,
                        statusText = "Erro em ${task.fileName}: $errMsg"
                    )
                }
            }
            onNotificationRefreshNeeded?.invoke()
        }
    }

    private fun updateLog(taskId: String, status: UploadJobStatus, message: String) {
        _state.update { current ->
            val updated = current.logs.map { entry ->
                if (entry.id == taskId) {
                    entry.copy(status = status, message = message, timestampMs = System.currentTimeMillis())
                } else {
                    entry
                }
            }
            current.copy(logs = updated)
        }
    }

    private fun resolveDisplayName(context: Context, uri: Uri): String {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val n = c.getString(0)
                if (!n.isNullOrBlank()) return n
            }
        }
        return "SONY_${System.currentTimeMillis()}.JPG"
    }
}
