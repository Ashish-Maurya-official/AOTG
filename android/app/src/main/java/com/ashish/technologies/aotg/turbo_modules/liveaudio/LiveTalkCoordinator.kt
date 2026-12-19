package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.Manifest
import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.services.LiveTalkForegroundService
import com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolsRuntime
import com.ashish.technologies.aotg.turbo_modules.llm.LLMEngineRuntime
import com.ashish.technologies.aotg.turbo_modules.memory.ChatMemoryDatabase
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Process-lifetime coordinator for Live Talk & Background Voice Assistant Mode.
 *
 * State machine:
 * - STOPPED: Audio closed, foreground service not running.
 * - WAKE_LISTENING: Low-power input-only Oboe (VoiceRecognition) + Silero VAD + Device STT
 *   listening for "Hey Assistant" / "Hello Assistant" without holding communication audio focus.
 * - LOADING_MODEL: Wake word / Tile / Digital Assistant trigger received; preparing assistant LLM.
 * - ACTIVE_CONVERSATION: Full-duplex Oboe + Device STT + Streaming LLM + Neural/Device TTS.
 */
internal object LiveTalkCoordinator : LiveAudioNativeBridge.CallbackReceiver {

    private const val TAG = "LiveTalkCoordinator"

    const val MODE_STOPPED = "STOPPED"
    const val MODE_WAKE_LISTENING = "WAKE_LISTENING"
    const val MODE_LOADING_MODEL = "LOADING_MODEL"
    const val MODE_ACTIVE_CONVERSATION = "ACTIVE_CONVERSATION"

    private const val STATE_IDLE = 0
    private const val STATE_LISTENING = 1
    private const val STATE_THINKING = 2
    private const val STATE_SPEAKING = 3
    private const val STATE_INTERRUPTED = 4
    private const val ENGINE_ANDROID_TTS = "android_tts"

    private val AUTO_HINDI_PRIORITY = listOf(
        SpeechModelManager.KOKORO_MULTI_ID,
        SpeechModelManager.INDIC_TINY_HI_ID,
        SpeechModelManager.PIPER_HI_ID,
        SpeechModelManager.MMS_TTS_HIN_ID,
    )

    private val AUTO_ENGLISH_PRIORITY = listOf(
        SpeechModelManager.KOKORO_MULTI_ID,
        PhononStreamingTtsEngine.ENGINE_NAME,
        SpeechModelManager.POCKET_TTS_ID,
        SpeechModelManager.KITTEN_EN_ID,
        SpeechModelManager.PIPER_EN_ID,
    )

    private data class QueuedClause(
        val turnEpoch: Int,
        val clauseId: Int,
        val charStartOffset: Int,
        val charEndOffset: Int,
        val text: String,
        val isSentinelDone: Boolean = false
    )

    private data class ActiveUserUtterance(
        val turnEpoch: Int,
        val turnId: String,
        @Volatile var latestText: String = "",
        @Volatile var finalized: Boolean = false
    )

    internal interface EventSink {
        fun onAudioLevel(micLevel: Double, speakerLevel: Double, vadProb: Double, speechActive: Boolean)
        fun onTranscriptDelta(turnId: String, role: String, textDelta: String, fullText: String, isFinal: Boolean)
        fun onStateChange(state: String, previousState: String)
        fun onTurnCommitted(
            turnId: String,
            userText: String,
            assistantText: String,
            sourcesJson: String,
            wasInterrupted: Boolean,
            inputMode: String
        )
        fun onRouteOrFocusChange(route: String, focusState: String, aecEnabled: Boolean)
        fun onTtsDownloadProgress(
            modelId: String,
            status: String,
            percent: Int,
            downloadedBytes: Double,
            totalBytes: Double,
            currentFile: String?,
            error: String?
        )
        fun onTtsConfigChanged()
        fun onError(code: String, message: String, recoverable: Boolean)
        fun onAssistantStateChanged(assistantMode: String, standbyPaused: Boolean, trigger: String)
        fun onSpeakStateChanged(messageId: String, state: String, error: String?)
        fun onDictationResult(text: String, isFinal: Boolean)
        fun onDictationStateChanged(state: String, error: String?)
    }

    @Volatile private var initialized = false
    private lateinit var appContext: Context
    private lateinit var audioManager: AudioManager
    private lateinit var vadEngine: SileroVadEngine
    private lateinit var androidTtsEngine: AndroidStreamingTtsEngine
    private lateinit var phononModelManager: PhononModelManager
    private lateinit var phononTtsEngine: PhononStreamingTtsEngine
    private lateinit var speechModelManager: SpeechModelManager
    private lateinit var mmsHindiTtsEngine: MmsHindiStreamingTtsEngine
    private lateinit var indicTinyHindiTtsEngine: IndicTinyHindiStreamingTtsEngine
    private lateinit var sherpaTtsEngine: SherpaStreamingTtsEngine
    private lateinit var deviceSttEngine: DeviceSttEngine
    private lateinit var offlineSttEngine: OfflineSttEngine
    private lateinit var dictationController: DictationController
    private val standaloneTrackSink = StandaloneAudioTrackSink()
    private val standaloneSpeechEpoch = AtomicInteger(0)
    @Volatile private var standaloneSpeechJob: Job? = null
    @Volatile private var activeSpeakMessageId: String = ""

    @Volatile private var eventSink: EventSink? = null
    private val coordinatorScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessionControlMutex = Mutex()
    private val initLock = Any()

    private val selectedVoicesByModel = ConcurrentHashMap<String, String>()
    @Volatile private var activeTtsEngine: StreamingTtsEngine? = null
    @Volatile private var ttsEnginePref: String = "auto"
    @Volatile private var selectedVoiceId: String = PhononModelManager.DEFAULT_VOICE_ID
    @Volatile private var memoryPressureDegraded: Boolean = false

    private val coordinatorMode = AtomicReference(MODE_STOPPED)
    private val isSessionStarting = AtomicBoolean(false)
    @Volatile private var startSessionCancelRequested: Boolean = false
    private val isMuted = AtomicBoolean(false)
    private val vadSpeechActive = AtomicBoolean(false)
    private val activeTurnEpoch = AtomicInteger(1)
    private val currentStateRef = AtomicReference("IDLE")
    private val uiModalVisible = AtomicBoolean(false)
    private val standbyPausedForCall = AtomicBoolean(false)
    private val pausedByAudioFocus = AtomicBoolean(false)
    @Volatile private var nativeAudioEngineStarted: Boolean = false

    @Volatile private var launchTrigger: String = "ui"
    @Volatile private var startedFromUiChat: Boolean = false
    @Volatile private var externalSpeechConsent = false
    @Volatile private var activeRoutePref: String = "auto"
    @Volatile private var activeOutputRoute: String = "speaker"
    @Volatile private var activeLanguagePref: String = "auto"
    @Volatile private var spokenInstructions: Map<String, String> = LiveAssistantConfigStore.defaultSpokenInstructions()
    @Volatile private var pendingDirectiveRefresh: Boolean = false
    @Volatile private var effectiveSystemInstruction: String = ""
    @Volatile private var activeToolsEnabled: Boolean = true
    @Volatile private var activeUseAssistantCatalog: Boolean = false
    @Volatile private var activeSessionId: String = ""
    @Volatile private var activeSessionIsIncognito: Boolean = false
    @Volatile private var liveRollingSummary: String = ""
    @Volatile private var holdFirstChunkMs: Long = 900L
    @Volatile private var usingOfflineSttForSession: Boolean = false
    @Volatile private var heldClauseZero: QueuedClause? = null
    @Volatile private var heldClauseZeroJob: Job? = null
    private val silentMicAccumMs = AtomicInteger(0)
    @Volatile private var lastWatchdogRecoveryMs: Long = 0L

    @Volatile private var activeTurnId: String = ""
    @Volatile private var currentTurnUserText: String = ""
    @Volatile private var currentTurnFullSanitized: String = ""
    @Volatile private var currentTurnSources: String = ""
    private val activeUserUtteranceRef = AtomicReference<ActiveUserUtterance?>(null)
    @Volatile private var activeLlmJob: Job? = null
    @Volatile private var pendingRecoveryGate: CompletableDeferred<Unit>? = null
    @Volatile private var autoSleepJob: Job? = null
    @Volatile private var standbyRecoveryJob: Job? = null
    @Volatile private var ttsIdleReleaseJob: Job? = null
    @Volatile private var lastStandbyModelName: String = ""

    private val committedTurnIds = ConcurrentHashMap.newKeySet<String>()
    private val committedShadowHistory = CopyOnWriteArrayList<LLMEngineRuntime.LiveTurnMessage>()
    private val activeSessionTranscript = CopyOnWriteArrayList<LiveAssistantConfigStore.PendingBackgroundTurn>()

    // 60ms coalescing for onTranscriptDelta
    private val deltaLock = Any()
    private val pendingDeltaBuf = StringBuilder()
    @Volatile private var lastTranscriptEmitMs = 0L
    private var pendingDeltaRunnable: Runnable? = null

    // 30Hz guard onAudioLevel
    @Volatile private var lastAudioLevelEmitMs = 0L

    // Audio hardware & focus state
    @Volatile private var aecEffect: AcousticEchoCanceler? = null
    @Volatile private var nsEffect: NoiseSuppressor? = null
    @Volatile private var aecActive: Boolean = false
    @Volatile private var audioFocusRequest: AudioFocusRequest? = null
    @Volatile private var audioSessionConfigured: Boolean = false
    @Volatile private var savedAudioMode: Int = AudioManager.MODE_NORMAL
    @Volatile private var savedSpeakerphoneOn: Boolean = false
    @Volatile private var sessionConfiguredAtMs: Long = 0L
    private var deviceCallback: AudioDeviceCallback? = null
    private var commDeviceListener: Any? = null
    private var recordingCallback: AudioManager.AudioRecordingCallback? = null
    private var noisyReceiverRegistered = false
    @Volatile private var wakeLock: PowerManager.WakeLock? = null

    // Sequential TTS synthesis queue per turn
    @Volatile private var ttsChannel: Channel<QueuedClause>? = null
    @Volatile private var ttsWorkerJob: Job? = null

    internal fun getActiveSpeechDownloadIds(): Set<String> =
        if (initialized) speechModelManager.getActiveDownloadIds() else emptySet()

    internal fun isPhononDownloading(): Boolean =
        initialized && phononModelManager.isDownloading()

    private val memoryCallbacks = object : ComponentCallbacks2 {
        @Suppress("DEPRECATION")
        override fun onTrimMemory(level: Int) {
            val isMemoryPressure =
                (level in ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW until ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) ||
                    level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND
            if (isMemoryPressure) {
                if (!memoryPressureDegraded && coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
                    Log.w(TAG, "Low memory trim (level=$level) — releasing idle neural TTS sessions")
                    memoryPressureDegraded = true
                    releaseIdleNeuralTtsLocked()
                    eventSink?.onTtsConfigChanged()
                }
            }
        }

        override fun onConfigurationChanged(newConfig: Configuration) = Unit

        @Suppress("DEPRECATION")
        override fun onLowMemory() {
            onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
        }
    }

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY &&
                coordinatorMode.get() == MODE_ACTIVE_CONVERSATION
            ) {
                Log.i(TAG, "Audio becoming noisy (headset disconnected) — interrupting playback")
                performInterrupt("route_noisy")
                applyOutputRouteInternal(activeRoutePref)
                LiveAudioNativeBridge.nativeNotifyRouteChanged()
                eventSink?.onRouteOrFocusChange(activeOutputRoute, "headset_unplugged", aecActive)
            }
        }
    }

    private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return@OnAudioFocusChangeListener
        when (focusChange) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                pausedByAudioFocus.set(false)
                performInterrupt("audio_focus_lost", terminateAfter = true)
                eventSink?.onRouteOrFocusChange(activeOutputRoute, "focus_lost", aecActive)
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                pausedByAudioFocus.set(true)
                LiveAudioNativeBridge.nativeSetMuted(true)
                performInterrupt("audio_focus_lost", terminateAfter = false)
                eventSink?.onRouteOrFocusChange(activeOutputRoute, "focus_lost", aecActive)
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                if (pausedByAudioFocus.compareAndSet(true, false)) {
                    LiveAudioNativeBridge.nativeSetMuted(isMuted.get())
                }
                eventSink?.onRouteOrFocusChange(activeOutputRoute, "focus_gained", aecActive)
            }
        }
    }

    fun init(context: Context) {
        if (initialized) return
        synchronized(initLock) {
            if (initialized) return
            val ctx = context.applicationContext
            appContext = ctx
            LLMEngineRuntime.init(ctx)
            AgentToolsRuntime.init(ctx)

            audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            vadEngine = SileroVadEngine(ctx)
            androidTtsEngine = AndroidStreamingTtsEngine(ctx).apply {
                onLanguageWarning = { msg ->
                    if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
                        eventSink?.onError("WARN_TTS_LANGUAGE", msg, true)
                    }
                }
            }
            phononModelManager = PhononModelManager(ctx)
            phononTtsEngine = PhononStreamingTtsEngine(phononModelManager)
            speechModelManager = SpeechModelManager(ctx)
            mmsHindiTtsEngine = MmsHindiStreamingTtsEngine {
                speechModelManager.getModelDir(SpeechModelManager.MMS_TTS_HIN_ID)
            }
            indicTinyHindiTtsEngine = IndicTinyHindiStreamingTtsEngine {
                speechModelManager.getModelDir(SpeechModelManager.INDIC_TINY_HI_ID)
            }
            sherpaTtsEngine = SherpaStreamingTtsEngine(speechModelManager)
            deviceSttEngine = DeviceSttEngine(ctx)
            offlineSttEngine = OfflineSttEngine(ctx)
            dictationController = DictationController(ctx, offlineSttEngine, coordinatorScope).apply {
                setSink(object : DictationController.Sink {
                    override fun onDictationStateChanged(state: String, error: String?) {
                        eventSink?.onDictationStateChanged(state, error)
                    }

                    override fun onDictationResult(text: String, isFinal: Boolean) {
                        eventSink?.onDictationResult(text, isFinal)
                    }

                    override fun onDictationFinished() {
                        // Standby recovery polling checks dictationController.isActive() automatically
                    }
                })
            }
            activeTtsEngine = androidTtsEngine

            val savedConfig = LiveAssistantConfigStore.loadConfig(ctx)
            ttsEnginePref = normalizeTtsPref(savedConfig.ttsEngine)
            selectedVoiceId = resolveVoiceForPref(ttsEnginePref, savedConfig.voiceId)
            activeLanguagePref = normalizeLanguagePref(savedConfig.language)
            activeRoutePref = savedConfig.speakerRoute
            spokenInstructions = savedConfig.spokenInstructions
            deviceSttEngine.preferredLanguage = activeLanguagePref
            androidTtsEngine.setPreferredLanguage(activeLanguagePref)

            LiveAudioNativeBridge.receiver = this
            ctx.registerComponentCallbacks(memoryCallbacks)
            initialized = true
        }
    }

    fun attachEventSink(sink: EventSink) {
        eventSink = sink
    }

    fun detachEventSink(sink: EventSink) {
        if (eventSink === sink) {
            eventSink = null
        }
    }

    fun setUiModalVisible(visible: Boolean) {
        uiModalVisible.set(visible)
        if (!visible && coordinatorMode.get() == MODE_ACTIVE_CONVERSATION && currentStateRef.get() == "LISTENING") {
            resetAutoSleepTimerIfNeeded()
        }
    }

    fun isSessionOrStandbyActive(): Boolean =
        coordinatorMode.get() != MODE_STOPPED || isSessionStarting.get()

    fun isActiveConversationOrLoading(): Boolean {
        val m = coordinatorMode.get()
        return m == MODE_ACTIVE_CONVERSATION || m == MODE_LOADING_MODEL || isSessionStarting.get()
    }

    fun isConversationActive(): Boolean = coordinatorMode.get() == MODE_ACTIVE_CONVERSATION

    fun speakMessageText(messageId: String, text: String, promise: Promise) {
        if (isActiveConversationOrLoading()) {
            promise.resolve(false)
            return
        }
        val clean = StandaloneChatSpeechHelper.sanitizeTextForSpeech(text)
        val clauses = StandaloneChatSpeechHelper.splitTextIntoSpeechClauses(clean)
        if (clauses.isEmpty()) {
            promise.resolve(false)
            return
        }

        val prevId = activeSpeakMessageId
        val epoch = standaloneSpeechEpoch.incrementAndGet()
        standaloneSpeechJob?.cancel()
        standaloneTrackSink.stopImmediate()
        if (prevId.isNotEmpty() && prevId != messageId) {
            eventSink?.onSpeakStateChanged(prevId, "stopped", null)
        }
        activeSpeakMessageId = messageId
        eventSink?.onSpeakStateChanged(messageId, "preparing", null)

        standaloneSpeechJob = coordinatorScope.launch {
            var errored: String? = null
            try {
                val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                ttsEnginePref = normalizeTtsPref(cfg.ttsEngine)
                selectedVoiceId = resolveVoiceForPref(ttsEnginePref, cfg.voiceId)
                androidTtsEngine.setPreferredLanguage(normalizeLanguagePref(cfg.language))

                val ready = sessionControlMutex.withLock {
                    if (isActiveConversationOrLoading() || standaloneSpeechEpoch.get() != epoch) {
                        false
                    } else {
                        prepareActiveTtsEngineForSession()
                    }
                }
                if (!ready || standaloneSpeechEpoch.get() != epoch) {
                    if (standaloneSpeechEpoch.get() == epoch && !ready) {
                        errored = "Speech engine is unavailable on this device."
                    }
                    return@launch
                }

                eventSink?.onSpeakStateChanged(messageId, "speaking", null)
                val cancelled = {
                    standaloneSpeechEpoch.get() != epoch || isActiveConversationOrLoading()
                }
                val sinkPcm: (ByteArray, Int, Int) -> Boolean = { pcm, sr, ch ->
                    standaloneTrackSink.writePcm(pcm, sr, ch, cancelled)
                }
                val sinkWav: (ByteArray) -> Boolean = { wav ->
                    standaloneTrackSink.writeWav(wav, cancelled)
                }

                for ((idx, clause) in clauses.withIndex()) {
                    if (cancelled()) break
                    val engine = resolveEngineForClause(clause)
                    var wroteAudio = false
                    val ok = engine.synthesizeClauseBlocking(
                        clauseText = clause,
                        turnEpoch = epoch,
                        clauseId = idx,
                        onPcmChunk = { pcm, sr, ch ->
                            wroteAudio = true
                            sinkPcm(pcm, sr, ch)
                        },
                        onFallbackWav = { wav ->
                            wroteAudio = true
                            sinkWav(wav)
                        }
                    )
                    if (!ok && !cancelled() && engine !== androidTtsEngine && !wroteAudio) {
                        if (androidTtsEngine.initialize()) {
                            androidTtsEngine.synthesizeClauseBlocking(
                                clauseText = clause,
                                turnEpoch = epoch,
                                clauseId = idx,
                                onPcmChunk = sinkPcm,
                                onFallbackWav = sinkWav
                            )
                        }
                    }
                }
                if (!cancelled()) {
                    standaloneTrackSink.drainAndStop()
                } else {
                    standaloneTrackSink.stopImmediate()
                }
            } catch (t: Throwable) {
                if (t !is CancellationException) {
                    Log.w(TAG, "Standalone speech failed: ${t.message}")
                    errored = t.message ?: "Speech playback failed."
                }
                standaloneTrackSink.stopImmediate()
            } finally {
                if (standaloneSpeechEpoch.get() == epoch) {
                    if (activeSpeakMessageId == messageId) {
                        activeSpeakMessageId = ""
                    }
                    eventSink?.onSpeakStateChanged(
                        messageId,
                        if (errored != null) "error" else "stopped",
                        errored
                    )
                    scheduleIdleTtsRelease()
                }
            }
        }
        promise.resolve(true)
    }

    fun stopSpeakingMessage(promise: Promise? = null) {
        val prevId = activeSpeakMessageId
        activeSpeakMessageId = ""
        standaloneSpeechEpoch.incrementAndGet()
        standaloneSpeechJob?.cancel()
        standaloneSpeechJob = null
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
            stopAllTtsEngines()
        }
        standaloneTrackSink.stopImmediate()
        if (prevId.isNotEmpty()) {
            eventSink?.onSpeakStateChanged(prevId, "stopped", null)
        }
        promise?.resolve(true)
    }

    fun startDictation(language: String, allowExternal: Boolean, promise: Promise) {
        if (isActiveConversationOrLoading()) {
            promise.reject("ERR_LIVE_TALK_ACTIVE", "Pause or end Live Talk before starting dictation.")
            return
        }
        if (!hasRecordAudioPermission()) {
            promise.reject("ERR_PERMISSION_DENIED", "Microphone permission is required for dictation.")
            return
        }
        coordinatorScope.launch {
            sessionControlMutex.withLock {
                if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
                    pauseStandbyUntilMicFreeLocked()
                }
            }
            val (ok, err) = dictationController.start(language, allowExternal)
            if (ok) {
                promise.resolve(true)
            } else {
                eventSink?.onDictationStateChanged("error", err)
                promise.reject("ERR_DICTATION_START", err ?: "Could not start dictation.")
            }
        }
    }

    fun stopDictation(promise: Promise) {
        if (::dictationController.isInitialized) {
            dictationController.stop()
        }
        promise.resolve(true)
    }

    private fun stopStandaloneSpeechAndDictation() {
        stopSpeakingMessage(null)
        if (::dictationController.isInitialized) {
            dictationController.cancel()
        }
    }

    fun isStandbyActive(): Boolean = coordinatorMode.get() == MODE_WAKE_LISTENING

    fun getAssistantMode(): String = coordinatorMode.get()

    fun getCurrentEngineState(): String = currentStateRef.get()

    fun hasRecordAudioPermission(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    fun canStreamPipeStt(): Boolean = deviceSttEngine.hasLocalStreaming()

    // -------------------------------------------------------------------------
    // Public Coordinator Control Entry Points
    // -------------------------------------------------------------------------

    fun startForegroundSession(config: ReadableMap, promise: Promise) {
        if (!LiveAudioNativeBridge.isNativeLibraryLoaded()) {
            promise.reject("ERR_NATIVE_LOAD", "Could not load native Live Audio engine library.")
            return
        }
        if (!hasRecordAudioPermission()) {
            promise.reject("ERR_PERMISSION_DENIED", "Microphone permission is required for Live Talk.")
            return
        }
        val allowExternal = config.hasKey("allowExternalSpeech") && config.getBoolean("allowExternalSpeech")
        val hasOfflineAsr = offlineSttEngine.detectInstalledModelDir() != null
        if (!hasOfflineAsr &&
            !deviceSttEngine.hasLocalStreaming() &&
            !(allowExternal && deviceSttEngine.isPipeStreamingSupported())
        ) {
            promise.reject(
                "ERR_DEVICE_STT_UNAVAILABLE",
                "On-device streaming speech recognition requires Android 13 or newer, or an offline ASR model."
            )
            return
        }
        if (!LLMEngineRuntime.isModelLoadedSync()) {
            promise.reject("ERR_MODEL_NOT_LOADED", "Load an on-device model before starting Live Talk.")
            return
        }
        if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION ||
            !isSessionStarting.compareAndSet(false, true)
        ) {
            promise.reject("ERR_SESSION_ACTIVE", "A Live Talk session is already active or starting.")
            return
        }
        startSessionCancelRequested = false
        stopStandaloneSpeechAndDictation()

        coordinatorScope.launch {
            sessionControlMutex.withLock {
                try {
                    if (startSessionCancelRequested) {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                        promise.reject("ERR_SESSION_CANCELLED", "Live Talk session start was cancelled.")
                        return@withLock
                    }

                    // Leave standby audio cleanly before configuring full-duplex conversation
                    if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
                        stopStandbyAudioOnlyLocked()
                    }

                    LiveTalkForegroundService.startOrUpdate(
                        appContext,
                        mode = MODE_LOADING_MODEL,
                        engineState = "IDLE",
                        muted = false
                    )

                    committedTurnIds.clear()
                    activeSessionTranscript.clear()
                    pendingRecoveryGate = null
                    launchTrigger = "ui"
                    startedFromUiChat = true
                    externalSpeechConsent = allowExternal
                    pausedByAudioFocus.set(false)
                    uiModalVisible.set(true)
                    val requestedToolsEnabled = if (config.hasKey("toolsEnabled")) {
                        config.getBoolean("toolsEnabled")
                    } else {
                        false
                    }
                    activeToolsEnabled = requestedToolsEnabled
                    activeUseAssistantCatalog = false
                    activeSessionId = if (config.hasKey("sessionId")) {
                        config.getString("sessionId")?.trim().orEmpty()
                    } else {
                        ""
                    }
                    activeSessionIsIncognito = config.hasKey("isIncognito") && config.getBoolean("isIncognito")
                    holdFirstChunkMs = if (config.hasKey("holdFirstChunkMs")) {
                        config.getDouble("holdFirstChunkMs").toLong().coerceIn(0L, 1500L)
                    } else {
                        900L
                    }
                    liveRollingSummary = ""
                    silentMicAccumMs.set(0)
                    lastWatchdogRecoveryMs = 0L
                    heldClauseZeroJob?.cancel()
                    heldClauseZeroJob = null
                    heldClauseZero = null
                    val requestedLang = normalizeLanguagePref(
                        if (config.hasKey("language")) config.getString("language") else null
                    )
                    offlineSttEngine.preferredLanguage = requestedLang
                    usingOfflineSttForSession = offlineSttEngine.initializeIfInstalled()
                    lastStandbyModelName = if (config.hasKey("modelName")) {
                        config.getString("modelName")?.trim().orEmpty()
                    } else {
                        ""
                    }.ifBlank {
                        LLMEngineRuntime.getCurrentModelPath()?.let { File(it).nameWithoutExtension }.orEmpty()
                    }

                    val vadSensitivity = if (config.hasKey("vadSensitivity")) config.getDouble("vadSensitivity").toFloat() else 0.5f
                    val speakerRoute = if (config.hasKey("speakerRoute")) config.getString("speakerRoute") ?: "auto" else "auto"
                    val instructionsMap = config.getMap("spokenInstructions")
                    activeLanguagePref = requestedLang
                    spokenInstructions = if (instructionsMap != null) {
                        val defaults = LiveAssistantConfigStore.defaultSpokenInstructions()
                        listOf("auto", "en", "hi").associateWith {
                            instructionsMap.getString(it)?.takeIf { s -> s.isNotBlank() } ?: defaults.getValue(it)
                        }
                    } else {
                        LiveAssistantConfigStore.loadConfig(appContext).spokenInstructions
                    }
                    pendingDirectiveRefresh = false
                    deviceSttEngine.preferredLanguage = requestedLang
                    androidTtsEngine.setPreferredLanguage(requestedLang)

                    if (config.hasKey("ttsEngine")) {
                        ttsEnginePref = normalizeTtsPref(config.getString("ttsEngine"))
                    }
                    if (config.hasKey("voiceId")) {
                        selectedVoiceId = resolveVoiceForPref(ttsEnginePref, config.getString("voiceId"))
                    } else {
                        speechModelManager.findSpec(ttsEnginePref)?.let { spec ->
                            selectedVoiceId = selectedVoicesByModel[spec.id] ?: spec.defaultVoiceId
                        }
                    }

                    effectiveSystemInstruction = spokenInstructions.getValue(requestedLang)

                    committedShadowHistory.clear()
                    if (config.hasKey("seedHistory")) {
                        val arr = config.getArray("seedHistory")
                        if (arr != null) {
                            for (i in 0 until arr.size()) {
                                val item = arr.getMap(i) ?: continue
                                val role = item.getString("role") ?: "user"
                                val text = item.getString("text")?.trim().orEmpty()
                                if (text.isNotEmpty()) {
                                    committedShadowHistory.add(LLMEngineRuntime.LiveTurnMessage(role, text))
                                }
                            }
                        }
                    }

                    val prepResult = LLMEngineRuntime.prepareForLiveTalk(
                        systemInstruction = effectiveSystemInstruction,
                        seedHistory = committedShadowHistory.toList(),
                        disableVision = true,
                        disableAudio = true,
                        enableTools = requestedToolsEnabled
                    )
                    if (startSessionCancelRequested) {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                        promise.reject("ERR_SESSION_CANCELLED", "Live Talk session start was cancelled.")
                        return@withLock
                    }
                    if (!prepResult.ready) {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                        promise.reject("ERR_MODEL_NOT_LOADED", prepResult.errorMessage ?: "Model failed Live Talk preparation.")
                        return@withLock
                    }

                    vadEngine.initialize()
                    val ttsReady = prepareActiveTtsEngineForSession()
                    if (startSessionCancelRequested) {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                        promise.reject("ERR_SESSION_CANCELLED", "Live Talk session start was cancelled.")
                        return@withLock
                    }
                    if (!ttsReady) {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                        promise.reject("ERR_TTS_UNAVAILABLE", "Text-to-Speech engine could not be initialized.")
                        return@withLock
                    }

                    configureAudioSession(speakerRoute)
                    LiveAudioNativeBridge.nativeInitBridge()
                    val audioStarted = LiveAudioNativeBridge.nativeStartAudio(false, vadSensitivity)
                    nativeAudioEngineStarted = audioStarted && !startSessionCancelRequested
                    if (!audioStarted || startSessionCancelRequested) {
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = false)
                        if (startSessionCancelRequested) {
                            promise.reject("ERR_SESSION_CANCELLED", "Live Talk session start was cancelled.")
                        } else {
                            promise.reject("ERR_AUDIO_INIT", "Could not start low-latency Oboe audio streams.")
                        }
                        return@withLock
                    }

                    acquireWakeLockIfNeeded()
                    isMuted.set(false)
                    vadSpeechActive.set(false)
                    standbyPausedForCall.set(false)
                    activeTurnId = ""
                    currentTurnUserText = ""
                    currentTurnFullSanitized = ""
                    currentTurnSources = ""
                    activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                    activeUserUtteranceRef.set(null)
                    coordinatorMode.set(MODE_ACTIVE_CONVERSATION)
                    attachActiveConversationPartialListener()
                    startTtsWorkerLoop()

                    transitionJsState("LISTENING")
                    updateServiceNotification()
                    eventSink?.onRouteOrFocusChange(activeOutputRoute, "focus_gained", aecActive)
                    emitAssistantStateChanged()
                    resetAutoSleepTimerIfNeeded()

                    val res = Arguments.createMap().apply {
                        putBoolean("success", true)
                        putString("inputMode", if (usingOfflineSttForSession) "offline_stt" else "device_stt")
                        putString("vadBackend", if (vadEngine.isAvailable) "silero_onnx" else "dsp_fallback")
                        putString("ttsBackend", activeTtsEngine?.name ?: ENGINE_ANDROID_TTS)
                        putString("voiceId", selectedVoiceId)
                        putString("activeRoute", activeOutputRoute)
                        putBoolean("aecEnabled", aecActive)
                        putInt("hwSampleRate", LiveAudioNativeBridge.nativeGetHwSampleRate())
                    }
                    promise.resolve(res)
                } catch (t: Throwable) {
                    Log.e(TAG, "startForegroundSession failed: ${t.message}", t)
                    cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = false)
                    promise.reject("ERR_START_SESSION", t.message ?: "Failed to start Live Talk session.", t)
                } finally {
                    isSessionStarting.set(false)
                }
            }
        }
    }

    /**
     * Enables passive Wake-Word Standby (`WAKE_LISTENING`). Must be called while allowed to start
     * a microphone Foreground Service (e.g. from Settings UI, Tile activity, or while active conversation FGS is running).
     */
    fun startStandby(promise: Promise? = null) {
        if (!LiveAudioNativeBridge.isNativeLibraryLoaded()) {
            promise?.reject("ERR_NATIVE_LOAD", "Could not load native Live Audio engine library.")
            return
        }
        if (!hasRecordAudioPermission()) {
            promise?.reject("ERR_PERMISSION_DENIED", "Microphone permission is required for Assistant Mode.")
            return
        }
        if (!deviceSttEngine.hasLocalStreaming()) {
            promise?.reject(
                "ERR_DEVICE_STT_UNAVAILABLE",
                "Hands-free listening requires Android 13+ and on-device speech recognition."
            )
            return
        }
        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
        if (!cfg.enabled) {
            promise?.reject("ERR_ASSISTANT_DISABLED", "Enable Assistant Mode before starting standby.")
            return
        }

        coordinatorScope.launch {
            sessionControlMutex.withLock {
                startSessionCancelRequested = false
                val ok = enterStandbyLocked(cfg)
                if (ok) {
                    promise?.resolve(true)
                } else {
                    promise?.reject("ERR_STANDBY_START", "Could not start Assistant standby audio.")
                }
            }
        }
    }

    fun stopStandby(disableConfig: Boolean = false, promise: Promise? = null) {
        startSessionCancelRequested = true
        coordinatorScope.launch {
            sessionControlMutex.withLock {
                if (disableConfig) {
                    LiveAssistantConfigStore.setEnabled(appContext, false)
                }
                cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = false)
            }
            promise?.resolve(true)
        }
    }

    /**
     * Ends any active Live Talk session (from modal red End button or notification Stop).
     * If Assistant Mode is enabled and `stopCompletely` is false, gracefully returns to passive
     * WAKE_LISTENING standby (unloading assistant-loaded LLM if `keepModelWarm == false`).
     */
    fun stopActiveSession(stopCompletely: Boolean = false, promise: Promise? = null) {
        startSessionCancelRequested = true
        coordinatorScope.launch {
            try {
                sessionControlMutex.withLock {
                    if (stopCompletely) {
                        LiveAssistantConfigStore.setEnabled(appContext, false)
                    }
                    val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                    cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = !stopCompletely && cfg.enabled)
                }
                promise?.resolve(true)
            } catch (t: Throwable) {
                promise?.reject("ERR_STOP_SESSION", t.message, t)
            }
        }
    }

    /**
     * Triggered from Quick Settings Tile or Default Digital Assistant / Notification "Talk Now".
     */
    fun activateFromExternalTrigger(trigger: String, showUiIfOpen: Boolean = false): Boolean {
        if (!LiveAudioNativeBridge.isNativeLibraryLoaded()) return false
        if (appContext.getSystemService(android.app.KeyguardManager::class.java)?.isDeviceLocked != false) return false
        if (!hasRecordAudioPermission() || !deviceSttEngine.hasLocalStreaming()) {
            eventSink?.onError("ERR_PERMISSION_DENIED", "Microphone permission and Android 13+ are required.", false)
            return false
        }

        LiveTalkForegroundService.startOrUpdate(
            appContext,
            mode = MODE_LOADING_MODEL,
            engineState = "IDLE",
            muted = false
        )

        coordinatorScope.launch {
            sessionControlMutex.withLock {
                val currentMode = coordinatorMode.get()
                if (currentMode == MODE_ACTIVE_CONVERSATION) {
                    if (isMuted.get()) return@withLock
                    launchTrigger = trigger
                    if (currentStateRef.get() != "LISTENING") {
                        performInterruptLocked("external_trigger")
                        LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                        activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                    }
                    playWakeFeedbackIfEnabled(LiveAssistantConfigStore.loadConfig(appContext))
                    updateServiceNotification()
                    emitAssistantStateChanged()
                    resetAutoSleepTimerIfNeeded()
                    return@withLock
                }

                startSessionCancelRequested = false
                if (currentMode == MODE_WAKE_LISTENING) {
                    stopStandbyAudioOnlyLocked()
                }

                val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                launchTrigger = trigger
                startedFromUiChat = false
                if (!showUiIfOpen) {
                    // Keep modal visibility untouched when triggered cleanly from outside UI
                }
                coordinatorMode.set(MODE_LOADING_MODEL)
                emitAssistantStateChanged()
                updateServiceNotification()

                val success = startAssistantConversationLocked(
                    cfg = cfg,
                    initialTrailingCommand = "",
                    playWakeFeedback = true
                )
                if (!success) {
                    if (cfg.enabled) {
                        enterStandbyLocked(cfg)
                    } else {
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = false)
                    }
                }
            }
        }
        return true
    }

    fun applyAssistantConfigUpdate(newConfig: LiveAssistantConfigStore.AssistantConfig) {
        val preserveUiSession = startedFromUiChat && isActiveConversationOrLoading()
        if (!preserveUiSession) {
            ttsEnginePref = normalizeTtsPref(newConfig.ttsEngine)
            selectedVoiceId = resolveVoiceForPref(ttsEnginePref, newConfig.voiceId)
            activeLanguagePref = normalizeLanguagePref(newConfig.language)
            activeRoutePref = newConfig.speakerRoute
            spokenInstructions = newConfig.spokenInstructions
            deviceSttEngine.preferredLanguage = activeLanguagePref
            androidTtsEngine.setPreferredLanguage(activeLanguagePref)
            effectiveSystemInstruction = spokenInstructions[activeLanguagePref]
                ?: spokenInstructions["auto"].orEmpty()
            activeToolsEnabled = newConfig.toolsEnabledInBackground && newConfig.defaultSupportsFunctionCalling
        }

        if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
            if (!newConfig.enabled) {
                stopStandby(disableConfig = false)
            } else if (newConfig.keepModelWarm && newConfig.defaultModelPath.isNotBlank()) {
                LLMEngineRuntime.prewarmAssistantModelAsync(newConfig)
            }
        } else if (coordinatorMode.get() == MODE_STOPPED &&
            newConfig.enabled &&
            hasRecordAudioPermission() &&
            deviceSttEngine.isPipeStreamingSupported()
        ) {
            startStandby()
        }
    }

    fun interrupt(promise: Promise? = null) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
            promise?.resolve(false)
            return
        }
        performInterrupt("manual_interrupt")
        promise?.resolve(true)
    }

    fun muteMic(muted: Boolean, promise: Promise? = null) {
        isMuted.set(muted)
        if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
            LiveAudioNativeBridge.nativeSetMuted(muted)
            updateServiceNotification()
        }
        promise?.resolve(muted)
    }

    fun toggleMuteFromNotification() {
        muteMic(!isMuted.get())
    }

    fun commitTurn(promise: Promise? = null) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
            promise?.resolve(false)
            return
        }
        LiveAudioNativeBridge.nativeCommitTurn()
        promise?.resolve(true)
    }

    fun setOutputRoute(route: String, promise: Promise) {
        activeRoutePref = route
        val prevRoute = activeOutputRoute
        val resolved = if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
            val nextRoute = applyOutputRouteInternal(route)
            if (nextRoute != prevRoute) {
                LiveAudioNativeBridge.nativeNotifyRouteChanged()
            }
            nextRoute
        } else {
            activeOutputRoute
        }
        eventSink?.onRouteOrFocusChange(resolved, "route_changed", aecActive)
        promise.resolve(resolved)
    }

    fun setLanguage(language: String, promise: Promise) {
        val normalized = normalizeLanguagePref(language)
        activeLanguagePref = normalized
        deviceSttEngine.preferredLanguage = normalized
        offlineSttEngine.preferredLanguage = normalized
        if (usingOfflineSttForSession && coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
            usingOfflineSttForSession = offlineSttEngine.initializeIfInstalled()
        }
        androidTtsEngine.setPreferredLanguage(normalized)
        effectiveSystemInstruction = spokenInstructions[normalized]
            ?: spokenInstructions["auto"].orEmpty()

        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
            pendingDirectiveRefresh = false
            promise.resolve(normalized)
            return
        }

        if (currentStateRef.get() == "LISTENING" && !vadSpeechActive.get()) {
            pendingDirectiveRefresh = false
            coordinatorScope.launch {
                try {
                    LLMEngineRuntime.stopAndRebuildLiveConversation(
                        systemInstruction = effectiveSystemInstruction,
                        committedHistory = committedShadowHistory.toList(),
                        disableThinking = true,
                        enableTools = activeToolsEnabled,
                        useAssistantToolCatalog = activeUseAssistantCatalog
                    )
                } catch (_: Throwable) {}
                promise.resolve(normalized)
            }
        } else {
            pendingDirectiveRefresh = true
            promise.resolve(normalized)
        }
    }

    // -------------------------------------------------------------------------
    // TTS Config & Downloads (Preserved & Shared Across Foreground + Background)
    // -------------------------------------------------------------------------

    fun downloadPhononModel(variant: String, voiceId: String, promise: Promise) {
        val cleanVariant = if (variant == PhononModelManager.VARIANT_FP32) {
            PhononModelManager.VARIANT_FP32
        } else {
            PhononModelManager.VARIANT_Q4
        }
        val cleanVoice = if (voiceId.isNotBlank()) {
            PhononModelManager.sanitizeVoiceId(voiceId)
        } else {
            selectedVoiceId
        }
        selectedVoiceId = cleanVoice
        phononTtsEngine.setPreferredVoiceId(cleanVoice)

        coordinatorScope.launch {
            try {
                eventSink?.onTtsConfigChanged()
                val ok = phononModelManager.downloadModel(
                    variant = cleanVariant,
                    initialVoiceId = cleanVoice,
                    onProgress = { progress ->
                        emitPhononProgress(progress)
                    },
                )
                if (ok) {
                    memoryPressureDegraded = false
                    ttsEnginePref = PhononStreamingTtsEngine.ENGINE_NAME
                    phononTtsEngine.setPreferredVoiceId(cleanVoice)
                    if (phononTtsEngine.initialize()) {
                        activeTtsEngine = phononTtsEngine
                    }
                }
                eventSink?.onTtsConfigChanged()
                promise.resolve(ok)
            } catch (t: Throwable) {
                eventSink?.onTtsConfigChanged()
                promise.reject("ERR_PHONON_DOWNLOAD", t.message ?: "Failed to download Phonon-31M.", t)
            }
        }
    }

    fun cancelPhononDownload(promise: Promise) {
        phononModelManager.cancelDownload()
        eventSink?.onTtsConfigChanged()
        promise.resolve(true)
    }

    fun deletePhononModel(promise: Promise) {
        coordinatorScope.launch {
            try {
                if (activeTtsEngine === phononTtsEngine) {
                    phononTtsEngine.stopCurrent()
                    androidTtsEngine.initialize()
                    activeTtsEngine = androidTtsEngine
                }
                phononTtsEngine.shutdown()
                val deleted = phononModelManager.deleteModel()
                if (ttsEnginePref == PhononStreamingTtsEngine.ENGINE_NAME) {
                    ttsEnginePref = "auto"
                }
                memoryPressureDegraded = false
                eventSink?.onTtsConfigChanged()
                emitPhononProgress(
                    PhononModelManager.DownloadProgress(
                        status = "idle",
                        percent = 0,
                        downloadedBytes = 0L,
                        totalBytes = phononModelManager.getExpectedTotalBytes(),
                    )
                )
                promise.resolve(deleted)
            } catch (t: Throwable) {
                promise.reject("ERR_PHONON_DELETE", t.message ?: "Failed to delete Phonon-31M model.", t)
            }
        }
    }

    fun downloadTtsModel(modelId: String, voiceId: String, label: String, promise: Promise) {
        val cleanId = normalizeTtsPref(modelId)
        if (cleanId == PhononStreamingTtsEngine.ENGINE_NAME) {
            downloadPhononModel(PhononModelManager.VARIANT_Q4, voiceId, promise)
            return
        }
        val spec = speechModelManager.findSpec(cleanId)
        if (spec == null) {
            promise.reject("ERR_TTS_UNKNOWN", "Unknown speech model: $modelId")
            return
        }
        val resolvedVoice = speechModelManager.resolveVoiceId(spec.id, voiceId.ifBlank { selectedVoicesByModel[spec.id] })
        selectedVoicesByModel[spec.id] = resolvedVoice

        coordinatorScope.launch {
            try {
                eventSink?.onTtsConfigChanged()
                val res = speechModelManager.downloadModel(spec.id, label, resolvedVoice) { progress ->
                    emitSpeechProgress(progress)
                }
                if (res.isSuccess) {
                    memoryPressureDegraded = false
                    ttsEnginePref = spec.id
                    selectedVoiceId = resolvedVoice
                    tryPrepareEngine(spec.id, resolvedVoice)?.let { ready ->
                        activeTtsEngine = ready
                    }
                    eventSink?.onTtsConfigChanged()
                    promise.resolve(true)
                } else {
                    eventSink?.onTtsConfigChanged()
                    promise.resolve(false)
                }
            } catch (t: Throwable) {
                eventSink?.onTtsConfigChanged()
                promise.reject("ERR_TTS_DOWNLOAD", t.message ?: "Failed to download $label.", t)
            }
        }
    }

    fun cancelTtsModelDownload(modelId: String, promise: Promise) {
        val cleanId = SpeechModelManager.sanitizeModelId(modelId)
        if (cleanId == PhononStreamingTtsEngine.ENGINE_NAME) {
            cancelPhononDownload(promise)
            return
        }
        speechModelManager.cancelDownload(cleanId)
        eventSink?.onTtsConfigChanged()
        promise.resolve(true)
    }

    fun deleteTtsModel(modelId: String, label: String, promise: Promise) {
        val cleanId = SpeechModelManager.sanitizeModelId(modelId)
        if (cleanId == PhononStreamingTtsEngine.ENGINE_NAME) {
            deletePhononModel(promise)
            return
        }
        val spec = speechModelManager.findSpec(cleanId)
        if (spec == null) {
            promise.resolve(false)
            return
        }
        coordinatorScope.launch {
            try {
                if (activeTtsEngine?.name == spec.id) {
                    stopAllTtsEngines()
                    androidTtsEngine.initialize()
                    activeTtsEngine = androidTtsEngine
                }
                when (spec.id) {
                    SpeechModelManager.MMS_TTS_HIN_ID -> mmsHindiTtsEngine.shutdown()
                    SpeechModelManager.INDIC_TINY_HI_ID -> indicTinyHindiTtsEngine.shutdown()
                    else -> if (sherpaTtsEngine.getConfiguredModelId() == spec.id) {
                        sherpaTtsEngine.shutdown()
                    }
                }
                val deleted = speechModelManager.deleteModel(spec.id)
                if (ttsEnginePref == spec.id) {
                    ttsEnginePref = "auto"
                }
                memoryPressureDegraded = false
                eventSink?.onTtsConfigChanged()
                emitSpeechProgress(
                    SpeechModelManager.DownloadProgress(
                        modelId = spec.id,
                        state = "idle",
                        downloadedBytes = 0L,
                        totalBytes = spec.estimatedBytes,
                        percent = 0,
                    )
                )
                promise.resolve(deleted)
            } catch (t: Throwable) {
                promise.reject("ERR_TTS_DELETE", t.message ?: "Failed to delete $label.", t)
            }
        }
    }

    fun setTtsConfig(ttsEngine: String, voiceId: String, label: String, promise: Promise) {
        val nextPref = normalizeTtsPref(ttsEngine)
        val speechSpec = speechModelManager.findSpec(nextPref)
        val nextVoice = when {
            speechSpec != null -> {
                val requested = if (voiceId.isNotBlank()) voiceId else selectedVoicesByModel[speechSpec.id]
                val resolved = speechModelManager.resolveVoiceId(speechSpec.id, requested)
                selectedVoicesByModel[speechSpec.id] = resolved
                resolved
            }
            voiceId.isNotBlank() -> PhononModelManager.sanitizeVoiceId(voiceId)
            else -> selectedVoiceId
        }
        ttsEnginePref = nextPref
        selectedVoiceId = nextVoice
        if (nextPref == PhononStreamingTtsEngine.ENGINE_NAME || nextPref == "auto") {
            phononTtsEngine.setPreferredVoiceId(
                if (nextPref == PhononStreamingTtsEngine.ENGINE_NAME) nextVoice
                else PhononModelManager.sanitizeVoiceId(selectedVoicesByModel[PhononStreamingTtsEngine.ENGINE_NAME] ?: nextVoice),
            )
        }
        if (nextPref != ENGINE_ANDROID_TTS && nextPref != "auto") {
            memoryPressureDegraded = false
        }

        coordinatorScope.launch {
            try {
                if (nextPref == ENGINE_ANDROID_TTS || nextPref == androidTtsEngine.name) {
                    stopAllTtsEngines()
                    androidTtsEngine.initialize()
                    activeTtsEngine = androidTtsEngine
                } else if (speechSpec != null && !memoryPressureDegraded) {
                    if (speechSpec.packageKind == SpeechModelManager.PackageKind.TAR_BZ2_PER_VOICE &&
                        !speechModelManager.isVoiceInstalled(speechSpec.id, nextVoice)
                    ) {
                        speechModelManager.downloadModel(speechSpec.id, label, nextVoice) { progress ->
                            emitSpeechProgress(progress)
                        }
                    }
                    val prepared = tryPrepareEngine(speechSpec.id, nextVoice)
                    if (prepared != null) {
                        activeTtsEngine = prepared
                    } else {
                        androidTtsEngine.initialize()
                        activeTtsEngine = androidTtsEngine
                        eventSink?.onError(
                            "WARN_TTS_FALLBACK",
                            "$label is not ready yet; using device TTS fallback.",
                            true,
                        )
                    }
                } else if (phononModelManager.isCoreInstalled() && !memoryPressureDegraded) {
                    val phononVoice = PhononModelManager.sanitizeVoiceId(
                        selectedVoicesByModel[PhononStreamingTtsEngine.ENGINE_NAME] ?: nextVoice,
                    )
                    val voiceReady = phononModelManager.isVoiceDownloaded(phononVoice) ||
                        phononModelManager.ensureVoiceDownloaded(phononVoice)
                    if (voiceReady) {
                        val phononReady = if (phononTtsEngine.isInitialized()) {
                            phononTtsEngine.switchVoice(phononVoice)
                        } else {
                            phononTtsEngine.initialize()
                        }
                        if (phononReady) {
                            activeTtsEngine = phononTtsEngine
                        } else {
                            androidTtsEngine.initialize()
                            activeTtsEngine = androidTtsEngine
                            eventSink?.onError(
                                "WARN_PHONON_FALLBACK",
                                phononTtsEngine.getLastError() ?: "Phonon-31M unavailable; using device TTS fallback.",
                                true,
                            )
                        }
                    } else if (nextPref == PhononStreamingTtsEngine.ENGINE_NAME) {
                        eventSink?.onError(
                            "WARN_PHONON_VOICE",
                            "Could not download voice '$phononVoice'.",
                            true,
                        )
                    }
                }
                val snapshot = buildCapabilitiesMap()
                eventSink?.onTtsConfigChanged()
                promise.resolve(snapshot)
            } catch (t: Throwable) {
                promise.reject("ERR_TTS_CONFIG", t.message ?: "Failed to apply TTS configuration.", t)
            }
        }
    }

    fun buildCapabilitiesMap(): WritableMap {
        val routes = getAvailableRoutesList()
        val routeArray = Arguments.createArray().apply {
            routes.forEach { pushString(it) }
        }
        val snapshot = phononModelManager.getStatusSnapshot()
        val downloadedVoicesArray = Arguments.createArray().apply {
            snapshot.downloadedVoices.forEach { pushString(it) }
        }
        val ttsModelsArray = Arguments.createArray().apply {
            speechModelManager.getAllSpecs().forEach { spec ->
                val installedVoices = speechModelManager.getInstalledVoices(spec.id)
                val installedVoicesArr = Arguments.createArray().apply {
                    installedVoices.forEach { pushString(it) }
                }
                pushMap(
                    Arguments.createMap().apply {
                        putString("id", spec.id)
                        putDouble("installedBytes", speechModelManager.getInstalledBytes(spec.id).toDouble())
                        putBoolean("installed", speechModelManager.isModelInstalled(spec.id))
                        putBoolean("downloading", speechModelManager.isDownloading(spec.id))
                        putInt("percent", speechModelManager.getDownloadPercent(spec.id))
                        putArray("installedVoices", installedVoicesArr)
                    },
                )
            }
        }
        val activeVoiceForUi = speechModelManager.findSpec(ttsEnginePref)?.let { spec ->
            selectedVoicesByModel[spec.id] ?: spec.defaultVoiceId
        } ?: selectedVoiceId

        return Arguments.createMap().apply {
            putBoolean("hasSileroModel", vadEngine.hasBundledOrLocalModel())
            putBoolean("hasDeviceAsr", deviceSttEngine.isAnySttSupported())
            putBoolean("canStreamPipeStt", deviceSttEngine.isPipeStreamingSupported() || offlineSttEngine.detectInstalledModelDir() != null)
            putBoolean("localSpeechAvailable", deviceSttEngine.hasLocalStreaming() || offlineSttEngine.detectInstalledModelDir() != null)
            putBoolean("hasTtsEngine", true)
            putBoolean("hasAcousticEchoCanceler", AcousticEchoCanceler.isAvailable())
            putBoolean("hasNoiseSuppressor", NoiseSuppressor.isAvailable())
            putBoolean("isModelLoaded", LLMEngineRuntime.isModelLoadedSync())
            putBoolean("modelSupportsAudio", LLMEngineRuntime.isAudioBackendEnabled())
            putArray("availableRoutes", routeArray)
            putBoolean("phononInstalled", snapshot.isInstalled)
            putBoolean("phononDownloading", phononModelManager.isDownloading())
            putDouble("phononExpectedBytes", snapshot.expectedTotalBytes.toDouble())
            putDouble("phononDiskBytes", snapshot.downloadedBytes.toDouble())
            putString("phononVariant", snapshot.installedVariant ?: "")
            putString("selectedTtsEngine", ttsEnginePref)
            putString("selectedVoiceId", activeVoiceForUi)
            putArray("downloadedVoices", downloadedVoicesArray)
            putArray("ttsModels", ttsModelsArray)
        }
    }

    fun buildSessionSnapshotMap(): WritableMap {
        val pendingTurns = LiveAssistantConfigStore.getPendingTurns(appContext)
        val pendingArr = Arguments.createArray()
        for (t in pendingTurns) {
            pendingArr.pushMap(Arguments.createMap().apply {
                putString("turnId", t.turnId)
                putString("userText", t.userText)
                putString("assistantText", t.assistantText)
                putString("sourcesJson", t.sourcesJson)
                putBoolean("wasInterrupted", t.wasInterrupted)
                putString("modelName", t.modelName)
                putString("backend", t.backend)
                putDouble("timestampMs", t.timestampMs.toDouble())
            })
        }

        val activeTranscriptArr = Arguments.createArray()
        for (t in activeSessionTranscript) {
            activeTranscriptArr.pushMap(Arguments.createMap().apply {
                putString("turnId", t.turnId)
                putString("userText", t.userText)
                putString("assistantText", t.assistantText)
                putString("sourcesJson", t.sourcesJson)
                putBoolean("wasInterrupted", t.wasInterrupted)
                putDouble("timestampMs", t.timestampMs.toDouble())
            })
        }

        val m = coordinatorMode.get()
        val resolvedModelName = lastStandbyModelName.ifBlank {
            LLMEngineRuntime.getCurrentModelPath()?.let { File(it).nameWithoutExtension }.orEmpty()
        }
        val resolvedInputMode = if (usingOfflineSttForSession) "offline_stt" else "device_stt"
        return Arguments.createMap().apply {
            putString("assistantMode", m)
            putBoolean("isActive", m == MODE_ACTIVE_CONVERSATION || m == MODE_LOADING_MODEL)
            putBoolean("standbyPaused", standbyPausedForCall.get())
            putString("launchTrigger", launchTrigger)
            putString("state", currentStateRef.get())
            putString("inputMode", resolvedInputMode)
            putString("vadBackend", if (vadEngine.isAvailable) "silero_onnx" else "dsp_fallback")
            putString("ttsBackend", activeTtsEngine?.name ?: ENGINE_ANDROID_TTS)
            putString("voiceId", selectedVoiceId)
            putString("activeRoute", activeOutputRoute)
            putString("activeModelName", resolvedModelName)
            putString("activeBackend", LLMEngineRuntime.getActiveBackend())
            putBoolean("aecEnabled", aecActive)
            putBoolean("isMuted", isMuted.get())
            putBoolean("vadSpeechActive", vadSpeechActive.get())
            putString("language", activeLanguagePref)
            putString("activeTurnId", activeTurnId)
            putString("activeTurnUserText", currentTurnUserText)
            putString("activeTurnAssistantText", currentTurnFullSanitized)
            putArray("sessionTurns", activeTranscriptArr)
            putArray("pendingBackgroundTurns", pendingArr)
        }
    }

    // -------------------------------------------------------------------------
    // LiveAudioNativeBridge.CallbackReceiver
    // -------------------------------------------------------------------------

    override fun onNativeEvaluateVad(frame576: FloatArray): Float =
        vadEngine.evaluate(frame576)

    override fun onNativeAudioLevel(micRms: Float, speakerRms: Float, vadProb: Float) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return
        if (!uiModalVisible.get()) return
        val now = System.currentTimeMillis()
        if (now - lastAudioLevelEmitMs < 33L) return
        lastAudioLevelEmitMs = now
        eventSink?.onAudioLevel(micRms.toDouble(), speakerRms.toDouble(), vadProb.toDouble(), vadSpeechActive.get())
    }

    override fun onNativeVadSpeechState(speaking: Boolean) {
        vadSpeechActive.set(speaking)
        val m = coordinatorMode.get()
        if (m != MODE_ACTIVE_CONVERSATION && m != MODE_WAKE_LISTENING) return
        if (speaking) {
            silentMicAccumMs.set(0)
            val epoch = LiveAudioNativeBridge.nativeGetTurnEpoch()
            activeTurnEpoch.set(epoch)
            if (m == MODE_ACTIVE_CONVERSATION) {
                cancelAutoSleepTimer()
                val utt = ensureActiveUserUtterance(epoch)
                activeTurnId = utt.turnId
                currentTurnUserText = utt.latestText
                currentTurnFullSanitized = ""
                currentTurnSources = ""
            }
            if (m == MODE_ACTIVE_CONVERSATION && usingOfflineSttForSession) {
                offlineSttEngine.beginUtterance(epoch)
            } else {
                deviceSttEngine.beginUtterance(epoch, m == MODE_ACTIVE_CONVERSATION && startedFromUiChat && externalSpeechConsent)
            }
        } else if (currentStateRef.get() == "LISTENING") {
            if (m == MODE_ACTIVE_CONVERSATION && usingOfflineSttForSession) {
                offlineSttEngine.cancelCurrent()
            } else {
                deviceSttEngine.cancelCurrent()
            }
            if (m == MODE_ACTIVE_CONVERSATION) {
                clearAbortedUserUtteranceIfNeeded(activeTurnEpoch.get())
                resetAutoSleepTimerIfNeeded()
            }
        }
    }

    override fun onNativeAsrPcmFrame(pcmBytes: ByteArray) {
        val m = coordinatorMode.get()
        if (m == MODE_ACTIVE_CONVERSATION || m == MODE_WAKE_LISTENING) {
            if (m == MODE_ACTIVE_CONVERSATION && usingOfflineSttForSession) {
                offlineSttEngine.feedPcmFrame(pcmBytes)
            } else {
                deviceSttEngine.feedPcmFrame(pcmBytes)
            }
            if (m == MODE_ACTIVE_CONVERSATION && currentStateRef.get() == "LISTENING" && !isMuted.get() && pcmBytes.size >= 4) {
                var peak = 0
                var i = 0
                while (i + 1 < pcmBytes.size) {
                    val sample = ((pcmBytes[i + 1].toInt() shl 8) or (pcmBytes[i].toInt() and 0xFF)).toShort().toInt()
                    val abs = if (sample < 0) -sample else sample
                    if (abs > peak) peak = abs
                    i += 16
                }
                if (peak <= 2) {
                    val frameMs = ((pcmBytes.size / 2) * 1000 / 16000).coerceAtLeast(16)
                    val totalSilent = silentMicAccumMs.addAndGet(frameMs)
                    val now = SystemClock.elapsedRealtime()
                    if (totalSilent >= 3000 && now - lastWatchdogRecoveryMs > 15_000L) {
                        lastWatchdogRecoveryMs = now
                        silentMicAccumMs.set(0)
                        Log.w(TAG, "Silent microphone watchdog triggered after 3000ms of zero frames; refreshing audio route")
                        mainHandler.post {
                            if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
                                val nextRoute = applyOutputRouteInternal(activeRoutePref)
                                LiveAudioNativeBridge.nativeNotifyRouteChanged()
                                eventSink?.onRouteOrFocusChange(nextRoute, "watchdog_route_refresh", aecActive)
                            }
                        }
                    }
                } else {
                    silentMicAccumMs.set(0)
                }
            }
        }
    }

    override fun onNativeUtteranceReady(sampleCount: Int) {
        val m = coordinatorMode.get()
        if (m != MODE_ACTIVE_CONVERSATION && m != MODE_WAKE_LISTENING) return
        val epoch = LiveAudioNativeBridge.nativeGetTurnEpoch()
        activeTurnEpoch.set(epoch)
        cancelAutoSleepTimer()

        coordinatorScope.launch {
            if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
                handleStandbyUtterance(epoch)
            } else {
                dispatchActiveTurn(epoch)
            }
        }
    }

    override fun onNativeStateChanged(prevState: Int, nextState: Int) {
        val prevName = stateIntToString(prevState)
        val nextName = stateIntToString(nextState)
        if (currentStateRef.getAndSet(nextName) != nextName) {
            if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
                eventSink?.onStateChange(nextName, prevName)
                updateServiceNotification()
                if (nextName == "LISTENING" && !vadSpeechActive.get()) {
                    resetAutoSleepTimerIfNeeded()
                } else if (nextName != "LISTENING") {
                    cancelAutoSleepTimer()
                }
            }
        }
    }

    override fun onNativeBargeIn(committedCharOffset: Int, newTurnEpoch: Int) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return
        cancelAutoSleepTimer()

        val oldTurnId = activeTurnId
        val fullSanitizedSnapshot = currentTurnFullSanitized
        val userTextSnapshot = currentTurnUserText
        val sourcesSnapshot = currentTurnSources
        activeTurnId = ""
        currentTurnUserText = ""
        currentTurnFullSanitized = ""

        activeTurnEpoch.set(newTurnEpoch)
        val nextUtt = ensureActiveUserUtterance(newTurnEpoch)
        activeTurnId = nextUtt.turnId
        heldClauseZeroJob?.cancel()
        heldClauseZeroJob = null
        heldClauseZero = null
        stopAllTtsEngines()
        if (usingOfflineSttForSession) {
            offlineSttEngine.cancelCurrent()
            offlineSttEngine.beginUtterance(newTurnEpoch)
        } else {
            deviceSttEngine.cancelCurrent()
            deviceSttEngine.beginUtterance(newTurnEpoch, coordinatorMode.get() == MODE_ACTIVE_CONVERSATION && startedFromUiChat && externalSpeechConsent)
        }
        LLMEngineRuntime.cancelLiveGenerationNow()
        activeLlmJob = null
        flushTranscriptDeltaImmediate(oldTurnId, "assistant", fullSanitizedSnapshot)

        val prevGate = pendingRecoveryGate
        val gate = CompletableDeferred<Unit>()
        pendingRecoveryGate = gate

        coordinatorScope.launch {
            try {
                prevGate?.await()
                commitInterruptedTurnAndRecover(
                    turnId = oldTurnId,
                    userText = userTextSnapshot,
                    fullSanitized = fullSanitizedSnapshot,
                    committedCharOffset = committedCharOffset,
                    sources = sourcesSnapshot
                )
            } finally {
                gate.complete(Unit)
            }
        }
    }

    override fun onNativePlaybackComplete(turnEpoch: Int) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION || turnEpoch != activeTurnEpoch.get()) return
        val turnId = activeTurnId
        val userText = currentTurnUserText
        val assistantText = currentTurnFullSanitized
        val sources = currentTurnSources
        activeTurnId = ""
        currentTurnUserText = ""
        currentTurnFullSanitized = ""

        if (turnId.isNotEmpty() && assistantText.isNotBlank() && committedTurnIds.add(turnId)) {
            committedShadowHistory.add(LLMEngineRuntime.LiveTurnMessage("user", userText))
            committedShadowHistory.add(LLMEngineRuntime.LiveTurnMessage("assistant", assistantText))
            recordCommittedTurn(
                turnId = turnId,
                userText = userText,
                assistantText = assistantText,
                sourcesJson = sources,
                wasInterrupted = false
            )
        }

        if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
            LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
            activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
            resetAutoSleepTimerIfNeeded()
        }
    }

    override fun onNativeInputSessionOpened(sessionId: Int) {
        releaseAudioEffects()
        if (sessionId <= 0) return

        // Only enable full-duplex AEC during ACTIVE_CONVERSATION (avoid VoiceRecognition AGC distortion in standby)
        if (coordinatorMode.get() != MODE_WAKE_LISTENING) {
            try {
                if (AcousticEchoCanceler.isAvailable()) {
                    aecEffect = AcousticEchoCanceler.create(sessionId)?.apply {
                        enabled = true
                        aecActive = enabled
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Could not create AcousticEchoCanceler: ${t.message}")
                aecActive = false
            }
        }

        try {
            if (NoiseSuppressor.isAvailable()) {
                nsEffect = NoiseSuppressor.create(sessionId)?.apply {
                    enabled = true
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Could not create NoiseSuppressor: ${t.message}")
        }
    }

    override fun onNativeError(message: String) {
        Log.e(TAG, "Native audio error: $message")
        val m = coordinatorMode.get()
        if (m == MODE_WAKE_LISTENING && audioManager.mode != AudioManager.MODE_NORMAL) {
            pauseStandbyUntilMicFree()
            return
        }
        eventSink?.onError("ERR_NATIVE_AUDIO", message, true)
    }

    // -------------------------------------------------------------------------
    // Wake Standby & Trigger Transitions
    // -------------------------------------------------------------------------

    private fun ensureActiveUserUtterance(turnEpoch: Int): ActiveUserUtterance {
        while (true) {
            val cur = activeUserUtteranceRef.get()
            if (cur != null && cur.turnEpoch == turnEpoch && !cur.finalized) {
                return cur
            }
            val next = ActiveUserUtterance(
                turnEpoch = turnEpoch,
                turnId = UUID.randomUUID().toString()
            )
            if (activeUserUtteranceRef.compareAndSet(cur, next)) {
                return next
            }
        }
    }

    private fun clearAbortedUserUtteranceIfNeeded(expectedEpoch: Int? = null) {
        val cur = activeUserUtteranceRef.get() ?: return
        if (expectedEpoch != null && cur.turnEpoch != expectedEpoch) return
        if (!activeUserUtteranceRef.compareAndSet(cur, null)) return
        val hadPartial = cur.latestText.isNotEmpty()
        if (activeTurnId == cur.turnId) {
            activeTurnId = ""
            currentTurnUserText = ""
        }
        if (hadPartial && !cur.finalized) {
            eventSink?.onTranscriptDelta(cur.turnId, "user", "", "", true)
        }
    }

    private fun attachActiveConversationPartialListener() {
        deviceSttEngine.onPartialResult = { turnEpoch, partialText ->
            if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION &&
                turnEpoch == activeTurnEpoch.get()
            ) {
                val utt = activeUserUtteranceRef.get()
                val clean = partialText.trim()
                if (utt != null &&
                    utt.turnEpoch == turnEpoch &&
                    !utt.finalized &&
                    clean.isNotEmpty()
                ) {
                    val prev = utt.latestText
                    if (clean != prev) {
                        val delta = if (clean.startsWith(prev)) clean.substring(prev.length) else clean
                        utt.latestText = clean
                        activeTurnId = utt.turnId
                        currentTurnUserText = clean
                        eventSink?.onTranscriptDelta(utt.turnId, "user", delta, clean, false)
                    }
                }
            }
        }
    }

    private fun attachPartialWakeListenerLocked(enabled: Boolean) {
        if (!enabled) {
            deviceSttEngine.onPartialResult = null
            return
        }
        deviceSttEngine.onPartialResult = { _, partial ->
            if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
                val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                if (!cfg.keepModelWarm &&
                    WakePhraseMatcher.matches(partial, cfg.wakeHeyAssistant, cfg.wakeHelloAssistant).matched
                ) {
                    LLMEngineRuntime.prewarmAssistantModelAsync(cfg)
                }
            }
        }
    }

    private fun enterStandbyLocked(cfg: LiveAssistantConfigStore.AssistantConfig): Boolean {
        if (coordinatorMode.get() == MODE_WAKE_LISTENING) {
            updateServiceNotification()
            return true
        }
        if (!hasRecordAudioPermission() || !deviceSttEngine.hasLocalStreaming() ||
            appContext.getSystemService(android.app.NotificationManager::class.java)?.areNotificationsEnabled() != true
        ) {
            return false
        }

        cancelAutoSleepTimer()
        standbyRecoveryJob?.cancel()
        standbyRecoveryJob = null
        standbyPausedForCall.set(false)

        if (!isPhoneCallOrOtherRecordingActive()) {
            LiveTalkForegroundService.startOrUpdate(
                appContext,
                mode = MODE_WAKE_LISTENING,
                engineState = "IDLE",
                muted = false
            )
            vadEngine.initialize()
            deviceSttEngine.preferredLanguage = normalizeLanguagePref(cfg.language)
            androidTtsEngine.setPreferredLanguage(normalizeLanguagePref(cfg.language))

            LiveAudioNativeBridge.nativeInitBridge()
            val ok = LiveAudioNativeBridge.nativeStartAudio(true, 0.5f)
            if (!ok) {
                nativeAudioEngineStarted = false
                LiveAudioNativeBridge.nativeDestroyBridge()
                if (isPhoneCallOrOtherRecordingActive()) {
                    pauseStandbyUntilMicFreeLocked()
                    return true
                }
                return false
            }
            nativeAudioEngineStarted = true
            registerRecordingWatcherLocked()
        } else {
            pauseStandbyUntilMicFreeLocked()
        }

        activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
        coordinatorMode.set(MODE_WAKE_LISTENING)
        currentStateRef.set(if (nativeAudioEngineStarted) "LISTENING" else "IDLE")
        attachPartialWakeListenerLocked(enabled = true)
        updateServiceNotification()
        emitAssistantStateChanged()

        if (cfg.keepModelWarm && cfg.defaultModelPath.isNotBlank() && !LLMEngineRuntime.isModelLoadedSync()) {
            LLMEngineRuntime.prewarmAssistantModelAsync(cfg)
        }
        return true
    }

    private fun stopStandbyAudioOnlyLocked() {
        attachPartialWakeListenerLocked(enabled = false)
        unregisterRecordingWatcherLocked()
        standbyRecoveryJob?.cancel()
        standbyRecoveryJob = null
        standbyPausedForCall.set(false)
        deviceSttEngine.cancelCurrent()
        nativeAudioEngineStarted = false
        if (LiveAudioNativeBridge.isNativeLibraryLoaded()) {
            LiveAudioNativeBridge.nativeStopAudio()
            LiveAudioNativeBridge.nativeDestroyBridge()
        }
        releaseAudioEffects()
    }

    private suspend fun handleStandbyUtterance(turnEpoch: Int) {
        val recognized = if (usingOfflineSttForSession) {
            offlineSttEngine.finishUtteranceAndDecode(turnEpoch)
        } else {
            deviceSttEngine.finishUtteranceAndAwaitText(turnEpoch)
        }
        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
        if (!cfg.enabled || coordinatorMode.get() != MODE_WAKE_LISTENING) return

        val match = WakePhraseMatcher.matches(
            transcript = recognized,
            wakeHeyAssistant = cfg.wakeHeyAssistant,
            wakeHelloAssistant = cfg.wakeHelloAssistant
        )

        if (!match.matched || appContext.getSystemService(android.app.KeyguardManager::class.java)?.isDeviceLocked != false) {
            if (coordinatorMode.get() == MODE_WAKE_LISTENING && turnEpoch == activeTurnEpoch.get()) {
                LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
            }
            return
        }

        sessionControlMutex.withLock {
            if (coordinatorMode.get() != MODE_WAKE_LISTENING) return@withLock

            startSessionCancelRequested = false
            playWakeFeedbackIfEnabled(cfg)

            if (WakePhraseMatcher.isSleepCommand(match.trailingCommand)) {
                LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                return@withLock
            }

            launchTrigger = "wake_word"
            startedFromUiChat = false
            coordinatorMode.set(MODE_LOADING_MODEL)
            attachPartialWakeListenerLocked(enabled = false)
            emitAssistantStateChanged()
            updateServiceNotification()

            val started = startAssistantConversationLocked(
                cfg = cfg,
                initialTrailingCommand = match.trailingCommand,
                playWakeFeedback = false
            )
            if (!started) {
                enterStandbyLocked(cfg)
            }
        }
    }

    private suspend fun startAssistantConversationLocked(
        cfg: LiveAssistantConfigStore.AssistantConfig,
        initialTrailingCommand: String,
        playWakeFeedback: Boolean
    ): Boolean {
        try {
            if (playWakeFeedback) {
                playWakeFeedbackIfEnabled(cfg)
            }

            unregisterRecordingWatcherLocked()
            standbyRecoveryJob?.cancel()
            standbyRecoveryJob = null
            standbyPausedForCall.set(false)

            committedTurnIds.clear()
            activeSessionTranscript.clear()
            committedShadowHistory.clear()
            pendingRecoveryGate = null

            val normalizedLang = normalizeLanguagePref(cfg.language)
            activeLanguagePref = normalizedLang
            spokenInstructions = cfg.spokenInstructions
            effectiveSystemInstruction = spokenInstructions[normalizedLang]
                ?: spokenInstructions["auto"].orEmpty()
            deviceSttEngine.preferredLanguage = normalizedLang
            offlineSttEngine.preferredLanguage = normalizedLang
            androidTtsEngine.setPreferredLanguage(normalizedLang)
            ttsEnginePref = normalizeTtsPref(cfg.ttsEngine)
            selectedVoiceId = resolveVoiceForPref(ttsEnginePref, cfg.voiceId)
            pendingDirectiveRefresh = false
            activeUseAssistantCatalog = true
            activeToolsEnabled = cfg.toolsEnabledInBackground && cfg.defaultSupportsFunctionCalling
            activeSessionId = ""
            activeSessionIsIncognito = false
            liveRollingSummary = ""
            silentMicAccumMs.set(0)
            lastWatchdogRecoveryMs = 0L
            usingOfflineSttForSession = offlineSttEngine.initializeIfInstalled()
            lastStandbyModelName = cfg.defaultModelName

            LiveTalkForegroundService.startOrUpdate(
                appContext,
                mode = MODE_LOADING_MODEL,
                engineState = "IDLE",
                muted = false
            )

            val prepResult = LLMEngineRuntime.ensureAssistantModelLoaded(
                config = cfg,
                systemInstruction = effectiveSystemInstruction,
                seedHistory = emptyList(),
                enableTools = activeToolsEnabled,
                useAssistantToolCatalog = true
            )
            if (!prepResult.ready || startSessionCancelRequested) {
                val err = prepResult.errorMessage ?: "Assistant model is not ready."
                eventSink?.onError("ERR_MODEL_NOT_LOADED", err, true)
                return false
            }
            lastStandbyModelName = cfg.defaultModelName.ifBlank {
                prepResult.modelPath.takeIf { it.isNotBlank() }?.let { File(it).nameWithoutExtension }.orEmpty()
            }

            vadEngine.initialize()
            val ttsReady = prepareActiveTtsEngineForSession()
            if (!ttsReady || startSessionCancelRequested) {
                return false
            }

            configureAudioSession(cfg.speakerRoute)

            LiveAudioNativeBridge.nativeInitBridge()
            val audioReady = if (nativeAudioEngineStarted) {
                LiveAudioNativeBridge.nativeSetStandbyOnly(false)
            } else {
                val started = LiveAudioNativeBridge.nativeStartAudio(false, 0.5f)
                nativeAudioEngineStarted = started
                started
            }
            if (!audioReady || startSessionCancelRequested) {
                nativeAudioEngineStarted = false
                if (LiveAudioNativeBridge.isNativeLibraryLoaded()) {
                    runCatching {
                        LiveAudioNativeBridge.nativeStopAudio()
                        LiveAudioNativeBridge.nativeDestroyBridge()
                    }
                }
                teardownAudioSession()
                return false
            }

            acquireWakeLockIfNeeded()
            isMuted.set(false)
            vadSpeechActive.set(false)
            activeTurnId = ""
            currentTurnUserText = ""
            currentTurnFullSanitized = ""
            currentTurnSources = ""
            activeUserUtteranceRef.set(null)
            coordinatorMode.set(MODE_ACTIVE_CONVERSATION)
            attachActiveConversationPartialListener()
            startTtsWorkerLoop()

            emitAssistantStateChanged()
            eventSink?.onRouteOrFocusChange(activeOutputRoute, "focus_gained", aecActive)

            val trailing = initialTrailingCommand.trim()
            if (trailing.isNotEmpty()) {
                LiveAudioNativeBridge.nativeSetState(STATE_THINKING)
                transitionJsState("THINKING")
                updateServiceNotification()
                val turnEpoch = LiveAudioNativeBridge.nativeGetTurnEpoch()
                activeTurnEpoch.set(turnEpoch)
                coordinatorScope.launch {
                    dispatchRecognizedTextTurn(trailing, turnEpoch)
                }
            } else {
                LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                transitionJsState("LISTENING")
                updateServiceNotification()
                resetAutoSleepTimerIfNeeded()
            }
            return true
        } catch (t: Throwable) {
            Log.e(TAG, "startAssistantConversationLocked failed: ${t.message}", t)
            nativeAudioEngineStarted = false
            if (LiveAudioNativeBridge.isNativeLibraryLoaded()) {
                runCatching {
                    LiveAudioNativeBridge.nativeStopAudio()
                    LiveAudioNativeBridge.nativeDestroyBridge()
                }
            }
            teardownAudioSession()
            releaseWakeLock()
            eventSink?.onError("ERR_ASSISTANT_START", t.message ?: "Failed to start assistant.", true)
            return false
        }
    }

    // -------------------------------------------------------------------------
    // Turn Dispatch, Chunker, TTS Queue & Watermarked Shadow History
    // -------------------------------------------------------------------------

    private suspend fun dispatchActiveTurn(turnEpoch: Int) {
        try {
            pendingRecoveryGate?.await()
        } catch (_: Throwable) {}

        if (turnEpoch != activeTurnEpoch.get() || coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return

        val recognized = if (usingOfflineSttForSession) {
            offlineSttEngine.finishUtteranceAndDecode(turnEpoch)
        } else {
            deviceSttEngine.finishUtteranceAndAwaitText(turnEpoch)
        }
        if (turnEpoch != activeTurnEpoch.get() || coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) {
            clearAbortedUserUtteranceIfNeeded(turnEpoch)
            return
        }

        if (recognized.isBlank()) {
            clearAbortedUserUtteranceIfNeeded(turnEpoch)
            LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
            activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
            resetAutoSleepTimerIfNeeded()
            return
        }

        val assistantCfg = LiveAssistantConfigStore.loadConfig(appContext)
        if (assistantCfg.enabled && WakePhraseMatcher.isSleepCommand(recognized)) {
            activeUserUtteranceRef.set(null)
            sessionControlMutex.withLock {
                if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
                    cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = true)
                }
            }
            return
        }

        val utt = activeUserUtteranceRef.getAndSet(null)
        val resolvedTurnId = if (utt != null && utt.turnEpoch == turnEpoch) {
            utt.finalized = true
            utt.turnId
        } else {
            UUID.randomUUID().toString()
        }
        dispatchRecognizedTextTurn(recognized, turnEpoch, resolvedTurnId)
    }

    private suspend fun dispatchRecognizedTextTurn(
        userText: String,
        turnEpoch: Int,
        forcedTurnId: String? = null
    ) {
        try {
            pendingRecoveryGate?.await()
        } catch (_: Throwable) {}

        if (!LLMEngineRuntime.isModelLoadedSync()) {
            eventSink?.onError("ERR_MODEL_LOST", "Model unloaded during session.", false)
            sessionControlMutex.withLock {
                cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = false)
            }
            return
        }

        if (turnEpoch != activeTurnEpoch.get() || coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return

        val usedTokens = LLMEngineRuntime.getLiveContextTokenCount()
        val maxTokens = maxOf(512, LLMEngineRuntime.getActiveMaxTokens())
        val compactHistory = usedTokens > (maxTokens * 0.75).toInt() && committedShadowHistory.size > 4
        if (compactHistory) {
            val dropped = committedShadowHistory.dropLast(4)
            val digest = dropped.takeLast(6).joinToString(" | ") { msg ->
                val clean = msg.text.replace(Regex("""\s+"""), " ").trim().take(72)
                "${if (msg.role == "user") "U" else "A"}: $clean"
            }
            if (digest.isNotBlank()) {
                liveRollingSummary = if (liveRollingSummary.isBlank()) {
                    digest.take(400)
                } else {
                    "$liveRollingSummary; $digest".takeLast(400)
                }
            }
            val compacted = committedShadowHistory.takeLast(4)
            committedShadowHistory.clear()
            committedShadowHistory.addAll(compacted)
        }
        val systemWithSummary = if (liveRollingSummary.isNotBlank()) {
            "$effectiveSystemInstruction\n\nEarlier Live Session Summary: $liveRollingSummary"
        } else {
            effectiveSystemInstruction
        }
        if (compactHistory || pendingDirectiveRefresh) {
            pendingDirectiveRefresh = false
            LLMEngineRuntime.stopAndRebuildLiveConversation(
                systemInstruction = systemWithSummary,
                committedHistory = committedShadowHistory.toList(),
                disableThinking = true,
                enableTools = activeToolsEnabled,
                useAssistantToolCatalog = activeUseAssistantCatalog
            )
        }

        if (turnEpoch != activeTurnEpoch.get() || coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return

        activeTurnId = ""
        currentTurnUserText = ""
        currentTurnFullSanitized = ""
        currentTurnSources = ""
        LiveAudioNativeBridge.nativeResetChunker()
        synchronized(deltaLock) {
            pendingDeltaBuf.setLength(0)
        }

        val turnId = forcedTurnId ?: UUID.randomUUID().toString()
        activeTurnId = turnId
        currentTurnUserText = userText
        eventSink?.onTranscriptDelta(turnId, "user", "", userText, true)

        val listener = object : LLMEngineRuntime.LiveGenerationListener {
            override fun onSources(sourcesJson: String) {
                if (turnEpoch == activeTurnEpoch.get() &&
                    coordinatorMode.get() == MODE_ACTIVE_CONVERSATION
                ) {
                    currentTurnSources = sourcesJson
                }
            }

            override fun onChunk(chunk: String) {
                if (turnEpoch != activeTurnEpoch.get() ||
                    coordinatorMode.get() != MODE_ACTIVE_CONVERSATION
                ) return
                val parsed = LiveAudioNativeBridge.nativePushChunkerToken(chunk, false)
                handleChunkerResult(turnId, turnEpoch, parsed, isFinal = false)
            }

            override fun onComplete(fullText: String) {
                if (turnEpoch != activeTurnEpoch.get() ||
                    coordinatorMode.get() != MODE_ACTIVE_CONVERSATION
                ) return
                val parsed = LiveAudioNativeBridge.nativePushChunkerToken("", true)
                handleChunkerResult(turnId, turnEpoch, parsed, isFinal = true)
                if (currentTurnFullSanitized.isBlank()) {
                    activeTurnId = ""
                    currentTurnUserText = ""
                    currentTurnFullSanitized = ""
                    currentTurnSources = ""
                    LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                    activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                    resetAutoSleepTimerIfNeeded()
                    return
                }
                ttsChannel?.trySend(
                    QueuedClause(
                        turnEpoch = turnEpoch,
                        clauseId = -1,
                        charStartOffset = 0,
                        charEndOffset = currentTurnFullSanitized.length,
                        text = "",
                        isSentinelDone = true
                    )
                )
            }

            override fun onError(message: String) {
                if (turnEpoch != activeTurnEpoch.get() ||
                    coordinatorMode.get() != MODE_ACTIVE_CONVERSATION
                ) return
                activeTurnId = ""
                currentTurnUserText = ""
                currentTurnFullSanitized = ""
                currentTurnSources = ""
                eventSink?.onError("ERR_INFERENCE", message, true)
                LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                resetAutoSleepTimerIfNeeded()
            }

            override fun onCancelled(partialText: String) = Unit
        }

        val turnPromptText = if (activeSessionId.isNotBlank()) {
            runCatching {
                val rawRag = ChatMemoryDatabase.get(appContext).querySessionRagJson(
                    sessionId = activeSessionId,
                    query = userText,
                    maxChars = 1600,
                    docIdsJson = "",
                )
                val ctxText = org.json.JSONObject(rawRag).optString("contextText", "").trim()
                if (ctxText.isNotBlank()) {
                    "[Session Documents Context]\n$ctxText\n\nUser Question: $userText"
                } else {
                    userText
                }
            }.getOrDefault(userText)
        } else {
            userText
        }
        activeLlmJob = LLMEngineRuntime.sendLiveTextAsync(turnPromptText, listener)
    }

    private fun flushHeldClauseZeroIfMatching(turnEpoch: Int) {
        val held = heldClauseZero ?: return
        if (held.turnEpoch == turnEpoch) {
            heldClauseZero = null
            heldClauseZeroJob?.cancel()
            heldClauseZeroJob = null
            ttsChannel?.trySend(held)
        }
    }

    private fun handleChunkerResult(
        turnId: String,
        turnEpoch: Int,
        parsed: Array<String>,
        isFinal: Boolean
    ) {
        if (parsed.size < 3 || turnEpoch != activeTurnEpoch.get()) return
        val delta = parsed[0]
        val fullSanitized = parsed[1]
        val clauseCount = parsed[2].toIntOrNull() ?: 0

        currentTurnFullSanitized = fullSanitized
        enqueueTranscriptDelta(turnId, "assistant", delta, fullSanitized, isFinal)

        val memInfo = ActivityManager.MemoryInfo()
        runCatching { (appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager)?.getMemoryInfo(memInfo) }
        val isLowRamTier = memInfo.totalMem in 1L..4_500_000_000L
        val holdWindowMs = if (isLowRamTier) minOf(holdFirstChunkMs, 800L) else holdFirstChunkMs

        var idx = 3
        for (i in 0 until clauseCount) {
            if (idx + 3 >= parsed.size) break
            val clauseId = parsed[idx++].toIntOrNull() ?: i
            val charStart = parsed[idx++].toIntOrNull() ?: 0
            val charEnd = parsed[idx++].toIntOrNull() ?: fullSanitized.length
            val text = parsed[idx++]
            if (text.isBlank()) continue
            val clause = QueuedClause(turnEpoch, clauseId, charStart, charEnd, text, isSentinelDone = false)
            if (clauseId == 0 && !isFinal && holdWindowMs >= 400L && text.trim().split(Regex("\\s+")).size <= 5) {
                heldClauseZero = clause
                heldClauseZeroJob?.cancel()
                heldClauseZeroJob = coordinatorScope.launch {
                    delay(holdWindowMs)
                    flushHeldClauseZeroIfMatching(turnEpoch)
                }
            } else {
                val pendingZero = heldClauseZero
                if (pendingZero != null && pendingZero.turnEpoch == turnEpoch) {
                    heldClauseZero = null
                    heldClauseZeroJob?.cancel()
                    heldClauseZeroJob = null
                    val merged = pendingZero.copy(
                        charEndOffset = clause.charEndOffset,
                        text = "${pendingZero.text.trim()} ${clause.text.trim()}".trim(),
                    )
                    ttsChannel?.trySend(merged)
                } else {
                    ttsChannel?.trySend(clause)
                }
            }
        }
        if (isFinal) {
            flushHeldClauseZeroIfMatching(turnEpoch)
        }
    }

    private fun startTtsWorkerLoop() {
        ttsWorkerJob?.cancel()
        ttsChannel?.close()

        val ch = Channel<QueuedClause>(Channel.UNLIMITED)
        ttsChannel = ch

        ttsWorkerJob = coordinatorScope.launch {
            for (clause in ch) {
                if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) break
                if (clause.turnEpoch != activeTurnEpoch.get()) continue

                if (clause.isSentinelDone) {
                    LiveAudioNativeBridge.nativeMarkTtsFinished(clause.turnEpoch)
                    continue
                }

                try {
                    synthesizeClauseWithFallback(clause)
                } catch (t: Throwable) {
                    if (t is CancellationException) throw t
                    Log.e(TAG, "TTS worker synthesis error: ${t.message}", t)
                }
            }
        }
    }

    private suspend fun commitInterruptedTurnAndRecover(
        turnId: String,
        userText: String,
        fullSanitized: String,
        committedCharOffset: Int,
        sources: String = ""
    ) {
        if (turnId.isNotEmpty() && committedTurnIds.add(turnId)) {
            val spokenPrefix = buildInterruptedPrefix(fullSanitized, committedCharOffset)
            if (userText.isNotBlank() && spokenPrefix.isNotBlank()) {
                committedShadowHistory.add(LLMEngineRuntime.LiveTurnMessage("user", userText))
                committedShadowHistory.add(LLMEngineRuntime.LiveTurnMessage("assistant", spokenPrefix))
            }
            recordCommittedTurn(
                turnId = turnId,
                userText = userText,
                assistantText = spokenPrefix,
                sourcesJson = if (spokenPrefix.isNotBlank()) sources else "",
                wasInterrupted = true
            )
        }

        LLMEngineRuntime.stopAndRebuildLiveConversation(
            systemInstruction = effectiveSystemInstruction,
            committedHistory = committedShadowHistory.toList(),
            disableThinking = true,
            enableTools = activeToolsEnabled,
            useAssistantToolCatalog = activeUseAssistantCatalog
        )
    }

    private fun recordCommittedTurn(
        turnId: String,
        userText: String,
        assistantText: String,
        sourcesJson: String,
        wasInterrupted: Boolean
    ) {
        val pendingTurn = LiveAssistantConfigStore.PendingBackgroundTurn(
            turnId = turnId,
            userText = userText,
            assistantText = assistantText,
            sourcesJson = sourcesJson,
            wasInterrupted = wasInterrupted,
            modelName = lastStandbyModelName,
            backend = LLMEngineRuntime.getActiveBackend(),
            timestampMs = System.currentTimeMillis()
        )
        activeSessionTranscript.add(pendingTurn)
        if (!activeSessionIsIncognito) {
            LiveAssistantConfigStore.appendPendingTurn(appContext, pendingTurn)
        }
        eventSink?.onTurnCommitted(
            turnId = turnId,
            userText = userText,
            assistantText = assistantText,
            sourcesJson = sourcesJson,
            wasInterrupted = wasInterrupted,
            inputMode = if (usingOfflineSttForSession) "offline_stt" else "device_stt"
        )
    }

    private fun buildInterruptedPrefix(fullText: String, charOffset: Int): String {
        val clean = fullText.trim()
        if (clean.isEmpty()) return ""
        if (charOffset <= 0) return ""
        if (charOffset >= clean.length) return clean

        var snap = charOffset.coerceIn(0, clean.length)
        if (snap < clean.length && !clean[snap].isWhitespace()) {
            val prevSpace = clean.lastIndexOf(' ', snap - 1)
            if (prevSpace > 0) snap = prevSpace
        }
        val prefix = clean.substring(0, snap).trim()
        return if (prefix.isEmpty()) "" else "$prefix... (interrupted)"
    }

    private fun performInterrupt(reason: String, terminateAfter: Boolean = false) {
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return
        activeUserUtteranceRef.set(null)
        val committedOffset = performInterruptLocked(reason)

        val prevGate = pendingRecoveryGate
        val gate = CompletableDeferred<Unit>()
        pendingRecoveryGate = gate

        val oldTurnId = activeTurnId
        val fullSnapshot = currentTurnFullSanitized
        val userSnapshot = currentTurnUserText
        val sourcesSnapshot = currentTurnSources
        activeTurnId = ""
        currentTurnUserText = ""
        currentTurnFullSanitized = ""
        flushTranscriptDeltaImmediate(oldTurnId, "assistant", fullSnapshot)

        coordinatorScope.launch {
            try {
                prevGate?.await()
                commitInterruptedTurnAndRecover(oldTurnId, userSnapshot, fullSnapshot, committedOffset, sourcesSnapshot)
                if (terminateAfter) {
                    sessionControlMutex.withLock {
                        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = cfg.enabled)
                    }
                } else if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) {
                    LiveAudioNativeBridge.nativeSetState(STATE_LISTENING)
                    activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                    resetAutoSleepTimerIfNeeded()
                }
            } finally {
                gate.complete(Unit)
            }
        }
        Log.d(TAG, "Session interrupted ($reason) at charOffset=$committedOffset")
    }

    private fun performInterruptLocked(reason: String): Int {
        cancelAutoSleepTimer()
        val committedOffset = LiveAudioNativeBridge.nativeInterruptPlayback()
        val newEpoch = LiveAudioNativeBridge.nativeGetTurnEpoch()
        activeTurnEpoch.set(newEpoch)

        stopAllTtsEngines()
        heldClauseZeroJob?.cancel()
        heldClauseZeroJob = null
        heldClauseZero = null
        if (usingOfflineSttForSession) offlineSttEngine.cancelCurrent() else deviceSttEngine.cancelCurrent()
        LLMEngineRuntime.cancelLiveGenerationNow()
        activeLlmJob = null
        LiveAudioNativeBridge.nativeSetState(STATE_INTERRUPTED)
        Log.d(TAG, "Playback interrupted ($reason) at offset=$committedOffset")
        return committedOffset
    }

    // -------------------------------------------------------------------------
    // Auto-Sleep Timer, Wake Feedback, Audio Recording Watch
    // -------------------------------------------------------------------------

    private fun resetAutoSleepTimerIfNeeded() {
        autoSleepJob?.cancel()
        if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return

        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
        val timeoutSec = cfg.standbyTimeoutSec
        val assistantAutoSleep = cfg.enabled && timeoutSec > 0 && (!startedFromUiChat || !uiModalVisible.get())
        // Also prevent active duplex Oboe + PARTIAL_WAKE_LOCK from staying active indefinitely if UI chat Live Talk is left idle
        val delaySec = when {
            assistantAutoSleep -> timeoutSec
            !uiModalVisible.get() -> 60
            else -> 300
        }

        autoSleepJob = coordinatorScope.launch {
            delay(delaySec.toLong() * 1000L)
            if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION &&
                currentStateRef.get() == "LISTENING" &&
                !vadSpeechActive.get()
            ) {
                sessionControlMutex.withLock {
                    if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION &&
                        currentStateRef.get() == "LISTENING" &&
                        !vadSpeechActive.get()
                    ) {
                        Log.i(TAG, "Live Talk idle for ${delaySec}s — sleeping audio engine cleanly")
                        val latestCfg = LiveAssistantConfigStore.loadConfig(appContext)
                        cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled = latestCfg.enabled)
                    }
                }
            }
        }
    }

    private fun cancelAutoSleepTimer() {
        autoSleepJob?.cancel()
        autoSleepJob = null
    }

    @Suppress("DEPRECATION")
    private fun playWakeFeedbackIfEnabled(cfg: LiveAssistantConfigStore.AssistantConfig) {
        if (!cfg.wakeChimeEnabled) return
        try {
            val tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 55)
            tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 130)
            mainHandler.postDelayed({ runCatching { tone.release() } }, 220L)
        } catch (_: Throwable) {}

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = appContext.getSystemService(VibratorManager::class.java)
                vm?.defaultVibrator?.vibrate(
                    VibrationEffect.createOneShot(40L, VibrationEffect.DEFAULT_AMPLITUDE)
                )
            } else {
                val v = appContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                v?.vibrate(VibrationEffect.createOneShot(40L, VibrationEffect.DEFAULT_AMPLITUDE))
            }
        } catch (_: Throwable) {}
    }

    private fun isPhoneCallOrOtherRecordingActive(): Boolean {
        if (::dictationController.isInitialized && dictationController.isActive()) {
            return true
        }
        val mode = audioManager.mode
        return mode == AudioManager.MODE_IN_CALL ||
            mode == AudioManager.MODE_RINGTONE ||
            mode == AudioManager.MODE_IN_COMMUNICATION
    }

    private fun registerRecordingWatcherLocked() {
        if (recordingCallback != null) return
        val cb = object : AudioManager.AudioRecordingCallback() {
            override fun onRecordingConfigChanged(configs: MutableList<android.media.AudioRecordingConfiguration>?) {
                if (coordinatorMode.get() != MODE_WAKE_LISTENING) return
                if (isPhoneCallOrOtherRecordingActive()) {
                    pauseStandbyUntilMicFree()
                }
            }
        }
        recordingCallback = cb
        audioManager.registerAudioRecordingCallback(cb, mainHandler)
    }

    private fun unregisterRecordingWatcherLocked() {
        recordingCallback?.let {
            runCatching { audioManager.unregisterAudioRecordingCallback(it) }
            recordingCallback = null
        }
    }

    private fun pauseStandbyUntilMicFree() {
        coordinatorScope.launch {
            sessionControlMutex.withLock {
                pauseStandbyUntilMicFreeLocked()
            }
        }
    }

    private fun pauseStandbyUntilMicFreeLocked() {
        if (standbyPausedForCall.getAndSet(true)) return
        attachPartialWakeListenerLocked(enabled = false)
        deviceSttEngine.cancelCurrent()
        nativeAudioEngineStarted = false
        currentStateRef.set("IDLE")
        if (LiveAudioNativeBridge.isNativeLibraryLoaded()) {
            LiveAudioNativeBridge.nativeStopAudio()
            LiveAudioNativeBridge.nativeDestroyBridge()
        }
        releaseAudioEffects()
        updateServiceNotification()
        emitAssistantStateChanged()

        standbyRecoveryJob?.cancel()
        standbyRecoveryJob = coordinatorScope.launch {
            while (coordinatorMode.get() == MODE_WAKE_LISTENING && standbyPausedForCall.get()) {
                delay(2000L)
                if (!isPhoneCallOrOtherRecordingActive()) {
                    sessionControlMutex.withLock {
                        if (coordinatorMode.get() == MODE_WAKE_LISTENING && standbyPausedForCall.get()) {
                            LiveAudioNativeBridge.nativeInitBridge()
                            if (LiveAudioNativeBridge.nativeStartAudio(true, 0.5f)) {
                                nativeAudioEngineStarted = true
                                standbyPausedForCall.set(false)
                                currentStateRef.set("LISTENING")
                                attachPartialWakeListenerLocked(enabled = true)
                                activeTurnEpoch.set(LiveAudioNativeBridge.nativeGetTurnEpoch())
                                updateServiceNotification()
                                emitAssistantStateChanged()
                            } else {
                                nativeAudioEngineStarted = false
                                LiveAudioNativeBridge.nativeDestroyBridge()
                            }
                        }
                    }
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Cleanup & Standby Transitions
    // -------------------------------------------------------------------------

    private fun releaseIdleNeuralTtsLocked() {
        if (coordinatorMode.get() == MODE_ACTIVE_CONVERSATION) return
        phononTtsEngine.releaseMemoryIfIdle()
        androidTtsEngine.clearTempCache()
        mmsHindiTtsEngine.shutdown()
        indicTinyHindiTtsEngine.shutdown()
        sherpaTtsEngine.shutdown()
        activeTtsEngine = androidTtsEngine
        com.ashish.technologies.aotg.MemoryModule.purgeAllocatorSafely()
    }

    private fun scheduleIdleTtsRelease() {
        ttsIdleReleaseJob?.cancel()
        ttsIdleReleaseJob = coordinatorScope.launch {
            delay(60_000L)
            sessionControlMutex.withLock {
                val m = coordinatorMode.get()
                if (m == MODE_STOPPED || m == MODE_WAKE_LISTENING) {
                    releaseIdleNeuralTtsLocked()
                }
            }
        }
    }

    private suspend fun cleanupToStoppedOrStandbyLocked(returnToStandbyIfEnabled: Boolean) {
        cancelAutoSleepTimer()
        ttsIdleReleaseJob?.cancel()
        val prevMode = coordinatorMode.get()
        activeTurnEpoch.incrementAndGet()
        activeUserUtteranceRef.set(null)
        activeTurnId = ""
        currentTurnUserText = ""
        currentTurnFullSanitized = ""
        currentTurnSources = ""
        stopAllTtsEngines()
        heldClauseZeroJob?.cancel()
        heldClauseZeroJob = null
        heldClauseZero = null
        deviceSttEngine.cancelCurrent()
        offlineSttEngine.release()
        usingOfflineSttForSession = false
        activeSessionId = ""
        activeSessionIsIncognito = false
        silentMicAccumMs.set(0)
        LLMEngineRuntime.cancelLiveGenerationNow()
        activeLlmJob = null
        pendingRecoveryGate?.complete(Unit)
        pendingRecoveryGate = null
        committedTurnIds.clear()

        ttsWorkerJob?.cancel()
        ttsChannel?.close()
        ttsWorkerJob = null
        ttsChannel = null

        synchronized(deltaLock) {
            pendingDeltaRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingDeltaRunnable = null
            pendingDeltaBuf.setLength(0)
        }

        nativeAudioEngineStarted = false
        if (LiveAudioNativeBridge.isNativeLibraryLoaded()) {
            runCatching {
                LiveAudioNativeBridge.nativeStopAudio()
                LiveAudioNativeBridge.nativeDestroyBridge()
            }
        }
        teardownAudioSession()
        releaseWakeLock()

        val cfg = LiveAssistantConfigStore.loadConfig(appContext)
        val noUiAttached = eventSink == null
        val shouldUnloadAssistantModel = !cfg.keepModelWarm && (!startedFromUiChat || noUiAttached)
        try {
            LLMEngineRuntime.endLiveTalkSession(
                unloadIfLoadedByAssistant = shouldUnloadAssistantModel,
                forceUnload = !cfg.keepModelWarm && noUiAttached
            )
        } catch (t: Throwable) {
            if (t !is CancellationException) {
                Log.w(TAG, "endLiveTalkSession failed: ${t.message}")
            }
        }

        val prevState = currentStateRef.getAndSet("IDLE")
        if (prevMode == MODE_ACTIVE_CONVERSATION && prevState != "IDLE") {
            eventSink?.onStateChange("IDLE", prevState)
        }

        if (returnToStandbyIfEnabled && cfg.enabled &&
            hasRecordAudioPermission() && deviceSttEngine.hasLocalStreaming()
        ) {
            startSessionCancelRequested = false
            coordinatorMode.set(MODE_STOPPED) // Allow enterStandbyLocked to start cleanly
            if (enterStandbyLocked(cfg)) {
                scheduleIdleTtsRelease()
                return
            }
        }

        startSessionCancelRequested = false
        attachPartialWakeListenerLocked(enabled = false)
        unregisterRecordingWatcherLocked()
        standbyRecoveryJob?.cancel()
        standbyRecoveryJob = null
        standbyPausedForCall.set(false)
        coordinatorMode.set(MODE_STOPPED)
        emitAssistantStateChanged()
        LiveTalkForegroundService.stop(appContext)
        scheduleIdleTtsRelease()
    }

    // -------------------------------------------------------------------------
    // Audio Session, Focus, BT/Wired Routing & Cleanup
    // -------------------------------------------------------------------------

    @Suppress("DEPRECATION")
    private fun configureAudioSession(routePref: String) {
        activeRoutePref = routePref
        if (!audioSessionConfigured) {
            savedAudioMode = audioManager.mode
            savedSpeakerphoneOn = audioManager.isSpeakerphoneOn
            audioSessionConfigured = true
        }

        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION

        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()

        if (audioFocusRequest == null) {
            val focusReq = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener(focusChangeListener)
                .build()
            audioFocusRequest = focusReq
            audioManager.requestAudioFocus(focusReq)
        }

        applyOutputRouteInternal(routePref)
        sessionConfiguredAtMs = SystemClock.elapsedRealtime()

        if (deviceCallback == null) {
            val devCb = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
                    if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return
                    if (SystemClock.elapsedRealtime() - sessionConfiguredAtMs < 450L) return
                    val nextRoute = applyOutputRouteInternal(activeRoutePref)
                    LiveAudioNativeBridge.nativeNotifyRouteChanged()
                    eventSink?.onRouteOrFocusChange(nextRoute, "route_added", aecActive)
                }

                override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
                    if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return
                    val nextRoute = applyOutputRouteInternal(activeRoutePref)
                    LiveAudioNativeBridge.nativeNotifyRouteChanged()
                    eventSink?.onRouteOrFocusChange(nextRoute, "route_removed", aecActive)
                }
            }
            deviceCallback = devCb
            audioManager.registerAudioDeviceCallback(devCb, mainHandler)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commDeviceListener == null) {
            registerCommDeviceListenerApi31()
        }

        if (!noisyReceiverRegistered) {
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                appContext.registerReceiver(noisyReceiver, filter)
            }
            noisyReceiverRegistered = true
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun registerCommDeviceListenerApi31() {
        val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
            if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION) return@OnCommunicationDeviceChangedListener
            activeOutputRoute = mapDeviceTypeToRoute(device?.type)
            eventSink?.onRouteOrFocusChange(activeOutputRoute, "route_changed", aecActive)
        }
        commDeviceListener = listener
        audioManager.addOnCommunicationDeviceChangedListener(appContext.mainExecutor, listener)
    }

    @Suppress("DEPRECATION")
    private fun applyOutputRouteInternal(routePref: String): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return applyOutputRouteApi31(routePref)
        }
        val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val hasBt = outputs.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
        val hasWired = outputs.any {
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                it.type == AudioDeviceInfo.TYPE_USB_HEADSET
        }

        when (routePref) {
            "bluetooth" -> if (hasBt) {
                audioManager.startBluetoothSco()
                audioManager.isBluetoothScoOn = true
                audioManager.isSpeakerphoneOn = false
                activeOutputRoute = "bluetooth"
                return activeOutputRoute
            }
            "earpiece" -> {
                audioManager.stopBluetoothSco()
                audioManager.isBluetoothScoOn = false
                audioManager.isSpeakerphoneOn = false
                activeOutputRoute = "earpiece"
                return activeOutputRoute
            }
            "speaker" -> {
                audioManager.stopBluetoothSco()
                audioManager.isBluetoothScoOn = false
                audioManager.isSpeakerphoneOn = true
                activeOutputRoute = "speaker"
                return activeOutputRoute
            }
            else -> {
                if (hasBt) {
                    audioManager.startBluetoothSco()
                    audioManager.isBluetoothScoOn = true
                    audioManager.isSpeakerphoneOn = false
                    activeOutputRoute = "bluetooth"
                    return activeOutputRoute
                }
                if (hasWired) {
                    audioManager.stopBluetoothSco()
                    audioManager.isBluetoothScoOn = false
                    audioManager.isSpeakerphoneOn = false
                    activeOutputRoute = "wired"
                    return activeOutputRoute
                }
                audioManager.isSpeakerphoneOn = true
                activeOutputRoute = "speaker"
                return activeOutputRoute
            }
        }
        audioManager.stopBluetoothSco()
        audioManager.isBluetoothScoOn = false
        audioManager.isSpeakerphoneOn = true
        activeOutputRoute = "speaker"
        return activeOutputRoute
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun applyOutputRouteApi31(routePref: String): String {
        val devices = audioManager.availableCommunicationDevices
        val btDev = devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
        }
        val wiredDev = devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                it.type == AudioDeviceInfo.TYPE_USB_HEADSET
        }
        val earpieceDev = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
        val speakerDev = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }

        val target = when (routePref) {
            "bluetooth" -> btDev ?: wiredDev ?: speakerDev
            "earpiece" -> earpieceDev ?: speakerDev
            "speaker" -> speakerDev ?: wiredDev
            else -> btDev ?: wiredDev ?: speakerDev ?: earpieceDev
        }

        if (target != null) {
            try {
                audioManager.setCommunicationDevice(target)
                activeOutputRoute = mapDeviceTypeToRoute(target.type)
                return activeOutputRoute
            } catch (t: Throwable) {
                Log.w(TAG, "setCommunicationDevice failed: ${t.message}")
            }
        }
        activeOutputRoute = "speaker"
        return activeOutputRoute
    }

    private fun mapDeviceTypeToRoute(type: Int?): String = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_BLE_HEADSET -> "bluetooth"
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_USB_HEADSET -> "wired"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        else -> "speaker"
    }

    private fun getAvailableRoutesList(): List<String> {
        val routes = linkedSetOf("speaker")
        val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        if (outputs.any { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }) routes.add("earpiece")
        if (outputs.any {
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                        it.type == AudioDeviceInfo.TYPE_BLE_HEADSET)
            }
        ) {
            routes.add("bluetooth")
        }
        if (outputs.any {
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                    it.type == AudioDeviceInfo.TYPE_USB_HEADSET
            }
        ) {
            routes.add("wired")
        }
        return routes.toList()
    }

    @Suppress("DEPRECATION")
    private fun teardownAudioSession() {
        releaseAudioEffects()

        deviceCallback?.let {
            runCatching { audioManager.unregisterAudioDeviceCallback(it) }
            deviceCallback = null
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (commDeviceListener as? AudioManager.OnCommunicationDeviceChangedListener)?.let { l ->
                runCatching { audioManager.removeOnCommunicationDeviceChangedListener(l) }
            }
            commDeviceListener = null
            runCatching { audioManager.clearCommunicationDevice() }
        } else {
            runCatching {
                audioManager.stopBluetoothSco()
                audioManager.isBluetoothScoOn = false
            }
        }

        if (noisyReceiverRegistered) {
            runCatching { appContext.unregisterReceiver(noisyReceiver) }
            noisyReceiverRegistered = false
        }

        audioFocusRequest?.let { req ->
            runCatching { audioManager.abandonAudioFocusRequest(req) }
            audioFocusRequest = null
        }

        if (audioSessionConfigured) {
            runCatching {
                audioManager.isSpeakerphoneOn = savedSpeakerphoneOn
                audioManager.mode = savedAudioMode
            }
            audioSessionConfigured = false
        }
    }

    private fun releaseAudioEffects() {
        aecActive = false
        runCatching { aecEffect?.release() }
        aecEffect = null
        runCatching { nsEffect?.release() }
        nsEffect = null
    }

    private fun acquireWakeLockIfNeeded() {
        if (wakeLock?.isHeld == true) return
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AOTG:LiveTalkWake").apply {
            setReferenceCounted(false)
            acquire(15 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let {
            runCatching { if (it.isHeld) it.release() }
        }
        wakeLock = null
    }

    // -------------------------------------------------------------------------
    // Transcript Coalescing & TTS Synthesis Helpers
    // -------------------------------------------------------------------------

    private fun enqueueTranscriptDelta(
        turnId: String,
        role: String,
        delta: String,
        fullText: String,
        isFinal: Boolean
    ) {
        synchronized(deltaLock) {
            if (delta.isNotEmpty()) {
                pendingDeltaBuf.append(delta)
            }
            if (isFinal) {
                pendingDeltaRunnable?.let { mainHandler.removeCallbacks(it) }
                pendingDeltaRunnable = null
                val flushStr = pendingDeltaBuf.toString()
                pendingDeltaBuf.setLength(0)
                lastTranscriptEmitMs = System.currentTimeMillis()
                eventSink?.onTranscriptDelta(turnId, role, flushStr, fullText, true)
                return
            }

            val now = System.currentTimeMillis()
            val elapsed = now - lastTranscriptEmitMs
            if (elapsed >= 60L && pendingDeltaBuf.isNotEmpty()) {
                pendingDeltaRunnable?.let { mainHandler.removeCallbacks(it) }
                pendingDeltaRunnable = null
                val flushStr = pendingDeltaBuf.toString()
                pendingDeltaBuf.setLength(0)
                lastTranscriptEmitMs = now
                eventSink?.onTranscriptDelta(turnId, role, flushStr, fullText, false)
            } else if (pendingDeltaRunnable == null && pendingDeltaBuf.isNotEmpty()) {
                val r = Runnable {
                    synchronized(deltaLock) {
                        pendingDeltaRunnable = null
                        if (pendingDeltaBuf.isNotEmpty() && turnId == activeTurnId) {
                            val flushStr = pendingDeltaBuf.toString()
                            pendingDeltaBuf.setLength(0)
                            lastTranscriptEmitMs = System.currentTimeMillis()
                            eventSink?.onTranscriptDelta(turnId, role, flushStr, currentTurnFullSanitized, false)
                        }
                    }
                }
                pendingDeltaRunnable = r
                mainHandler.postDelayed(r, maxOf(10L, 60L - elapsed))
            }
        }
    }

    private fun flushTranscriptDeltaImmediate(turnId: String, role: String, fullText: String) {
        if (turnId.isEmpty()) return
        synchronized(deltaLock) {
            pendingDeltaRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingDeltaRunnable = null
            val flushStr = pendingDeltaBuf.toString()
            pendingDeltaBuf.setLength(0)
            lastTranscriptEmitMs = System.currentTimeMillis()
            if (flushStr.isNotEmpty() || fullText.isNotEmpty()) {
                eventSink?.onTranscriptDelta(turnId, role, flushStr, fullText, true)
            }
        }
    }

    private suspend fun tryPrepareEngine(engineId: String, voiceOverride: String? = null): StreamingTtsEngine? {
        if (memoryPressureDegraded && engineId != ENGINE_ANDROID_TTS) return null
        return when (engineId) {
            ENGINE_ANDROID_TTS -> if (androidTtsEngine.initialize()) androidTtsEngine else null
            PhononStreamingTtsEngine.ENGINE_NAME -> {
                if (!phononModelManager.isCoreInstalled()) return null
                val voice = PhononModelManager.sanitizeVoiceId(voiceOverride ?: selectedVoiceId)
                phononTtsEngine.setPreferredVoiceId(voice)
                if (phononTtsEngine.initialize()) {
                    selectedVoiceId = phononTtsEngine.getSelectedVoiceId()
                    phononTtsEngine
                } else null
            }
            SpeechModelManager.MMS_TTS_HIN_ID -> {
                if (!speechModelManager.isModelInstalled(engineId)) return null
                if (mmsHindiTtsEngine.initialize()) mmsHindiTtsEngine else null
            }
            SpeechModelManager.INDIC_TINY_HI_ID -> {
                if (!speechModelManager.isModelInstalled(engineId)) return null
                val voice = speechModelManager.resolveVoiceId(
                    engineId,
                    voiceOverride ?: selectedVoicesByModel[engineId] ?: selectedVoiceId,
                )
                indicTinyHindiTtsEngine.setPreferredVoice(voice)
                if (indicTinyHindiTtsEngine.initialize()) indicTinyHindiTtsEngine else null
            }
            SpeechModelManager.PIPER_HI_ID,
            SpeechModelManager.KOKORO_MULTI_ID,
            SpeechModelManager.PIPER_EN_ID,
            SpeechModelManager.KITTEN_EN_ID,
            SpeechModelManager.POCKET_TTS_ID -> {
                val voice = voiceOverride ?: selectedVoicesByModel[engineId] ?: selectedVoiceId
                if (!speechModelManager.isModelInstalled(engineId, voice)) return null
                if (sherpaTtsEngine.initializeFor(engineId, voice)) {
                    selectedVoicesByModel[engineId] = sherpaTtsEngine.getConfiguredVoiceId()
                    sherpaTtsEngine
                } else null
            }
            else -> null
        }
    }

    private suspend fun prepareFirstAvailableNeuralEngine(priorityOrder: List<String>): StreamingTtsEngine? {
        for (candidateId in priorityOrder) {
            val prepared = tryPrepareEngine(candidateId)
            if (prepared != null) return prepared
        }
        return null
    }

    private suspend fun prepareActiveTtsEngineForSession(): Boolean {
        if (ttsEnginePref == ENGINE_ANDROID_TTS || ttsEnginePref == androidTtsEngine.name) {
            val ok = androidTtsEngine.initialize()
            if (ok) activeTtsEngine = androidTtsEngine
            return ok
        }

        if (ttsEnginePref != "auto") {
            val chosen = tryPrepareEngine(ttsEnginePref)
            if (chosen != null) {
                activeTtsEngine = chosen
                return true
            }
            eventSink?.onError(
                "WARN_TTS_FALLBACK",
                "Selected speech model could not load; using device TTS fallback.",
                true,
            )
        } else {
            val order = if (activeLanguagePref == "hi") AUTO_HINDI_PRIORITY else AUTO_ENGLISH_PRIORITY
            val best = prepareFirstAvailableNeuralEngine(order)
            if (best != null) {
                activeTtsEngine = best
                return true
            }
        }

        val androidOk = androidTtsEngine.initialize()
        if (androidOk) {
            activeTtsEngine = androidTtsEngine
        }
        return androidOk
    }

    private fun stopAllTtsEngines() {
        phononTtsEngine.stopCurrent()
        mmsHindiTtsEngine.stopCurrent()
        indicTinyHindiTtsEngine.stopCurrent()
        sherpaTtsEngine.stopCurrent()
        androidTtsEngine.stopCurrent()
    }

    private suspend fun resolveEngineForClause(clauseText: String): StreamingTtsEngine {
        val current = activeTtsEngine ?: androidTtsEngine
        val isDevanagari = AndroidStreamingTtsEngine.containsDevanagari(clauseText)
        val activeName = current.name
        val activeSpec = speechModelManager.findSpec(activeName)
        val activeSupportsHindi = activeSpec?.supportsHindi == true
        val activeSupportsEnglish = activeName == PhononStreamingTtsEngine.ENGINE_NAME || activeSpec?.supportsEnglish == true

        if (ttsEnginePref == ENGINE_ANDROID_TTS || ttsEnginePref == androidTtsEngine.name) {
            if (androidTtsEngine.initialize()) return androidTtsEngine
            return current
        }

        if (isDevanagari || (activeLanguagePref == "hi" && ttsEnginePref == "auto")) {
            if (activeSupportsHindi) return current
            prepareFirstAvailableNeuralEngine(AUTO_HINDI_PRIORITY)?.let { return it }
            if (androidTtsEngine.initialize()) return androidTtsEngine
            return current
        }

        if (!isDevanagari && ttsEnginePref == "auto") {
            if (activeSupportsEnglish) return current
            prepareFirstAvailableNeuralEngine(AUTO_ENGLISH_PRIORITY)?.let { return it }
            if (androidTtsEngine.initialize()) return androidTtsEngine
            return current
        }

        if (!isDevanagari && !activeSupportsEnglish && hasAsciiLetters(clauseText)) {
            prepareFirstAvailableNeuralEngine(AUTO_ENGLISH_PRIORITY)?.let { return it }
            if (androidTtsEngine.initialize()) return androidTtsEngine
        }

        return current
    }

    private fun hasAsciiLetters(text: String): Boolean {
        for (ch in text) {
            if (ch in 'a'..'z' || ch in 'A'..'Z') return true
        }
        return false
    }

    private suspend fun synthesizeClauseWithFallback(clause: QueuedClause) {
        val engine = resolveEngineForClause(clause.text)
        val emittedAnyPcm = AtomicBoolean(false)
        val pcmSink: (ByteArray, Int, Int) -> Boolean = { pcmBytes, sr, channels ->
            emittedAnyPcm.set(true)
            if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION || clause.turnEpoch != activeTurnEpoch.get()) {
                false
            } else {
                LiveAudioNativeBridge.nativeEnqueuePcmChunk(
                    pcmBytes,
                    sr,
                    channels,
                    clause.turnEpoch,
                    clause.clauseId,
                    clause.charStartOffset,
                    clause.charEndOffset,
                )
            }
        }
        val wavSink: (ByteArray) -> Boolean = { wavBytes ->
            emittedAnyPcm.set(true)
            if (coordinatorMode.get() != MODE_ACTIVE_CONVERSATION || clause.turnEpoch != activeTurnEpoch.get()) {
                false
            } else {
                LiveAudioNativeBridge.nativeEnqueueWavClause(
                    wavBytes,
                    clause.turnEpoch,
                    clause.clauseId,
                    clause.charStartOffset,
                    clause.charEndOffset,
                )
            }
        }

        val ok = engine.synthesizeClauseBlocking(
            clauseText = clause.text,
            turnEpoch = clause.turnEpoch,
            clauseId = clause.clauseId,
            onPcmChunk = pcmSink,
            onFallbackWav = wavSink,
        )

        if (
            !ok &&
            engine !== androidTtsEngine &&
            coordinatorMode.get() == MODE_ACTIVE_CONVERSATION &&
            clause.turnEpoch == activeTurnEpoch.get()
        ) {
            Log.w(TAG, "${engine.name} clause synthesis failed mid-turn; falling back to device TTS.")
            val androidReady = androidTtsEngine.initialize()
            if (androidReady) {
                activeTtsEngine = androidTtsEngine
                eventSink?.onTtsConfigChanged()
                eventSink?.onError(
                    "WARN_TTS_FALLBACK",
                    "Switched to device TTS fallback for uninterrupted voice playback.",
                    true,
                )
                if (!emittedAnyPcm.get()) {
                    androidTtsEngine.synthesizeClauseBlocking(
                        clauseText = clause.text,
                        turnEpoch = clause.turnEpoch,
                        clauseId = clause.clauseId,
                        onPcmChunk = pcmSink,
                        onFallbackWav = wavSink,
                    )
                }
            }
        }
    }

    private fun resolveVoiceForPref(pref: String, rawVoice: String?): String {
        val speechSpec = speechModelManager.findSpec(pref)
        return if (speechSpec != null) {
            val resolved = speechModelManager.resolveVoiceId(speechSpec.id, rawVoice)
            selectedVoicesByModel[speechSpec.id] = resolved
            resolved
        } else {
            PhononModelManager.sanitizeVoiceId(rawVoice)
        }
    }

    private fun normalizeTtsPref(raw: String?): String {
        val clean = raw?.trim()?.lowercase().orEmpty()
        return when (clean) {
            PhononStreamingTtsEngine.ENGINE_NAME -> PhononStreamingTtsEngine.ENGINE_NAME
            ENGINE_ANDROID_TTS, "device", "system" -> ENGINE_ANDROID_TTS
            else -> speechModelManager.findSpec(clean)?.id ?: "auto"
        }
    }

    private fun normalizeLanguagePref(raw: String?): String {
        return when (raw?.trim()?.lowercase()) {
            "hi", "hi-in", "hindi" -> "hi"
            "en", "en-us", "en-in", "en-gb", "english" -> "en"
            else -> "auto"
        }
    }

    private fun stateIntToString(stateInt: Int): String = when (stateInt) {
        STATE_LISTENING -> "LISTENING"
        STATE_THINKING -> "THINKING"
        STATE_SPEAKING -> "SPEAKING"
        STATE_INTERRUPTED -> "INTERRUPTED"
        else -> "IDLE"
    }

    private fun transitionJsState(nextName: String) {
        val prev = currentStateRef.getAndSet(nextName)
        if (prev != nextName) {
            eventSink?.onStateChange(nextName, prev)
        }
    }

    private fun emitAssistantStateChanged() {
        eventSink?.onAssistantStateChanged(
            assistantMode = coordinatorMode.get(),
            standbyPaused = standbyPausedForCall.get(),
            trigger = launchTrigger
        )
    }

    private fun updateServiceNotification() {
        val m = coordinatorMode.get()
        if (m != MODE_STOPPED) {
            LiveTalkForegroundService.updateNotificationIfRunning(
                appContext,
                mode = m,
                engineState = currentStateRef.get(),
                muted = isMuted.get(),
                standbyPaused = standbyPausedForCall.get()
            )
        }
    }

    private fun emitPhononProgress(progress: PhononModelManager.DownloadProgress) {
        eventSink?.onTtsDownloadProgress(
            modelId = PhononStreamingTtsEngine.ENGINE_NAME,
            status = progress.status,
            percent = progress.percent,
            downloadedBytes = progress.downloadedBytes.toDouble(),
            totalBytes = progress.totalBytes.toDouble(),
            currentFile = progress.currentFile,
            error = progress.error
        )
    }

    private fun emitSpeechProgress(progress: SpeechModelManager.DownloadProgress) {
        eventSink?.onTtsDownloadProgress(
            modelId = progress.modelId,
            status = progress.state,
            percent = progress.percent,
            downloadedBytes = progress.downloadedBytes.toDouble(),
            totalBytes = progress.totalBytes.toDouble(),
            currentFile = null,
            error = progress.error
        )
    }
}
