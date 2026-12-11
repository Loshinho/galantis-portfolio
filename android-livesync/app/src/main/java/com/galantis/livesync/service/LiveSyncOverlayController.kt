package com.galantis.livesync.service

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import com.galantis.livesync.data.LiveSyncPrefs
import com.galantis.livesync.imaging.PhotoProcessor
import com.galantis.livesync.model.EditPreset
import com.galantis.livesync.model.LiveSyncState
import com.galantis.livesync.model.NetworkRouteStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale
import kotlin.math.abs

/**
 * Floating non-focusable HUD & mini photo editor drawn OVER Sony Imaging Edge Mobile (IEM).
 * Because it uses FLAG_NOT_FOCUSABLE, IEM stays 100% RESUMED in the foreground and NEVER
 * disconnects from the Sony a6400 camera while you monitor uploads or calibrate your preset!
 */
class LiveSyncOverlayController(private val context: Context) {

    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val prefs = LiveSyncPrefs(context)

    private var rootView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var isExpanded = false
    private var isShowing = false

    // Compact pill views
    private var pillContainer: LinearLayout? = null
    private var pillDot: View? = null
    private var pillText: TextView? = null

    // Expanded panel views
    private var panelContainer: LinearLayout? = null
    private var panelHeaderTitle: TextView? = null
    private var panelStatusText: TextView? = null
    private var previewImage: ImageView? = null
    private var previewBadge: TextView? = null
    private var pauseBtn: TextView? = null
    private var confirmBtn: TextView? = null
    private var presetChipsRow: LinearLayout? = null

    // Sliders state inside floating editor
    private var editingPreset: EditPreset = prefs.activePreset
    private var loadedUriString: String? = null
    private var basePreviewBitmap: Bitmap? = null
    private var renderedPreviewBitmap: Bitmap? = null
    private var renderJob: Job? = null
    private var showOriginal = false
    private var autoExpandedForFirstPhoto = false

    private val sliderUpdaters = mutableListOf<() -> Unit>()

    fun show() {
        mainHandler.post {
            if (isShowing) return@post
            if (!Settings.canDrawOverlays(context)) return@post

            editingPreset = LiveSyncEngine.state.value.activePreset
            val root = buildRootView()
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = dp(12)
                y = dp(90)
            }

            try {
                windowManager.addView(root, params)
                rootView = root
                layoutParams = params
                isShowing = true
                update(LiveSyncEngine.state.value)
            } catch (_: Exception) {
                rootView = null
                layoutParams = null
                isShowing = false
            }
        }
    }

    fun hide() {
        mainHandler.post {
            renderJob?.cancel()
            recycleBitmaps()
            rootView?.let { v ->
                runCatching { windowManager.removeView(v) }
            }
            rootView = null
            layoutParams = null
            isShowing = false
            isExpanded = false
            autoExpandedForFirstPhoto = false
        }
    }

    fun destroy() {
        hide()
        scope.cancel()
    }

    fun update(state: LiveSyncState) {
        mainHandler.post {
            if (!isShowing) {
                if (state.isServiceRunning && Settings.canDrawOverlays(context)) {
                    show()
                }
                return@post
            }

            // Auto-expand floating editor right over IEM as soon as the 1st calibration photo arrives!
            if (state.awaitingCalibration && state.pendingCalibrationUri != null && !autoExpandedForFirstPhoto) {
                autoExpandedForFirstPhoto = true
                editingPreset = state.activePreset
                setExpanded(true)
            }
            if (!state.awaitingCalibration) {
                autoExpandedForFirstPhoto = false
            }

            val dotColor = when {
                state.awaitingCalibration && state.pendingCalibrationUri != null -> COLOR_AMBER
                state.awaitingCalibration -> COLOR_AMBER
                state.isPaused -> COLOR_AMBER
                state.failedCount > 0 -> COLOR_RED
                else -> COLOR_GREEN
            }
            pillDot?.background = circleDrawable(dotColor)

            val netShort = when (state.networkStatus) {
                NetworkRouteStatus.CELLULAR_DUAL_MODE -> "4G+Sony"
                NetworkRouteStatus.CELLULAR_ONLY -> "4G"
                NetworkRouteStatus.WIFI_INTERNET -> "Wi-Fi"
                NetworkRouteStatus.OFFLINE -> "Off"
            }

            pillText?.text = when {
                state.awaitingCalibration && state.pendingCalibrationUri != null ->
                    "1ª foto! Toque p/ ajustar"
                state.awaitingCalibration ->
                    "Aguard. 1ª foto • $netShort"
                state.isPaused ->
                    "Pausado • ${state.sentCount} no ar"
                state.queueCount > 0 ->
                    "${state.sentCount} no ar • ${state.queueCount} fila • $netShort"
                else ->
                    "Ao Vivo • ${state.sentCount} no ar • $netShort"
            }

            panelHeaderTitle?.text = when {
                state.awaitingCalibration && state.pendingCalibrationUri != null ->
                    "CALIBRAR 1ª FOTO (IEM ATIVO)"
                state.awaitingCalibration ->
                    "AGUARDANDO 1ª FOTO DA SONY"
                else ->
                    "LIVESYNC AO VIVO • ${state.sentCount} NO AR"
            }

            panelStatusText?.text = "${state.eventTitle} • $netShort • ${state.statusText}"

            pauseBtn?.text = if (state.isPaused) "Retomar" else "Pausar"
            confirmBtn?.text = if (state.awaitingCalibration) {
                "OK — ATIVAR AUTOMÁTICO"
            } else {
                "APLICAR PRESET AO VIVO"
            }

            // Load calibration photo or latest photo into floating preview if expanded
            val targetUri = state.pendingCalibrationUri ?: state.lastProcessedUri
            if (isExpanded && targetUri != null && targetUri != loadedUriString) {
                loadPreviewPhoto(targetUri)
            }
        }
    }

    private fun setExpanded(expand: Boolean) {
        isExpanded = expand
        pillContainer?.visibility = if (expand) View.GONE else View.VISIBLE
        panelContainer?.visibility = if (expand) View.VISIBLE else View.GONE

        layoutParams?.let { params ->
            if (expand) {
                val displayMetrics = context.resources.displayMetrics
                params.width = (displayMetrics.widthPixels * 0.90f).toInt()
                params.x = (displayMetrics.widthPixels * 0.05f).toInt()
                params.y = dp(48)
            } else {
                params.width = WindowManager.LayoutParams.WRAP_CONTENT
                params.x = dp(12)
                params.y = dp(90)
            }
            rootView?.let { v ->
                runCatching { windowManager.updateViewLayout(v, params) }
            }
        }

        if (expand) {
            editingPreset = LiveSyncEngine.state.value.activePreset
            sliderUpdaters.forEach { it() }
            val state = LiveSyncEngine.state.value
            val uri = state.pendingCalibrationUri ?: state.lastProcessedUri
            if (uri != null) {
                loadPreviewPhoto(uri)
            } else {
                // Try grabbing latest photo from IEM folder if available
                val found = LiveSyncEngine.loadLatestPhotoFromWatchedFolderForCalibration(context)
                if (found != null) {
                    loadPreviewPhoto(found.first.toString())
                }
            }
        }
    }

    private fun loadPreviewPhoto(uriStr: String) {
        loadedUriString = uriStr
        renderJob?.cancel()
        renderJob = scope.launch {
            val decoded = withContext(Dispatchers.IO) {
                runCatching {
                    PhotoProcessor.decodeBitmapWithExif(context, Uri.parse(uriStr), maxLongEdge = 540)
                }.getOrNull()
            }
            if (decoded != null) {
                val oldBase = basePreviewBitmap
                basePreviewBitmap = decoded
                if (oldBase != null && oldBase !== decoded) oldBase.recycle()
                rerenderPreview()
            }
        }
    }

    private fun rerenderPreview() {
        val src = basePreviewBitmap ?: return
        renderJob?.cancel()
        renderJob = scope.launch {
            delay(25L)
            val rendered = withContext(Dispatchers.Default) {
                PhotoProcessor.applyPreset(src, editingPreset)
            }
            val oldRendered = renderedPreviewBitmap
            renderedPreviewBitmap = rendered
            previewImage?.setImageBitmap(if (showOriginal) src else rendered)
            previewImage?.visibility = View.VISIBLE
            previewBadge?.visibility = View.VISIBLE
            if (oldRendered != null && oldRendered !== src && oldRendered !== rendered) {
                oldRendered.recycle()
            }
        }
    }

    private fun recycleBitmaps() {
        val r = renderedPreviewBitmap
        val b = basePreviewBitmap
        renderedPreviewBitmap = null
        basePreviewBitmap = null
        loadedUriString = null
        if (r != null && r !== b) r.recycle()
        b?.recycle()
    }

    private fun buildRootView(): View {
        val wrapper = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }

        // 1. Compact Draggable Pill
        val pill = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(14), dp(8))
            background = roundedBox(Color.parseColor("#E6101012"), Color.parseColor("#44FFFFFF"), dp(24))
            elevation = dp(8).toFloat()
        }

        val dot = View(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(10), dp(10)).apply {
                marginEnd = dp(8)
            }
            background = circleDrawable(COLOR_GREEN)
        }
        val label = TextView(context).apply {
            text = "LiveSync Ao Vivo"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
        }
        pill.addView(dot)
        pill.addView(label)

        // Drag or tap pill
        var initialX = 0
        var initialY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false

        pill.setOnTouchListener { _, event ->
            val params = layoutParams ?: return@setOnTouchListener false
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - touchX).toInt()
                    val dy = (event.rawY - touchY).toInt()
                    if (abs(dx) > dp(4) || abs(dy) > dp(4)) {
                        moved = true
                        params.x = initialX + dx
                        params.y = initialY + dy
                        rootView?.let { v -> runCatching { windowManager.updateViewLayout(v, params) } }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        setExpanded(true)
                    }
                    true
                }
                else -> false
            }
        }

        pillContainer = pill
        pillDot = dot
        pillText = label

        // 2. Expanded Floating Mini-Editor & Telemetry Panel (NEVER steals focus from Sony IEM!)
        val panel = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = roundedBox(Color.parseColor("#F50B0B0D"), Color.parseColor("#55FFFFFF"), dp(18))
            elevation = dp(12).toFloat()
        }

        // Panel Header Row
        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val headerTitle = TextView(context).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            text = "LIVESYNC AO VIVO"
            setTextColor(COLOR_GREEN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
        }
        val minimizeBtn = TextView(context).apply {
            text = "Minimizar ✕"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = roundedBox(Color.parseColor("#27272A"), Color.parseColor("#3F3F46"), dp(10))
            setOnClickListener { setExpanded(false) }
        }
        headerRow.addView(headerTitle)
        headerRow.addView(minimizeBtn)
        panel.addView(headerRow)

        val statusTxt = TextView(context).apply {
            setPadding(0, dp(4), 0, dp(8))
            setTextColor(Color.parseColor("#A1A1AA"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 2
        }
        panel.addView(statusTxt)

        // Preview image (press & hold to compare Original vs Edited)
        val previewImg = ImageView(context).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(165))
            scaleType = ImageView.ScaleType.FIT_CENTER
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            setOnTouchListener { _, ev ->
                when (ev.action) {
                    MotionEvent.ACTION_DOWN -> {
                        showOriginal = true
                        basePreviewBitmap?.let { setImageBitmap(it) }
                        previewBadge?.text = "ORIGINAL (solte para ver editada)"
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        showOriginal = false
                        (renderedPreviewBitmap ?: basePreviewBitmap)?.let { setImageBitmap(it) }
                        previewBadge?.text = "EDITADA • Segure na foto para comparar"
                        true
                    }
                    else -> false
                }
            }
        }
        panel.addView(previewImg)

        val badgeTxt = TextView(context).apply {
            text = "EDITADA • Segure na foto para comparar"
            setTextColor(Color.parseColor("#D4D4D8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            setPadding(0, dp(4), 0, dp(6))
            visibility = View.GONE
        }
        panel.addView(badgeTxt)

        // Preset chips row
        val chipsScroll = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
        }
        val chipsRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(2), 0, dp(8))
        }
        chipsScroll.addView(chipsRow)
        panel.addView(chipsScroll)
        presetChipsRow = chipsRow
        populatePresetChips(chipsRow)

        // Compact Scrollable Sliders
        val slidersScroll = ScrollView(context).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(190))
        }
        val slidersCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }

        sliderUpdaters.clear()
        slidersCol.addView(
            makeSliderRow(
                label = "Exposição",
                min = -200,
                max = 200,
                getter = { (editingPreset.exposure * 100f).toInt() },
                formatter = { v -> String.format(Locale.US, "%+.2f EV", v / 100f) },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", exposure = v / 100f) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Contraste",
                min = -100,
                max = 100,
                getter = { editingPreset.contrast.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", contrast = v.toFloat()) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Realces",
                min = -100,
                max = 100,
                getter = { editingPreset.highlights.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", highlights = v.toFloat()) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Sombras",
                min = -100,
                max = 100,
                getter = { editingPreset.shadows.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", shadows = v.toFloat()) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Temperatura",
                min = -100,
                max = 100,
                getter = { editingPreset.temperature.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", temperature = v.toFloat()) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Saturação",
                min = -100,
                max = 100,
                getter = { editingPreset.saturation.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", saturation = v.toFloat()) }
            )
        )
        slidersCol.addView(
            makeSliderRow(
                label = "Nitidez",
                min = 0,
                max = 100,
                getter = { editingPreset.sharpen.toInt() },
                formatter = { v -> "$v" },
                setter = { v -> editingPreset = editingPreset.copy(name = "Personalizado", sharpen = v.toFloat()) }
            )
        )

        slidersScroll.addView(slidersCol)
        panel.addView(slidersScroll)

        // Action buttons row
        val actionsRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, 0)
        }

        val syncTodayButton = TextView(context).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(42)).apply {
                marginEnd = dp(6)
            }
            gravity = Gravity.CENTER
            text = "Sync Hoje"
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), 0, dp(10), 0)
            background = roundedBox(Color.parseColor("#18181B"), Color.parseColor("#38BDF8"), dp(12))
            setOnClickListener { LiveSyncEngine.syncTodayPhotosNow(context) }
        }

        val pauseButton = TextView(context).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(42)).apply {
                marginEnd = dp(6)
            }
            gravity = Gravity.CENTER
            text = "Pausar"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), 0, dp(10), 0)
            background = roundedBox(Color.parseColor("#27272A"), Color.parseColor("#3F3F46"), dp(12))
            setOnClickListener { LiveSyncEngine.togglePause() }
        }

        val okButton = TextView(context).apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f)
            gravity = Gravity.CENTER
            text = "OK — ATIVAR"
            setTextColor(Color.BLACK)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBox(COLOR_GREEN, COLOR_GREEN, dp(12))
            setOnClickListener {
                if (LiveSyncEngine.state.value.awaitingCalibration) {
                    LiveSyncEngine.confirmPresetAndGoLive(context, editingPreset)
                } else {
                    LiveSyncEngine.updatePresetLive(context, editingPreset)
                }
                setExpanded(false)
            }
        }

        actionsRow.addView(syncTodayButton)
        actionsRow.addView(pauseButton)
        actionsRow.addView(okButton)
        panel.addView(actionsRow)

        panelContainer = panel
        panelHeaderTitle = headerTitle
        panelStatusText = statusTxt
        previewImage = previewImg
        previewBadge = badgeTxt
        pauseBtn = pauseButton
        confirmBtn = okButton

        wrapper.addView(pill)
        wrapper.addView(panel)
        return wrapper
    }

    private fun populatePresetChips(row: LinearLayout) {
        row.removeAllViews()
        val presets = prefs.getCustomPresets() + EditPreset.BUILT_IN_PRESETS
        presets.forEach { presetItem ->
            val chip = TextView(context).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                text = presetItem.name
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setPadding(dp(10), dp(6), dp(10), dp(6))
                background = roundedBox(Color.parseColor("#18181B"), Color.parseColor("#3F3F46"), dp(10))
                setOnClickListener {
                    editingPreset = presetItem
                    sliderUpdaters.forEach { it() }
                    rerenderPreview()
                }
            }
            row.addView(chip)
        }
    }

    private fun makeSliderRow(
        label: String,
        min: Int,
        max: Int,
        getter: () -> Int,
        formatter: (Int) -> String,
        setter: (Int) -> Unit
    ): View {
        val box = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(2), 0, dp(2))
        }
        val topRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val title = TextView(context).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            text = label
            setTextColor(Color.parseColor("#E4E4E7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        }
        val valueTxt = TextView(context).apply {
            text = formatter(getter())
            setTextColor(COLOR_GREEN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
        }
        topRow.addView(title)
        topRow.addView(valueTxt)

        val seek = SeekBar(context).apply {
            this.max = max - min
            progress = (getter() - min).coerceIn(0, max - min)
            thumbTintList = ColorStateList.valueOf(Color.WHITE)
            progressTintList = ColorStateList.valueOf(Color.WHITE)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, p: Int, fromUser: Boolean) {
                    val v = p + min
                    valueTxt.text = formatter(v)
                    if (fromUser) {
                        setter(v)
                        rerenderPreview()
                    }
                }

                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }

        // Tap label to reset slider to 0
        title.setOnClickListener {
            seek.progress = (0 - min).coerceIn(0, max - min)
            setter(0)
            valueTxt.text = formatter(0)
            rerenderPreview()
        }

        sliderUpdaters.add {
            val v = getter()
            seek.progress = (v - min).coerceIn(0, max - min)
            valueTxt.text = formatter(v)
        }

        box.addView(topRow)
        box.addView(seek)
        return box
    }

    private fun roundedBox(fillColor: Int, strokeColor: Int, radiusPx: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fillColor)
            setStroke(dp(1), strokeColor)
            cornerRadius = radiusPx.toFloat()
        }
    }

    private fun circleDrawable(color: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(color)
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()
    }

    companion object {
        private val COLOR_GREEN = Color.parseColor("#22C55E")
        private val COLOR_AMBER = Color.parseColor("#F59E0B")
        private val COLOR_RED = Color.parseColor("#EF4444")
    }
}
