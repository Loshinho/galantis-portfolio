package com.galantis.livesync.model

import org.json.JSONArray
import org.json.JSONObject

/**
 * Color & tone adjustments applied automatically to every incoming Sony a6400 photo.
 */
data class EditPreset(
    val name: String = "Personalizado",
    val exposure: Float = 0f,     // -2.0f .. +2.0f EV
    val contrast: Float = 0f,     // -100f .. +100f
    val highlights: Float = 0f,   // -100f .. +100f
    val shadows: Float = 0f,      // -100f .. +100f
    val temperature: Float = 0f,  // -100f (frio) .. +100f (quente)
    val tint: Float = 0f,         // -100f (verde) .. +100f (magenta)
    val saturation: Float = 0f,   // -100f .. +100f
    val vibrance: Float = 0f,     // -100f .. +100f
    val sharpen: Float = 0f       // 0f .. 100f
) {
    fun isNeutral(): Boolean =
        exposure == 0f &&
            contrast == 0f &&
            highlights == 0f &&
            shadows == 0f &&
            temperature == 0f &&
            tint == 0f &&
            saturation == 0f &&
            vibrance == 0f &&
            sharpen == 0f

    fun toJson(): JSONObject = JSONObject().apply {
        put("name", name)
        put("exposure", exposure.toDouble())
        put("contrast", contrast.toDouble())
        put("highlights", highlights.toDouble())
        put("shadows", shadows.toDouble())
        put("temperature", temperature.toDouble())
        put("tint", tint.toDouble())
        put("saturation", saturation.toDouble())
        put("vibrance", vibrance.toDouble())
        put("sharpen", sharpen.toDouble())
    }

    companion object {
        fun fromJson(obj: JSONObject?): EditPreset {
            if (obj == null) return EditPreset()
            return EditPreset(
                name = obj.optString("name", "Personalizado"),
                exposure = obj.optDouble("exposure", 0.0).toFloat(),
                contrast = obj.optDouble("contrast", 0.0).toFloat(),
                highlights = obj.optDouble("highlights", 0.0).toFloat(),
                shadows = obj.optDouble("shadows", 0.0).toFloat(),
                temperature = obj.optDouble("temperature", 0.0).toFloat(),
                tint = obj.optDouble("tint", 0.0).toFloat(),
                saturation = obj.optDouble("saturation", 0.0).toFloat(),
                vibrance = obj.optDouble("vibrance", 0.0).toFloat(),
                sharpen = obj.optDouble("sharpen", 0.0).toFloat()
            )
        }

        val BUILT_IN_PRESETS: List<EditPreset> = listOf(
            EditPreset(name = "Original"),
            EditPreset(
                name = "Evento Editorial",
                exposure = 0.15f,
                contrast = 14f,
                highlights = -18f,
                shadows = 22f,
                temperature = 6f,
                saturation = 6f,
                vibrance = 14f,
                sharpen = 22f
            ),
            EditPreset(
                name = "Noturno / Flash",
                exposure = 0.25f,
                contrast = 18f,
                highlights = -28f,
                shadows = 32f,
                temperature = 8f,
                tint = 4f,
                saturation = 4f,
                vibrance = 16f,
                sharpen = 25f
            ),
            EditPreset(
                name = "Sol Forte",
                exposure = -0.2f,
                contrast = 10f,
                highlights = -45f,
                shadows = 35f,
                temperature = 4f,
                saturation = 8f,
                vibrance = 15f,
                sharpen = 18f
            ),
            EditPreset(
                name = "P&B Editorial",
                exposure = 0.1f,
                contrast = 28f,
                highlights = -15f,
                shadows = 15f,
                saturation = -100f,
                sharpen = 28f
            )
        )

        fun listToJson(presets: List<EditPreset>): String {
            val arr = JSONArray()
            presets.forEach { arr.put(it.toJson()) }
            return arr.toString()
        }

        fun listFromJson(raw: String?): List<EditPreset> {
            if (raw.isNullOrBlank()) return emptyList()
            return try {
                val arr = JSONArray(raw)
                (0 until arr.length()).map { idx -> fromJson(arr.optJSONObject(idx)) }
            } catch (_: Exception) {
                emptyList()
            }
        }
    }
}

data class FotoLinkUser(
    val id: String,
    val name: String,
    val phone: String,
    val role: String
)

data class FotoLinkEvent(
    val id: String,
    val title: String,
    val date: String,
    val location: String,
    val category: String,
    val photoCount: Int,
    val pricePerPhoto: Double
)

enum class UploadJobStatus {
    QUEUED,
    PROCESSING,
    UPLOADING,
    DONE,
    FAILED
}

data class UploadLogEntry(
    val id: String,
    val fileName: String,
    val uriString: String,
    val status: UploadJobStatus,
    val message: String,
    val timestampMs: Long = System.currentTimeMillis(),
    val attempts: Int = 0
)

enum class NetworkRouteStatus {
    WIFI_INTERNET,
    CELLULAR_DUAL_MODE,
    CELLULAR_ONLY,
    OFFLINE
}

data class LiveSyncState(
    val isServiceRunning: Boolean = false,
    val isPaused: Boolean = false,
    val awaitingCalibration: Boolean = false,
    val pendingCalibrationUri: String? = null,
    val pendingCalibrationName: String? = null,
    val lastProcessedUri: String? = null,
    val eventId: String? = null,
    val eventTitle: String = "",
    val watchedFolder: String = "Imaging Edge Mobile",
    val activePreset: EditPreset = EditPreset(),
    val sentCount: Int = 0,
    val queueCount: Int = 0,
    val failedCount: Int = 0,
    val skippedDuplicatesCount: Int = 0,
    val networkStatus: NetworkRouteStatus = NetworkRouteStatus.WIFI_INTERNET,
    val statusText: String = "Pronto para iniciar",
    val logs: List<UploadLogEntry> = emptyList()
)
