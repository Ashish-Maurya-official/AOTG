package com.ashish.technologies.aotg.turbo_modules.camerapicker

import android.Manifest
import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Choreographer
import android.view.GestureDetector
import android.view.HapticFeedbackConstants
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.RelativeLayout
import android.widget.TextView
import android.widget.Toast
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.core.AspectRatio
import androidx.camera.core.Camera
import androidx.camera.core.CameraControl
import androidx.camera.core.CameraInfo
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.cardview.widget.CardView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.Observer
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.ashish.technologies.aotg.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.abs

@SuppressLint("ViewConstructor")
class CameraPickerFabricView(
    private val themedContext: ThemedReactContext
) : FrameLayout(themedContext), LifecycleEventListener {

    companion object {
        private const val TAG = "CameraPickerFabricView"

        private const val GALLERY_CONTAINER_HEIGHT_DP = 80
        private const val ANIMATION_DURATION_MS = 200L
        private const val MODE_ANIMATION_DURATION_MS = 150L
        private const val MODE_TRANSITION_DURATION_MS = 300L

        private const val SWIPE_THRESHOLD = 100
        private const val SWIPE_VELOCITY_THRESHOLD = 100
        private const val VERTICAL_SWIPE_THRESHOLD = 30
        private const val PAGE_SIZE = 20

        private const val COLOR_BAR_DEFAULT = "#4D000000"
        private const val COLOR_BAR_VIDEO_NOTE = "#53535366"
    }

    // Subviews inflated from view_camera_picker.xml
    private val previewContainer: CardView
    private val previewView: PreviewView
    private val topBar: RelativeLayout
    private val btnClose: ImageButton
    private val txtTimer: TextView
    private val btnFlash: ImageButton
    private val bottomContainer: ViewGroup
    private val dragIndicatorContainer: FrameLayout
    private val dragIndicator: ImageView
    private val galleryClipContainer: FrameLayout
    private val recentsRecyclerView: RecyclerView
    private val btnGalleryContainer: FrameLayout
    private val btnCaptureContainer: FrameLayout
    private val btnCapture: View
    private val captureInnerDot: View
    private val recordingIndicator: View
    private val btnSwitchContainer: FrameLayout
    private val btnSwitch: ImageButton
    private val modeCarousel: HorizontalScrollView
    private val txtVideo: TextView
    private val txtPhoto: TextView
    private val txtVideoNote: TextView
    private val modeSpacerLeft: View
    private val modeSpacerRight: View

    // CameraX state
    private var imageCapture: ImageCapture? = null
    private var videoCapture: VideoCapture<Recorder>? = null
    private var recording: Recording? = null
    private var cameraExecutor: ExecutorService? = null
    private var cameraProvider: ProcessCameraProvider? = null
    private var camera: Camera? = null

    private var lensFacing = CameraSelector.LENS_FACING_BACK
    private var flashMode = ImageCapture.FLASH_MODE_OFF
    private var isFlashOn = false

    // Props state
    private var lockedModeProp: String? = null
    private var enablePhotoProp = true
    private var enableVideoProp = true
    private var enableVideoNoteProp = true
    private var isActiveProp = true

    // UI & mode state
    private var enabledModes = CameraPickerHelpers.resolveEnabledModes(
        lockedMode = null,
        enablePhoto = true,
        enableVideo = true,
        enableVideoNote = true
    )
    private var currentMode = CameraPickerHelpers.MODE_PHOTO
    private var modeInitialized = false
    private var isRecording = false
    private var isCaptureProcessing = false
    private var isGalleryPickInProgress = false
    private var isClosing = false
    private var discardPendingRecording = false
    private var isGalleryVisible = true

    // Gallery strip pagination
    private val allMediaItems = mutableListOf<MediaItem>()
    private var currentLoadedCount = 0
    private var isLoadingMore = false
    private var galleryAdapter: GalleryAdapter
    private var galleryLoadJob: Job? = null

    // Lifecycle & async scope
    private val viewScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val cameraLifecycleOwner = object : LifecycleOwner {
        val registry = LifecycleRegistry(this)
        override val lifecycle: Lifecycle get() = registry
    }
    private var isAttached = false
    private var isCameraStarted = false
    private var isCameraBinding = false
    private var boundLensFacing: Int? = null
    private var allowCustomFpsRange = true
    private var allowVideoCapture = true
    private var lastBindUsedCustomFps = false
    private var observedCameraInfo: CameraInfo? = null
    private var streamStateObserverRegistered = false
    private var isDisposed = false
    private var lifecycleListenerRegistered = false
    private var hostActivityObserverRegistered = false

    private val streamStateObserver = Observer<PreviewView.StreamState> { state ->
        if (state == PreviewView.StreamState.STREAMING &&
            isFlashOn &&
            camera?.cameraInfo?.hasFlashUnit() == true
        ) {
            applyTorchState(true)
        }
    }

    private val cameraStateObserver = Observer<CameraState> { state ->
        handleCameraStateChanged(state)
    }

    // Display & system UI restoration state
    private var savedPreferredDisplayModeId: Int? = null
    private var systemBarsHidden = false

    // Animators & runnables
    private var previewAnimatorSet: AnimatorSet? = null
    private var galleryAnimator: ValueAnimator? = null
    private var dotSizeAnimator: ValueAnimator? = null
    private var isViewInitialized = false
    private var layoutRequested = false
    private val measureAndLayoutRunnable = Runnable {
        performMeasureAndLayout()
    }
    private val measureAndLayoutFrameCallback = Choreographer.FrameCallback {
        performMeasureAndLayout()
    }

    private fun forceLayoutRecursively(view: View) {
        view.forceLayout()
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                forceLayoutRecursively(view.getChildAt(i))
            }
        }
    }

    private fun performMeasureAndLayout() {
        layoutRequested = false
        if (isDisposed || !isAttached || width <= 0 || height <= 0) return
        forceLayoutRecursively(this)
        measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
        )
        layout(left, top, right, bottom)
        previewView.getChildAt(0)?.invalidate()
        previewView.invalidate()
        invalidate()
    }

    private var recordingStartTime = 0L
    private val timerRunnable = object : Runnable {
        override fun run() {
            if (!isRecording || isDisposed) return
            val elapsed = System.currentTimeMillis() - recordingStartTime
            val seconds = (elapsed / 1000) % 60
            val minutes = (elapsed / (1000 * 60)) % 60
            txtTimer.text = String.format("%02d:%02d", minutes, seconds)
            txtTimer.postDelayed(this, 500)
        }
    }

    private val captureResetRunnable = Runnable { isCaptureProcessing = false }

    private val hostActivityLifecycleObserver = LifecycleEventObserver { _, event ->
        if (event == Lifecycle.Event.ON_START || event == Lifecycle.Event.ON_RESUME) {
            syncLifecycleAndCamera()
        }
    }

    private val gestureDetector: GestureDetector

    init {
        LayoutInflater.from(themedContext).inflate(R.layout.view_camera_picker, this, true)

        previewContainer = findViewById(R.id.previewContainer)
        previewView = findViewById(R.id.previewView)

        topBar = findViewById(R.id.topBar)
        btnClose = findViewById(R.id.btnClose)
        txtTimer = findViewById(R.id.txtTimer)
        btnFlash = findViewById(R.id.btnFlash)
        bottomContainer = findViewById(R.id.bottomContainer)
        dragIndicatorContainer = findViewById(R.id.dragIndicatorContainer)
        dragIndicator = findViewById(R.id.dragIndicator)
        galleryClipContainer = findViewById(R.id.galleryClipContainer)
        recentsRecyclerView = findViewById(R.id.recentsRecyclerView)
        btnGalleryContainer = findViewById(R.id.btnGalleryContainer)
        btnCaptureContainer = findViewById(R.id.btnCaptureContainer)
        btnCapture = findViewById(R.id.btnCapture)
        captureInnerDot = findViewById(R.id.captureInnerDot)
        recordingIndicator = findViewById(R.id.recordingIndicator)
        btnSwitchContainer = findViewById(R.id.btnSwitchContainer)
        btnSwitch = findViewById(R.id.btnSwitch)
        modeCarousel = findViewById(R.id.modeCarousel)
        txtVideo = findViewById(R.id.txtVideo)
        txtPhoto = findViewById(R.id.txtPhoto)
        txtVideoNote = findViewById(R.id.txtVideoNote)
        modeSpacerLeft = findViewById(R.id.modeSpacerLeft)
        modeSpacerRight = findViewById(R.id.modeSpacerRight)

        galleryAdapter = GalleryAdapter { item -> onGalleryItemClicked(item) }
        recentsRecyclerView.apply {
            layoutManager = LinearLayoutManager(
                themedContext,
                LinearLayoutManager.HORIZONTAL,
                false
            )
            adapter = galleryAdapter
            setHasFixedSize(true)
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                    super.onScrolled(recyclerView, dx, dy)
                    val lm = recyclerView.layoutManager as? LinearLayoutManager ?: return
                    val totalItemCount = lm.itemCount
                    val lastVisibleItem = lm.findLastVisibleItemPosition()
                    if (!isLoadingMore && totalItemCount <= (lastVisibleItem + 5)) {
                        if (currentLoadedCount < allMediaItems.size) {
                            loadMoreItems()
                        }
                    }
                }
            })
        }

        gestureDetector = GestureDetector(
            themedContext,
            object : GestureDetector.SimpleOnGestureListener() {
                override fun onFling(
                    e1: MotionEvent?,
                    e2: MotionEvent,
                    velocityX: Float,
                    velocityY: Float
                ): Boolean {
                    if (e1 == null || isRecording) return false
                    val diffX = e2.x - e1.x
                    val diffY = e2.y - e1.y
                    if (abs(diffX) > abs(diffY)) {
                        if (abs(diffX) > SWIPE_THRESHOLD && abs(velocityX) > SWIPE_VELOCITY_THRESHOLD) {
                            if (diffX > 0) switchToPreviousMode() else switchToNextMode()
                            return true
                        }
                    }
                    return false
                }

                override fun onDown(e: MotionEvent): Boolean = true
            }
        )

        isViewInitialized = true
        setupControls()
        applyAdaptiveStyling()
        setupPreviewAspectRatio()
        cameraLifecycleOwner.registry.currentState = Lifecycle.State.CREATED
    }

    override fun requestLayout() {
        super.requestLayout()
        if (!isViewInitialized || layoutRequested || isDisposed) return
        layoutRequested = true
        if (Looper.myLooper() == Looper.getMainLooper()) {
            Choreographer.getInstance().postFrameCallback(measureAndLayoutFrameCallback)
        } else {
            post(measureAndLayoutRunnable)
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w > 0 && h > 0 && (w != oldw || h != oldh)) {
            post {
                if (!isDisposed) {
                    setupPreviewAspectRatio()
                    requestLayout()
                }
            }
        }
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (galleryClipContainer.visibility == View.VISIBLE) {
            val location = IntArray(2)
            galleryClipContainer.getLocationOnScreen(location)
            val stripLeft = location[0]
            val stripTop = location[1]
            val stripRight = stripLeft + galleryClipContainer.width
            val stripBottom = stripTop + galleryClipContainer.height

            if (event.rawX >= stripLeft &&
                event.rawX <= stripRight &&
                event.rawY >= stripTop &&
                event.rawY <= stripBottom
            ) {
                return super.dispatchTouchEvent(event)
            }
        }
        gestureDetector.onTouchEvent(event)
        return super.dispatchTouchEvent(event)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (isDisposed) return
        isAttached = true
        previewView.implementationMode =
            if (isHardwareAccelerated) PreviewView.ImplementationMode.COMPATIBLE
            else PreviewView.ImplementationMode.PERFORMANCE

        if (!lifecycleListenerRegistered) {
            themedContext.addLifecycleEventListener(this)
            lifecycleListenerRegistered = true
        }
        val activityOwner = themedContext.currentActivity as? LifecycleOwner
        if (activityOwner != null && !hostActivityObserverRegistered) {
            activityOwner.lifecycle.addObserver(hostActivityLifecycleObserver)
            hostActivityObserverRegistered = true
        }

        if (!streamStateObserverRegistered) {
            previewView.previewStreamState.observe(cameraLifecycleOwner, streamStateObserver)
            streamStateObserverRegistered = true
        }
        if (isActiveProp) {
            enableHighRefreshRate()
            hideSystemBars()
        }
        cleanupTempFiles()
        syncLifecycleAndCamera()
    }

    override fun onDetachedFromWindow() {
        isAttached = false
        pauseCameraSession()
        restoreSystemBars()
        restoreRefreshRate()
        super.onDetachedFromWindow()
    }

    override fun onHostResume() {
        if (isDisposed || !isAttached) return
        if (!isRecording) {
            discardPendingRecording = false
        }
        if (isActiveProp) {
            enableHighRefreshRate()
            hideSystemBars()
        }
        syncLifecycleAndCamera()
    }

    override fun onHostPause() {
        if (isRecording) {
            discardPendingRecording = true
            stopRecording()
        }
        pauseCameraSession()
    }

    override fun onHostDestroy() {
        cleanup()
    }

    fun setLockedMode(mode: String?) {
        if (lockedModeProp != mode) {
            lockedModeProp = mode
            recomputeModeConfiguration()
        }
    }

    fun setEnablePhoto(enabled: Boolean) {
        if (enablePhotoProp != enabled) {
            enablePhotoProp = enabled
            recomputeModeConfiguration()
        }
    }

    fun setEnableVideo(enabled: Boolean) {
        if (enableVideoProp != enabled) {
            enableVideoProp = enabled
            recomputeModeConfiguration()
        }
    }

    fun setEnableVideoNote(enabled: Boolean) {
        if (enableVideoNoteProp != enabled) {
            enableVideoNoteProp = enabled
            recomputeModeConfiguration()
        }
    }

    fun setActive(active: Boolean) {
        if (isActiveProp == active) return
        isActiveProp = active
        if (!active) {
            if (isRecording) {
                discardPendingRecording = true
                stopRecording()
            }
            pauseCameraSession()
            restoreSystemBars()
            restoreRefreshRate()
        } else if (isAttached && !isDisposed) {
            isClosing = false
            discardPendingRecording = false
            enableHighRefreshRate()
            hideSystemBars()
            syncLifecycleAndCamera()
        }
    }

    fun cleanup() {
        if (isDisposed) return
        isDisposed = true
        isAttached = false
        isClosing = true

        if (isRecording) {
            discardPendingRecording = true
            stopRecording()
        }

        layoutRequested = false
        Choreographer.getInstance().removeFrameCallback(measureAndLayoutFrameCallback)
        removeCallbacks(measureAndLayoutRunnable)
        btnCapture.removeCallbacks(captureResetRunnable)
        txtTimer.removeCallbacks(timerRunnable)
        if (streamStateObserverRegistered) {
            previewView.previewStreamState.removeObserver(streamStateObserver)
            streamStateObserverRegistered = false
        }

        previewAnimatorSet?.cancel()
        previewAnimatorSet = null
        galleryAnimator?.cancel()
        galleryAnimator = null
        dotSizeAnimator?.cancel()
        dotSizeAnimator = null
        galleryLoadJob?.cancel()
        galleryLoadJob = null

        pauseCameraSession()
        restoreSystemBars()
        restoreRefreshRate()

        if (cameraLifecycleOwner.registry.currentState != Lifecycle.State.DESTROYED &&
            cameraLifecycleOwner.registry.currentState != Lifecycle.State.INITIALIZED
        ) {
            cameraLifecycleOwner.registry.currentState = Lifecycle.State.DESTROYED
        }

        val activityOwner = themedContext.currentActivity as? LifecycleOwner
        if (activityOwner != null && hostActivityObserverRegistered) {
            activityOwner.lifecycle.removeObserver(hostActivityLifecycleObserver)
            hostActivityObserverRegistered = false
        }
        if (lifecycleListenerRegistered) {
            themedContext.removeLifecycleEventListener(this)
            lifecycleListenerRegistered = false
        }

        cameraExecutor?.shutdown()
        cameraExecutor = null
        viewScope.cancel()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupControls() {
        btnCapture.setOnClickListener { onCaptureClick() }

        btnClose.setOnClickListener {
            if (isClosing) return@setOnClickListener
            isClosing = true
            discardPendingRecording = true
            if (isRecording) {
                stopRecording()
            }
            if (isFlashOn) {
                isFlashOn = false
                applyTorchState(false)
            }
            pauseCameraSession()
            emitCloseRequested()
        }

        btnFlash.setOnClickListener { toggleFlash(btnFlash) }
        btnSwitch.setOnClickListener { toggleCamera() }

        btnGalleryContainer.setOnClickListener {
            if (!isRecording) {
                emitGalleryPickerRequested()
            }
        }

        txtVideo.setOnClickListener {
            if (!isRecording && enabledModes.showVideo) {
                scrollToMode(CameraPickerHelpers.MODE_VIDEO, true)
            }
        }
        txtPhoto.setOnClickListener {
            if (!isRecording && enabledModes.showPhoto) {
                scrollToMode(CameraPickerHelpers.MODE_PHOTO, true)
            }
        }
        txtVideoNote.setOnClickListener {
            if (!isRecording && enabledModes.showVideoNote) {
                scrollToMode(CameraPickerHelpers.MODE_VIDEO_NOTE, true)
            }
        }

        // Disable manual horizontal drag on the carousel; swipe/tap drives transitions
        modeCarousel.setOnTouchListener { _, _ -> true }
        setupDragIndicatorGesture()
    }

    private fun recomputeModeConfiguration() {
        enabledModes = CameraPickerHelpers.resolveEnabledModes(
            lockedMode = lockedModeProp,
            enablePhoto = enablePhotoProp,
            enableVideo = enableVideoProp,
            enableVideoNote = enableVideoNoteProp
        )
        setupModeCarousel()
        if (isAttached && isActiveProp) {
            loadRecentImages()
        }
    }

    private fun syncLifecycleAndCamera() {
        if (isDisposed || !isAttached || !isActiveProp) return

        val hostActivity = themedContext.currentActivity
        if (hostActivity != null && (hostActivity.isFinishing || hostActivity.isDestroyed)) return
        val hostStarted = (hostActivity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(
            Lifecycle.State.STARTED
        ) ?: true
        if (!hostStarted) return

        val hasCameraPerm = ContextCompat.checkSelfPermission(
            themedContext,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasCameraPerm) {
            emitCameraError("PERMISSION_DENIED", "Camera permission is required")
            return
        }

        if (!isCameraStarted) {
            isCameraStarted = true
            cameraExecutor = Executors.newSingleThreadExecutor()
            setupPreviewAspectRatio()
            setupModeCarousel()
            loadRecentImages()
        }

        moveLifecycleTo(Lifecycle.State.RESUMED)
        if (!isCameraBinding && (camera == null || boundLensFacing != lensFacing)) {
            startCamera()
        }
    }

    private fun pauseCameraSession() {
        isCameraBinding = false
        boundLensFacing = null
        observedCameraInfo?.cameraState?.removeObserver(cameraStateObserver)
        observedCameraInfo = null
        applyTorchState(false)
        cameraProvider?.unbindAll()
        camera = null
        if (cameraLifecycleOwner.registry.currentState.isAtLeast(Lifecycle.State.STARTED)) {
            moveLifecycleTo(Lifecycle.State.CREATED)
        }
    }

    private fun moveLifecycleTo(target: Lifecycle.State) {
        val current = cameraLifecycleOwner.registry.currentState
        if (current == Lifecycle.State.DESTROYED || current == target) return
        try {
            cameraLifecycleOwner.registry.currentState = target
        } catch (e: Exception) {
            Log.w(TAG, "Failed moving lifecycle from $current to $target", e)
        }
    }

    private fun applyAdaptiveStyling() {
        val dm = resources.displayMetrics
        val density = dm.density
        val screenWidthDp = dm.widthPixels / density

        fun dpToPx(dp: Float) = (dp * density).toInt()

        val btnSize = dpToPx(CameraPickerHelpers.computeAdaptiveDp(40f, 36f, 48f, screenWidthDp))
        val topMargin = dpToPx(CameraPickerHelpers.computeAdaptiveDp(65f, 40f, 80f, screenWidthDp))
        val captureSize = dpToPx(CameraPickerHelpers.computeAdaptiveDp(72f, 64f, 84f, screenWidthDp))
        val sideBtnSize = dpToPx(CameraPickerHelpers.computeAdaptiveDp(54f, 48f, 64f, screenWidthDp))

        val topBarParams = topBar.layoutParams as ViewGroup.MarginLayoutParams
        topBarParams.topMargin = topMargin
        topBar.layoutParams = topBarParams

        btnClose.layoutParams.width = btnSize
        btnClose.layoutParams.height = btnSize
        btnFlash.layoutParams.width = btnSize
        btnFlash.layoutParams.height = btnSize

        btnCaptureContainer.layoutParams.width = captureSize
        btnCaptureContainer.layoutParams.height = captureSize

        val innerDotSize = (captureSize * (53.0 / 72.0)).toInt()
        val indicatorSize = (captureSize * (30.0 / 72.0)).toInt()

        captureInnerDot.layoutParams.width = innerDotSize
        captureInnerDot.layoutParams.height = innerDotSize
        recordingIndicator.layoutParams.width = indicatorSize
        recordingIndicator.layoutParams.height = indicatorSize

        btnGalleryContainer.layoutParams.width = sideBtnSize
        btnGalleryContainer.layoutParams.height = sideBtnSize
        btnSwitchContainer.layoutParams.width = sideBtnSize
        btnSwitchContainer.layoutParams.height = sideBtnSize

        val rowPadding = dpToPx(CameraPickerHelpers.computeAdaptiveDp(24f, 16f, 32f, screenWidthDp))
        val iconPadding = dpToPx(CameraPickerHelpers.computeAdaptiveDp(12f, 10f, 16f, screenWidthDp))

        val controlsRow = btnCaptureContainer.parent as? ViewGroup
        controlsRow?.setPadding(rowPadding, 0, rowPadding, 0)

        btnGalleryContainer.getChildAt(0)
            ?.setPadding(iconPadding, iconPadding, iconPadding, iconPadding)
        btnSwitch.setPadding(iconPadding, iconPadding, iconPadding, iconPadding)

        val bottomPadding = dpToPx(CameraPickerHelpers.computeAdaptiveDp(16f, 12f, 24f, screenWidthDp))
        val modeMarginBottom = dpToPx(CameraPickerHelpers.computeAdaptiveDp(24f, 16f, 36f, screenWidthDp))

        bottomContainer.setPadding(0, 0, 0, bottomPadding)
        val carouselParams = modeCarousel.layoutParams as ViewGroup.MarginLayoutParams
        carouselParams.bottomMargin = modeMarginBottom
        modeCarousel.layoutParams = carouselParams

        txtTimer.textSize = CameraPickerHelpers.computeAdaptiveDp(14f, 12f, 18f, screenWidthDp)
        txtPhoto.textSize = CameraPickerHelpers.computeAdaptiveDp(14f, 12f, 18f, screenWidthDp)
        txtVideo.textSize = CameraPickerHelpers.computeAdaptiveDp(14f, 12f, 18f, screenWidthDp)
        txtVideoNote.textSize = CameraPickerHelpers.computeAdaptiveDp(14f, 12f, 18f, screenWidthDp)

        requestLayout()
    }

    private fun setupPreviewAspectRatio() {
        val dm = resources.displayMetrics
        val viewW = if (width > 0) width else dm.widthPixels
        val viewH = if (height > 0) height else dm.heightPixels
        val geometry = CameraPickerHelpers.computePreviewGeometry(
            mode = currentMode,
            screenWidth = viewW,
            screenHeight = viewH,
            density = dm.density
        )
        val params = previewContainer.layoutParams as RelativeLayout.LayoutParams
        val targetWidth = if (geometry.width == viewW) ViewGroup.LayoutParams.MATCH_PARENT else geometry.width
        if (params.width != targetWidth || params.height != geometry.height) {
            params.width = targetWidth
            params.height = geometry.height
            previewContainer.layoutParams = params
        }
        previewContainer.radius = geometry.cornerRadius
        previewContainer.translationY = geometry.translationY
    }

    private fun setupModeCarousel() {
        modeCarousel.alpha = 0f

        txtVideo.visibility = if (enabledModes.showVideo) View.VISIBLE else View.GONE
        txtPhoto.visibility = if (enabledModes.showPhoto) View.VISIBLE else View.GONE
        txtVideoNote.visibility = if (enabledModes.showVideoNote) View.VISIBLE else View.GONE

        modeCarousel.post {
            if (isDisposed) return@post
            val containerWidth = if (width > 0) width else resources.displayMetrics.widthPixels

            val visibleTabs = listOfNotNull(
                txtVideo.takeIf { enabledModes.showVideo },
                txtPhoto.takeIf { enabledModes.showPhoto },
                txtVideoNote.takeIf { enabledModes.showVideoNote }
            )
            val firstVisible = visibleTabs.firstOrNull() ?: txtPhoto
            val lastVisible = visibleTabs.lastOrNull() ?: txtPhoto

            val leftSpacerWidth = ((containerWidth / 2) - (firstVisible.width / 2)).coerceAtLeast(0)
            val rightSpacerWidth = ((containerWidth / 2) - (lastVisible.width / 2)).coerceAtLeast(0)

            modeSpacerLeft.layoutParams.width = leftSpacerWidth
            modeSpacerRight.layoutParams.width = rightSpacerWidth
            modeSpacerLeft.requestLayout()
            modeSpacerRight.requestLayout()

            modeCarousel.post {
                if (isDisposed) return@post
                val targetMode = if (modeInitialized && isModeVisible(currentMode)) {
                    currentMode
                } else {
                    enabledModes.initialMode
                }
                modeInitialized = true
                scrollToMode(targetMode, animate = false, forceSelect = true)
                modeCarousel.animate().alpha(1f).setDuration(ANIMATION_DURATION_MS).start()
            }
        }
    }

    private fun isModeVisible(mode: Int): Boolean = when (mode) {
        CameraPickerHelpers.MODE_VIDEO -> enabledModes.showVideo
        CameraPickerHelpers.MODE_PHOTO -> enabledModes.showPhoto
        CameraPickerHelpers.MODE_VIDEO_NOTE -> enabledModes.showVideoNote
        else -> false
    }

    private fun scrollToMode(mode: Int, animate: Boolean, forceSelect: Boolean = false) {
        val containerWidth = if (width > 0) width else resources.displayMetrics.widthPixels
        val videoW = if (enabledModes.showVideo) txtVideo.width else 0
        val photoW = if (enabledModes.showPhoto) txtPhoto.width else 0
        val noteW = if (enabledModes.showVideoNote) txtVideoNote.width else 0
        val leftSpacerW = modeSpacerLeft.layoutParams.width.coerceAtLeast(0)

        val scrollX = when (mode) {
            CameraPickerHelpers.MODE_VIDEO -> 0
            CameraPickerHelpers.MODE_PHOTO ->
                (leftSpacerW + videoW - (containerWidth / 2) + (photoW / 2)).coerceAtLeast(0)
            CameraPickerHelpers.MODE_VIDEO_NOTE ->
                (leftSpacerW + videoW + photoW - (containerWidth / 2) + (noteW / 2)).coerceAtLeast(0)
            else -> 0
        }

        if (animate) {
            modeCarousel.smoothScrollTo(scrollX, 0)
        } else {
            modeCarousel.scrollTo(scrollX, 0)
        }

        selectModeWithCarousel(mode, forceSelect)
    }

    private fun selectModeWithCarousel(mode: Int, forceSelect: Boolean = false) {
        if (!forceSelect && currentMode == mode) return

        val changed = currentMode != mode
        currentMode = mode

        if (changed && !forceSelect) {
            performHapticFeedback()
        }

        val txtModes = listOf(txtVideo, txtPhoto, txtVideoNote)
        txtModes.forEachIndexed { index, textView ->
            if (index == mode) {
                textView.animate().alpha(1f).setDuration(MODE_ANIMATION_DURATION_MS).start()
                textView.setBackgroundResource(R.drawable.bg_mode_pill)
            } else {
                textView.animate().alpha(0.5f).setDuration(MODE_ANIMATION_DURATION_MS).start()
                textView.background = null
            }
        }

        btnGalleryContainer.visibility =
            if (mode == CameraPickerHelpers.MODE_VIDEO_NOTE) View.GONE else View.VISIBLE

        updateCaptureButtonForMode()
        updatePreviewForMode()
    }

    private fun switchToNextMode() {
        val nextMode = when (currentMode) {
            CameraPickerHelpers.MODE_VIDEO ->
                if (enabledModes.showPhoto) CameraPickerHelpers.MODE_PHOTO
                else if (enabledModes.showVideoNote) CameraPickerHelpers.MODE_VIDEO_NOTE
                else null
            CameraPickerHelpers.MODE_PHOTO ->
                if (enabledModes.showVideoNote) CameraPickerHelpers.MODE_VIDEO_NOTE else null
            else -> null
        }
        nextMode?.let { scrollToMode(it, animate = true) }
    }

    private fun switchToPreviousMode() {
        val prevMode = when (currentMode) {
            CameraPickerHelpers.MODE_PHOTO ->
                if (enabledModes.showVideo) CameraPickerHelpers.MODE_VIDEO else null
            CameraPickerHelpers.MODE_VIDEO_NOTE ->
                if (enabledModes.showPhoto) CameraPickerHelpers.MODE_PHOTO
                else if (enabledModes.showVideo) CameraPickerHelpers.MODE_VIDEO
                else null
            else -> null
        }
        prevMode?.let { scrollToMode(it, animate = true) }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupDragIndicatorGesture() {
        var startY = 0f

        dragIndicatorContainer.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    startY = event.y
                    true
                }
                MotionEvent.ACTION_UP -> {
                    val diffY = event.y - startY
                    if (abs(diffY) > VERTICAL_SWIPE_THRESHOLD) {
                        if (diffY > 0) {
                            hideGalleryStrip()
                        } else {
                            showGalleryStrip()
                        }
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun hideGalleryStrip(forceHide: Boolean = false) {
        if (!forceHide && !isGalleryVisible) return

        if (!forceHide) {
            performHapticFeedback()
        }

        isGalleryVisible = false
        galleryAnimator?.cancel()

        val startHeight = galleryClipContainer.height
        if (startHeight <= 0) {
            galleryClipContainer.visibility = View.GONE
            dragIndicator.isActivated = true
            return
        }

        galleryAnimator = ValueAnimator.ofInt(startHeight, 0).apply {
            duration = ANIMATION_DURATION_MS
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { valueAnimator ->
                galleryClipContainer.layoutParams.height = valueAnimator.animatedValue as Int
                galleryClipContainer.requestLayout()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (!isGalleryVisible) {
                        galleryClipContainer.visibility = View.GONE
                    }
                }
            })
            start()
        }
        dragIndicator.isActivated = true
    }

    private fun showGalleryStrip(forceShow: Boolean = false) {
        if (!forceShow && isGalleryVisible) return
        if (galleryAdapter.itemCount == 0) {
            galleryClipContainer.visibility = View.GONE
            return
        }

        if (!forceShow) {
            performHapticFeedback()
        }

        isGalleryVisible = true
        galleryAnimator?.cancel()

        val density = resources.displayMetrics.density
        val targetHeight = (GALLERY_CONTAINER_HEIGHT_DP * density).toInt()

        galleryClipContainer.visibility = View.VISIBLE
        galleryClipContainer.layoutParams.height = 0
        galleryClipContainer.requestLayout()

        galleryAnimator = ValueAnimator.ofInt(0, targetHeight).apply {
            duration = ANIMATION_DURATION_MS
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { valueAnimator ->
                galleryClipContainer.layoutParams.height = valueAnimator.animatedValue as Int
                galleryClipContainer.requestLayout()
            }
            start()
        }
        dragIndicator.isActivated = false
    }

    private fun updatePreviewForMode() {
        val dm = resources.displayMetrics
        val viewW = if (width > 0) width else dm.widthPixels
        val viewH = if (height > 0) height else dm.heightPixels
        val density = dm.density

        val currentParams = previewContainer.layoutParams as RelativeLayout.LayoutParams
        val currentWidth =
            if (currentParams.width == ViewGroup.LayoutParams.MATCH_PARENT) viewW
            else currentParams.width.coerceAtLeast(1)
        val currentHeight = currentParams.height.coerceAtLeast(1)
        val currentRadius = previewContainer.radius
        val currentTranslationY = previewContainer.translationY

        val target = CameraPickerHelpers.computePreviewGeometry(
            mode = currentMode,
            screenWidth = viewW,
            screenHeight = viewH,
            density = density
        )
        val showDragIndicator = currentMode != CameraPickerHelpers.MODE_VIDEO_NOTE
        val showGallery = currentMode == CameraPickerHelpers.MODE_PHOTO

        if (currentParams.topMargin != 0) {
            currentParams.topMargin = 0
            previewContainer.layoutParams = currentParams
        }

        if (currentWidth == target.width &&
            currentHeight == target.height &&
            currentRadius == target.cornerRadius &&
            currentTranslationY == target.translationY
        ) {
            updateDragIndicatorVisibility(dragIndicatorContainer, showDragIndicator)
            if (showGallery) showGalleryStrip(true) else hideGalleryStrip(true)
            updateButtonBackgroundsForMode()
            return
        }

        previewAnimatorSet?.cancel()

        val widthAnimator = ValueAnimator.ofInt(currentWidth, target.width)
        val heightAnimator = ValueAnimator.ofInt(currentHeight, target.height)
        val radiusAnimator = ValueAnimator.ofFloat(currentRadius, target.cornerRadius)
        val translationAnimator = ValueAnimator.ofFloat(currentTranslationY, target.translationY)

        widthAnimator.addUpdateListener {
            val params = previewContainer.layoutParams as RelativeLayout.LayoutParams
            params.width = widthAnimator.animatedValue as Int
            params.height = heightAnimator.animatedValue as Int
            previewContainer.layoutParams = params
            previewContainer.radius = radiusAnimator.animatedValue as Float
            previewContainer.translationY = translationAnimator.animatedValue as Float
        }

        previewView
            .animate()
            .alpha(0.7f)
            .setDuration(MODE_TRANSITION_DURATION_MS / 2)
            .withEndAction {
                previewView
                    .animate()
                    .alpha(1f)
                    .setDuration(MODE_TRANSITION_DURATION_MS / 2)
                    .start()
            }
            .start()

        previewAnimatorSet = AnimatorSet().apply {
            playTogether(widthAnimator, heightAnimator, radiusAnimator, translationAnimator)
            duration = MODE_TRANSITION_DURATION_MS
            interpolator = DecelerateInterpolator()
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    val params = previewContainer.layoutParams as RelativeLayout.LayoutParams
                    params.width =
                        if (target.width == viewW) ViewGroup.LayoutParams.MATCH_PARENT
                        else target.width
                    params.height = target.height
                    params.topMargin = 0
                    previewContainer.layoutParams = params
                    previewContainer.radius = target.cornerRadius
                    previewContainer.translationY = target.translationY
                }
            })
            start()
        }

        updateDragIndicatorVisibility(dragIndicatorContainer, showDragIndicator)
        if (showGallery) showGalleryStrip(true) else hideGalleryStrip(true)
        updateButtonBackgroundsForMode()
    }

    private fun updateButtonBackgroundsForMode() {
        val targetColor = if (currentMode == CameraPickerHelpers.MODE_VIDEO_NOTE) {
            Color.parseColor(COLOR_BAR_VIDEO_NOTE)
        } else {
            Color.parseColor(COLOR_BAR_DEFAULT)
        }

        fun animateViewBackground(view: View) {
            val bg = view.background?.mutate() as? GradientDrawable ?: return
            val startColor = bg.color?.defaultColor ?: Color.TRANSPARENT
            if (startColor != targetColor) {
                ValueAnimator.ofObject(ArgbEvaluator(), startColor, targetColor).apply {
                    duration = MODE_TRANSITION_DURATION_MS
                    addUpdateListener { bg.setColor(it.animatedValue as Int) }
                    start()
                }
            }
        }

        animateViewBackground(btnClose)
        animateViewBackground(btnFlash)
        animateViewBackground(btnSwitchContainer)
        if (!isRecording) {
            animateViewBackground(txtTimer)
        }
    }

    private fun updateDragIndicatorVisibility(container: FrameLayout, show: Boolean) {
        if (show) {
            if (container.visibility != View.VISIBLE) {
                container.alpha = 0f
                container.visibility = View.VISIBLE
                container.animate().alpha(1f).setDuration(MODE_TRANSITION_DURATION_MS).start()
            }
        } else if (container.visibility == View.VISIBLE) {
            container
                .animate()
                .alpha(0f)
                .setDuration(MODE_TRANSITION_DURATION_MS)
                .withEndAction {
                    container.visibility = View.GONE
                    container.alpha = 1f
                }
                .start()
        }
    }

    private fun updateCaptureButtonForMode() {
        val density = resources.displayMetrics.density
        val targetSize = when (currentMode) {
            CameraPickerHelpers.MODE_VIDEO, CameraPickerHelpers.MODE_VIDEO_NOTE -> (36 * density).toInt()
            else -> (52 * density).toInt()
        }

        val currentSize = captureInnerDot.layoutParams.width
        dotSizeAnimator?.cancel()
        if (currentSize != targetSize) {
            dotSizeAnimator = ValueAnimator.ofInt(currentSize, targetSize).apply {
                duration = MODE_TRANSITION_DURATION_MS
                interpolator = AccelerateDecelerateInterpolator()
                addUpdateListener { animator ->
                    val size = animator.animatedValue as Int
                    val params = captureInnerDot.layoutParams as FrameLayout.LayoutParams
                    params.width = size
                    params.height = size
                    captureInnerDot.layoutParams = params
                }
                start()
            }
        }

        when (currentMode) {
            CameraPickerHelpers.MODE_VIDEO, CameraPickerHelpers.MODE_VIDEO_NOTE -> {
                recordingIndicator.visibility = View.GONE
                txtTimer.visibility = View.VISIBLE
                txtTimer.text = "00:00"
                txtTimer.setTextColor(0xFFFFFFFF.toInt())
                val timerBg = if (currentMode == CameraPickerHelpers.MODE_VIDEO_NOTE) {
                    R.drawable.bg_timer_pill_video_note
                } else {
                    R.drawable.bg_timer_pill
                }
                txtTimer.setBackgroundResource(timerBg)
            }
            else -> {
                recordingIndicator.visibility = View.GONE
                txtTimer.visibility = View.INVISIBLE
            }
        }
    }

    private fun onCaptureClick() {
        if (isCaptureProcessing || isClosing || isDisposed) return

        when (currentMode) {
            CameraPickerHelpers.MODE_VIDEO, CameraPickerHelpers.MODE_VIDEO_NOTE -> {
                if (ContextCompat.checkSelfPermission(
                        themedContext,
                        Manifest.permission.RECORD_AUDIO
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    Toast.makeText(
                        themedContext,
                        "Microphone permission required for video",
                        Toast.LENGTH_SHORT
                    ).show()
                    emitCameraError("MICROPHONE_DENIED", "Microphone permission required for video")
                    return
                }

                if (isRecording) {
                    stopRecording()
                } else {
                    startRecording()
                }
            }
            CameraPickerHelpers.MODE_PHOTO -> {
                isCaptureProcessing = true
                takePhoto()
                btnCapture.postDelayed(captureResetRunnable, 500)
            }
        }
    }

    private fun startCamera() {
        if (isCameraBinding) return
        val existingProvider = cameraProvider
        if (existingProvider != null) {
            bindCameraUseCases()
            return
        }
        isCameraBinding = true
        val future = ProcessCameraProvider.getInstance(themedContext.applicationContext)
        future.addListener(
            {
                isCameraBinding = false
                if (isDisposed || !isAttached || !isActiveProp) return@addListener
                try {
                    cameraProvider = future.get()
                    bindCameraUseCases()
                } catch (e: Exception) {
                    Log.e(TAG, "Failed getting camera provider", e)
                    emitCameraError("CAMERA_UNAVAILABLE", e.message ?: "Camera initialization failed")
                }
            },
            ContextCompat.getMainExecutor(themedContext)
        )
    }

    private fun resolvePreferredFpsRange(): Range<Int>? {
        if (!allowCustomFpsRange) return null
        return try {
            val manager = themedContext.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
                ?: return null
            val targetFacing = if (lensFacing == CameraSelector.LENS_FACING_FRONT) {
                CameraCharacteristics.LENS_FACING_FRONT
            } else {
                CameraCharacteristics.LENS_FACING_BACK
            }
            val cameraId = manager.cameraIdList.firstOrNull { id ->
                manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == targetFacing
            } ?: return null
            val ranges = manager.getCameraCharacteristics(cameraId)
                .get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                ?: return null
            CameraPickerHelpers.resolveHighSpeedFpsRange(ranges.map { it.lower to it.upper })
                ?.let { Range(it.first, it.second) }
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun bindCameraUseCases() {
        val provider = cameraProvider ?: return
        if (isDisposed || !isAttached || !isActiveProp) return
        if (!cameraLifecycleOwner.registry.currentState.isAtLeast(Lifecycle.State.STARTED)) return

        val aspectRatio = AspectRatio.RATIO_16_9
        val previewBuilder = Preview.Builder().setTargetAspectRatio(aspectRatio)

        lastBindUsedCustomFps = false
        resolvePreferredFpsRange()?.let { fpsRange ->
            try {
                val extender = Camera2Interop.Extender(previewBuilder)
                extender.setCaptureRequestOption(
                    CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE,
                    fpsRange
                )
                lastBindUsedCustomFps = true
            } catch (e: Exception) {
                Log.w(TAG, "Failed to set custom FPS range", e)
            }
        }

        val preview = previewBuilder.build().apply {
            setSurfaceProvider(previewView.surfaceProvider)
        }

        imageCapture = ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
            .setTargetAspectRatio(aspectRatio)
            .setFlashMode(flashMode)
            .build()

        videoCapture = if (allowVideoCapture) {
            val recorder = Recorder.Builder()
                .setQualitySelector(
                    QualitySelector.from(
                        Quality.HD,
                        FallbackStrategy.lowerQualityOrHigherThan(Quality.HD)
                    )
                )
                .build()
            VideoCapture.withOutput(recorder)
        } else {
            null
        }

        val cameraSelector = CameraSelector.Builder().requireLensFacing(lensFacing).build()

        try {
            observedCameraInfo?.cameraState?.removeObserver(cameraStateObserver)
            observedCameraInfo = null
            provider.unbindAll()
            val boundCamera = if (videoCapture != null) {
                provider.bindToLifecycle(
                    cameraLifecycleOwner,
                    cameraSelector,
                    preview,
                    imageCapture,
                    videoCapture
                )
            } else {
                provider.bindToLifecycle(
                    cameraLifecycleOwner,
                    cameraSelector,
                    preview,
                    imageCapture
                )
            }
            attachBoundCamera(boundCamera)
        } catch (exc: Exception) {
            Log.e(TAG, "Use case binding failed", exc)
            if (exc.message?.contains("Camera in use", ignoreCase = true) == true) {
                Toast.makeText(
                    themedContext,
                    "Camera is being used by another app",
                    Toast.LENGTH_LONG
                ).show()
                emitCameraError("CAMERA_IN_USE", "Camera is being used by another app")
                emitCloseRequested()
            } else {
                try {
                    provider.unbindAll()
                    videoCapture = null
                    allowVideoCapture = false
                    val fallbackCamera = provider.bindToLifecycle(
                        cameraLifecycleOwner,
                        cameraSelector,
                        preview,
                        imageCapture
                    )
                    attachBoundCamera(fallbackCamera)
                } catch (e: Exception) {
                    boundLensFacing = null
                    camera = null
                    Toast.makeText(themedContext, "Camera hardware error", Toast.LENGTH_SHORT).show()
                    emitCameraError("HARDWARE_ERROR", e.message ?: "Camera hardware error")
                }
            }
        }
    }

    private fun attachBoundCamera(boundCamera: Camera) {
        camera = boundCamera
        boundLensFacing = lensFacing
        observedCameraInfo = boundCamera.cameraInfo
        boundCamera.cameraInfo.cameraState.observe(cameraLifecycleOwner, cameraStateObserver)
        val hasFlash = boundCamera.cameraInfo.hasFlashUnit()
        btnFlash.visibility = if (hasFlash) View.VISIBLE else View.GONE
        if (!hasFlash && isFlashOn) {
            isFlashOn = false
            flashMode = ImageCapture.FLASH_MODE_OFF
            imageCapture?.flashMode = flashMode
            btnFlash.setImageResource(R.drawable.ic_flash_off_white_24dp)
        } else if (isFlashOn && hasFlash) {
            applyTorchState(true)
        }
        requestLayout()
    }

    private fun handleCameraStateChanged(state: CameraState) {
        if (isDisposed || !isAttached || !isActiveProp || camera == null) return
        val err = state.error
        if (err == null) {
            if (state.type == CameraState.Type.OPEN &&
                isFlashOn &&
                camera?.cameraInfo?.hasFlashUnit() == true
            ) {
                applyTorchState(true)
            }
            return
        }

        Log.e(TAG, "Camera state error: code=${err.code} type=${err.type}", err.cause)
        when (err.code) {
            CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE -> {
                if (!isClosing) {
                    isClosing = true
                    Toast.makeText(
                        themedContext,
                        "Camera is being used by another app",
                        Toast.LENGTH_LONG
                    ).show()
                    emitCameraError("CAMERA_IN_USE", "Camera is being used by another app")
                    emitCloseRequested()
                }
            }
            CameraState.ERROR_STREAM_CONFIG, CameraState.ERROR_OTHER_RECOVERABLE_ERROR -> {
                if (lastBindUsedCustomFps && allowCustomFpsRange) {
                    allowCustomFpsRange = false
                    post { if (!isDisposed && isAttached && isActiveProp) bindCameraUseCases() }
                } else if (allowVideoCapture) {
                    allowVideoCapture = false
                    post { if (!isDisposed && isAttached && isActiveProp) bindCameraUseCases() }
                } else {
                    emitCameraError("HARDWARE_ERROR", "Camera stream configuration failed (${err.code})")
                }
            }
            CameraState.ERROR_CAMERA_DISABLED,
            CameraState.ERROR_CAMERA_FATAL_ERROR,
            CameraState.ERROR_DO_NOT_DISTURB_MODE_ENABLED -> {
                emitCameraError("CAMERA_UNAVAILABLE", "Camera unavailable (${err.code})")
            }
        }
    }

    private fun applyTorchState(enabled: Boolean) {
        val cam = camera ?: return
        val targetEnabled = enabled && cam.cameraInfo.hasFlashUnit()
        val future = cam.cameraControl.enableTorch(targetEnabled)
        future.addListener(
            {
                try {
                    future.get()
                } catch (e: Exception) {
                    val cause = e.cause
                    if (e !is CameraControl.OperationCanceledException &&
                        cause !is CameraControl.OperationCanceledException
                    ) {
                        Log.w(TAG, "enableTorch($targetEnabled) failed", e)
                    }
                }
            },
            ContextCompat.getMainExecutor(themedContext)
        )
    }

    private fun toggleCamera() {
        if (isRecording || isClosing || isDisposed) return

        val rotationAngle = if (lensFacing == CameraSelector.LENS_FACING_BACK) 180f else -180f
        btnSwitch
            .animate()
            .rotationBy(rotationAngle)
            .setDuration(MODE_TRANSITION_DURATION_MS)
            .setInterpolator(AccelerateDecelerateInterpolator())
            .start()

        performHapticFeedback()

        lensFacing = if (lensFacing == CameraSelector.LENS_FACING_BACK) {
            CameraSelector.LENS_FACING_FRONT
        } else {
            CameraSelector.LENS_FACING_BACK
        }
        allowCustomFpsRange = true
        allowVideoCapture = true
        btnSwitch.contentDescription =
            if (lensFacing == CameraSelector.LENS_FACING_BACK) "Switch to front camera"
            else "Switch to back camera"
        bindCameraUseCases()
    }

    private fun toggleFlash(btn: ImageButton) {
        performHapticFeedback()
        isFlashOn = !isFlashOn
        flashMode = if (isFlashOn) ImageCapture.FLASH_MODE_ON else ImageCapture.FLASH_MODE_OFF

        btn.setImageResource(
            if (isFlashOn) R.drawable.ic_flash_on_white_24dp
            else R.drawable.ic_flash_off_white_24dp
        )

        imageCapture?.flashMode = flashMode
        applyTorchState(isFlashOn)
    }

    private fun takePhoto() {
        val capture = imageCapture
        if (capture == null) {
            Toast.makeText(themedContext, "Camera not ready", Toast.LENGTH_SHORT).show()
            return
        }

        val mediaTempDir = AppCacheManager.getMediaTempDir(themedContext).apply { mkdirs() }
        val photoFile = File(mediaTempDir, "photo_${System.currentTimeMillis()}.jpg")
        AppCacheManager.acquirePathLease(photoFile.absolutePath)
        val outputOptions = ImageCapture.OutputFileOptions.Builder(photoFile).build()

        capture.takePicture(
            outputOptions,
            ContextCompat.getMainExecutor(themedContext),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                    try {
                        if (isDisposed || isClosing) {
                            photoFile.delete()
                            return
                        }
                        emitMediaCaptured(
                            path = Uri.fromFile(photoFile).toString(),
                            name = photoFile.name,
                            type = "image/jpeg",
                            mediaType = "image",
                            duration = 0.0
                        )
                    } finally {
                        AppCacheManager.releasePathLease(photoFile.absolutePath)
                    }
                }

                override fun onError(exception: ImageCaptureException) {
                    AppCacheManager.releasePathLease(photoFile.absolutePath)
                    photoFile.delete()
                    Log.e(TAG, "Photo capture failed", exception)
                    Toast.makeText(
                        themedContext,
                        "Capture failed: ${exception.message}",
                        Toast.LENGTH_SHORT
                    ).show()
                    emitCameraError("CAPTURE_FAILED", exception.message ?: "Photo capture failed")
                }
            }
        )
    }

    @SuppressLint("MissingPermission")
    private fun startRecording() {
        val capture = videoCapture
        if (capture == null) {
            Toast.makeText(themedContext, "Camera not ready", Toast.LENGTH_SHORT).show()
            emitCameraError("CAMERA_NOT_READY", "Video capture is not ready yet")
            return
        }
        isRecording = true
        discardPendingRecording = false
        updateRecordingUI(true)

        if (isFlashOn && camera?.cameraInfo?.hasFlashUnit() == true) {
            applyTorchState(true)
        }

        val mediaTempDir = AppCacheManager.getMediaTempDir(themedContext).apply { mkdirs() }
        val videoFile = File(mediaTempDir, "video_${System.currentTimeMillis()}.mp4")
        AppCacheManager.acquirePathLease(videoFile.absolutePath)
        val fileOutputOptions = FileOutputOptions.Builder(videoFile).build()
        val recordingMode = currentMode

        recording = capture.output
            .prepareRecording(themedContext, fileOutputOptions)
            .apply {
                if (ContextCompat.checkSelfPermission(
                        themedContext,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                ) {
                    withAudioEnabled()
                }
            }
            .start(ContextCompat.getMainExecutor(themedContext)) { recordEvent ->
                when (recordEvent) {
                    is VideoRecordEvent.Start -> {
                        Log.d(TAG, "Recording started")
                    }
                    is VideoRecordEvent.Finalize -> {
                        try {
                            val wasClosing = isClosing || isDisposed || discardPendingRecording
                            discardPendingRecording = false
                            isRecording = false
                            updateRecordingUI(false)

                            if (wasClosing) {
                                videoFile.delete()
                            } else if (!recordEvent.hasError()) {
                                val durationMs = extractVideoDurationMs(videoFile)
                                emitMediaCaptured(
                                    path = Uri.fromFile(videoFile).toString(),
                                    name = videoFile.name,
                                    type = "video/mp4",
                                    mediaType =
                                        if (recordingMode == CameraPickerHelpers.MODE_VIDEO_NOTE) "videoNote"
                                        else "video",
                                    duration = durationMs
                                )
                            } else {
                                Log.e(TAG, "Video capture failed: ${recordEvent.error}")
                                videoFile.delete()
                                Toast.makeText(
                                    themedContext,
                                    "Video recording failed",
                                    Toast.LENGTH_SHORT
                                ).show()
                                emitCameraError(
                                    "VIDEO_CAPTURE_FAILED",
                                    "Video recording failed (${recordEvent.error})"
                                )
                            }
                        } finally {
                            AppCacheManager.releasePathLease(videoFile.absolutePath)
                        }
                    }
                }
            }
    }

    private fun stopRecording() {
        recording?.stop()
        recording = null
    }

    private fun extractVideoDurationMs(videoFile: File): Double {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(videoFile.absolutePath)
            val time = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
            time?.toDoubleOrNull() ?: 0.0
        } catch (e: Exception) {
            Log.w(TAG, "Error reading video duration", e)
            0.0
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun updateRecordingUI(recording: Boolean) {
        if (isDisposed) return
        if (recording) {
            captureInnerDot.visibility = View.GONE
            recordingIndicator.visibility = View.VISIBLE

            recordingStartTime = System.currentTimeMillis()
            txtTimer.visibility = View.VISIBLE
            txtTimer.setTextColor(0xFFFFFFFF.toInt())
            txtTimer.setBackgroundResource(R.drawable.bg_timer_pill_red)
            txtTimer.text = "00:00"
            txtTimer.post(timerRunnable)

            galleryClipContainer.visibility = View.GONE
            dragIndicatorContainer.visibility = View.GONE

            btnGalleryContainer.isEnabled = false
            btnGalleryContainer.alpha = 0.4f
            btnSwitchContainer.isEnabled = false
            btnSwitch.isEnabled = false
            btnSwitchContainer.alpha = 0.4f
        } else {
            captureInnerDot.visibility = View.VISIBLE
            recordingIndicator.visibility = View.GONE
            txtTimer.removeCallbacks(timerRunnable)

            txtTimer.text = "00:00"
            txtTimer.setTextColor(0xFFFFFFFF.toInt())
            val timerBg = if (currentMode == CameraPickerHelpers.MODE_VIDEO_NOTE) {
                R.drawable.bg_timer_pill_video_note
            } else {
                R.drawable.bg_timer_pill
            }
            txtTimer.setBackgroundResource(timerBg)

            if (currentMode == CameraPickerHelpers.MODE_PHOTO && galleryAdapter.itemCount > 0) {
                galleryClipContainer.visibility = View.VISIBLE
                val density = resources.displayMetrics.density
                galleryClipContainer.layoutParams.height =
                    (GALLERY_CONTAINER_HEIGHT_DP * density).toInt()
                galleryClipContainer.requestLayout()
            }

            if (currentMode != CameraPickerHelpers.MODE_VIDEO_NOTE) {
                dragIndicatorContainer.visibility = View.VISIBLE
            }

            btnGalleryContainer.isEnabled = true
            btnGalleryContainer.alpha = 1.0f
            btnSwitchContainer.isEnabled = true
            btnSwitch.isEnabled = true
            btnSwitchContainer.alpha = 1.0f
        }
    }

    private fun loadRecentImages() {
        galleryLoadJob?.cancel()
        galleryLoadJob = viewScope.launch(Dispatchers.IO) {
            try {
                val loaded = mutableListOf<MediaItem>()
                val includeImages = enabledModes.showPhoto
                val includeVideos = enabledModes.showVideo || enabledModes.showVideoNote
                val contentResolver = themedContext.contentResolver

                if (includeImages && hasGalleryImageAccess()) {
                    val projection = arrayOf(
                        MediaStore.Images.Media._ID,
                        MediaStore.Images.Media.DATE_ADDED
                    )
                    try {
                        contentResolver.query(
                            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                            projection,
                            null,
                            null,
                            null
                        )?.use { cursor ->
                            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
                            while (cursor.moveToNext()) {
                                val id = cursor.getLong(idCol)
                                val dateAdded = cursor.getLong(dateCol)
                                val uri = ContentUris.withAppendedId(
                                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                                    id
                                )
                                loaded.add(MediaItem(id, uri, dateAdded, isVideo = false))
                            }
                        }
                    } catch (e: SecurityException) {
                        Log.w(TAG, "Permission denied accessing images", e)
                    } catch (e: Exception) {
                        Log.w(TAG, "Error accessing images", e)
                    }
                }

                if (includeVideos && hasGalleryVideoAccess()) {
                    val projection = arrayOf(
                        MediaStore.Video.Media._ID,
                        MediaStore.Video.Media.DATE_ADDED,
                        MediaStore.Video.Media.DURATION
                    )
                    try {
                        contentResolver.query(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            projection,
                            null,
                            null,
                            null
                        )?.use { cursor ->
                            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
                            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_ADDED)
                            val durCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
                            while (cursor.moveToNext()) {
                                val id = cursor.getLong(idCol)
                                val dateAdded = cursor.getLong(dateCol)
                                val duration = cursor.getLong(durCol)
                                val uri = ContentUris.withAppendedId(
                                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                                    id
                                )
                                loaded.add(
                                    MediaItem(id, uri, dateAdded, isVideo = true, duration = duration)
                                )
                            }
                        }
                    } catch (e: SecurityException) {
                        Log.w(TAG, "Permission denied accessing videos", e)
                    } catch (e: Exception) {
                        Log.w(TAG, "Error accessing videos", e)
                    }
                }

                loaded.sortByDescending { it.dateAdded }

                withContext(Dispatchers.Main) {
                    if (isDisposed || !isAttached) return@withContext
                    allMediaItems.clear()
                    allMediaItems.addAll(loaded)
                    currentLoadedCount = 0
                    isLoadingMore = false
                    galleryAdapter.clearItems()

                    if (allMediaItems.isNotEmpty()) {
                        loadMoreItems()
                        if (currentMode == CameraPickerHelpers.MODE_PHOTO && isGalleryVisible) {
                            showGalleryStrip(true)
                        } else {
                            galleryClipContainer.visibility = View.GONE
                        }
                    } else {
                        galleryClipContainer.visibility = View.GONE
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Error loading recent media", e)
            }
        }
    }

    private fun hasGalleryImageAccess(): Boolean {
        val full = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_MEDIA_IMAGES
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
        val partial = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            ) == PackageManager.PERMISSION_GRANTED
        return full || partial
    }

    private fun hasGalleryVideoAccess(): Boolean {
        val full = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_MEDIA_VIDEO
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
        val partial = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            ContextCompat.checkSelfPermission(
                themedContext,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            ) == PackageManager.PERMISSION_GRANTED
        return full || partial
    }

    private fun loadMoreItems() {
        if (isLoadingMore || currentLoadedCount >= allMediaItems.size) return
        isLoadingMore = true

        val startLoadIndex = currentLoadedCount
        val endIndex = minOf(currentLoadedCount + PAGE_SIZE, allMediaItems.size)
        val newItems = allMediaItems.subList(startLoadIndex, endIndex).toList()

        galleryAdapter.addItems(newItems)
        currentLoadedCount = endIndex
        isLoadingMore = false

        recentsRecyclerView.visibility = View.VISIBLE

        viewScope.launch(Dispatchers.IO) {
            newItems.forEachIndexed { index, item ->
                if (isDisposed) return@launch
                val absoluteIndex = startLoadIndex + index
                val bitmap = loadThumbnail(item)
                if (bitmap != null) {
                    item.bitmap = bitmap
                    withContext(Dispatchers.Main) {
                        if (!isDisposed && absoluteIndex < galleryAdapter.itemCount) {
                            galleryAdapter.notifyItemChanged(absoluteIndex)
                        }
                    }
                }
            }
        }
    }

    private fun loadThumbnail(item: MediaItem): Bitmap? {
        val resolver = themedContext.contentResolver
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                resolver.loadThumbnail(item.uri, Size(256, 256), null)
            } catch (_: Exception) {
                null
            }
        } else {
            @Suppress("DEPRECATION")
            if (item.isVideo) {
                MediaStore.Video.Thumbnails.getThumbnail(
                    resolver,
                    item.id,
                    MediaStore.Video.Thumbnails.MINI_KIND,
                    null
                )
            } else {
                MediaStore.Images.Thumbnails.getThumbnail(
                    resolver,
                    item.id,
                    MediaStore.Images.Thumbnails.MINI_KIND,
                    null
                )
            }
        }
    }

    private fun onGalleryItemClicked(item: MediaItem) {
        if (isRecording || isGalleryPickInProgress || isClosing || isDisposed) return
        isGalleryPickInProgress = true

        viewScope.launch(Dispatchers.IO) {
            val resolvedPath = resolveReadableMediaPath(item)
            withContext(Dispatchers.Main) {
                isGalleryPickInProgress = false
                if (isDisposed || isClosing) return@withContext
                val ext = if (item.isVideo) "mp4" else "jpg"
                emitMediaCaptured(
                    path = resolvedPath ?: item.uri.toString(),
                    name = "gallery_media_${item.id}.$ext",
                    type = if (item.isVideo) "video/mp4" else "image/jpeg",
                    mediaType = if (item.isVideo) "video" else "image",
                    duration = if (item.isVideo) item.duration.toDouble() else 0.0
                )
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveReadableMediaPath(item: MediaItem): String? {
        val resolver = themedContext.contentResolver
        val projection = arrayOf(MediaStore.MediaColumns.DATA)
        try {
            resolver.query(item.uri, projection, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val col = cursor.getColumnIndex(MediaStore.MediaColumns.DATA)
                    if (col >= 0) {
                        val path = cursor.getString(col)
                        if (!path.isNullOrBlank() && File(path).canRead()) {
                            return Uri.fromFile(File(path)).toString()
                        }
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Direct path query failed for gallery item", e)
        }

        // Scoped storage fallback: copy stream into isolated media_tmp/ cache dir
        val mediaTempDir = AppCacheManager.getMediaTempDir(themedContext).apply { mkdirs() }
        val ext = if (item.isVideo) "mp4" else "jpg"
        val destFile = File(mediaTempDir, "gallery_${item.id}.$ext")
        AppCacheManager.acquirePathLease(destFile.absolutePath)
        return try {
            resolver.openInputStream(item.uri)?.use { input ->
                FileOutputStream(destFile).use { output ->
                    input.copyTo(output)
                }
            }
            if (destFile.exists() && destFile.length() > 0) Uri.fromFile(destFile).toString() else null
        } catch (e: Exception) {
            Log.w(TAG, "Failed copying gallery stream to cache", e)
            destFile.delete()
            null
        } finally {
            AppCacheManager.releasePathLease(destFile.absolutePath)
        }
    }

    private fun cleanupTempFiles() {
        AppCacheManager.scheduleDeferredCleanup(themedContext)
    }

    private fun performHapticFeedback() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            performHapticFeedback(HapticFeedbackConstants.CONFIRM)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        } else {
            @Suppress("DEPRECATION")
            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
        }
    }

    @Suppress("DEPRECATION")
    private fun enableHighRefreshRate() {
        val activity: Activity = themedContext.currentActivity ?: return
        val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            activity.display
        } else {
            activity.windowManager.defaultDisplay
        } ?: return

        val maxMode = display.supportedModes.maxByOrNull { it.refreshRate } ?: return
        if (maxMode.refreshRate >= 90f) {
            val lp = activity.window.attributes
            if (savedPreferredDisplayModeId == null) {
                savedPreferredDisplayModeId = lp.preferredDisplayModeId
            }
            if (lp.preferredDisplayModeId != maxMode.modeId) {
                lp.preferredDisplayModeId = maxMode.modeId
                activity.window.attributes = lp
            }
        }
    }

    private fun restoreRefreshRate() {
        val savedId = savedPreferredDisplayModeId ?: return
        savedPreferredDisplayModeId = null
        val activity = themedContext.currentActivity ?: return
        val lp = activity.window.attributes
        if (lp.preferredDisplayModeId != savedId) {
            lp.preferredDisplayModeId = savedId
            activity.window.attributes = lp
        }
    }

    private fun hideSystemBars() {
        if (systemBarsHidden) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            post {
                if (isDisposed || !isAttached || !isActiveProp) return@post
                windowInsetsController?.let { controller ->
                    controller.hide(WindowInsets.Type.systemBars())
                    controller.systemBarsBehavior =
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    systemBarsHidden = true
                }
            }
        }
    }

    private fun restoreSystemBars() {
        if (!systemBarsHidden) return
        systemBarsHidden = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            windowInsetsController?.show(WindowInsets.Type.systemBars())
        }
    }

    private fun emitMediaCaptured(
        path: String,
        name: String,
        type: String,
        mediaType: String,
        duration: Double
    ) {
        if (isDisposed) return
        val payload = Arguments.createMap().apply {
            putString("path", path)
            putString("name", name)
            putString("type", type)
            putString("mediaType", mediaType)
            putDouble("duration", duration)
        }
        dispatchDirectEvent(CameraPickerViewManager.EVENT_MEDIA_CAPTURED, payload)
    }

    private fun emitGalleryPickerRequested() {
        if (isDisposed) return
        dispatchDirectEvent(
            CameraPickerViewManager.EVENT_GALLERY_PICKER_REQUESTED,
            Arguments.createMap()
        )
    }

    private fun emitCloseRequested() {
        if (isDisposed) return
        dispatchDirectEvent(CameraPickerViewManager.EVENT_CLOSE_REQUESTED, Arguments.createMap())
    }

    private fun emitCameraError(code: String, message: String) {
        if (isDisposed) return
        val payload = Arguments.createMap().apply {
            putString("code", code)
            putString("message", message)
        }
        dispatchDirectEvent(CameraPickerViewManager.EVENT_CAMERA_ERROR, payload)
    }

    private fun dispatchDirectEvent(eventName: String, payload: WritableMap) {
        val dispatcher = UIManagerHelper.getEventDispatcher(themedContext) ?: return
        val surfaceId = UIManagerHelper.getSurfaceId(themedContext)
        dispatcher.dispatchEvent(DirectCameraEvent(surfaceId, id, eventName, payload))
    }

    private class DirectCameraEvent(
        surfaceId: Int,
        viewId: Int,
        private val name: String,
        private val data: WritableMap
    ) : Event<DirectCameraEvent>(surfaceId, viewId) {
        override fun getEventName(): String = name
        override fun getEventData(): WritableMap = data
    }
}
