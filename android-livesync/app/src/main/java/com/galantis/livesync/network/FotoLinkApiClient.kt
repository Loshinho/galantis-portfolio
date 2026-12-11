package com.galantis.livesync.network

import com.galantis.livesync.model.FotoLinkEvent
import com.galantis.livesync.model.FotoLinkUser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

data class LoginResult(
    val user: FotoLinkUser,
    val token: String
)

class FotoLinkApiClient(
    private val networkManager: CellularNetworkManager
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun loginAdmin(
        baseUrl: String,
        phone: String,
        password: String
    ): LoginResult = withContext(Dispatchers.IO) {
        val payload = JSONObject().apply {
            put("phone", phone.trim())
            put("password", password)
            put("includeToken", true)
        }

        val request = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/fotolink/auth")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .header("Accept", "application/json")
            .build()

        val client = networkManager.getHttpClient()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (!response.isSuccessful) {
                val err = json?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: "Falha no login (HTTP ${response.code})"
                throw IOException(err)
            }
            val userObj = json?.optJSONObject("user")
                ?: throw IOException("Resposta inesperada do servidor.")
            val token = json.optString("token", "")
            val role = userObj.optString("role", "customer")
            if (role != "admin") {
                throw IOException("Esta conta não tem permissão de Administrador no FotoLink.")
            }
            if (token.isBlank()) {
                throw IOException("O site ainda está atualizando o suporte ao app. Aguarde 1 minuto e tente novamente.")
            }
            LoginResult(
                user = FotoLinkUser(
                    id = userObj.optString("id"),
                    name = userObj.optString("name").ifBlank { "Admin" },
                    phone = userObj.optString("phone"),
                    role = role
                ),
                token = token
            )
        }
    }

    suspend fun listEvents(
        baseUrl: String,
        token: String
    ): List<FotoLinkEvent> = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/fotolink/events")
            .get()
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .build()

        val client = networkManager.getHttpClient()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (!response.isSuccessful) {
                val err = json?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: "Erro ao listar eventos (HTTP ${response.code})"
                throw IOException(err)
            }
            val arr = json?.optJSONArray("events") ?: return@withContext emptyList()
            (0 until arr.length()).mapNotNull { idx ->
                val obj = arr.optJSONObject(idx) ?: return@mapNotNull null
                FotoLinkEvent(
                    id = obj.optString("id"),
                    title = obj.optString("title"),
                    date = obj.optString("date"),
                    location = obj.optString("location"),
                    category = obj.optString("category"),
                    photoCount = obj.optInt("photoCount", 0),
                    pricePerPhoto = obj.optDouble("pricePerPhoto", 0.0)
                )
            }
        }
    }

    /**
     * Uploads BOTH linked versions (treated high-res Original + watermarked Preview)
     * directly to Firebase Storage Signed PUT URLs, then registers the photo in Firestore.
     */
    suspend fun uploadPhotoPair(
        baseUrl: String,
        token: String,
        eventId: String,
        originalName: String,
        originalBytes: ByteArray,
        previewBytes: ByteArray,
        width: Int,
        height: Int
    ): String = withContext(Dispatchers.IO) {
        val client = networkManager.getHttpClient()
        val cleanBase = baseUrl.trimEnd('/')

        // Step 1: Ask Galantis API for Firebase Storage V4 Signed PUT URLs
        val urlReqPayload = JSONObject().apply {
            put("originalName", originalName)
            put("originalMimeType", "image/jpeg")
        }
        val urlRequest = Request.Builder()
            .url("$cleanBase/api/fotolink/admin/events/$eventId/photos/upload-url")
            .post(urlReqPayload.toString().toRequestBody(jsonMediaType))
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .build()

        val uploadConfig = client.newCall(urlRequest).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (!resp.isSuccessful || json == null) {
                val err = json?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: "Erro ao preparar envio (HTTP ${resp.code})"
                throw IOException(err)
            }
            json
        }

        val mode = uploadConfig.optString("mode", "firebase")
        if (mode == "local") {
            // Fallback multipart upload if running against a local dev server without Firebase
            val multipart = MultipartBody.Builder()
                .setType(MultipartBody.FORM)
                .addFormDataPart(
                    "original",
                    originalName,
                    originalBytes.toRequestBody("image/jpeg".toMediaType())
                )
                .addFormDataPart(
                    "preview",
                    "preview.jpg",
                    previewBytes.toRequestBody("image/jpeg".toMediaType())
                )
                .addFormDataPart("originalName", originalName)
                .addFormDataPart("width", width.toString())
                .addFormDataPart("height", height.toString())
                .build()

            val mpReq = Request.Builder()
                .url("$cleanBase/api/fotolink/admin/events/$eventId/photos")
                .post(multipart)
                .header("Authorization", "Bearer $token")
                .build()

            client.newCall(mpReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IOException("Falha no upload local (HTTP ${resp.code})")
                }
                val json = runCatching { JSONObject(resp.body?.string().orEmpty()) }.getOrNull()
                return@withContext json?.optJSONObject("photo")?.optString("id").orEmpty()
            }
        }

        val photoId = uploadConfig.getString("photoId")
        val originalFileName = uploadConfig.getString("originalFileName")
        val previewFileName = uploadConfig.getString("previewFileName")
        val originalUploadUrl = uploadConfig.getString("originalUploadUrl")
        val previewUploadUrl = uploadConfig.getString("previewUploadUrl")
        val originalContentType = uploadConfig.optString("originalContentType", "image/jpeg")
        val previewContentType = uploadConfig.optString("previewContentType", "image/jpeg")

        // Step 2: Direct PUT of treated high-res Original to Firebase Storage
        val putOrigReq = Request.Builder()
            .url(originalUploadUrl)
            .put(originalBytes.toRequestBody(originalContentType.toMediaType()))
            .header("Content-Type", originalContentType)
            .build()

        client.newCall(putOrigReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Falha ao enviar original na nuvem (HTTP ${resp.code})")
            }
        }

        // Step 3: Direct PUT of watermarked Preview to Firebase Storage
        val putPreviewReq = Request.Builder()
            .url(previewUploadUrl)
            .put(previewBytes.toRequestBody(previewContentType.toMediaType()))
            .header("Content-Type", previewContentType)
            .build()

        client.newCall(putPreviewReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Falha ao enviar prévia na nuvem (HTTP ${resp.code})")
            }
        }

        // Step 4: Register photo metadata in Galantis Firestore (makes it live on the site immediately!)
        val registerPayload = JSONObject().apply {
            put("photoId", photoId)
            put("originalName", originalName)
            put("originalFileName", originalFileName)
            put("previewFileName", previewFileName)
            put("width", width)
            put("height", height)
            put("originalSizeBytes", originalBytes.size)
            put("previewSizeBytes", previewBytes.size)
        }

        val registerReq = Request.Builder()
            .url("$cleanBase/api/fotolink/admin/events/$eventId/photos")
            .post(registerPayload.toString().toRequestBody(jsonMediaType))
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .build()

        client.newCall(registerReq).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (!resp.isSuccessful) {
                val err = json?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: "Erro ao publicar foto no evento (HTTP ${resp.code})"
                throw IOException(err)
            }
            return@withContext json?.optJSONObject("photo")?.optString("id") ?: photoId
        }
    }
}
