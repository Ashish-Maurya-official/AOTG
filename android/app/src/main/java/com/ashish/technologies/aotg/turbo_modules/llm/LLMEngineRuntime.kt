package com.ashish.technologies.aotg.turbo_modules.llm

import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.util.Log
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.MemoryModule
import com.ashish.technologies.aotg.services.ModelDownloadService
import com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolBridge
import com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolsRuntime
import com.ashish.technologies.aotg.turbo_modules.agenttools.SilentWebRenderer
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAssistantConfigStore
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.ExperimentalApi
import com.google.ai.edge.litertlm.ExperimentalFlags
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.SpeculativeDecodingConfig
import com.google.ai.edge.litertlm.SpeculativeDecodingMode
import com.google.ai.edge.litertlm.ThinkingConfig
import com.google.ai.edge.litertlm.ToolCall
import com.google.ai.edge.litertlm.benchmark
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Process-lifetime singleton owning the LiteRT-LM [Engine], [Conversation],
 * serialized Engine Actor, and inference sessions so background Assistant Mode
 * survives React UI / Activity destruction.
 */
internal object LLMEngineRuntime {

    private const val TAG = "LLMEngineRuntime"
    const val MAX_NUM_TOKENS = 16384
    private const val STOP_TIMEOUT_MS = 8000L
    private const val DEFAULT_IDLE_UNLOAD_MS = 120_000L
    private const val BACKGROUND_GRACE_MS = 15_000L
    private const val SCREEN_OFF_GRACE_MS = 10_000L
    private const val MODERATE_THERMAL_IDLE_CAP_MS = 20_000L
    private const val SEVERE_THERMAL_CONTEXT_CAP = 2048

    internal data class LiveTurnMessage(
        val role: String,
        val text: String
    )

    internal interface LiveGenerationListener {
        fun onChunk(chunk: String)
        fun onComplete(fullText: String)
        fun onError(message: String)
        fun onCancelled(partialText: String)
        fun onSources(sourcesJson: String) = Unit
    }

    internal data class LivePrepareResult(
        val ready: Boolean,
        val hasAudioBackend: Boolean,
        val backend: String,
        val maxTokens: Int,
        val modelPath: String = "",
        val errorMessage: String? = null
    )

    internal data class GenerationMetrics(
        val ttftMs: Double,
        val decodeTokPerSec: Double,
        val prefillTokPerSec: Double,
        val prefillTokens: Int,
        val decodeTokens: Int,
        val wasInterrupted: Boolean
    )

    private data class LiveConversationSpec(
        val systemInstruction: String?,
        val initialMessages: List<LiveTurnMessage>,
        val disableThinking: Boolean,
        val temperature: Double = 0.7,
        val topK: Int? = null,
        val topP: Double? = null,
        val enableTools: Boolean = true,
        val useAssistantToolCatalog: Boolean = false
    )

    internal interface EventSink {
        fun emitToken(requestId: String, token: String, fullText: String)
        fun emitGenerationComplete(
            requestId: String,
            fullText: String,
            sourcesJson: String,
            metrics: GenerationMetrics? = null
        )
        fun emitGenerationError(requestId: String, error: String)
        fun emitGenerationStopped(
            requestId: String,
            reason: String,
            partialText: String,
            metrics: GenerationMetrics? = null
        )
        fun emitModelLoaded(
            modelPath: String,
            requestedBackend: String,
            actualBackend: String,
            wasFallback: Boolean,
            actualMaxTokens: Int = MAX_NUM_TOKENS,
            actualIsVision: Boolean = false,
            actualIsAudio: Boolean = false,
            visionDowngraded: Boolean = false,
            audioDowngraded: Boolean = false,
            contextDowngraded: Boolean = false,
            fallbackReason: String? = null,
            attemptCount: Int = 1,
        )
        fun emitModelUnloaded(modelPath: String, reason: String)
        fun emitThermalStateChanged(status: Int, label: String, headroom: Float)
    }

    private class GenerationSession(
        val isLiveTurn: Boolean = false,
        val requestId: String = UUID.randomUUID().toString()
    ) {
        val stop = AtomicBoolean(false)
        val pendingStart = AtomicBoolean(true)
        val text = StringBuilder()
        @Volatile var startedAtNs: Long = 0L
        @Volatile var firstTokenAtNs: Long = 0L
        @Volatile var emittedChars: Int = 0
        var job: Job? = null
    }

    private data class EngineInitOutcome(
        val engine: Engine,
        val backend: String,
        val isVision: Boolean,
        val isAudio: Boolean,
        val maxTokens: Int,
        val visionDowngraded: Boolean = false,
        val audioDowngraded: Boolean = false,
        val contextDowngraded: Boolean = false,
        val fallbackReason: String? = null,
        val attemptCount: Int = 1,
    )

    private data class AttemptSpec(
        val backend: String,
        val visionBackend: String?,
        val useVision: Boolean,
        val useAudio: Boolean,
        val audioBackend: String?,
        val maxTokens: Int,
        val useSpeculative: Boolean,
        val bypassCache: Boolean = false,
    )

    private data class AttemptFailure(
        val spec: AttemptSpec,
        val code: String,
        val message: String,
    )

    @Volatile private var appContext: Context? = null
    @Volatile private var eventSink: EventSink? = null

    private val actorExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "AOTG-EngineActor").apply { isDaemon = true }
    }
    private val actorDispatcher: CoroutineDispatcher = actorExecutor.asCoroutineDispatcher()
    private val coroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val lifecycleMutex = Mutex()
    private val isInitializing = AtomicBoolean(false)

    @Volatile private var engine: Engine? = null
    @Volatile private var conversation: Conversation? = null
    @Volatile private var currentSession: GenerationSession? = null

    @Volatile private var conversationNeedsReset: Boolean = false
    private var conversationCatalog: AgentToolBridge.Catalog? = null
    @Volatile private var activeLiveConversationSpec: LiveConversationSpec? = null
    @Volatile private var isLiveSpecActive: Boolean = false
    private val conversationGenerationEpoch = AtomicLong(1L)
    @Volatile private var lastKnownTokenCount: Int = 0
    @Volatile private var activeModelMetadata: ModelTemplateProbe.InspectedModelMetadata? = null
    @Volatile private var detectedToolDialect: ToolDialect.Syntax = ToolDialect.Syntax.NATIVE_OPENAPI

    @Volatile private var isLoaded: Boolean = false
    @Volatile private var currentModelPath: String? = null
    @Volatile private var activeModelCacheKey: String? = null
    private var currentBackend: String = "AUTO"
    private var currentBackendChain: List<String> = listOf("GPU", "CPU")
    @Volatile private var activeBackend: String = "CPU"
    @Volatile private var activeMaxTokens: Int = MAX_NUM_TOKENS
    @Volatile private var activeIsVision: Boolean = false
    @Volatile private var activeIsAudio: Boolean = false
    @Volatile private var requestedIsVision: Boolean = false
    @Volatile private var requestedIsAudio: Boolean = false
    @Volatile private var audioFallbackExhausted: Boolean = false
    @Volatile private var engineLoadedByAssistant: Boolean = false
    @Volatile private var prewarmJob: Job? = null

    @Volatile private var idleUnloadTimeoutMs: Long = DEFAULT_IDLE_UNLOAD_MS
    @Volatile private var unloadOnBackground: Boolean = true
    @Volatile private var thermalAutoCooldown: Boolean = true
    @Volatile private var pendingThermalUnload: Boolean = false
    @Volatile private var idleUnloadJob: Job? = null
    @Volatile private var backgroundUnloadJob: Job? = null
    @Volatile private var isAppForeground: Boolean = false
    @Volatile private var isScreenOff: Boolean = false
    @Volatile private var lastHeadroom: Float = Float.NaN
    private val currentThermalStatus = AtomicInteger(0)
    private val monitorsRegistered = AtomicBoolean(false)
    private var thermalListener: Any? = null

    fun init(context: Context) {
        val appCtx = context.applicationContext
        appContext = appCtx
        AppCacheManager.configureWorkloadHooks(
            isBusy = { isBusyForMaintenance() },
            activeSpeechDownloads = { LiveTalkCoordinator.getActiveSpeechDownloadIds() },
            isPhononDownloading = { LiveTalkCoordinator.isPhononDownloading() }
        )
        registerLifecycleMonitors(appCtx)
    }

    internal fun shouldReleaseOnTrimMemory(level: Int): Boolean =
        (level in ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW until ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) ||
            level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND

    internal fun thermalStatusLabel(status: Int): String = when {
        status >= 4 -> "Critical"
        status == 3 -> "Hot"
        status == 2 -> "Moderate"
        status == 1 -> "Warm"
        else -> "Cool"
    }

    internal fun computeEffectiveIdleDelayMs(
        configuredIdleMs: Long,
        thermalStatus: Int,
        thermalGuardEnabled: Boolean
    ): Long {
        if (thermalGuardEnabled && thermalStatus >= 2) {
            return if (configuredIdleMs > 0L) minOf(configuredIdleMs, MODERATE_THERMAL_IDLE_CAP_MS) else MODERATE_THERMAL_IDLE_CAP_MS
        }
        return configuredIdleMs
    }

    private fun registerLifecycleMonitors(appCtx: Context) {
        if (!monitorsRegistered.compareAndSet(false, true)) return

        runCatching {
            appCtx.registerComponentCallbacks(object : ComponentCallbacks2 {
                @Suppress("DEPRECATION")
                override fun onTrimMemory(level: Int) {
                    this@LLMEngineRuntime.onSystemTrimMemory(level)
                }

                override fun onConfigurationChanged(newConfig: Configuration) = Unit

                @Suppress("DEPRECATION")
                override fun onLowMemory() {
                    this@LLMEngineRuntime.onSystemTrimMemory(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
                }
            })
        }

        runCatching {
            val screenReceiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    when (intent?.action) {
                        Intent.ACTION_SCREEN_OFF -> {
                            isScreenOff = true
                            onScreenOff()
                        }
                        Intent.ACTION_SCREEN_ON -> {
                            isScreenOff = false
                            if (isAppForeground) {
                                cancelBackgroundUnload()
                            }
                        }
                    }
                }
            }
            val filter = IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
                addAction(Intent.ACTION_SCREEN_ON)
            }
            ContextCompat.registerReceiver(appCtx, screenReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                val pm = appCtx.getSystemService(PowerManager::class.java) ?: return@runCatching
                handleThermalStatusUpdate(pm.currentThermalStatus, pm)
                val listener = PowerManager.OnThermalStatusChangedListener { status ->
                    handleThermalStatusUpdate(status, pm)
                }
                thermalListener = listener
                pm.addThermalStatusListener(listener)
            }
        }
    }

    private fun readThermalHeadroom(pm: PowerManager?): Float {
        if (pm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return Float.NaN
        return runCatching { pm.getThermalHeadroom(10) }.getOrDefault(Float.NaN)
    }

    private fun handleThermalStatusUpdate(status: Int, pm: PowerManager? = null) {
        currentThermalStatus.set(status)
        val effectivePm = pm ?: appContext?.getSystemService(PowerManager::class.java)
        val headroom = readThermalHeadroom(effectivePm)
        lastHeadroom = headroom
        val label = thermalStatusLabel(status)
        eventSink?.emitThermalStateChanged(status, label, headroom)

        if (!thermalAutoCooldown) return

        val severeThreshold = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) PowerManager.THERMAL_STATUS_SEVERE else 3
        val moderateThreshold = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) PowerManager.THERMAL_STATUS_MODERATE else 2
        val criticalThreshold = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) PowerManager.THERMAL_STATUS_CRITICAL else 4

        if (status >= severeThreshold) {
            prewarmJob?.cancel()
            prewarmJob = null
            coroutineScope.launch(actorDispatcher) {
                lifecycleMutex.withLock {
                    if (!isLoaded) return@withLock
                    if (!isGenerationActive() && !isInitializing.get() && !LiveTalkCoordinator.isActiveConversationOrLoading()) {
                        Log.w(TAG, "Thermal status $label ($status) — unloading idle LLM engine")
                        releaseEngineResources("thermal")
                    } else if (status >= criticalThreshold && isGenerationActive() && !LiveTalkCoordinator.isActiveConversationOrLoading()) {
                        Log.e(TAG, "Critical thermal status $label ($status) — aborting active turn and cooling down")
                        stopGenerationAndAwait(3000L)
                        releaseEngineResources("thermal")
                    } else {
                        pendingThermalUnload = true
                    }
                }
            }
        } else if (status >= moderateThreshold && isLoaded && !isGenerationActive() && !isInitializing.get()) {
            scheduleIdleUnload()
        }
    }

    private fun cancelScheduledUnloads() {
        idleUnloadJob?.cancel()
        idleUnloadJob = null
        backgroundUnloadJob?.cancel()
        backgroundUnloadJob = null
    }

    private fun cancelBackgroundUnload() {
        backgroundUnloadJob?.cancel()
        backgroundUnloadJob = null
    }

    private fun scheduleIdleUnload() {
        idleUnloadJob?.cancel()
        idleUnloadJob = null
        if (!isLoaded) return
        val delayMs = computeEffectiveIdleDelayMs(
            configuredIdleMs = idleUnloadTimeoutMs,
            thermalStatus = currentThermalStatus.get(),
            thermalGuardEnabled = thermalAutoCooldown
        )
        if (delayMs <= 0L) return

        idleUnloadJob = coroutineScope.launch {
            delay(delayMs)
            lifecycleMutex.withLock {
                if (!isLoaded || isInitializing.get() || isGenerationActive() || LiveTalkCoordinator.isActiveConversationOrLoading()) {
                    return@withLock
                }
                val cfg = appContext?.let { LiveAssistantConfigStore.loadConfig(it) }
                val keepWarmInStandby = LiveTalkCoordinator.isSessionOrStandbyActive() &&
                    cfg?.keepModelWarm == true &&
                    currentThermalStatus.get() < 3
                if (keepWarmInStandby) return@withLock
                withContext(actorDispatcher) {
                    if (isLoaded && !isInitializing.get() && !isGenerationActive()) {
                        Log.i(TAG, "Idle cooldown (${delayMs / 1000}s) reached — releasing LLM engine")
                        releaseEngineResources("idle")
                    }
                }
            }
        }
    }

    private fun scheduleDelayedBackgroundUnload(reason: String, delayMs: Long) {
        if (!unloadOnBackground && !thermalAutoCooldown) return
        if (!unloadOnBackground && currentThermalStatus.get() < 2) return
        backgroundUnloadJob?.cancel()
        backgroundUnloadJob = coroutineScope.launch {
            delay(delayMs)
            withContext(actorDispatcher) {
                lifecycleMutex.withLock {
                    if (LiveTalkCoordinator.isActiveConversationOrLoading() || isGenerationActive() || isInitializing.get()) {
                        return@withLock
                    }
                    SilentWebRenderer.releaseAll()
                    if (!isLoaded) return@withLock
                    val cfg = appContext?.let { LiveAssistantConfigStore.loadConfig(it) }
                    val keepWarmInStandby = LiveTalkCoordinator.isSessionOrStandbyActive() &&
                        cfg?.keepModelWarm == true &&
                        currentThermalStatus.get() < 3
                    if (keepWarmInStandby) return@withLock
                    Log.i(TAG, "Lifecycle cooldown ($reason) — unloading idle LLM engine")
                    releaseEngineResources(reason)
                }
            }
        }
    }

    fun onAppBackgrounded() {
        isAppForeground = false
        prewarmJob?.cancel()
        prewarmJob = null
        if (isLoaded && !isGenerationActive() && !LiveTalkCoordinator.isActiveConversationOrLoading()) {
            if (isScreenOff && backgroundUnloadJob?.isActive == true) {
                return
            }
            val reason = if (isScreenOff) "screen_off" else "background"
            val delayMs = if (isScreenOff) SCREEN_OFF_GRACE_MS else BACKGROUND_GRACE_MS
            scheduleDelayedBackgroundUnload(reason, delayMs)
        } else {
            SilentWebRenderer.pauseAllIfIdle()
        }
    }

    fun onAppForegrounded() {
        isAppForeground = true
        cancelBackgroundUnload()
        if (isLoaded && !isGenerationActive()) {
            scheduleIdleUnload()
        }
    }

    private fun onScreenOff() {
        prewarmJob?.cancel()
        prewarmJob = null
        SilentWebRenderer.pauseAllIfIdle()
        if (isLoaded && !isGenerationActive() && !LiveTalkCoordinator.isActiveConversationOrLoading()) {
            scheduleDelayedBackgroundUnload("screen_off", SCREEN_OFF_GRACE_MS)
        }
    }

    @Suppress("DEPRECATION")
    fun onSystemTrimMemory(level: Int) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) {
            SilentWebRenderer.releaseAll()
        }
        if (!shouldReleaseOnTrimMemory(level)) return

        coroutineScope.launch(actorDispatcher) {
            lifecycleMutex.withLock {
                if (!isLoaded || isInitializing.get() || isGenerationActive() || LiveTalkCoordinator.isActiveConversationOrLoading()) {
                    return@withLock
                }
                Log.w(TAG, "Memory trim (level=$level) — unloading idle LLM engine")
                releaseEngineResources("memory")
            }
        }
    }

    fun setLifecycleConfig(
        idleMinutes: Int,
        unloadInBackground: Boolean,
        thermalGuard: Boolean,
        promise: Promise
    ) {
        idleUnloadTimeoutMs = if (idleMinutes <= 0) 0L else idleMinutes.toLong() * 60_000L
        unloadOnBackground = unloadInBackground
        thermalAutoCooldown = thermalGuard
        if (isLoaded && !isGenerationActive() && !isInitializing.get()) {
            scheduleIdleUnload()
        } else if (idleUnloadTimeoutMs == 0L && (!thermalAutoCooldown || currentThermalStatus.get() < 2)) {
            idleUnloadJob?.cancel()
            idleUnloadJob = null
        }
        promise.resolve(true)
    }

    fun getThermalStatus(promise: Promise) {
        val appCtx = appContext
        if (appCtx != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                val pm = appCtx.getSystemService(PowerManager::class.java)
                if (pm != null) {
                    currentThermalStatus.set(pm.currentThermalStatus)
                    lastHeadroom = readThermalHeadroom(pm)
                }
            }
        }
        val status = currentThermalStatus.get()
        val headroom = if (lastHeadroom.isNaN()) -1.0 else lastHeadroom.toDouble()
        promise.resolve(Arguments.createMap().apply {
            putInt("status", status)
            putString("label", thermalStatusLabel(status))
            putDouble("headroom", headroom)
            putBoolean("isThrottling", status >= 2)
            putBoolean("isSevere", status >= 3)
        })
    }

    internal fun isBusyForMaintenance(): Boolean =
        isInitializing.get() ||
            isGenerationActive() ||
            LiveTalkCoordinator.isActiveConversationOrLoading() ||
            ModelDownloadService.isDownloadRunning()

    fun attachEventSink(sink: EventSink) {
        eventSink = sink
    }

    fun detachEventSink(sink: EventSink) {
        if (eventSink === sink) {
            eventSink = null
        }
    }

    fun getModelsDir(context: Context): File {
        val dir = File(context.applicationContext.filesDir, "models")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    private fun requireAppContext(): Context =
        checkNotNull(appContext) { "LLMEngineRuntime has not been initialized" }

    internal fun isModelLoadedSync(): Boolean =
        isLoaded && engine?.isInitialized() == true && conversation?.isAlive == true

    internal fun isAudioBackendEnabled(): Boolean = activeIsAudio
    internal fun getActiveMaxTokens(): Int = activeMaxTokens
    internal fun getCurrentModelPath(): String? = currentModelPath
    internal fun getActiveBackend(): String = activeBackend

    internal fun getLiveContextTokenCount(): Int {
        val conv = conversation
        if (conv == null || !conv.isAlive) return 0
        if (isGenerationActive()) return lastKnownTokenCount
        return try {
            conv.getTokenCount().also { lastKnownTokenCount = it }
        } catch (_: Throwable) {
            lastKnownTokenCount
        }
    }

    internal fun getConversationEpoch(): Long = conversationGenerationEpoch.get()

    private fun isGenerationActive(): Boolean {
        val s = currentSession ?: return false
        return s.pendingStart.get() || s.job?.isActive == true
    }

    private fun isGenerationBusy(): Boolean {
        val s = currentSession ?: return false
        return (s.pendingStart.get() || s.job?.isActive == true) && !s.stop.get()
    }

    private fun cancelProcessSafely(conv: Conversation?) {
        if (conv == null) return
        try {
            if (conv.isAlive) conv.cancelProcess()
        } catch (t: Throwable) {
            Log.w(TAG, "cancelProcess failed: ${t.message}")
        }
    }

    private fun closeConversationSafely() {
        val conv = conversation
        conversation = null
        lastKnownTokenCount = 0
        if (conv != null) {
            conversationGenerationEpoch.incrementAndGet()
        }
        if (conv == null) return
        try {
            if (conv.isAlive) conv.close()
        } catch (t: Throwable) {
            Log.w(TAG, "Error closing conversation: ${t.message}")
        }
    }

    private fun closeEngineSafely(target: Engine? = engine) {
        if (target === engine) engine = null
        if (target == null) return
        try {
            if (target.isInitialized()) target.close()
        } catch (t: Throwable) {
            Log.w(TAG, "Error closing engine: ${t.message}")
        }
    }

    private fun releaseEngineResources(unloadReason: String = "manual") {
        val before = Debug.getNativeHeapAllocatedSize()
        val prevModelPath = currentModelPath
        val wasLoaded = isLoaded
        cancelScheduledUnloads()
        pendingThermalUnload = false
        closeConversationSafely()
        closeEngineSafely()
        val prevCacheKey = activeModelCacheKey
        activeModelCacheKey = null
        if (prevCacheKey != null) {
            AppCacheManager.releaseModelCacheLease(prevCacheKey)
        }
        isLoaded = false
        currentModelPath = null
        activeBackend = "CPU"
        activeMaxTokens = MAX_NUM_TOKENS
        activeIsVision = false
        activeIsAudio = false
        audioFallbackExhausted = false
        conversationNeedsReset = false
        activeLiveConversationSpec = null
        isLiveSpecActive = false
        activeModelMetadata = null
        detectedToolDialect = ToolDialect.Syntax.NATIVE_OPENAPI
        lastKnownTokenCount = 0
        conversationGenerationEpoch.incrementAndGet()
        engineLoadedByAssistant = false
        currentSession = null
        appContext?.let { AppCacheManager.scheduleDeferredCleanup(it) }
        MemoryModule.purgeAllocatorSafely()
        val after = Debug.getNativeHeapAllocatedSize()
        Log.i(TAG, "Engine released ($unloadReason). Native heap: ${before / 1048576} MB -> ${after / 1048576} MB")
        if (wasLoaded && prevModelPath != null && unloadReason != "manual" && unloadReason != "replace") {
            eventSink?.emitModelUnloaded(prevModelPath, unloadReason)
        }
    }

    private fun createBackend(name: String): Backend {
        val ctx = requireAppContext()
        return when (name.uppercase()) {
            "NPU" -> Backend.NPU(nativeLibraryDir = ctx.applicationInfo.nativeLibraryDir)
            "GPU" -> Backend.GPU()
            else -> Backend.CPU()
        }
    }

    private fun parseConversationSpec(
        configJson: String,
        defaultDisableThinking: Boolean = false,
        defaultTemp: Double = 0.7,
        defaultTools: Boolean = true
    ): LiveConversationSpec {
        val obj = if (configJson.isBlank()) JSONObject() else JSONObject(configJson)
        val sys = obj.optString("systemInstruction", "").trim().takeIf { it.isNotEmpty() }
        val disableThinking = if (obj.has("enableThinking")) {
            !obj.optBoolean("enableThinking", !defaultDisableThinking)
        } else {
            defaultDisableThinking
        }
        val temperature = if (obj.has("temperature")) {
            val rawTemp = obj.optDouble("temperature", defaultTemp)
            if (rawTemp.isNaN()) defaultTemp else rawTemp.coerceIn(0.0, 2.0)
        } else {
            defaultTemp
        }
        val topK = if (obj.has("topK") && !obj.isNull("topK")) {
            obj.optInt("topK", -1).takeIf { it in 1..200 }
        } else {
            null
        }
        val topP = if (obj.has("topP") && !obj.isNull("topP")) {
            val rawP = obj.optDouble("topP", Double.NaN)
            if (rawP.isNaN()) null else rawP.coerceIn(0.05, 1.0)
        } else {
            null
        }
        val enableTools = if (obj.has("enableTools")) obj.optBoolean("enableTools", defaultTools) else defaultTools
        val seedArr = obj.optJSONArray("seedHistory")
        val seed = mutableListOf<LiveTurnMessage>()
        if (seedArr != null) {
            for (i in 0 until seedArr.length()) {
                val item = seedArr.optJSONObject(i) ?: continue
                val role = item.optString("role", "user").ifBlank { "user" }
                val text = item.optString("text", "").trim()
                if (text.isNotEmpty()) seed.add(LiveTurnMessage(role, text))
            }
        }
        return LiveConversationSpec(
            systemInstruction = sys,
            initialMessages = seed,
            disableThinking = disableThinking,
            temperature = temperature,
            topK = topK,
            topP = topP,
            enableTools = enableTools
        )
    }

    private fun createConfiguredConversation(
        eng: Engine,
        spec: LiveConversationSpec?,
        catalog: AgentToolBridge.Catalog? = if (spec?.enableTools != false) {
            if (spec?.useAssistantToolCatalog == true) AgentToolBridge.catalogForAssistant() else AgentToolBridge.catalog()
        } else null
    ): Conversation {
        val effectiveCatalog = if (spec?.enableTools == false) null else catalog
        val providers = effectiveCatalog?.providers().orEmpty()
        val toolInstruction = effectiveCatalog?.instructions.orEmpty()
        val extraSystem = (spec?.initialMessages ?: emptyList())
            .filter { it.role.equals("system", ignoreCase = true) }
            .mapNotNull { it.text.trim().takeIf { s -> s.isNotEmpty() } }
        val seedMessages = (spec?.initialMessages ?: emptyList()).mapNotNull { turn ->
            val cleanText = turn.text.trim()
            if (cleanText.isEmpty()) return@mapNotNull null
            when (turn.role.lowercase()) {
                "assistant", "model" -> Message.model(cleanText)
                "system" -> null
                else -> Message.user(cleanText)
            }
        }
        val meta = activeModelMetadata
        val canAttachTools = meta?.supportsFunctionCalling != false
        val canConfigureThinking = meta?.supportsThinking != false
        val temp = (spec?.temperature ?: meta?.defaultTemperature ?: 0.7).coerceIn(0.0, 2.0)
        val topK = (spec?.topK ?: meta?.defaultTopK ?: 40).coerceIn(1, 200)
        val topP = (spec?.topP ?: meta?.defaultTopP ?: 0.95).coerceIn(0.05, 1.0)
        val sampler = SamplerConfig(topK = topK, topP = topP, temperature = temp)
        fun buildConfig(includeTools: Boolean, includeThinking: Boolean): ConversationConfig {
            val useTools = includeTools && canAttachTools && providers.isNotEmpty()
            val combinedSystem = listOfNotNull(
                spec?.systemInstruction?.trim()?.takeIf { it.isNotEmpty() },
                if (useTools) toolInstruction.takeIf { it.isNotEmpty() } else null,
                *extraSystem.toTypedArray()
            ).joinToString("\n\n").trim()
            val sysContents = combinedSystem
                .takeIf { it.isNotEmpty() }
                ?.let { Contents.of(Content.Text(it)) }
            return ConversationConfig(
                systemInstruction = sysContents,
                initialMessages = seedMessages,
                tools = if (useTools) providers else emptyList(),
                automaticToolCalling = false,
                samplerConfig = sampler,
                thinkingConfig = if (includeThinking && canConfigureThinking && spec?.disableThinking == true) {
                    ThinkingConfig(enableThinking = false, thinkingTokenBudget = 0)
                } else {
                    null
                }
            )
        }
        return try {
            eng.createConversation(buildConfig(includeTools = providers.isNotEmpty(), includeThinking = true))
        } catch (t: Throwable) {
            if (spec?.disableThinking == true) {
                Log.w(TAG, "createConversation with ThinkingConfig failed, retrying without: ${t.message}")
                try {
                    eng.createConversation(buildConfig(includeTools = providers.isNotEmpty(), includeThinking = false))
                } catch (toolErr: Throwable) {
                    if (providers.isNotEmpty()) {
                        Log.w(TAG, "createConversation with tools failed, falling back without tools: ${toolErr.message}")
                        eng.createConversation(buildConfig(includeTools = false, includeThinking = false))
                    } else {
                        throw toolErr
                    }
                }
            } else if (providers.isNotEmpty()) {
                Log.w(TAG, "createConversation with tools failed, falling back without tools: ${t.message}")
                eng.createConversation(buildConfig(includeTools = false, includeThinking = false))
            } else if (spec == null) {
                Log.w(TAG, "createConversation with default ConversationConfig failed, falling back to bare conversation: ${t.message}")
                eng.createConversation()
            } else {
                throw t
            }
        }.also { conv ->
            conversationCatalog = effectiveCatalog
            detectedToolDialect = if (providers.isNotEmpty()) {
                ModelTemplateProbe.probeConversationDialect(conv)
            } else {
                ToolDialect.Syntax.NATIVE_OPENAPI
            }
        }
    }

    private suspend fun awaitSessionAndRecreateLocked(
        targetSession: GenerationSession?,
        overrideSpec: LiveConversationSpec? = null,
        clearSpecToDefault: Boolean = false,
        resetIfCancelled: Boolean = true
    ): Boolean {
        var finished = true
        val job = targetSession?.job
        if (targetSession != null && job != null && job.isActive) {
            targetSession.stop.set(true)
            conversationNeedsReset = true
            finished = false
            for (attempt in 1..2) {
                cancelProcessSafely(conversation)
                if (withTimeoutOrNull(STOP_TIMEOUT_MS / 2) { job.join() } != null) {
                    finished = true
                    break
                }
            }
            if (!finished) {
                Log.w(TAG, "Generation did not stop within ${STOP_TIMEOUT_MS}ms — force-cancelling job")
                job.cancel()
                finished = withTimeoutOrNull(1000L) { job.join() } != null
            }
            check(finished) { "Generation is still stopping; the conversation cannot be replaced yet" }
        } else if (targetSession?.stop?.get() == true) {
            conversationNeedsReset = true
        }

        if (clearSpecToDefault) {
            activeLiveConversationSpec = null
            isLiveSpecActive = false
        }

        val eng = engine
        val effectiveNextSpec = if (clearSpecToDefault) null else (overrideSpec ?: activeLiveConversationSpec)
        val catalog = if (effectiveNextSpec?.enableTools != false) {
            if (effectiveNextSpec?.useAssistantToolCatalog == true) {
                AgentToolBridge.catalogForAssistant()
            } else {
                AgentToolBridge.catalog()
            }
        } else null
        val shouldRecreate =
            eng != null &&
                eng.isInitialized() &&
                isLoaded &&
                ((resetIfCancelled && conversationNeedsReset) || overrideSpec != null ||
                    clearSpecToDefault || catalog != conversationCatalog)

        if (shouldRecreate) {
            closeConversationSafely()
            conversation = createConfiguredConversation(eng, effectiveNextSpec, catalog)
            if (overrideSpec != null) {
                activeLiveConversationSpec = overrideSpec
            }
            conversationNeedsReset = false
        }

        if (targetSession != null && currentSession === targetSession && targetSession.job?.isActive != true) {
            currentSession = null
        }
        return finished
    }

    private suspend fun stopGenerationAndAwait(timeoutMs: Long = STOP_TIMEOUT_MS): Boolean {
        val session = currentSession ?: return true
        val job = session.job
        if (job == null || !job.isActive) {
            currentSession = null
            return true
        }

        session.stop.set(true)
        AgentToolBridge.cancel(session.requestId)
        conversationNeedsReset = true
        var finished = false
        for (attempt in 1..2) {
            cancelProcessSafely(conversation)
            finished = withTimeoutOrNull(timeoutMs / 2) { job.join() } != null
            if (finished) break
        }
        if (!finished) {
            Log.w(TAG, "Generation did not stop within ${timeoutMs}ms — force-cancelling job")
            job.cancel()
            finished = withTimeoutOrNull(1000L) { job.join() } != null
        }
        if (finished && currentSession === session) currentSession = null
        return finished
    }

    private fun buildBoundedAttemptPlan(
        report: ExternalModelScanner.CompatibilityReport,
        device: DeviceCapabilityScanner.DeviceSnapshot,
        inspectedMeta: ModelTemplateProbe.InspectedModelMetadata?,
        wantVision: Boolean,
        wantAudio: Boolean,
    ): List<AttemptSpec> {
        val attempts = LinkedHashSet<AttemptSpec>()
        val backendChain = report.initPlan.backendChain.ifEmpty { listOf("CPU") }
        val contextCandidates = report.initPlan.contextCandidates.ifEmpty { listOf(report.recommendedContextCap) }
        val effectiveVision = wantVision && report.initPlan.useVision
        val effectiveAudio = wantAudio && report.initPlan.useAudio
        val audioBackendName = if ("GPU" in report.effectiveAudioBackends && device.openClAvailable && !device.isEmulator) {
            "GPU"
        } else {
            "CPU"
        }

        fun resolveVisionBackend(textBackend: String): String? {
            if (!effectiveVision) return null
            if (textBackend == "CPU" && report.initPlan.allowGpuVisionOnCpuFallback) {
                return "GPU"
            }
            if (textBackend in report.effectiveVisionBackends) return textBackend
            return report.effectiveVisionBackends.firstOrNull { b ->
                !(b == "GPU" && (device.isEmulator || !device.openClAvailable))
            } ?: textBackend
        }

        val primaryCtx = contextCandidates.first()
        val primaryBackend = backendChain.first()
        val primarySpec = inspectedMeta?.hasSpeculativeDecoding == true

        // 1. Primary backend across modality fallbacks (speculative only on the very first try).
        for ((idx, backend) in backendChain.withIndex()) {
            val vBackend = resolveVisionBackend(backend)
            attempts.add(
                AttemptSpec(
                    backend = backend,
                    visionBackend = vBackend,
                    useVision = effectiveVision && vBackend != null,
                    useAudio = effectiveAudio,
                    audioBackend = if (effectiveAudio) audioBackendName else null,
                    maxTokens = primaryCtx,
                    useSpeculative = idx == 0 && primarySpec,
                )
            )
            if (idx == 0 && primarySpec) {
                attempts.add(
                    AttemptSpec(
                        backend = backend,
                        visionBackend = vBackend,
                        useVision = effectiveVision && vBackend != null,
                        useAudio = effectiveAudio,
                        audioBackend = if (effectiveAudio) audioBackendName else null,
                        maxTokens = primaryCtx,
                        useSpeculative = false,
                    )
                )
            }
            if (attempts.size >= ExternalModelScanner.MAX_INIT_ATTEMPTS) return attempts.toList()
        }

        // 2. Drop audio if requested.
        if (effectiveAudio) {
            val vBackend = resolveVisionBackend(primaryBackend)
            attempts.add(
                AttemptSpec(
                    backend = primaryBackend,
                    visionBackend = vBackend,
                    useVision = effectiveVision && vBackend != null,
                    useAudio = false,
                    audioBackend = null,
                    maxTokens = primaryCtx,
                    useSpeculative = false,
                )
            )
        }

        // 3. Lower context window steps (including <= 2048 / 1024).
        for (ctx in contextCandidates.drop(1)) {
            if (attempts.size >= ExternalModelScanner.MAX_INIT_ATTEMPTS) break
            val fallbackBackend = backendChain.last()
            val vBackend = resolveVisionBackend(fallbackBackend)
            attempts.add(
                AttemptSpec(
                    backend = fallbackBackend,
                    visionBackend = vBackend,
                    useVision = effectiveVision && vBackend != null,
                    useAudio = false,
                    audioBackend = null,
                    maxTokens = ctx,
                    useSpeculative = false,
                )
            )
        }

        // 4. Text-only safe fallback on the most compatible backend with lowest context candidate.
        if (effectiveVision) {
            val safeBackend = if ("CPU" in report.effectiveTextBackends) "CPU" else backendChain.last()
            attempts.add(
                AttemptSpec(
                    backend = safeBackend,
                    visionBackend = null,
                    useVision = false,
                    useAudio = false,
                    audioBackend = null,
                    maxTokens = contextCandidates.last(),
                    useSpeculative = false,
                )
            )
        }

        return attempts.take(ExternalModelScanner.MAX_INIT_ATTEMPTS)
    }

    private fun formatInitFailureSummary(
        backendChain: List<String>,
        failures: List<AttemptFailure>,
    ): String {
        if (failures.isEmpty()) {
            return "Failed to initialize on backends (${backendChain.joinToString(", ")}): Unknown error"
        }
        val first = failures.first()
        val last = failures.last()
        val rootCause = if (first.code == last.code || failures.size == 1) {
            "[${first.code}] ${first.message}"
        } else {
            "[${first.code}] ${first.message} | Last fallback (${last.spec.backend}, ctx=${last.spec.maxTokens}): [${last.code}] ${last.message}"
        }
        return "Failed after ${failures.size} attempt(s) on (${backendChain.joinToString(", ")}): $rootCause"
    }

    private fun initializeEngineWithFallbacksLocked(
        file: File,
        backendChain: List<String>,
        wantVision: Boolean,
        wantAudio: Boolean,
        effectiveMaxTokens: Int,
        convSpec: LiveConversationSpec?
    ): EngineInitOutcome {
        val ctx = requireAppContext()
        val device = DeviceCapabilityScanner.scan(ctx)
        val report = ExternalModelScanner.scanFile(
            context = ctx,
            file = file,
            requestedBackend = backendChain.joinToString(","),
            requestedContextCap = effectiveMaxTokens,
            wantVisionRequested = wantVision,
            wantAudioRequested = wantAudio,
        )
        val hardBlocker = report.blockers.firstOrNull { it.code != "RAM_INSUFFICIENT" }
        if (hardBlocker != null) {
            val codePrefix = if (hardBlocker.code == "NPU_RUNTIME_MISSING") "ERR_NPU_RUNTIME_MISSING" else "ERR_MODEL_INCOMPATIBLE"
            throw Exception("$codePrefix: [${hardBlocker.code}] ${hardBlocker.message}")
        }

        val inspectedMeta = ExternalModelScanner.inspectCachedMetadata(file).first
        activeModelMetadata = inspectedMeta
        val nextCacheKey = AppCacheManager.computeModelCacheKey(
            runCatching { file.canonicalPath }.getOrDefault(file.absolutePath)
        )
        val prevCacheKey = activeModelCacheKey
        if (prevCacheKey != null && prevCacheKey != nextCacheKey) {
            AppCacheManager.releaseModelCacheLease(prevCacheKey)
        }
        AppCacheManager.acquireModelCacheLease(nextCacheKey)
        activeModelCacheKey = nextCacheKey

        val attemptQueue = buildBoundedAttemptPlan(report, device, inspectedMeta, wantVision, wantAudio).toMutableList()
        val failures = mutableListOf<AttemptFailure>()
        var cacheBypassQueued = false
        var outcome: EngineInitOutcome? = null
        var attemptIndex = 0

        while (attemptIndex < attemptQueue.size && attemptIndex < ExternalModelScanner.MAX_INIT_ATTEMPTS) {
            val attempt = attemptQueue[attemptIndex++]
            val cacheDirPath = if (attempt.bypassCache) {
                null
            } else {
                AppCacheManager.getOrCreateModelCacheDir(
                    ctx,
                    file,
                    DeviceCapabilityScanner.LITERTLM_RUNTIME_VERSION,
                    attempt.backend,
                ).absolutePath
            }
            var eng: Engine? = null
            try {
                Log.d(
                    TAG,
                    "LiteRT-LM init #${attemptIndex}/${attemptQueue.size} (backend=${attempt.backend}, vision=${attempt.visionBackend}, audio=${attempt.audioBackend}, maxTokens=${attempt.maxTokens}, spec=${attempt.useSpeculative}, cacheBypass=${attempt.bypassCache})"
                )
                val speculativeCfg = if (attempt.useSpeculative) {
                    SpeculativeDecodingConfig(SpeculativeDecodingMode.ADAPTIVE)
                } else {
                    null
                }
                val config = EngineConfig(
                    modelPath = file.absolutePath,
                    backend = createBackend(attempt.backend),
                    visionBackend = attempt.visionBackend?.let { createBackend(it) },
                    audioBackend = attempt.audioBackend?.let { createBackend(it) },
                    maxNumTokens = attempt.maxTokens,
                    maxNumImages = if (attempt.useVision) 1 else null,
                    cacheDir = cacheDirPath,
                    speculativeDecodingConfig = speculativeCfg
                )
                eng = Engine(config)
                eng.initialize()

                val visionDowngraded = wantVision && !attempt.useVision
                val audioDowngraded = wantAudio && !attempt.useAudio
                val contextDowngraded = attempt.maxTokens < effectiveMaxTokens
                val reasons = buildList {
                    if (failures.isNotEmpty()) {
                        add("${failures.first().spec.backend} failed (${failures.first().code})")
                    }
                    if (visionDowngraded) add("vision disabled")
                    if (audioDowngraded) add("audio disabled")
                    if (contextDowngraded) add("context capped to ${attempt.maxTokens}")
                }
                Log.i(
                    TAG,
                    "Initialized LiteRT-LM on ${attempt.backend} (vision=${attempt.visionBackend ?: "none"}, audio=${attempt.audioBackend ?: "none"}, maxTokens=${attempt.maxTokens}, attempts=$attemptIndex)"
                )
                outcome = EngineInitOutcome(
                    engine = eng,
                    backend = attempt.backend,
                    isVision = attempt.useVision,
                    isAudio = attempt.useAudio,
                    maxTokens = attempt.maxTokens,
                    visionDowngraded = visionDowngraded,
                    audioDowngraded = audioDowngraded,
                    contextDowngraded = contextDowngraded,
                    fallbackReason = reasons.takeIf { it.isNotEmpty() }?.joinToString("; "),
                    attemptCount = attemptIndex,
                )
                break
            } catch (t: Throwable) {
                val (errCode, errMsg) = ExternalModelScanner.classifyNativeInitError(t.message ?: t.javaClass.simpleName)
                Log.e(
                    TAG,
                    "Init attempt #$attemptIndex failed (${attempt.backend}, ctx=${attempt.maxTokens}, cacheBypass=${attempt.bypassCache}): [$errCode] $errMsg",
                    t
                )
                failures.add(AttemptFailure(attempt, errCode, errMsg))
                closeEngineSafely(eng)

                // Retry once without cacheDir on suspected cache/schema/driver corruption.
                if (!cacheBypassQueued && !attempt.bypassCache &&
                    attemptQueue.size < ExternalModelScanner.MAX_INIT_ATTEMPTS &&
                    errCode in setOf("SCHEMA_UNSUPPORTED", "GPU_DRIVER_UNAVAILABLE", "ENGINE_INIT_FAILED")
                ) {
                    cacheBypassQueued = true
                    attemptQueue.add(attempt.copy(bypassCache = true, useSpeculative = false))
                }
            }
        }

        if (outcome == null) {
            activeModelCacheKey = null
            AppCacheManager.releaseModelCacheLease(nextCacheKey)
            AppCacheManager.scheduleDeferredCleanup(ctx)
            throw Exception(formatInitFailureSummary(report.initPlan.backendChain.ifEmpty { backendChain }, failures))
        }

        val resolvedMaxTokens = outcome.maxTokens
        activeMaxTokens = resolvedMaxTokens

        val conv = try {
            createConfiguredConversation(outcome.engine, convSpec)
        } catch (t: Throwable) {
            closeEngineSafely(outcome.engine)
            activeModelCacheKey = null
            AppCacheManager.releaseModelCacheLease(nextCacheKey)
            AppCacheManager.scheduleDeferredCleanup(ctx)
            throw Exception("Engine loaded on ${outcome.backend} but conversation could not be created: ${t.message}", t)
        }

        engine = outcome.engine
        conversation = conv
        currentModelPath = file.absolutePath
        activeBackend = outcome.backend
        activeMaxTokens = resolvedMaxTokens
        activeIsVision = outcome.isVision
        activeIsAudio = outcome.isAudio
        audioFallbackExhausted = wantAudio && !outcome.isAudio
        activeLiveConversationSpec = convSpec
        conversationNeedsReset = false
        isLoaded = true
        return outcome
    }

    private fun resolveBackendChain(backend: String): List<String> {
        val raw = if (backend.contains(",")) {
            backend.split(",").map { it.trim().uppercase() }.filter { it.isNotEmpty() }
        } else {
            when (backend.uppercase()) {
                "NPU" -> listOf("NPU", "GPU", "CPU")
                "GPU" -> listOf("GPU", "CPU")
                "CPU" -> listOf("CPU")
                else -> listOf("GPU", "CPU")
            }
        }
        if (thermalAutoCooldown && currentThermalStatus.get() >= 3 && "CPU" in raw) {
            return listOf("CPU")
        }
        return raw
    }

    private fun resolveEffectiveMaxTokens(file: File, requestedMaxContext: Int): Int {
        val parsedCap = ModelTemplateProbe.parseContextCapFromFileName(file.name)
        val contextCap = if (parsedCap > 0) parsedCap.coerceIn(512, MAX_NUM_TOKENS) else MAX_NUM_TOKENS
        val resolved = if (requestedMaxContext > 0) {
            minOf(requestedMaxContext, contextCap)
        } else {
            contextCap
        }
        return if (thermalAutoCooldown && currentThermalStatus.get() >= 3) {
            minOf(resolved, SEVERE_THERMAL_CONTEXT_CAP)
        } else {
            resolved
        }
    }

    fun initialize(
        modelPath: String,
        backend: String,
        isVision: Boolean,
        isAudio: Boolean,
        maxContextLength: Double,
        promise: Promise
    ) {
        if (LiveTalkCoordinator.isActiveConversationOrLoading()) {
            promise.reject("ERR_BUSY", "End the active Live Talk session before changing models")
            return
        }
        if (!isInitializing.compareAndSet(false, true)) {
            promise.reject("ERR_BUSY", "A model is already being loaded. Please wait for it to finish.")
            return
        }
        cancelScheduledUnloads()
        pendingThermalUnload = false

        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    val ctx = requireAppContext()
                    val file = if (modelPath.startsWith("/") || modelPath.startsWith("file:")) {
                        File(modelPath.removePrefix("file://"))
                    } else {
                        File(getModelsDir(ctx), modelPath)
                    }

                    Log.d(TAG, "Requesting initialization for: ${file.absolutePath} (backend=$backend, isVision=$isVision, isAudio=$isAudio)")

                    if (!file.exists() || file.length() == 0L) {
                        throw Exception("Model file does not exist at ${file.absolutePath}. Please download the model first.")
                    }
                    if (!file.canRead()) {
                        throw Exception("Storage permission is required to read model at ${file.absolutePath}. Please allow All Files Access.")
                    }

                    awaitSessionAndRecreateLocked(
                        targetSession = currentSession,
                        clearSpecToDefault = true,
                        resetIfCancelled = false
                    )
                    releaseEngineResources()

                    val effectiveMaxTokens = resolveEffectiveMaxTokens(file, maxContextLength.toInt())
                    Log.i(TAG, "Configuring LiteRT-LM context window: requested=$maxContextLength, effective=$effectiveMaxTokens (capped at $MAX_NUM_TOKENS)")

                    val backendChain = resolveBackendChain(backend)
                    currentBackend = backend
                    currentBackendChain = backendChain
                    requestedIsVision = isVision
                    requestedIsAudio = isAudio

                    val outcome = initializeEngineWithFallbacksLocked(
                        file = file,
                        backendChain = backendChain,
                        wantVision = isVision,
                        wantAudio = isAudio,
                        effectiveMaxTokens = effectiveMaxTokens,
                        convSpec = null
                    )
                    engineLoadedByAssistant = false

                    val wasFallback = (!outcome.backend.equals(backend, ignoreCase = true) && !backend.equals("AUTO", ignoreCase = true)) ||
                        outcome.visionDowngraded ||
                        outcome.audioDowngraded ||
                        outcome.contextDowngraded
                    val promiseParams = Arguments.createMap().apply {
                        putBoolean("success", true)
                        putString("modelPath", file.absolutePath)
                        putString("requestedBackend", backend)
                        putString("actualBackend", outcome.backend)
                        putBoolean("wasFallback", wasFallback)
                        putInt("actualMaxTokens", outcome.maxTokens)
                        putBoolean("actualIsVision", outcome.isVision)
                        putBoolean("actualIsAudio", outcome.isAudio)
                        putBoolean("visionDowngraded", outcome.visionDowngraded)
                        putBoolean("audioDowngraded", outcome.audioDowngraded)
                        putBoolean("contextDowngraded", outcome.contextDowngraded)
                        outcome.fallbackReason?.let { putString("fallbackReason", it) }
                        putInt("attemptCount", outcome.attemptCount)
                    }

                    Log.i(TAG, "Model loaded. Native heap: ${Debug.getNativeHeapAllocatedSize() / 1048576} MB")
                    eventSink?.emitModelLoaded(
                        file.absolutePath,
                        backend,
                        outcome.backend,
                        wasFallback,
                        outcome.maxTokens,
                        outcome.isVision,
                        outcome.isAudio,
                        outcome.visionDowngraded,
                        outcome.audioDowngraded,
                        outcome.contextDowngraded,
                        outcome.fallbackReason,
                        outcome.attemptCount,
                    )
                    scheduleIdleUnload()
                    promise.resolve(promiseParams)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to initialize LiteRT-LM model: ${e.message}", e)
                isLoaded = false
                currentModelPath = null
                promise.reject("ERR_MODEL_INIT", "Initialization failed: ${e.message}", e)
            } finally {
                isInitializing.set(false)
            }
        }
    }

    fun unloadIfPathMatches(pathOrName: String, onBeforeDelete: () -> Unit, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    if (currentModelPath?.endsWith(pathOrName) == true || currentModelPath == pathOrName) {
                        stopGenerationAndAwait()
                        releaseEngineResources("manual")
                    }
                    onBeforeDelete()
                }
            } catch (e: Exception) {
                promise.reject("ERR_DELETE_MODEL", e.message, e)
            }
        }
    }

    private fun startGenerationInternal(
        requestId: String,
        prompt: String,
        needsVisionRestore: Boolean = false,
        needsAudioRestore: Boolean = false,
        leasedMediaPath: String? = null,
        buildContents: () -> Contents,
        promise: Promise
    ) {
        if (!leasedMediaPath.isNullOrBlank()) {
            AppCacheManager.acquirePathLease(leasedMediaPath)
        }
        if (conversation == null || engine == null || !isLoaded) {
            if (!leasedMediaPath.isNullOrBlank()) {
                AppCacheManager.releasePathLease(leasedMediaPath)
            }
            promise.reject("ERR_NOT_LOADED", "No LiteRT-LM model is currently loaded in memory. Please download and load a model first.")
            return
        }
        if (isInitializing.get()) {
            if (!leasedMediaPath.isNullOrBlank()) {
                AppCacheManager.releasePathLease(leasedMediaPath)
            }
            promise.reject("ERR_BUSY", "A model is currently being loaded. Please wait.")
            return
        }
        if (isGenerationBusy()) {
            if (!leasedMediaPath.isNullOrBlank()) {
                AppCacheManager.releasePathLease(leasedMediaPath)
            }
            promise.reject("ERR_ALREADY_GENERATING", "Model is already generating a response.")
            return
        }

        cancelScheduledUnloads()
        val previous = currentSession
        val session = GenerationSession(isLiveTurn = false, requestId = requestId)
        currentSession = session
        promise.resolve(true)

        val job = coroutineScope.launch(actorDispatcher, start = CoroutineStart.LAZY) {
            try {
                var conv: Conversation? = null
                lifecycleMutex.withLock {
                    if (session.stop.get()) {
                        session.pendingStart.set(false)
                        return@withLock
                    }

                    awaitSessionAndRecreateLocked(
                        targetSession = if (previous !== session) previous else null,
                        clearSpecToDefault = isLiveSpecActive
                    )

                    val needVision = needsVisionRestore && requestedIsVision && !activeIsVision
                    val needAudio = needsAudioRestore && requestedIsAudio && !activeIsAudio && !audioFallbackExhausted
                    if ((needVision || needAudio) && currentModelPath != null) {
                        val file = File(currentModelPath!!)
                        if (file.exists() && file.length() > 0L) {
                            val savedSpec = activeLiveConversationSpec
                            val savedIsLive = isLiveSpecActive
                            val savedBackendChain = currentBackendChain
                            val savedMaxTokens = activeMaxTokens
                            val savedReqVision = requestedIsVision
                            val savedReqAudio = requestedIsAudio
                            val savedAudioFallback = audioFallbackExhausted
                            val targetVision = if (needVision) savedReqVision else activeIsVision
                            val targetAudio = if (needAudio) savedReqAudio else activeIsAudio

                            releaseEngineResources("replace")
                            requestedIsVision = savedReqVision
                            requestedIsAudio = savedReqAudio
                            audioFallbackExhausted = savedAudioFallback
                            initializeEngineWithFallbacksLocked(
                                file = file,
                                backendChain = savedBackendChain,
                                wantVision = targetVision,
                                wantAudio = targetAudio,
                                effectiveMaxTokens = savedMaxTokens,
                                convSpec = savedSpec
                            )
                            isLiveSpecActive = savedIsLive
                        }
                    }

                    session.pendingStart.set(false)
                    if (session.stop.get()) {
                        return@withLock
                    }
                    conv = conversation
                }

                if (session.stop.get()) return@launch

                val activeConv = conv
                if (activeConv == null || !activeConv.isAlive || !isLoaded) {
                    throw IllegalStateException("Model was unloaded before generation could start.")
                }

                Log.d(TAG, "Executing LiteRT-LM inference on backend: $activeBackend")
                session.startedAtNs = System.nanoTime()

                val sources = streamWithTools(activeConv, prompt, buildContents(), session) { chunkText ->
                    if (session.stop.get() || chunkText.isEmpty()) {
                        return@streamWithTools
                    }
                    if (session.firstTokenAtNs == 0L) {
                        session.firstTokenAtNs = System.nanoTime()
                    }
                    session.emittedChars += chunkText.length
                    session.text.append(chunkText)
                    eventSink?.emitToken(session.requestId, chunkText, session.text.toString())
                }

                if (!session.stop.get()) {
                    runCatching {
                        if (activeConv.isAlive) {
                            lastKnownTokenCount = activeConv.getTokenCount()
                        }
                    }
                    val metrics = collectGenerationMetrics(activeConv, session, wasInterrupted = false)
                    eventSink?.emitGenerationComplete(session.requestId, session.text.toString(), sources, metrics)
                }
            } catch (e: CancellationException) {
                Log.d(TAG, "Generation coroutine cancelled")
            } catch (t: Throwable) {
                if (session.stop.get()) {
                    Log.d(TAG, "Ignoring post-stop generation error: ${t.message}")
                } else {
                    Log.e(TAG, "Generation failed: ${t.message}", t)
                    eventSink?.emitGenerationError(
                        session.requestId,
                        t.message ?: "Unknown LiteRT-LM generation error"
                    )
                }
            } finally {
                AgentToolBridge.cancel(session.requestId)
                session.pendingStart.set(false)
                if (!leasedMediaPath.isNullOrBlank()) {
                    AppCacheManager.releasePathLease(leasedMediaPath)
                }
                if (pendingThermalUnload && !LiveTalkCoordinator.isActiveConversationOrLoading() && !isInitializing.get()) {
                    coroutineScope.launch(actorDispatcher) {
                        lifecycleMutex.withLock {
                            if (isLoaded && !isGenerationActive() && !isInitializing.get()) {
                                releaseEngineResources("thermal")
                            }
                        }
                    }
                } else {
                    scheduleIdleUnload()
                }
            }
        }
        session.job = job
        job.start()
    }

    @OptIn(ExperimentalApi::class)
    private fun collectGenerationMetrics(
        conv: Conversation?,
        session: GenerationSession,
        wasInterrupted: Boolean
    ): GenerationMetrics {
        val nowNs = System.nanoTime()
        val bench = runCatching {
            if (conv != null && conv.isAlive) conv.getBenchmarkInfo() else null
        }.getOrNull()
        val fallbackTtftMs = if (session.startedAtNs > 0L && session.firstTokenAtNs > session.startedAtNs) {
            (session.firstTokenAtNs - session.startedAtNs) / 1_000_000.0
        } else {
            0.0
        }
        val decodeStartNs = if (session.firstTokenAtNs > 0L) session.firstTokenAtNs else session.startedAtNs
        val decodeSec = if (decodeStartNs > 0L) {
            ((nowNs - decodeStartNs) / 1_000_000_000.0).coerceAtLeast(0.001)
        } else {
            0.0
        }
        val approxTokens = if (session.emittedChars > 0) {
            (session.emittedChars / 3.6).toInt().coerceAtLeast(1)
        } else {
            0
        }
        val fallbackTps = if (decodeSec > 0.0 && approxTokens > 0) approxTokens / decodeSec else 0.0

        val ttftMs = bench?.timeToFirstTokenInSecond?.takeIf { it > 0.0 }?.let { it * 1000.0 } ?: fallbackTtftMs
        val decodeTps = bench?.lastDecodeTokensPerSecond?.takeIf { it > 0.0 } ?: fallbackTps
        val prefillTps = bench?.lastPrefillTokensPerSecond?.takeIf { it > 0.0 } ?: 0.0
        val prefillTokens = bench?.lastPrefillTokenCount?.takeIf { it > 0 } ?: 0
        val decodeTokens = bench?.lastDecodeTokenCount?.takeIf { it > 0 } ?: approxTokens
        return GenerationMetrics(
            ttftMs = ttftMs,
            decodeTokPerSec = decodeTps,
            prefillTokPerSec = prefillTps,
            prefillTokens = prefillTokens,
            decodeTokens = decodeTokens,
            wasInterrupted = wasInterrupted
        )
    }

    fun startGeneration(prompt: String, requestId: String, promise: Promise) {
        startGenerationInternal(
            prompt = prompt,
            requestId = requestId,
            buildContents = { Contents.of(Content.Text(prompt)) },
            promise = promise
        )
    }

    fun startGenerationWithImage(prompt: String, imagePath: String, requestId: String, promise: Promise) {
        val resolvedImageFile = AppCacheManager.resolveLocalFile(imagePath) ?: File(imagePath)
        val resolvedImagePath = resolvedImageFile.absolutePath
        startGenerationInternal(
            requestId = requestId,
            prompt = prompt,
            needsVisionRestore = true,
            leasedMediaPath = resolvedImagePath,
            buildContents = {
                if (resolvedImageFile.exists() && resolvedImageFile.length() > 0) {
                    Log.d(TAG, "Vision inference: using image ${resolvedImageFile.absolutePath} (${resolvedImageFile.length()} bytes)")
                    Contents.of(
                        Content.ImageFile(resolvedImageFile.absolutePath),
                        Content.Text(prompt)
                    )
                } else {
                    Log.w(TAG, "Vision fallback: image not found at $resolvedImagePath — using text only")
                    Contents.of(Content.Text(prompt))
                }
            },
            promise = promise
        )
    }

    fun startGenerationWithAudio(prompt: String, audioPath: String, requestId: String, promise: Promise) {
        val resolvedAudioFile = AppCacheManager.resolveLocalFile(audioPath) ?: File(audioPath)
        val resolvedAudioPath = resolvedAudioFile.absolutePath
        startGenerationInternal(
            requestId = requestId,
            prompt = prompt,
            needsAudioRestore = true,
            leasedMediaPath = resolvedAudioPath,
            buildContents = {
                if (resolvedAudioFile.exists() && resolvedAudioFile.length() > 0) {
                    Log.d(TAG, "Audio inference: using audio ${resolvedAudioFile.absolutePath} (${resolvedAudioFile.length()} bytes)")
                    Contents.of(
                        Content.AudioFile(resolvedAudioFile.absolutePath),
                        Content.Text(prompt)
                    )
                } else {
                    Log.w(TAG, "Audio fallback: audio not found at $resolvedAudioPath — using text only")
                    Contents.of(Content.Text(prompt))
                }
            },
            promise = promise
        )
    }

    fun stopGeneration(promise: Promise) {
        val session = currentSession
        if (session == null ||
            (!session.pendingStart.get() && session.job?.isActive != true) || session.stop.get()
        ) {
            promise.resolve(false)
            return
        }

        session.stop.set(true)
        AgentToolBridge.cancel(session.requestId)
        conversationNeedsReset = true
        cancelProcessSafely(conversation)

        val partial = session.text.toString()
        val stopMetrics = collectGenerationMetrics(conv = null, session = session, wasInterrupted = true)
        eventSink?.emitGenerationStopped(session.requestId, "cancelled", partial, stopMetrics)
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    if (currentSession === session) {
                        awaitSessionAndRecreateLocked(session)
                        if (currentSession === session) {
                            currentSession = null
                        }
                    }
                    scheduleIdleUnload()
                }
            } catch (error: Throwable) {
                Log.e(TAG, "Generation cleanup failed; retaining the session until it stops", error)
            }
        }
        promise.resolve(true)
    }

    fun isGenerating(promise: Promise) {
        promise.resolve(isGenerationBusy())
    }

    fun isModelLoaded(promise: Promise) {
        promise.resolve(isModelLoadedSync())
    }

    fun getContextUsage(promise: Promise) {
        val conv = conversation
        val tokenCount = if (conv == null || !conv.isAlive) {
            0
        } else if (isGenerationActive()) {
            lastKnownTokenCount
        } else {
            try {
                conv.getTokenCount().also { lastKnownTokenCount = it }
            } catch (t: Throwable) {
                Log.w(TAG, "getTokenCount failed: ${t.message}")
                lastKnownTokenCount
            }
        }
        promise.resolve(Arguments.createMap().apply {
            putInt("tokenCount", tokenCount)
            putInt("maxTokens", activeMaxTokens)
            putBoolean("isLoaded", isLoaded && conv != null)
            putDouble("epoch", conversationGenerationEpoch.get().toDouble())
        })
    }

    fun getModelMetadata(modelPath: String, promise: Promise) {
        coroutineScope.launch(Dispatchers.IO) {
            try {
                val ctx = requireAppContext()
                val targetPath = when {
                    modelPath.isBlank() -> currentModelPath.orEmpty()
                    modelPath.startsWith("/") || modelPath.startsWith("file:") -> modelPath.removePrefix("file://")
                    else -> File(getModelsDir(ctx), modelPath).absolutePath
                }
                val meta = if (targetPath.isNotBlank() && targetPath == currentModelPath && activeModelMetadata != null) {
                    activeModelMetadata
                } else if (targetPath.isNotBlank() && File(targetPath).exists()) {
                    ModelTemplateProbe.inspectModel(targetPath)
                } else {
                    null
                }
                if (meta == null) {
                    promise.resolve(null)
                    return@launch
                }
                promise.resolve(Arguments.createMap().apply {
                    putString("modelType", meta.modelType)
                    putInt("maxContextTokens", meta.maxContextTokens)
                    putBoolean("isDynamicContext", meta.isDynamicContext)
                    putBoolean("supportsVision", meta.supportsVision)
                    putBoolean("supportsAudio", meta.supportsAudio)
                    putBoolean("supportsThinking", meta.supportsThinking)
                    putBoolean("supportsFunctionCalling", meta.supportsFunctionCalling)
                    putBoolean("hasSpeculativeDecoding", meta.hasSpeculativeDecoding)
                    putDouble("defaultTemperature", meta.defaultTemperature)
                    putInt("defaultTopK", meta.defaultTopK)
                    putDouble("defaultTopP", meta.defaultTopP)
                    putArray("supportedTextBackends", Arguments.createArray().apply {
                        meta.supportedTextBackends.forEach { pushString(it) }
                    })
                    putArray("supportedVisionBackends", Arguments.createArray().apply {
                        meta.supportedVisionBackends.forEach { pushString(it) }
                    })
                    putArray("supportedAudioBackends", Arguments.createArray().apply {
                        meta.supportedAudioBackends.forEach { pushString(it) }
                    })
                    putInt("filenameContextCap", meta.filenameContextCap)
                    meta.quantizationHint?.let { putString("quantizationHint", it) }
                    meta.npuBrand?.let { putString("npuBrand", it) }
                    meta.socName?.let { putString("socName", it) }
                })
            } catch (t: Throwable) {
                Log.w(TAG, "getModelMetadata failed: ${t.message}")
                promise.resolve(null)
            }
        }
    }

    fun scanDeviceCapabilities(forceRefresh: Boolean, promise: Promise) {
        coroutineScope.launch(Dispatchers.IO) {
            try {
                val snapshot = DeviceCapabilityScanner.scan(requireAppContext(), forceRefresh)
                promise.resolve(DeviceCapabilityScanner.toWritableMap(snapshot))
            } catch (t: Throwable) {
                Log.w(TAG, "scanDeviceCapabilities failed: ${t.message}")
                promise.reject("ERR_DEVICE_SCAN", t.message ?: "Failed to scan device capabilities", t)
            }
        }
    }

    fun scanModelFile(
        pathOrUri: String,
        fileName: String,
        requestedBackend: String,
        requestedContextCap: Int,
        promise: Promise,
    ) {
        coroutineScope.launch(Dispatchers.IO) {
            try {
                val report = ExternalModelScanner.scanPathOrUri(
                    context = requireAppContext(),
                    pathOrUri = pathOrUri,
                    fileName = fileName,
                    requestedBackend = requestedBackend,
                    requestedContextCap = requestedContextCap,
                )
                promise.resolve(ExternalModelScanner.toWritableMap(report))
            } catch (t: Throwable) {
                Log.w(TAG, "scanModelFile failed: ${t.message}")
                promise.reject("ERR_MODEL_SCAN", t.message ?: "Failed to scan model file", t)
            }
        }
    }

    @OptIn(ExperimentalApi::class)
    fun runBenchmark(configJson: String, promise: Promise) {
        if (LiveTalkCoordinator.isActiveConversationOrLoading() || isGenerationBusy() || isInitializing.get()) {
            promise.reject("ERR_BUSY", "Stop active generation or Live Talk before benchmarking.")
            return
        }
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    val obj = if (configJson.isBlank()) JSONObject() else JSONObject(configJson)
                    val rawPath = obj.optString("modelPath", currentModelPath.orEmpty()).removePrefix("file://").trim()
                    val ctx = requireAppContext()
                    val file = if (rawPath.startsWith("/")) File(rawPath) else File(getModelsDir(ctx), rawPath)
                    if (!file.exists() || !file.isFile || file.length() <= 0L) {
                        promise.reject("ERR_NOT_FOUND", "Benchmark model file not found.")
                        return@withLock
                    }
                    val rawBackend = obj.optString("backend", activeBackend).ifBlank { "CPU" }.uppercase()
                    val prefill = obj.optInt("prefillTokens", 128).coerceIn(16, 1024)
                    val decode = obj.optInt("decodeTokens", 64).coerceIn(16, 512)
                    val maxTokens = obj.optInt("maxTokens", 2048).coerceIn(512, MAX_NUM_TOKENS)
                    val inspectedMeta = ExternalModelScanner.inspectCachedMetadata(file).first
                    val reqBackend = if (rawBackend == "AUTO") {
                        inspectedMeta?.supportedTextBackends?.firstOrNull { it != "NPU" }
                            ?: inspectedMeta?.supportedTextBackends?.firstOrNull()
                            ?: "CPU"
                    } else {
                        rawBackend
                    }
                    if (isLoaded) {
                        awaitSessionAndRecreateLocked(currentSession, clearSpecToDefault = true)
                        releaseEngineResources("benchmark")
                    }
                    val cacheDirPath = AppCacheManager.getOrCreateModelCacheDir(
                        ctx,
                        file,
                        DeviceCapabilityScanner.LITERTLM_RUNTIME_VERSION,
                        reqBackend,
                    ).absolutePath
                    val prevBenchmarkFlag = ExperimentalFlags.enableBenchmark
                    ExperimentalFlags.enableBenchmark = true
                    val info = try {
                        benchmark(
                            modelPath = file.absolutePath,
                            backend = createBackend(reqBackend),
                            prefillTokens = prefill,
                            decodeTokens = decode,
                            cacheDir = cacheDirPath,
                            maxNumTokens = maxTokens,
                        )
                    } finally {
                        ExperimentalFlags.enableBenchmark = prevBenchmarkFlag
                    }
                    promise.resolve(Arguments.createMap().apply {
                        putDouble("initTimeInSecond", info.initTimeInSecond)
                        putDouble("timeToFirstTokenInSecond", info.timeToFirstTokenInSecond)
                        putInt("lastPrefillTokenCount", info.lastPrefillTokenCount)
                        putInt("lastDecodeTokenCount", info.lastDecodeTokenCount)
                        putDouble("lastPrefillTokensPerSecond", info.lastPrefillTokensPerSecond)
                        putDouble("lastDecodeTokensPerSecond", info.lastDecodeTokensPerSecond)
                        putInt("maxNumTokens", info.maxNumTokens)
                        putString("backend", reqBackend)
                    })
                }
            } catch (t: Throwable) {
                Log.e(TAG, "runBenchmark failed: ${t.message}", t)
                promise.reject("ERR_BENCHMARK", t.message ?: "Benchmark failed", t)
            }
        }
    }

    fun resetConversation(promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    val eng = engine
                    if (eng == null || !eng.isInitialized() || !isLoaded) {
                        promise.reject("ERR_NOT_LOADED", "No model is loaded.")
                        return@withLock
                    }
                    awaitSessionAndRecreateLocked(
                        targetSession = currentSession,
                        clearSpecToDefault = true
                    )
                    isLiveSpecActive = false
                    currentSession = null
                    scheduleIdleUnload()
                    promise.resolve(true)
                }
            } catch (e: Exception) {
                Log.e(TAG, "resetConversation failed: ${e.message}", e)
                promise.reject("ERR_RESET", e.message, e)
            }
        }
    }

    fun configureConversation(configJson: String, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    check(!isInitializing.get()) { "A model is currently being loaded. Please wait." }
                    val eng = engine
                    if (eng == null || !eng.isInitialized() || !isLoaded) {
                        promise.reject("ERR_NOT_LOADED", "No model is loaded.")
                        return@withLock
                    }
                    val spec = parseConversationSpec(configJson)
                    isLiveSpecActive = false
                    awaitSessionAndRecreateLocked(
                        targetSession = currentSession,
                        overrideSpec = spec,
                        clearSpecToDefault = false
                    )
                    currentSession = null
                    activeLiveConversationSpec = spec
                    conversationNeedsReset = false
                    scheduleIdleUnload()
                    promise.resolve(true)
                }
            } catch (e: Throwable) {
                Log.e(TAG, "configureConversation failed: ${e.message}", e)
                promise.reject("ERR_CONFIGURE_CONVERSATION", e.message, e)
            }
        }
    }

    fun runStatelessTurn(
        prompt: String,
        configJson: String,
        requestId: String,
        promise: Promise
    ) {
        if (engine == null || !isLoaded) {
            promise.reject("ERR_NOT_LOADED", "No LiteRT-LM model is currently loaded in memory.")
            return
        }
        if (isInitializing.get()) {
            promise.reject("ERR_BUSY", "A model is currently being loaded. Please wait.")
            return
        }
        if (isGenerationBusy()) {
            promise.reject("ERR_ALREADY_GENERATING", "Model is already generating a response.")
            return
        }

        cancelScheduledUnloads()
        val settled = AtomicBoolean(false)
        val previous = currentSession
        val session = GenerationSession(isLiveTurn = false, requestId = requestId)
        currentSession = session

        val job = coroutineScope.launch(actorDispatcher, start = CoroutineStart.LAZY) {
            var resolvedOutput: String? = null
            var rejectCode: String? = null
            var rejectMessage: String? = null
            var rejectCause: Throwable? = null

            try {
                lifecycleMutex.withLock {
                    val eng = engine
                    if (eng == null || !eng.isInitialized() || !isLoaded) {
                        rejectCode = "ERR_NOT_LOADED"
                        rejectMessage = "No model is loaded."
                        return@withLock
                    }
                    if (session.stop.get()) {
                        session.pendingStart.set(false)
                        rejectCode = "ERR_CANCELLED"
                        rejectMessage = "Request cancelled"
                        return@withLock
                    }

                    awaitSessionAndRecreateLocked(
                        targetSession = if (previous !== session) previous else null,
                        clearSpecToDefault = isLiveSpecActive
                    )
                    isLiveSpecActive = false
                    activeLiveConversationSpec = null

                    val spec = parseConversationSpec(
                        configJson = configJson,
                        defaultDisableThinking = true,
                        defaultTemp = 0.0,
                        defaultTools = false
                    ).copy(enableTools = false)

                    val responseBuf = StringBuilder()
                    var truncatedByLength = false

                    try {
                        closeConversationSafely()
                        val ephemeralConv = createConfiguredConversation(eng, spec, catalog = null)
                        conversation = ephemeralConv
                        session.pendingStart.set(false)

                        try {
                            ephemeralConv.sendMessageAsync(Message.user(Contents.of(Content.Text(prompt)))).collect { part ->
                                if (session.stop.get()) return@collect
                                val chunk = part.toString()
                                if (chunk.isNotEmpty()) {
                                    responseBuf.append(chunk)
                                    if (responseBuf.length >= 1500) {
                                        truncatedByLength = true
                                        cancelProcessSafely(ephemeralConv)
                                    }
                                }
                            }
                        } catch (e: CancellationException) {
                            if (session.stop.get() || !truncatedByLength) {
                                throw e
                            }
                        }

                        if (session.stop.get()) {
                            rejectCode = "ERR_CANCELLED"
                            rejectMessage = "Request cancelled"
                        } else {
                            resolvedOutput = responseBuf.toString()
                        }
                    } finally {
                        session.pendingStart.set(false)
                        withContext(NonCancellable) {
                            closeConversationSafely()
                            if (isLoaded && eng.isInitialized()) {
                                runCatching {
                                    conversation = createConfiguredConversation(eng, null, catalog = null)
                                    activeLiveConversationSpec = null
                                    isLiveSpecActive = false
                                    conversationNeedsReset = false
                                }
                            }
                            if (currentSession === session) {
                                currentSession = null
                            }
                        }
                    }
                }
            } catch (e: CancellationException) {
                rejectCode = "ERR_CANCELLED"
                rejectMessage = "Request cancelled"
            } catch (t: Throwable) {
                Log.e(TAG, "runStatelessTurn failed: ${t.message}", t)
                rejectCode = "ERR_STATELESS_TURN"
                rejectMessage = t.message ?: "Stateless turn failed"
                rejectCause = t
            } finally {
                session.pendingStart.set(false)
                if (currentSession === session) {
                    currentSession = null
                }
                if (pendingThermalUnload && !LiveTalkCoordinator.isActiveConversationOrLoading() && !isInitializing.get()) {
                    coroutineScope.launch(actorDispatcher) {
                        lifecycleMutex.withLock {
                            if (isLoaded && !isGenerationActive() && !isInitializing.get()) {
                                releaseEngineResources("thermal")
                            }
                        }
                    }
                } else {
                    scheduleIdleUnload()
                }
            }

            if (settled.compareAndSet(false, true)) {
                val out = resolvedOutput
                if (out != null) {
                    promise.resolve(out)
                } else {
                    promise.reject(
                        rejectCode ?: "ERR_STATELESS_TURN",
                        rejectMessage ?: "Stateless turn failed",
                        rejectCause
                    )
                }
            }
        }
        session.job = job
        job.start()
    }

    internal suspend fun runOpenAiCompletionTurn(
        systemInstruction: String?,
        history: List<Pair<String, String>>,
        userPrompt: String,
        temperature: Double,
        topK: Int?,
        topP: Double?,
        onDelta: (String) -> Unit
    ): String {
        if (engine == null || !isLoaded) {
            throw IllegalStateException("NO_MODEL_LOADED")
        }
        if (isInitializing.get() || isGenerationBusy()) {
            throw IllegalStateException("ENGINE_BUSY")
        }
        cancelScheduledUnloads()
        return withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                val eng = engine
                if (eng == null || !eng.isInitialized() || !isLoaded) {
                    throw IllegalStateException("NO_MODEL_LOADED")
                }
                if (isGenerationBusy()) {
                    throw IllegalStateException("ENGINE_BUSY")
                }
                val spec = LiveConversationSpec(
                    systemInstruction = systemInstruction,
                    initialMessages = history.map { (role, text) -> LiveTurnMessage(role, text) },
                    disableThinking = true,
                    temperature = temperature,
                    topK = topK,
                    topP = topP,
                    enableTools = false
                )
                val responseBuf = StringBuilder()
                try {
                    closeConversationSafely()
                    val ephemeralConv = createConfiguredConversation(eng, spec, catalog = null)
                    conversation = ephemeralConv
                    ephemeralConv.sendMessageAsync(Message.user(Contents.of(Content.Text(userPrompt)))).collect { part ->
                        val chunk = part.toString()
                        if (chunk.isNotEmpty()) {
                            responseBuf.append(chunk)
                            onDelta(chunk)
                        }
                    }
                    responseBuf.toString()
                } finally {
                    withContext(NonCancellable) {
                        closeConversationSafely()
                        if (isLoaded && eng.isInitialized()) {
                            runCatching {
                                conversation = createConfiguredConversation(eng, null, catalog = null)
                                activeLiveConversationSpec = null
                                isLiveSpecActive = false
                                conversationNeedsReset = false
                            }
                        }
                    }
                }
            }
        }
    }

    fun unloadModel(promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    check(!LiveTalkCoordinator.isActiveConversationOrLoading()) {
                        "End the active Live Talk session before unloading the model"
                    }
                    val stopped = stopGenerationAndAwait()
                    if (!stopped) {
                        Log.w(TAG, "Proceeding with unload after generation stop timeout")
                    }
                    releaseEngineResources()
                    promise.resolve(true)
                }
            } catch (e: Exception) {
                promise.reject("ERR_UNLOAD", e.message, e)
            }
        }
    }

    // -------------------------------------------------------------------------
    // Live Audio Talk & Background Assistant Engine Actor Entry Points
    // -------------------------------------------------------------------------

    private fun prepareLoadedModelLocked(
        systemInstruction: String?,
        seedHistory: List<LiveTurnMessage>,
        disableVision: Boolean,
        disableAudio: Boolean,
        enableTools: Boolean,
        useAssistantToolCatalog: Boolean = false
    ): LivePrepareResult {
        val eng = engine
        val modelPath = currentModelPath
        if (eng == null || !eng.isInitialized() || !isLoaded || modelPath == null) {
            return LivePrepareResult(false, false, "", 0, errorMessage = "No LiteRT-LM model is currently loaded.")
        }

        val spec = LiveConversationSpec(
            systemInstruction = systemInstruction,
            initialMessages = seedHistory,
            disableThinking = true,
            enableTools = enableTools,
            useAssistantToolCatalog = useAssistantToolCatalog
        )

        val needReloadForVision = disableVision && activeIsVision
        val needReloadForAudio = disableAudio && activeIsAudio

        if (needReloadForVision || needReloadForAudio) {
            val file = File(modelPath)
            if (file.exists() && file.length() > 0L) {
                val savedBackendChain = currentBackendChain
                val savedMaxTokens = activeMaxTokens
                val savedReqVision = requestedIsVision
                val savedReqAudio = requestedIsAudio
                val savedWasAssistant = engineLoadedByAssistant

                releaseEngineResources()
                requestedIsVision = savedReqVision
                requestedIsAudio = savedReqAudio

                initializeEngineWithFallbacksLocked(
                    file = file,
                    backendChain = savedBackendChain,
                    wantVision = !disableVision && savedReqVision,
                    wantAudio = !disableAudio && savedReqAudio,
                    effectiveMaxTokens = savedMaxTokens,
                    convSpec = spec
                )
                engineLoadedByAssistant = savedWasAssistant
                isLiveSpecActive = true
                return LivePrepareResult(
                    ready = true,
                    hasAudioBackend = activeIsAudio,
                    backend = activeBackend,
                    maxTokens = activeMaxTokens,
                    modelPath = file.absolutePath
                )
            }
        }

        closeConversationSafely()
        conversation = createConfiguredConversation(eng, spec)
        activeLiveConversationSpec = spec
        isLiveSpecActive = true
        conversationNeedsReset = false
        return LivePrepareResult(
            ready = true,
            hasAudioBackend = activeIsAudio,
            backend = activeBackend,
            maxTokens = activeMaxTokens,
            modelPath = modelPath
        )
    }

    internal suspend fun prepareForLiveTalk(
        systemInstruction: String?,
        seedHistory: List<LiveTurnMessage>,
        disableVision: Boolean = true,
        disableAudio: Boolean = true,
        enableTools: Boolean = true
    ): LivePrepareResult = withContext(actorDispatcher) {
        lifecycleMutex.withLock {
            if (!isModelLoadedSync()) {
                return@withLock LivePrepareResult(false, false, "", 0, errorMessage = "No LiteRT-LM model is loaded.")
            }
            awaitSessionAndRecreateLocked(currentSession)
            currentSession = null
            prepareLoadedModelLocked(
                systemInstruction = systemInstruction,
                seedHistory = seedHistory,
                disableVision = disableVision,
                disableAudio = disableAudio,
                enableTools = enableTools
            )
        }
    }

    /**
     * Loads the configured Default Assistant Model if not already loaded (with `wantVision = false`
     * and `wantAudio = false`, since Device STT is the primary speech input path), or prepares the
     * matching already-loaded engine for a Live Talk conversation.
     */
    internal suspend fun ensureAssistantModelLoaded(
        config: LiveAssistantConfigStore.AssistantConfig,
        systemInstruction: String?,
        seedHistory: List<LiveTurnMessage>,
        enableTools: Boolean = true,
        useAssistantToolCatalog: Boolean = true
    ): LivePrepareResult = withContext(actorDispatcher) {
        if (!isInitializing.compareAndSet(false, true)) {
            // Another initialization is in flight; serialize behind lifecycleMutex and inspect result.
            return@withContext lifecycleMutex.withLock {
                if (isModelLoadedSync()) {
                    awaitSessionAndRecreateLocked(currentSession)
                    currentSession = null
                    prepareLoadedModelLocked(
                        systemInstruction = systemInstruction,
                        seedHistory = seedHistory,
                        disableVision = true,
                        disableAudio = true,
                        enableTools = enableTools,
                        useAssistantToolCatalog = useAssistantToolCatalog
                    )
                } else {
                    LivePrepareResult(false, false, "", 0, errorMessage = "Model initialization did not complete.")
                }
            }
        }

        try {
            lifecycleMutex.withLock {
                awaitSessionAndRecreateLocked(
                    targetSession = currentSession,
                    clearSpecToDefault = true,
                    resetIfCancelled = false
                )
                currentSession = null

                val targetRawPath = config.defaultModelPath.trim()
                val ctx = requireAppContext()
                val targetFile = if (targetRawPath.isNotEmpty()) {
                    if (targetRawPath.startsWith("/") || targetRawPath.startsWith("file:")) {
                        File(targetRawPath.removePrefix("file://"))
                    } else {
                        File(getModelsDir(ctx), targetRawPath)
                    }
                } else {
                    null
                }

                // If the desired assistant model (or when none configured, any loaded model) is already loaded, reuse it.
                val loadedPath = currentModelPath
                if (isModelLoadedSync() && loadedPath != null &&
                    (targetFile == null || targetFile.absolutePath == loadedPath)
                ) {
                    return@withLock prepareLoadedModelLocked(
                        systemInstruction = systemInstruction,
                        seedHistory = seedHistory,
                        disableVision = true,
                        disableAudio = true,
                        enableTools = enableTools,
                        useAssistantToolCatalog = useAssistantToolCatalog
                    )
                }

                if (targetFile != null && targetFile.exists() && !targetFile.canRead()) {
                    return@withLock LivePrepareResult(
                        ready = false,
                        hasAudioBackend = false,
                        backend = "",
                        maxTokens = 0,
                        errorMessage = "Storage permission is required to read assistant model at ${targetFile.absolutePath}. Please allow All Files Access."
                    )
                }

                if (targetFile == null || !targetFile.exists() || targetFile.length() == 0L) {
                    if (isModelLoadedSync()) {
                        return@withLock prepareLoadedModelLocked(
                            systemInstruction = systemInstruction,
                            seedHistory = seedHistory,
                            disableVision = true,
                            disableAudio = true,
                            enableTools = enableTools,
                            useAssistantToolCatalog = useAssistantToolCatalog
                        )
                    }
                    return@withLock LivePrepareResult(
                        ready = false,
                        hasAudioBackend = false,
                        backend = "",
                        maxTokens = 0,
                        errorMessage = "No downloaded Assistant model is configured. Select one in Settings -> Assistant Mode."
                    )
                }

                releaseEngineResources("replace")

                val effectiveMaxTokens = resolveEffectiveMaxTokens(targetFile, config.effectiveMaxTokens)
                val configuredBackend = config.defaultBackend.ifBlank { "AUTO" }
                val allowedSet = config.defaultSupportedBackends.map { it.uppercase() }.toSet()
                val rawChain = if (configuredBackend.equals("AUTO", ignoreCase = true) && "NPU" in allowedSet) {
                    listOf("NPU", "GPU", "CPU")
                } else {
                    resolveBackendChain(configuredBackend)
                }
                val baseChain = if (thermalAutoCooldown && currentThermalStatus.get() >= 3 && "CPU" in allowedSet) {
                    listOf("CPU")
                } else {
                    rawChain
                }
                val backendChain = if (allowedSet.isNotEmpty()) {
                    baseChain.filter { it in allowedSet }.ifEmpty {
                        listOfNotNull(allowedSet.firstOrNull()).ifEmpty { listOf("CPU") }
                    }
                } else {
                    baseChain
                }

                val spec = LiveConversationSpec(
                    systemInstruction = systemInstruction,
                    initialMessages = seedHistory,
                    disableThinking = true,
                    enableTools = enableTools,
                    useAssistantToolCatalog = useAssistantToolCatalog
                )

                currentBackend = configuredBackend
                currentBackendChain = backendChain
                requestedIsVision = false
                requestedIsAudio = false

                val outcome = initializeEngineWithFallbacksLocked(
                    file = targetFile,
                    backendChain = backendChain,
                    wantVision = false,
                    wantAudio = false,
                    effectiveMaxTokens = effectiveMaxTokens,
                    convSpec = spec
                )
                engineLoadedByAssistant = true
                isLiveSpecActive = true

                val wasFallback = (!outcome.backend.equals(configuredBackend, ignoreCase = true) &&
                    !configuredBackend.equals("AUTO", ignoreCase = true)) || outcome.contextDowngraded
                eventSink?.emitModelLoaded(
                    targetFile.absolutePath,
                    configuredBackend,
                    outcome.backend,
                    wasFallback,
                    outcome.maxTokens,
                    outcome.isVision,
                    outcome.isAudio,
                    outcome.visionDowngraded,
                    outcome.audioDowngraded,
                    outcome.contextDowngraded,
                    outcome.fallbackReason,
                    outcome.attemptCount,
                )

                LivePrepareResult(
                    ready = true,
                    hasAudioBackend = false,
                    backend = outcome.backend,
                    maxTokens = outcome.maxTokens,
                    modelPath = targetFile.absolutePath
                )
            }
        } catch (t: Throwable) {
            Log.e(TAG, "ensureAssistantModelLoaded failed: ${t.message}", t)
            LivePrepareResult(
                ready = false,
                hasAudioBackend = false,
                backend = "",
                maxTokens = 0,
                errorMessage = t.message ?: "Failed to initialize assistant model"
            )
        } finally {
            isInitializing.set(false)
        }
    }

    /**
     * Speculatively pre-loads the assistant model on background wake partial match when
     * Keep Model Warm is OFF so loading overlaps with the trailing user command.
     */
    internal fun prewarmAssistantModelAsync(config: LiveAssistantConfigStore.AssistantConfig) {
        if (thermalAutoCooldown && currentThermalStatus.get() >= 3) {
            Log.i(TAG, "Skipping assistant prewarm while thermal status is elevated (${currentThermalStatus.get()})")
            return
        }
        val rawPath = config.defaultModelPath.trim()
        if (rawPath.isBlank()) return
        if (prewarmJob?.isActive == true) return
        val ctx = appContext
        val resolvedPath = if (ctx == null || rawPath.startsWith("/") || rawPath.startsWith("file:")) {
            rawPath.removePrefix("file://")
        } else {
            File(getModelsDir(ctx), rawPath).absolutePath
        }
        val existingPath = currentModelPath
        if (isModelLoadedSync() && existingPath == resolvedPath) return

        prewarmJob = coroutineScope.launch {
            val langKey = config.language
            val instruction = config.spokenInstructions[langKey]
                ?: config.spokenInstructions["auto"]
            ensureAssistantModelLoaded(
                config = config,
                systemInstruction = instruction,
                seedHistory = emptyList(),
                enableTools = config.toolsEnabledInBackground && config.defaultSupportsFunctionCalling,
                useAssistantToolCatalog = true
            )
        }
    }

    internal suspend fun unloadAssistantModelIfIdle(onlyIfLoadedByAssistant: Boolean = true): Boolean {
        return withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                if (isGenerationActive() || isInitializing.get()) {
                    return@withLock false
                }
                if (onlyIfLoadedByAssistant && !engineLoadedByAssistant) {
                    return@withLock false
                }
                releaseEngineResources()
                true
            }
        }
    }

    internal fun cancelLiveGenerationNow() {
        currentSession?.let { active ->
            if (active.isLiveTurn) {
                active.stop.set(true)
                AgentToolBridge.cancel(active.requestId)
                conversationNeedsReset = true
                cancelProcessSafely(conversation)
            }
        }
    }

    internal suspend fun stopAndRebuildLiveConversation(
        systemInstruction: String?,
        committedHistory: List<LiveTurnMessage>,
        disableThinking: Boolean = true,
        enableTools: Boolean = true,
        useAssistantToolCatalog: Boolean = false
    ): Boolean {
        currentSession?.let { active ->
            active.stop.set(true)
            conversationNeedsReset = true
            cancelProcessSafely(conversation)
        }
        return withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                val eng = engine
                if (eng == null || !eng.isInitialized() || !isLoaded) {
                    return@withLock false
                }
                val spec = LiveConversationSpec(
                    systemInstruction = systemInstruction,
                    initialMessages = committedHistory,
                    disableThinking = disableThinking,
                    enableTools = enableTools,
                    useAssistantToolCatalog = useAssistantToolCatalog
                )
                awaitSessionAndRecreateLocked(
                    targetSession = currentSession,
                    overrideSpec = spec
                )
                isLiveSpecActive = true
                currentSession = null
                true
            }
        }
    }

    internal suspend fun endLiveTalkSession(
        unloadIfLoadedByAssistant: Boolean = false,
        forceUnload: Boolean = false
    ) {
        prewarmJob?.cancel()
        prewarmJob = null
        currentSession?.let { active ->
            if (active.isLiveTurn) {
                active.stop.set(true)
                AgentToolBridge.cancel(active.requestId)
                conversationNeedsReset = true
                cancelProcessSafely(conversation)
            }
        }
        withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                if (!isLoaded || engine == null) return@withLock
                val shouldUnload = forceUnload || (unloadIfLoadedByAssistant && engineLoadedByAssistant)
                if (shouldUnload) {
                    stopGenerationAndAwait(STOP_TIMEOUT_MS)
                    releaseEngineResources("idle")
                    return@withLock
                }
                awaitSessionAndRecreateLocked(
                    targetSession = if (currentSession?.isLiveTurn == true) currentSession else null,
                    clearSpecToDefault = true
                )
                if (currentSession?.isLiveTurn == true) {
                    currentSession = null
                }
                scheduleIdleUnload()
            }
        }
    }

    internal fun sendLiveTextAsync(
        prompt: String,
        listener: LiveGenerationListener
    ): Job {
        return startLiveTurnInternal(prompt, Contents.of(Content.Text(prompt)), listener)
    }

    private fun startLiveTurnInternal(
        prompt: String,
        contents: Contents,
        listener: LiveGenerationListener
    ): Job {
        cancelScheduledUnloads()
        val previous = currentSession
        val session = GenerationSession(isLiveTurn = true)
        currentSession = session

        val job = coroutineScope.launch(actorDispatcher, start = CoroutineStart.LAZY) {
            try {
                var conv: Conversation? = null
                lifecycleMutex.withLock {
                    if (session.stop.get()) {
                        session.pendingStart.set(false)
                        return@withLock
                    }
                    awaitSessionAndRecreateLocked(
                        targetSession = if (previous !== session) previous else null
                    )
                    session.pendingStart.set(false)
                    if (session.stop.get()) {
                        return@withLock
                    }
                    conv = conversation
                }

                if (session.stop.get()) {
                    listener.onCancelled(session.text.toString())
                    return@launch
                }

                val activeConv = conv
                if (activeConv == null || !activeConv.isAlive || !isLoaded) {
                    listener.onError("No LiteRT-LM model is currently loaded.")
                    return@launch
                }

                val sources = streamWithTools(activeConv, prompt, contents, session, onEvidence = listener::onSources) { chunkText ->
                    if (session.stop.get() || chunkText.isEmpty()) return@streamWithTools
                    session.text.append(chunkText)
                    listener.onChunk(chunkText)
                }

                if (session.stop.get()) {
                    listener.onCancelled(session.text.toString())
                } else {
                    listener.onSources(sources)
                    listener.onComplete(session.text.toString())
                }
            } catch (e: CancellationException) {
                listener.onCancelled(session.text.toString())
            } catch (t: Throwable) {
                if (session.stop.get()) {
                    listener.onCancelled(session.text.toString())
                } else {
                    Log.e(TAG, "Live generation failed: ${t.message}", t)
                    listener.onError(t.message ?: "Unknown LiteRT-LM error")
                }
            } finally {
                AgentToolBridge.cancel(session.requestId)
                session.pendingStart.set(false)
                scheduleIdleUnload()
            }
        }
        session.job = job
        job.start()
        return job
    }

    private suspend fun streamWithTools(
        conv: Conversation,
        prompt: String,
        contents: Contents,
        session: GenerationSession,
        onEvidence: (String) -> Unit = {},
        onChunk: (String) -> Unit
    ): String {
        if (ResponseSafety.declineRequest(prompt)) {
            onChunk(ResponseSafety.REFUSAL)
            return "[]"
        }
        val guard = ResponseSafety.Stream()
        try {
            return streamToolLoop(conv, contents, session, onEvidence) { chunk ->
                guard.check(chunk)
                onChunk(chunk)
            }
        } catch (_: ResponseSafety.Blocked) {
            conversationNeedsReset = true
            AgentToolBridge.cancel(session.requestId)
            cancelProcessSafely(conv)
            onChunk("\n\n" + ResponseSafety.REFUSAL)
            return "[]"
        } catch (error: Throwable) {
            conversationNeedsReset = true
            AgentToolBridge.cancel(session.requestId)
            cancelProcessSafely(conv)
            throw error
        }
    }

    private suspend fun streamToolLoop(
        conv: Conversation,
        contents: Contents,
        session: GenerationSession,
        onEvidence: (String) -> Unit,
        onChunk: (String) -> Unit
    ): String {
        var message = Message.user(contents)
        var calls = 0
        var limitNoticeSent = false
        var iteration = 0
        var lastChar: Char? = null
        val sources = linkedMapOf<String, JSONObject>()
        val started = System.nanoTime()
        val mode = if (session.isLiveTurn) "live" else "chat"
        AgentToolsRuntime.beginTurn(session.requestId, mode)
        val allowedToolNames = conversationCatalog?.toolNames().orEmpty()
        while (!session.stop.get()) {
            val requested = mutableListOf<ToolCall>()
            var emittedInIteration = false
            val iterationBuf = StringBuilder()
            val heldBuf = StringBuilder()

            fun flushVisible(fragment: String) {
                if (fragment.isEmpty()) return
                if (iteration > 0 && !emittedInIteration && lastChar != null && !lastChar!!.isWhitespace()) {
                    onChunk("\n\n")
                }
                emittedInIteration = true
                lastChar = fragment.last()
                onChunk(fragment)
            }

            conv.sendMessageAsync(message).collect { part ->
                if (!session.stop.get()) {
                    requested.addAll(part.toolCalls)
                    val text = part.toString()
                    if (text.isNotEmpty()) {
                        iterationBuf.append(text)
                        if (allowedToolNames.isEmpty()) {
                            flushVisible(text)
                        } else {
                            heldBuf.append(text)
                            if (!ToolDialect.mayStartToolMarkup(heldBuf.toString())) {
                                val out = heldBuf.toString()
                                heldBuf.setLength(0)
                                flushVisible(out)
                            }
                        }
                    }
                }
            }
            if (!session.stop.get() && requested.isEmpty() && allowedToolNames.isNotEmpty()) {
                val fallbackCalls = ToolDialect.extractFallbackToolCalls(
                    iterationBuf.toString(),
                    allowedToolNames
                )
                if (fallbackCalls.isNotEmpty()) {
                    fallbackCalls.forEach { parsed ->
                        requested.add(ToolCall(parsed.name, parsed.arguments))
                    }
                    val cleanedVisible = ToolDialect.stripToolMarkup(heldBuf.toString())
                    heldBuf.setLength(0)
                    flushVisible(cleanedVisible)
                }
            }
            if (heldBuf.isNotEmpty() && !session.stop.get()) {
                val trailing = heldBuf.toString()
                heldBuf.setLength(0)
                flushVisible(trailing)
            }
            if (session.stop.get() || requested.isEmpty()) break
            iteration++
            val overToolLimit = calls + requested.size > 8 || System.nanoTime() - started >= 120_000_000_000L
            val available = activeMaxTokens - conv.getTokenCount() - 768
            val budget = minOf(16000, (available - 256) / requested.size)
            val lowBudget = budget < 256
            if (overToolLimit || lowBudget) {
                if (limitNoticeSent || available <= 128) {
                    if (session.text.isEmpty() && sources.isEmpty()) {
                        throw IllegalStateException(
                            if (lowBudget) "ERR_LOW_CONTEXT_BUDGET"
                            else "ERR_TOOL_LIMIT_REACHED"
                        )
                    }
                    break
                }
                limitNoticeSent = true
                val limitPayload = JSONObject()
                    .put("status", "limit_reached")
                    .put("reason", if (lowBudget) "low_budget" else "tool_limit")
                val limitResponses = requested.map { call ->
                    Content.ToolResponse(call.name, AgentToolBridge.responseValue(limitPayload))
                }
                message = Message.tool(Contents.of(limitResponses))
                continue
            }
            val responses = requested.map { call ->
                calls++
                val json = AgentToolsRuntime.requestTool(
                    generationId = session.requestId,
                    name = call.name,
                    arguments = JSONObject(call.arguments).toString(),
                    maxResultBytes = budget,
                    mode = mode
                ) { !session.stop.get() && currentSession === session }
                val result = JSONObject(json)
                val refs = result.optJSONArray("sources")
                if (refs != null) {
                    for (index in 0 until minOf(25, refs.length())) {
                        val source = refs.optJSONObject(index) ?: continue
                        val url = source.optString("url")
                        if (url.startsWith("https://") && url.length <= 2048 && sources.size < 25) {
                            sources[url] = source
                        }
                    }
                }
                if (!session.stop.get() && sources.isNotEmpty()) {
                    onEvidence(JSONArray(sources.values).toString())
                }
                Content.ToolResponse(call.name, AgentToolBridge.responseValue(result))
            }
            if (session.stop.get()) break
            message = Message.tool(Contents.of(responses))
        }
        if (session.stop.get() || sources.isEmpty()) return ""
        return JSONArray(sources.values).toString()
    }

    /**
     * Called when [LLMModule.invalidate] runs on React bridge teardown.
     * Preserves the engine & actor if Live Talk / Assistant standby is active.
     */
    fun onUiModuleInvalidated() {
        val activeConv = LiveTalkCoordinator.isActiveConversationOrLoading()
        if (activeConv) {
            Log.i(TAG, "Preserving LLMEngineRuntime across React UI teardown because background service is active")
            return
        }
        val cfg = appContext?.let { LiveAssistantConfigStore.loadConfig(it) }
        val keepStandbyWarm = LiveTalkCoordinator.isSessionOrStandbyActive() && cfg?.keepModelWarm == true
        if (keepStandbyWarm) {
            Log.i(TAG, "Preserving warm Assistant model across React UI teardown")
            return
        }
        try {
            runBlocking(actorDispatcher) {
                withTimeoutOrNull(4000L) {
                    stopGenerationAndAwait(3000L)
                }
                releaseEngineResources()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "onUiModuleInvalidated cleanup failed: ${t.message}")
        }
    }
}
