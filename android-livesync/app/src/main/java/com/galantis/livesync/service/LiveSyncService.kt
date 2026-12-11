package com.galantis.livesync.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import com.galantis.livesync.MainActivity
import com.galantis.livesync.R
import com.galantis.livesync.model.NetworkRouteStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class LiveSyncService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var pollJob: Job? = null
    private var stateCollectorJob: Job? = null
    private var mediaObserver: ContentObserver? = null
    private var overlayController: LiveSyncOverlayController? = null

    override fun onCreate() {
        super.onCreate()
        LiveSyncEngine.ensureInitialized(this)
        createNotificationChannel()
        overlayController = LiveSyncOverlayController(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                overlayController?.hide()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                startInForeground()
                startWatching()
                overlayController?.show()
            }
        }
        return START_STICKY
    }

    private fun startInForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startWatching() {
        LiveSyncEngine.getNetworkManager(this).start()
        LiveSyncEngine.onNotificationRefreshNeeded = {
            refreshNotification()
        }

        stateCollectorJob?.cancel()
        stateCollectorJob = serviceScope.launch {
            LiveSyncEngine.state.collect { state ->
                overlayController?.update(state)
            }
        }

        if (mediaObserver == null) {
            val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean, uri: Uri?) {
                    serviceScope.launch {
                        delay(450L)
                        LiveSyncEngine.scanMediaStoreForNewPhotos(applicationContext)
                    }
                }
            }
            mediaObserver = observer
            contentResolver.registerContentObserver(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                true,
                observer
            )
        }

        pollJob?.cancel()
        pollJob = serviceScope.launch {
            while (isActive) {
                LiveSyncEngine.scanMediaStoreForNewPhotos(applicationContext)
                delay(3000L)
            }
        }
    }

    private fun refreshNotification() {
        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val st = LiveSyncEngine.state.value
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingOpen = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val netBadge = when (st.networkStatus) {
            NetworkRouteStatus.CELLULAR_DUAL_MODE -> "4G+Sony Wi-Fi"
            NetworkRouteStatus.CELLULAR_ONLY -> "4G/5G"
            NetworkRouteStatus.WIFI_INTERNET -> "Wi-Fi"
            NetworkRouteStatus.OFFLINE -> "Sem internet"
        }

        val title = when {
            st.awaitingCalibration && st.pendingCalibrationUri != null ->
                "1ª foto recebida! Ajuste pela bolha flutuante"
            st.awaitingCalibration ->
                "Aguardando 1ª foto • ${st.eventTitle}"
            st.isPaused ->
                "LiveSync Pausado • ${st.eventTitle}"
            else ->
                "Ao Vivo • ${st.sentCount} enviada(s) • ${st.queueCount} na fila"
        }

        val body = "${st.eventTitle} • $netBadge • ${st.statusText}"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_galantis)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingOpen)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Galantis LiveSync Ao Vivo",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Monitora fotos da Sony a6400 e envia automaticamente para o FotoLink."
            }
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        LiveSyncEngine.onNotificationRefreshNeeded = null
        stateCollectorJob?.cancel()
        pollJob?.cancel()
        overlayController?.destroy()
        overlayController = null
        mediaObserver?.let {
            runCatching { contentResolver.unregisterContentObserver(it) }
        }
        mediaObserver = null
        LiveSyncEngine.getNetworkManager(this).stop()
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "com.galantis.livesync.START"
        const val ACTION_STOP = "com.galantis.livesync.STOP"
        private const val CHANNEL_ID = "galantis_livesync_channel"
        private const val NOTIFICATION_ID = 2026
    }
}
