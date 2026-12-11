package com.galantis.livesync.data

import android.content.Context
import android.content.SharedPreferences
import com.galantis.livesync.model.EditPreset
import org.json.JSONObject

class LiveSyncPrefs(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("galantis_livesync_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = normalizeServerUrl(prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL))
        set(value) {
            prefs.edit().putString(KEY_SERVER_URL, normalizeServerUrl(value)).apply()
        }

    private fun normalizeServerUrl(raw: String?): String {
        val cleaned = raw?.trim()?.trimEnd('/')?.ifBlank { DEFAULT_SERVER_URL } ?: DEFAULT_SERVER_URL
        // Canonical host on Vercel is https://www.galantis.online (avoids 308 redirect stripping Bearer auth)
        return when {
            cleaned.equals("https://galantis.online", ignoreCase = true) -> DEFAULT_SERVER_URL
            cleaned.equals("http://galantis.online", ignoreCase = true) -> DEFAULT_SERVER_URL
            cleaned.equals("http://www.galantis.online", ignoreCase = true) -> DEFAULT_SERVER_URL
            else -> cleaned
        }
    }

    var authToken: String?
        get() = prefs.getString(KEY_AUTH_TOKEN, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().putString(KEY_AUTH_TOKEN, value).apply()

    var userName: String
        get() = prefs.getString(KEY_USER_NAME, "") ?: ""
        set(value) = prefs.edit().putString(KEY_USER_NAME, value).apply()

    var userPhone: String
        get() = prefs.getString(KEY_USER_PHONE, "") ?: ""
        set(value) = prefs.edit().putString(KEY_USER_PHONE, value).apply()

    var selectedEventId: String?
        get() = prefs.getString(KEY_EVENT_ID, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().putString(KEY_EVENT_ID, value).apply()

    var selectedEventTitle: String
        get() = prefs.getString(KEY_EVENT_TITLE, "") ?: ""
        set(value) = prefs.edit().putString(KEY_EVENT_TITLE, value).apply()

    var watchedFolder: String
        get() = prefs.getString(KEY_WATCHED_FOLDER, DEFAULT_FOLDER)
            ?.trim()
            ?.ifBlank { DEFAULT_FOLDER }
            ?: DEFAULT_FOLDER
        set(value) = prefs.edit().putString(KEY_WATCHED_FOLDER, value.trim().ifBlank { DEFAULT_FOLDER }).apply()

    var activePreset: EditPreset
        get() {
            val raw = prefs.getString(KEY_ACTIVE_PRESET, null) ?: return EditPreset()
            return try {
                EditPreset.fromJson(JSONObject(raw))
            } catch (_: Exception) {
                EditPreset()
            }
        }
        set(value) = prefs.edit().putString(KEY_ACTIVE_PRESET, value.toJson().toString()).apply()

    fun getCustomPresets(): List<EditPreset> {
        return EditPreset.listFromJson(prefs.getString(KEY_CUSTOM_PRESETS, null))
    }

    fun saveCustomPreset(preset: EditPreset): List<EditPreset> {
        val current = getCustomPresets().filterNot { it.name.equals(preset.name, ignoreCase = true) }
        val updated = listOf(preset) + current
        prefs.edit().putString(KEY_CUSTOM_PRESETS, EditPreset.listToJson(updated.take(20))).apply()
        return updated.take(20)
    }

    fun deleteCustomPreset(name: String): List<EditPreset> {
        val updated = getCustomPresets().filterNot { it.name.equals(name, ignoreCase = true) }
        prefs.edit().putString(KEY_CUSTOM_PRESETS, EditPreset.listToJson(updated)).apply()
        return updated
    }

    fun isUploaded(fingerprint: String): Boolean {
        val set = prefs.getStringSet(KEY_UPLOADED_SET, emptySet()) ?: emptySet()
        return set.contains(fingerprint)
    }

    fun markUploaded(fingerprint: String) {
        val existing = prefs.getStringSet(KEY_UPLOADED_SET, emptySet())?.toMutableList() ?: mutableListOf()
        if (!existing.contains(fingerprint)) {
            existing.add(fingerprint)
            // Keep bounded to most recent 6000 photos across events
            val trimmed = if (existing.size > 6000) existing.takeLast(6000).toSet() else existing.toSet()
            prefs.edit().putStringSet(KEY_UPLOADED_SET, trimmed).apply()
        }
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_USER_NAME)
            .remove(KEY_USER_PHONE)
            .apply()
    }

    companion object {
        const val DEFAULT_SERVER_URL = "https://www.galantis.online"
        const val DEFAULT_FOLDER = "Imaging Edge Mobile"

        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTH_TOKEN = "auth_token"
        private const val KEY_USER_NAME = "user_name"
        private const val KEY_USER_PHONE = "user_phone"
        private const val KEY_EVENT_ID = "event_id"
        private const val KEY_EVENT_TITLE = "event_title"
        private const val KEY_WATCHED_FOLDER = "watched_folder"
        private const val KEY_ACTIVE_PRESET = "active_preset"
        private const val KEY_CUSTOM_PRESETS = "custom_presets"
        private const val KEY_UPLOADED_SET = "uploaded_fingerprints"
    }
}
