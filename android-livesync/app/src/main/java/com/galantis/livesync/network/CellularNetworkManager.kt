package com.galantis.livesync.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import com.galantis.livesync.model.NetworkRouteStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.Dns
import okhttp3.OkHttpClient
import java.net.InetAddress
import java.util.concurrent.TimeUnit

/**
 * Allows Galantis LiveSync to upload photos over 4G/5G Cellular data AT THE SAME TIME
 * the phone's Wi-Fi is connected directly to the Sony a6400 camera (no internet on Wi-Fi).
 */
class CellularNetworkManager(context: Context) {
    private val connectivityManager =
        context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    @Volatile
    private var cellularNetwork: Network? = null

    @Volatile
    private var started = false

    private val _status = MutableStateFlow(NetworkRouteStatus.WIFI_INTERNET)
    val status: StateFlow<NetworkRouteStatus> = _status.asStateFlow()

    private val defaultClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(90, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    @Volatile
    private var cachedCellularNetworkRef: Network? = null

    @Volatile
    private var cachedCellularClient: OkHttpClient? = null

    private val cellularCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            cellularNetwork = network
            refreshStatus()
        }

        override fun onLost(network: Network) {
            if (cellularNetwork == network) {
                cellularNetwork = null
                cachedCellularNetworkRef = null
                cachedCellularClient = null
            }
            refreshStatus()
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) {
                cellularNetwork = network
            }
            refreshStatus()
        }
    }

    private val defaultNetworkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = refreshStatus()
        override fun onLost(network: Network) = refreshStatus()
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = refreshStatus()
    }

    fun start() {
        if (started) {
            refreshStatus()
            return
        }
        started = true
        try {
            val cellRequest = NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            connectivityManager.requestNetwork(cellRequest, cellularCallback)
        } catch (_: Exception) {
            // Device without cellular radio or missing permission
        }

        try {
            connectivityManager.registerDefaultNetworkCallback(defaultNetworkCallback)
        } catch (_: Exception) {
            // Ignore on restricted environments
        }
        refreshStatus()
    }

    fun stop() {
        if (!started) return
        started = false
        try {
            connectivityManager.unregisterNetworkCallback(cellularCallback)
        } catch (_: Exception) {
        }
        try {
            connectivityManager.unregisterNetworkCallback(defaultNetworkCallback)
        } catch (_: Exception) {
        }
        cellularNetwork = null
        cachedCellularNetworkRef = null
        cachedCellularClient = null
    }

    fun refreshStatus() {
        val active = connectivityManager.activeNetwork
        val activeCaps = active?.let { connectivityManager.getNetworkCapabilities(it) }
        val activeHasWifi = activeCaps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        val activeHasCell = activeCaps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true
        val activeValidated = activeCaps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true

        val cell = cellularNetwork
        val cellCaps = cell?.let { connectivityManager.getNetworkCapabilities(it) }
        val cellUsable = cell != null &&
            (cellCaps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true)

        _status.value = when {
            activeHasWifi && !activeValidated && cellUsable -> NetworkRouteStatus.CELLULAR_DUAL_MODE
            activeHasWifi && activeValidated -> NetworkRouteStatus.WIFI_INTERNET
            activeHasCell || cellUsable -> NetworkRouteStatus.CELLULAR_ONLY
            else -> NetworkRouteStatus.OFFLINE
        }
    }

    /**
     * Returns an OkHttpClient pinned to 4G/5G whenever Wi-Fi has no internet (Sony a6400 Wi-Fi Direct),
     * or the standard OkHttpClient when normal internet is available.
     */
    fun getHttpClient(): OkHttpClient {
        refreshStatus()
        val route = _status.value
        val cell = cellularNetwork

        if ((route == NetworkRouteStatus.CELLULAR_DUAL_MODE || route == NetworkRouteStatus.CELLULAR_ONLY) && cell != null) {
            if (cachedCellularNetworkRef == cell && cachedCellularClient != null) {
                return cachedCellularClient!!
            }
            val boundClient = defaultClient.newBuilder()
                .socketFactory(cell.socketFactory)
                .dns(object : Dns {
                    override fun lookup(hostname: String): List<InetAddress> {
                        return cell.getAllByName(hostname).toList()
                    }
                })
                .build()
            cachedCellularNetworkRef = cell
            cachedCellularClient = boundClient
            return boundClient
        }
        return defaultClient
    }
}
