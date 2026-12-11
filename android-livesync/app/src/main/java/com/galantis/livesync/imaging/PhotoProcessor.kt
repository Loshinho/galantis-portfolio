package com.galantis.livesync.imaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import com.galantis.livesync.model.EditPreset
import java.io.ByteArrayOutputStream
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

data class ProcessedPhotoPair(
    val originalJpeg: ByteArray,
    val previewJpeg: ByteArray,
    val width: Int,
    val height: Int
)

object PhotoProcessor {
    private const val MAX_PREVIEW_LONG_EDGE = 960
    private const val ORIGINAL_JPEG_QUALITY = 93
    private const val PREVIEW_JPEG_QUALITY = 68

    /**
     * Decodes a JPEG/image URI with proper EXIF orientation (essential for Sony a6400 vertical shots).
     * When [maxLongEdge] is provided (e.g. 1080 for real-time slider preview), downscales safely via inSampleSize.
     */
    fun decodeBitmapWithExif(
        context: Context,
        uri: Uri,
        maxLongEdge: Int? = null
    ): Bitmap {
        val resolver = context.contentResolver

        val orientation = resolver.openInputStream(uri)?.use { stream ->
            runCatching {
                ExifInterface(stream).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, bounds)
        }

        val srcW = bounds.outWidth
        val srcH = bounds.outHeight
        if (srcW <= 0 || srcH <= 0) {
            throw IllegalStateException("Não foi possível ler as dimensões da imagem.")
        }

        var sampleSize = 1
        if (maxLongEdge != null && maxLongEdge > 0) {
            val longEdge = max(srcW, srcH)
            while (longEdge / (sampleSize * 2) >= maxLongEdge) {
                sampleSize *= 2
            }
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inMutable = false
        }

        val decoded = resolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, decodeOpts)
        } ?: throw IllegalStateException("Falha ao decodificar a foto da câmera.")

        val oriented = applyExifMatrix(decoded, orientation)
        if (oriented !== decoded) {
            decoded.recycle()
        }

        if (maxLongEdge != null && max(oriented.width, oriented.height) > maxLongEdge) {
            val scale = maxLongEdge.toFloat() / max(oriented.width, oriented.height).toFloat()
            val targetW = max(1, (oriented.width * scale).roundToInt())
            val targetH = max(1, (oriented.height * scale).roundToInt())
            val scaled = Bitmap.createScaledBitmap(oriented, targetW, targetH, true)
            if (scaled !== oriented) {
                oriented.recycle()
            }
            return scaled
        }

        return oriented
    }

    private fun applyExifMatrix(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.preScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.preScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.preScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.preScale(-1f, 1f)
            }
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    /**
     * Applies the locked EditPreset (Exposure, Contrast, Highlights, Shadows, Temp, Tint,
     * Saturation, Vibrance, Sharpen) to [source] and returns a fresh ARGB_8888 Bitmap.
     */
    fun applyPreset(source: Bitmap, preset: EditPreset): Bitmap {
        val w = source.width
        val h = source.height

        if (preset.isNeutral()) {
            return source.copy(Bitmap.Config.ARGB_8888, true)
        }

        val pixels = IntArray(w * h)
        source.getPixels(pixels, 0, w, 0, 0, w, h)

        // Precompute tonal + WB per-channel 256-entry LUTs for blazing speed
        val expMult = 2.0.pow(preset.exposure.toDouble()).toFloat()
        val contrastFactor = 1f + (preset.contrast / 100f) * 0.72f
        val highlightsAmt = (preset.highlights / 100f) * 0.45f
        val shadowsAmt = (preset.shadows / 100f) * 0.45f

        val tempShift = (preset.temperature / 100f) * 0.18f
        val tintShift = (preset.tint / 100f) * 0.14f

        val rGain = (1f + tempShift + tintShift * 0.35f).coerceIn(0.65f, 1.45f)
        val gGain = (1f - tintShift * 0.7f).coerceIn(0.65f, 1.45f)
        val bGain = (1f - tempShift + tintShift * 0.35f).coerceIn(0.65f, 1.45f)

        val lutR = IntArray(256)
        val lutG = IntArray(256)
        val lutB = IntArray(256)

        for (i in 0..255) {
            val base = i / 255f
            lutR[i] = toneCurve(base * rGain, expMult, contrastFactor, highlightsAmt, shadowsAmt)
            lutG[i] = toneCurve(base * gGain, expMult, contrastFactor, highlightsAmt, shadowsAmt)
            lutB[i] = toneCurve(base * bGain, expMult, contrastFactor, highlightsAmt, shadowsAmt)
        }

        val satFactor = (1f + preset.saturation / 100f).coerceIn(0f, 2.2f)
        val vibAmount = (preset.vibrance / 100f).coerceIn(-1f, 1f)
        val needsColorAdjust = preset.saturation != 0f || preset.vibrance != 0f

        for (idx in pixels.indices) {
            val p = pixels[idx]
            val a = p and -0x1000000
            var r = lutR[(p ushr 16) and 0xFF]
            var g = lutG[(p ushr 8) and 0xFF]
            var b = lutB[p and 0xFF]

            if (needsColorAdjust) {
                val rf = r / 255f
                val gf = g / 255f
                val bf = b / 255f
                val luma = 0.2126f * rf + 0.7152f * gf + 0.0722f * bf

                var effSat = satFactor
                if (vibAmount != 0f) {
                    val mx = max(rf, max(gf, bf))
                    val mn = min(rf, min(gf, bf))
                    val curSat = if (mx > 0.001f) (mx - mn) / mx else 0f
                    // Vibrance boosts muted colors more while protecting already-saturated tones
                    val vibBoost = 1f + vibAmount * (1f - curSat) * 0.75f
                    effSat *= vibBoost
                }

                r = ((luma + (rf - luma) * effSat) * 255f).roundToInt().coerceIn(0, 255)
                g = ((luma + (gf - luma) * effSat) * 255f).roundToInt().coerceIn(0, 255)
                b = ((luma + (bf - luma) * effSat) * 255f).roundToInt().coerceIn(0, 255)
            }

            pixels[idx] = a or (r shl 16) or (g shl 8) or b
        }

        if (preset.sharpen > 1f && w >= 3 && h >= 3) {
            applyUnsharpMask(pixels, w, h, (preset.sharpen / 100f) * 0.95f)
        }

        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        out.setPixels(pixels, 0, w, 0, 0, w, h)
        return out
    }

    private fun toneCurve(
        value: Float,
        expMult: Float,
        contrastFactor: Float,
        highlightsAmt: Float,
        shadowsAmt: Float
    ): Int {
        var v = (value * expMult).coerceIn(0f, 1.5f)
        // Soft shoulder highlight roll-off above 1.0
        if (v > 1f) {
            v = 1f - (1f / (1f + (v - 1f) * 3f)) * 0.05f + 0.05f
            v = v.coerceAtMost(1f)
        }

        // Highlights adjustment targets upper tones smoothly
        if (highlightsAmt != 0f) {
            val hiMask = (v * v).coerceIn(0f, 1f)
            v += highlightsAmt * hiMask * (1f - v * 0.35f)
        }

        // Shadows adjustment targets lower tones smoothly without crushing blacks
        if (shadowsAmt != 0f) {
            val inv = 1f - v
            val shMask = (inv * inv).coerceIn(0f, 1f)
            v += shadowsAmt * shMask * (0.25f + v * 0.75f)
        }

        // Contrast around midtone 0.5
        v = (v - 0.5f) * contrastFactor + 0.5f

        return (v.coerceIn(0f, 1f) * 255f).roundToInt()
    }

    private fun applyUnsharpMask(pixels: IntArray, w: Int, h: Int, amount: Float) {
        val copy = pixels.copyOf()
        for (y in 1 until h - 1) {
            val row = y * w
            val rowUp = (y - 1) * w
            val rowDn = (y + 1) * w
            for (x in 1 until w - 1) {
                val idx = row + x
                val c = copy[idx]
                val up = copy[rowUp + x]
                val dn = copy[rowDn + x]
                val lt = copy[idx - 1]
                val rt = copy[idx + 1]

                val cr = (c ushr 16) and 0xFF
                val cg = (c ushr 8) and 0xFF
                val cb = c and 0xFF

                val blurR = (((up ushr 16) and 0xFF) + ((dn ushr 16) and 0xFF) + ((lt ushr 16) and 0xFF) + ((rt ushr 16) and 0xFF)) shr 2
                val blurG = (((up ushr 8) and 0xFF) + ((dn ushr 8) and 0xFF) + ((lt ushr 8) and 0xFF) + ((rt ushr 8) and 0xFF)) shr 2
                val blurB = ((up and 0xFF) + (dn and 0xFF) + (lt and 0xFF) + (rt and 0xFF)) shr 2

                val nr = (cr + ((cr - blurR) * amount)).roundToInt().coerceIn(0, 255)
                val ng = (cg + ((cg - blurG) * amount)).roundToInt().coerceIn(0, 255)
                val nb = (cb + ((cb - blurB) * amount)).roundToInt().coerceIn(0, 255)

                pixels[idx] = (c and -0x1000000) or (nr shl 16) or (ng shl 8) or nb
            }
        }
    }

    /**
     * Draws the exact signature GALANTIS watermark matching `lib/fotolink-watermark.ts` on the web.
     */
    fun drawGalantisWatermark(canvas: Canvas, width: Int, height: Int) {
        canvas.save()
        val minSide = min(width, height).toFloat()

        // 1. Subtle diagonal repeating watermark grid
        val tileFontSize = max(18f, (minSide * 0.055f))
        val serifBold = Typeface.create(Typeface.SERIF, Typeface.BOLD)
        val serifNormal = Typeface.create(Typeface.SERIF, Typeface.NORMAL)

        val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = serifBold
            textSize = tileFontSize
            textAlign = Paint.Align.CENTER
            color = Color.argb(62, 0, 0, 0)
        }
        val lightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = serifBold
            textSize = tileFontSize
            textAlign = Paint.Align.CENTER
            color = Color.argb(72, 255, 255, 255)
        }

        val stepX = max(170f, tileFontSize * 6.8f)
        val stepY = max(120f, tileFontSize * 4.5f)

        canvas.save()
        canvas.translate(width * 0.5f, height * 0.5f)
        canvas.rotate(-30f)

        val diagSpan = hypot(width.toDouble(), height.toDouble()).toFloat()
        var y = -diagSpan
        var rowIndex = 0
        while (y <= diagSpan) {
            val rowOffset = if (rowIndex % 2 == 0) 0f else stepX * 0.5f
            var x = -diagSpan
            while (x <= diagSpan) {
                canvas.drawText("G A L A N T I S", x + rowOffset + 1.5f, y + 1.5f, shadowPaint)
                canvas.drawText("G A L A N T I S", x + rowOffset, y, lightPaint)
                x += stepX
            }
            y += stepY
            rowIndex++
        }
        canvas.restore()

        // 2. Signature center emblem
        val centerFontSize = max(30f, minSide * 0.095f)
        val centerShadow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = serifNormal
            textSize = centerFontSize
            textAlign = Paint.Align.CENTER
            color = Color.argb(88, 0, 0, 0)
        }
        val centerLight = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = serifNormal
            textSize = centerFontSize
            textAlign = Paint.Align.CENTER
            color = Color.argb(114, 255, 255, 255)
        }

        val centerY = height * 0.5f + centerFontSize * 0.32f
        canvas.drawText("GALANTIS", width * 0.5f + 2f, centerY + 2f, centerShadow)
        canvas.drawText("GALANTIS", width * 0.5f, centerY, centerLight)

        // Subtle horizontal hairline below brand
        val lineHalf = min(width * 0.28f, centerFontSize * 3.1f)
        val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(62, 255, 255, 255)
            strokeWidth = max(1f, minSide * 0.002f)
        }
        val lineY = height * 0.5f + centerFontSize * 0.62f
        canvas.drawLine(width * 0.5f - lineHalf, lineY, width * 0.5f + lineHalf, lineY, linePaint)

        // Sub-label
        val subFontSize = max(10f, minSide * 0.02f)
        val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.SANS_SERIF
            textSize = subFontSize
            textAlign = Paint.Align.CENTER
            color = Color.argb(108, 255, 255, 255)
        }
        canvas.drawText(
            "F O T O L I N K  •  P R É V I A",
            width * 0.5f,
            height * 0.5f + centerFontSize * 0.96f,
            subPaint
        )

        canvas.restore()
    }

    /**
     * Full production pipeline for one Sony a6400 photo:
     * 1) Decodes full-res (EXIF upright)
     * 2) Applies locked EditPreset
     * 3) Compresses full-res treated JPEG (no watermark) for paid customers
     * 4) Generates 960px watermarked JPEG preview for public gallery
     */
    fun processForUpload(
        context: Context,
        uri: Uri,
        preset: EditPreset
    ): ProcessedPhotoPair {
        // Sony a6400 full-res is 6000x4000; cap at 4800px long edge only if device RAM is tight,
        // otherwise keep full crisp resolution up to 6000px.
        val rawBitmap = decodeBitmapWithExif(context, uri, maxLongEdge = 6000)
        val treated = try {
            applyPreset(rawBitmap, preset)
        } finally {
            rawBitmap.recycle()
        }

        val finalW = treated.width
        val finalH = treated.height

        try {
            val origOut = ByteArrayOutputStream(512 * 1024)
            treated.compress(Bitmap.CompressFormat.JPEG, ORIGINAL_JPEG_QUALITY, origOut)
            val originalBytes = origOut.toByteArray()

            val scale = min(1f, MAX_PREVIEW_LONG_EDGE.toFloat() / max(finalW, finalH).toFloat())
            val prevW = max(120, (finalW * scale).roundToInt())
            val prevH = max(120, (finalH * scale).roundToInt())

            val previewBase = Bitmap.createScaledBitmap(treated, prevW, prevH, true)
            val previewMutable = if (previewBase.isMutable) {
                previewBase
            } else {
                previewBase.copy(Bitmap.Config.ARGB_8888, true).also {
                    if (previewBase !== treated) previewBase.recycle()
                }
            }

            try {
                val canvas = Canvas(previewMutable)
                drawGalantisWatermark(canvas, prevW, prevH)
                val prevOut = ByteArrayOutputStream(96 * 1024)
                previewMutable.compress(Bitmap.CompressFormat.JPEG, PREVIEW_JPEG_QUALITY, prevOut)
                val previewBytes = prevOut.toByteArray()

                return ProcessedPhotoPair(
                    originalJpeg = originalBytes,
                    previewJpeg = previewBytes,
                    width = finalW,
                    height = finalH
                )
            } finally {
                if (previewMutable !== treated) {
                    previewMutable.recycle()
                }
            }
        } finally {
            treated.recycle()
        }
    }
}
