package com.ashish.technologies.aotg.turbo_modules.llm

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.util.Log
import com.ashish.technologies.aotg.NativeLLMSpec
import com.ashish.technologies.aotg.services.AgentForegroundService
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAudioModule
import com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolBridge
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

class LLMModule(
    private val reactContext: ReactApplicationContext
) : NativeLLMSpec(reactContext) {

    companion object {
        const val NAME = "LLM"
        private const val TAG = "LLMModule"

        /**
         * Hard cap on the KV-cache (prompt + response tokens) per conversation.
         * Bounds native memory and lets JS reason about remaining context budget.
         */
        private const val MAX_NUM_TOKENS = 16384

        /** How long to wait for native inference to wind down after cancelProcess(). */
        private const val STOP_TIMEOUT_MS = 8000L

        // Event Names
        const val EVENT_ON_TOKEN = "onToken"
        const val EVENT_ON_GENERATION_COMPLETE = "onGenerationComplete"
        const val EVENT_ON_GENERATION_ERROR = "onGenerationError"
        const val EVENT_ON_GENERATION_STOPPED = "onGenerationStopped"
        const val EVENT_ON_MODEL_LOADED = "onModelLoaded"

        // Download & Export Events
        const val EVENT_ON_DOWNLOAD_PROGRESS = "onDownloadProgress"
        const val EVENT_ON_DOWNLOAD_COMPLETE = "onDownloadComplete"
        const val EVENT_ON_DOWNLOAD_ERROR = "onDownloadError"
        const val EVENT_ON_DOWNLOAD_CANCELLED = "onDownloadCancelled"
        const val EVENT_ON_EXPORT_PROGRESS = "onExportProgress"

        private const val EXPORT_DOC_REQUEST_CODE = 9042

        @Volatile
        internal var activeInstance: LLMModule? = null
            private set
    }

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
        val maxTokens: Int
    )

    private data class LiveConversationSpec(
        val systemInstruction: String?,
        val initialMessages: List<LiveTurnMessage>,
        val disableThinking: Boolean,
        val temperature: Double = 0.7,
        val enableTools: Boolean = true
    )

    private val executor: ExecutorService = Executors.newCachedThreadPool()
    private val actorExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "AOTG-EngineActor").apply { isDaemon = true }
    }
    private val actorDispatcher: CoroutineDispatcher = actorExecutor.asCoroutineDispatcher()
    private val coroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val mainHandler = Handler(Looper.getMainLooper())

    private val exportLock = Any()
    private var pendingExportPromise: Promise? = null
    private var pendingExportSourcePath: String? = null
    private var pendingExportFileName: String? = null
    private val isExportCopying = AtomicBoolean(false)

    private val exportActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
            if (requestCode != EXPORT_DOC_REQUEST_CODE) return

            val exportPromise: Promise?
            val srcPath: String?
            val exportName: String?
            synchronized(exportLock) {
                exportPromise = pendingExportPromise
                srcPath = pendingExportSourcePath
                exportName = pendingExportFileName
                pendingExportPromise = null
                pendingExportSourcePath = null
                pendingExportFileName = null
            }

            if (exportPromise == null) return

            if (resultCode == Activity.RESULT_CANCELED) {
                exportPromise.reject("ERR_CANCELLED", "Export cancelled")
                return
            }

            val targetUri = data?.data
            if (resultCode != Activity.RESULT_OK || targetUri == null || srcPath == null) {
                exportPromise.reject("ERR_EXPORT_MODEL", "No destination file was selected.")
                return
            }

            if (!isExportCopying.compareAndSet(false, true)) {
                exportPromise.reject("ERR_EXPORT_IN_PROGRESS", "A model export is already in progress.")
                return
            }

            startModelExportCopy(srcPath, exportName ?: "model.litertlm", targetUri, exportPromise)
        }
    }

    init {
        activeInstance = this
        reactContext.addActivityEventListener(exportActivityEventListener)
    }

    /**
     * One in-flight generation. Each run owns its own stop flag + buffer so a
     * stopped run that is still winding down natively can never leak tokens
     * into the next run.
     */
    private class GenerationSession(
        val isLiveTurn: Boolean = false,
        val requestId: String = UUID.randomUUID().toString(),
        val ownerId: String = ""
    ) {
        val stop = AtomicBoolean(false)
        val pendingStart = AtomicBoolean(true)
        val text = StringBuilder()
        var job: Job? = null
    }

    @Volatile private var currentSession: GenerationSession? = null
    @Volatile private var agentOwnerId: String? = null

    internal fun hasAgentOwner(): Boolean = agentOwnerId != null
    internal fun ownsAgentSession(taskId: String): Boolean = agentOwnerId == taskId

    private fun requireModelOwner(ownerId: String = "") {
        check((agentOwnerId ?: "") == ownerId) { "The model is reserved by another task" }
    }

    override fun claimAgentSession(taskId: String, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    check(taskId.isNotBlank() && agentOwnerId == null) { "An agent already owns the model" }
                    check(!isInitializing.get() && !isGenerationActive() &&
                        !LiveAudioModule.isLiveSessionRunning && !LiveAudioModule.isLiveSessionStarting) {
                        "Finish the current chat or Live Talk session before starting an agent"
                    }
                    val eng = engine
                    check(isLoaded && eng != null) { "Load a model before starting an agent" }
                    agentOwnerId = taskId
                    try {
                        closeConversationSafely()
                        conversation = createConfiguredConversation(eng, null)
                        activeLiveConversationSpec = null
                        isLiveSpecActive = false
                        conversationNeedsReset = false
                        promise.resolve(true)
                    } catch (error: Throwable) {
                        agentOwnerId = null
                        throw error
                    }
                }
            } catch (error: Throwable) {
                promise.reject("ERR_AGENT_MODEL", error.message, error)
            }
        }
    }

    private suspend fun releaseAgentOwner(taskId: String): Boolean {
        return lifecycleMutex.withLock {
            if (agentOwnerId != taskId) return@withLock false
            check(stopGenerationAndAwait()) { "Agent inference has not stopped yet" }
            val eng = engine
            if (isLoaded && eng != null) {
                closeConversationSafely()
                conversation = createConfiguredConversation(eng, null)
                activeLiveConversationSpec = null
                isLiveSpecActive = false
                conversationNeedsReset = false
            }
            agentOwnerId = null
            // Rebuild with the current chat tool catalog after releasing the exclusive agent lease.
            conversationNeedsReset = true
            true
        }
    }

    override fun releaseAgentSession(taskId: String, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                promise.resolve(releaseAgentOwner(taskId))
            } catch (error: Throwable) {
                promise.reject("ERR_AGENT_RELEASE", error.message, error)
            }
        }
    }

    internal fun releaseAgentSessionAfterService(taskId: String) {
        coroutineScope.launch(actorDispatcher) {
            try {
                releaseAgentOwner(taskId)
            } catch (error: Throwable) {
                Log.e(TAG, "Agent cleanup failed; keeping model reserved", error)
            }
        }
    }

    // Real LiteRT-LM engine
    @Volatile private var engine: Engine? = null
    @Volatile private var conversation: Conversation? = null

    /** Serializes every engine & conversation lifecycle operation via the Engine Actor. */
    private val lifecycleMutex = Mutex()
    private val isInitializing = AtomicBoolean(false)
    @Volatile private var conversationNeedsReset: Boolean = false
    private var conversationCatalog: AgentToolBridge.Catalog? = null
    @Volatile private var activeLiveConversationSpec: LiveConversationSpec? = null
    @Volatile private var isLiveSpecActive: Boolean = false

    // Active Downloads tracker: modelId -> cancellation flag
    private val activeDownloads = ConcurrentHashMap<String, AtomicBoolean>()

    @Volatile private var isLoaded: Boolean = false
    @Volatile private var currentModelPath: String? = null
    private var currentBackend: String = "AUTO"
    private var currentBackendChain: List<String> = listOf("GPU", "CPU")
    @Volatile private var activeBackend: String = "CPU"
    @Volatile private var activeMaxTokens: Int = MAX_NUM_TOKENS
    @Volatile private var activeIsVision: Boolean = false
    @Volatile private var activeIsAudio: Boolean = false
    @Volatile private var requestedIsVision: Boolean = false
    @Volatile private var requestedIsAudio: Boolean = false
    @Volatile private var audioFallbackExhausted: Boolean = false
    private var listenerCount = 0

    /** True while a generation job is alive or scheduled (including post-stop wind-down). */
    private fun isGenerationActive(): Boolean {
        val s = currentSession ?: return false
        return s.pendingStart.get() || s.job?.isActive == true
    }

    /** True while a generation is running and has NOT been asked to stop. */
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
            enableTools = enableTools
        )
    }

    private fun createConfiguredConversation(
        eng: Engine,
        spec: LiveConversationSpec?,
        catalog: AgentToolBridge.Catalog? = if (agentOwnerId == null && spec?.enableTools != false) AgentToolBridge.catalog() else null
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
        val temp = (spec?.temperature ?: 0.7).coerceIn(0.0, 2.0)
        val sampler = SamplerConfig(topK = 40, topP = 0.95, temperature = temp)
        fun buildConfig(includeTools: Boolean, includeThinking: Boolean): ConversationConfig {
            val combinedSystem = listOfNotNull(
                spec?.systemInstruction?.trim()?.takeIf { it.isNotEmpty() },
                if (includeTools) toolInstruction.takeIf { it.isNotEmpty() } else null,
                *extraSystem.toTypedArray()
            ).joinToString("\n\n").trim()
            val sysContents = combinedSystem
                .takeIf { it.isNotEmpty() }
                ?.let { Contents.of(Content.Text(it)) }
            return ConversationConfig(
                systemInstruction = sysContents,
                initialMessages = seedMessages,
                tools = if (includeTools) providers else emptyList(),
                automaticToolCalling = false,
                samplerConfig = sampler,
                thinkingConfig = if (includeThinking && spec?.disableThinking == true) {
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
        }.also { conversationCatalog = effectiveCatalog }
    }

    /**
     * Strictly awaits any running/stopped generation job's completion (`job.join()`)
     * before closing and recreating the [Conversation] at most ONCE. Must be
     * called with [lifecycleMutex] held on the Engine Actor.
     */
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
        val catalog = if (agentOwnerId == null && effectiveNextSpec?.enableTools != false) AgentToolBridge.catalog() else null
        val shouldRecreate =
            eng != null &&
                eng.isInitialized() &&
                isLoaded &&
                ((resetIfCancelled && conversationNeedsReset) || overrideSpec != null ||
                    clearSpecToDefault || catalog != conversationCatalog)

        if (shouldRecreate && eng != null) {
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

    /**
     * Backwards-compatible wrapper used during unload and invalidation.
     */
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

    private fun closeConversationSafely() {
        val conv = conversation
        conversation = null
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

    /**
     * Releases conversation + engine independently (a failure in one must never
     * leak the other) and resets all in-memory state. Must be called with the
     * lifecycle mutex held and with no generation running.
     */
    private fun releaseEngineResources() {
        val before = Debug.getNativeHeapAllocatedSize()
        closeConversationSafely()
        closeEngineSafely()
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
        currentSession = null
        val after = Debug.getNativeHeapAllocatedSize()
        Log.i(TAG, "Engine released. Native heap: ${before / 1048576} MB -> ${after / 1048576} MB")
    }

    /** Called by React Native when the module/bridge is torn down (e.g. dev reload). */
    override fun invalidate() {
        if (activeInstance === this) {
            activeInstance = null
        }
        reactContext.removeActivityEventListener(exportActivityEventListener)
        synchronized(exportLock) {
            pendingExportPromise?.reject("ERR_CANCELLED", "Export cancelled")
            pendingExportPromise = null
            pendingExportSourcePath = null
            pendingExportFileName = null
        }
        try {
            runBlocking(actorDispatcher) {
                withTimeoutOrNull(4000L) {
                    stopGenerationAndAwait(3000L)
                }
                releaseEngineResources()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "invalidate cleanup failed: ${t.message}")
        }
        coroutineScope.cancel()
        actorExecutor.shutdownNow()
        executor.shutdownNow()
        super.invalidate()
    }

    /**
     * Gets or creates the local models directory
     */
    private fun getModelsDir(): File {
        val dir = File(reactContext.filesDir, "models")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /**
     * Return models directory path
     */
    override fun getModelsDirectory(promise: Promise) {
        promise.resolve(getModelsDir().absolutePath)
    }

    /**
     * Check if a model file exists on disk
     */
    override fun checkModelStatus(fileName: String, promise: Promise) {
        try {
            val file = File(getModelsDir(), fileName)
            val exists = file.exists() && file.length() > 0
            val map = Arguments.createMap().apply {
                putBoolean("isDownloaded", exists)
                putString("localPath", if (exists) file.absolutePath else "")
                putDouble("fileSizeBytes", if (exists) file.length().toDouble() else 0.0)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("ERR_CHECK_MODEL", e.message, e)
        }
    }

    private fun resolveLocalSourceFile(path: String): File {
        val cleanPath = if (path.startsWith("file://")) {
            Uri.parse(path).path ?: path.removePrefix("file://")
        } else {
            path
        }
        return File(cleanPath)
    }

    /**
     * Check if an arbitrary file exists on disk and is readable (for validating external/local model paths).
     */
    override fun checkFileExists(path: String, promise: Promise) {
        try {
            if (path.startsWith("content://")) {
                val uri = Uri.parse(path)
                val readable = reactContext.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                    if (afd.length > 0L) true
                    else if (afd.length == 0L) false
                    else afd.createInputStream().use { it.read() != -1 }
                } ?: false
                promise.resolve(readable)
                return
            }
            val file = resolveLocalSourceFile(path)
            promise.resolve(file.exists() && file.isFile && file.length() > 0 && file.canRead())
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    /**
     * Delete a downloaded model file from local storage.
     * If the file backs the currently loaded engine, the engine is unloaded first
     * (serialized with any other lifecycle operation) so we never delete a
     * memory-mapped file under a live engine.
     */
    override fun deleteDownloadedModel(pathOrName: String, promise: Promise) {
        coroutineScope.launch {
            try {
                lifecycleMutex.withLock {
                    requireModelOwner()
                    if (currentModelPath?.endsWith(pathOrName) == true || currentModelPath == pathOrName) {
                        stopGenerationAndAwait()
                        releaseEngineResources()
                    }

                    val file = if (pathOrName.startsWith("/") || pathOrName.startsWith("file:")) {
                        File(pathOrName.removePrefix("file://"))
                    } else {
                        File(getModelsDir(), pathOrName)
                    }

                    if (file.exists()) {
                        promise.resolve(file.delete())
                    } else {
                        promise.resolve(true)
                    }
                }
            } catch (e: Exception) {
                promise.reject("ERR_DELETE_MODEL", e.message, e)
            }
        }
    }

    /**
     * Import a model file from a content:// URI directly into the models directory.
     * Uses ContentResolver streaming to handle multi-GB files without OOM.
     * Returns the absolute path of the resulting file.
     */
    override fun importModelFile(contentUri: String, fileName: String, promise: Promise) {
        coroutineScope.launch {
            try {
                val uri = android.net.Uri.parse(contentUri)
                
                // Attempt to resolve the real absolute path without copying
                val realPath = UriUtils.getPath(reactContext, uri)
                if (realPath != null) {
                    val file = File(realPath)
                    if (file.exists() && file.canRead()) {
                        Log.i(TAG, "Resolved real path for URI: $realPath")
                        promise.resolve(realPath)
                        return@launch
                    }
                }

                // If we couldn't resolve a readable path, we must copy it to our models dir
                Log.w(TAG, "Could not resolve real path for URI, falling back to copy: $contentUri")
                val targetFile = File(getModelsDir(), fileName)

                if (targetFile.exists() && targetFile.length() > 0) {
                    promise.resolve(targetFile.absolutePath)
                    return@launch
                }

                val tempFile = File(getModelsDir(), "$fileName.importing")

                val contentResolver = reactContext.contentResolver
                val inputStream = contentResolver.openInputStream(uri)
                    ?: throw Exception("Cannot read the selected file. The file picker permission may have expired.")

                inputStream.use { input ->
                    FileOutputStream(tempFile).use { output ->
                        val buffer = ByteArray(8192)
                        var bytesRead: Int
                        while (input.read(buffer).also { bytesRead = it } != -1) {
                            output.write(buffer, 0, bytesRead)
                        }
                        output.flush()
                    }
                }

                if (tempFile.length() == 0L) {
                    tempFile.delete()
                    throw Exception("Import resulted in an empty file. The source file may be corrupted.")
                }

                if (!tempFile.renameTo(targetFile)) {
                    tempFile.delete()
                    throw Exception("Could not finalize the imported file.")
                }

                Log.i(TAG, "Model imported (copied): ${targetFile.absolutePath} (${targetFile.length()} bytes)")
                promise.resolve(targetFile.absolutePath)
            } catch (e: Exception) {
                Log.e(TAG, "importModelFile failed: ${e.message}", e)
                promise.reject("ERR_IMPORT_MODEL", e.message ?: "Import failed", e)
            }
        }
    }

    /**
     * Opens the Android Storage Access Framework "Save as" dialog and streams
     * the local model file in 64 KB chunks to the chosen destination URI.
     */
    override fun exportModelFile(sourcePath: String, fileName: String, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            promise.reject("ERR_NO_ACTIVITY", "Cannot open file picker because no active screen was found.")
            return
        }

        val sanitizedFileName = fileName.trim().ifEmpty { "model.litertlm" }
        val isContentSource = sourcePath.startsWith("content://")

        try {
            if (isContentSource) {
                val uri = Uri.parse(sourcePath)
                reactContext.contentResolver.openInputStream(uri)?.close()
                    ?: throw FileNotFoundException("Cannot read selected model file.")
            } else {
                val sourceFile = resolveLocalSourceFile(sourcePath)
                if (!sourceFile.exists() || !sourceFile.isFile || sourceFile.length() <= 0L) {
                    throw FileNotFoundException("No local model file found to export.")
                }
                if (!sourceFile.canRead()) {
                    throw SecurityException("Permission denied reading model file at ${sourceFile.absolutePath}.")
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "exportModelFile source validation failed: ${e.message}", e)
            promise.reject("ERR_EXPORT_MODEL", e.message ?: "Cannot read model file for export.", e)
            return
        }

        synchronized(exportLock) {
            if (pendingExportPromise != null || isExportCopying.get()) {
                promise.reject("ERR_EXPORT_IN_PROGRESS", "A model export is already in progress.")
                return
            }
            pendingExportPromise = promise
            pendingExportSourcePath = sourcePath
            pendingExportFileName = sanitizedFileName
        }

        try {
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/octet-stream"
                putExtra(Intent.EXTRA_TITLE, sanitizedFileName)
            }
            activity.startActivityForResult(intent, EXPORT_DOC_REQUEST_CODE)
        } catch (e: ActivityNotFoundException) {
            synchronized(exportLock) {
                pendingExportPromise = null
                pendingExportSourcePath = null
                pendingExportFileName = null
            }
            promise.reject("ERR_UNAVAILABLE", "No file manager app is available to save files.", e)
        } catch (e: Exception) {
            synchronized(exportLock) {
                pendingExportPromise = null
                pendingExportSourcePath = null
                pendingExportFileName = null
            }
            promise.reject("ERR_EXPORT_MODEL", e.message ?: "Could not open file picker.", e)
        }
    }

    private fun startModelExportCopy(
        sourcePath: String,
        fileName: String,
        targetUri: Uri,
        promise: Promise
    ) {
        coroutineScope.launch {
            val contentResolver = reactContext.contentResolver
            var expectedBytes = -1L
            try {
                val isContentSource = sourcePath.startsWith("content://")
                val sourceUri = if (isContentSource) Uri.parse(sourcePath) else null
                val sourceFile = if (!isContentSource) resolveLocalSourceFile(sourcePath) else null

                expectedBytes = if (sourceUri != null) {
                    contentResolver.openAssetFileDescriptor(sourceUri, "r")?.use { it.length } ?: -1L
                } else {
                    sourceFile!!.length()
                }

                if (!isContentSource && (sourceFile == null || !sourceFile.exists() || expectedBytes <= 0L)) {
                    throw FileNotFoundException("Model file no longer exists on device.")
                }

                val inputStream: InputStream = if (sourceUri != null) {
                    contentResolver.openInputStream(sourceUri)
                        ?: throw FileNotFoundException("Cannot read model file from source URI.")
                } else {
                    FileInputStream(sourceFile!!)
                }

                var totalCopied = 0L
                var lastEmitTime = 0L
                val buffer = ByteArray(65536)

                inputStream.use { input ->
                    val outputStream = contentResolver.openOutputStream(targetUri, "w")
                        ?: contentResolver.openOutputStream(targetUri)
                        ?: throw IOException("Cannot write to the selected destination file.")

                    outputStream.use { output ->
                        while (coroutineContext.isActive) {
                            val bytesRead = input.read(buffer)
                            if (bytesRead == -1) break
                            output.write(buffer, 0, bytesRead)
                            totalCopied += bytesRead

                            val now = System.currentTimeMillis()
                            if (now - lastEmitTime >= 250L) {
                                val progressPercent = if (expectedBytes > 0L) {
                                    (totalCopied.toDouble() / expectedBytes.toDouble()) * 100.0
                                } else {
                                    0.0
                                }
                                sendEvent(EVENT_ON_EXPORT_PROGRESS, Arguments.createMap().apply {
                                    putString("fileName", fileName)
                                    putDouble("progress", progressPercent)
                                    putDouble("bytesExported", totalCopied.toDouble())
                                    putDouble("totalBytes", expectedBytes.toDouble())
                                })
                                lastEmitTime = now
                            }
                        }
                        output.flush()
                    }
                }

                if (!coroutineContext.isActive) {
                    throw CancellationException("Export cancelled")
                }

                if (totalCopied <= 0L || (expectedBytes > 0L && totalCopied != expectedBytes)) {
                    throw IOException("Incomplete model export ($totalCopied of $expectedBytes bytes written).")
                }

                sendEvent(EVENT_ON_EXPORT_PROGRESS, Arguments.createMap().apply {
                    putString("fileName", fileName)
                    putDouble("progress", 100.0)
                    putDouble("bytesExported", totalCopied.toDouble())
                    putDouble("totalBytes", if (expectedBytes > 0L) expectedBytes.toDouble() else totalCopied.toDouble())
                })

                Log.i(TAG, "Model exported cleanly: $targetUri ($totalCopied bytes)")
                promise.resolve(targetUri.toString())
            } catch (e: Throwable) {
                Log.e(TAG, "exportModelFile failed: ${e.message}", e)
                runCatching { DocumentsContract.deleteDocument(contentResolver, targetUri) }
                val rawMessage = e.message ?: ""
                val friendlyMessage = when {
                    e is CancellationException -> "Export cancelled"
                    expectedBytes > 4_294_967_295L &&
                        (rawMessage.contains("EFBIG", ignoreCase = true) ||
                         rawMessage.contains("too large", ignoreCase = true) ||
                         rawMessage.contains("EINVAL", ignoreCase = true)) ->
                        "Destination storage rejected a file over 4 GB (FAT32 limit). Please save to device internal storage."
                    rawMessage.contains("ENOSPC", ignoreCase = true) ||
                        rawMessage.contains("No space", ignoreCase = true) ->
                        "Not enough free storage space to export this model."
                    else -> rawMessage.ifBlank { "Could not export the model file." }
                }
                val errorCode = if (e is CancellationException) "ERR_CANCELLED" else "ERR_EXPORT_MODEL"
                promise.reject(errorCode, friendlyMessage, e)
            } finally {
                isExportCopying.set(false)
            }
        }
    }

    /**
     * Performs a real HTTP/HTTPS stream download from HuggingFace directly to device storage
     */
    override fun downloadModel(modelId: String, url: String, fileName: String, promise: Promise) {
        val cancelFlag = AtomicBoolean(false)
        activeDownloads[modelId] = cancelFlag

        executor.execute {
            var inputStream: InputStream? = null
            var outputStream: FileOutputStream? = null
            var connection: HttpURLConnection? = null
            val modelsDir = getModelsDir()
            val targetFile = File(modelsDir, fileName)
            val tempFile = File(modelsDir, "$fileName.tmp")

            try {
                Log.d(TAG, "Starting download for model $modelId from $url to ${targetFile.absolutePath}")

                connection = openConnectionWithRedirects(url)
                val responseCode = connection.responseCode

                if (responseCode !in 200..299) {
                    throw Exception("Server returned HTTP $responseCode")
                }

                val contentLength = connection.contentLengthLong
                inputStream = connection.inputStream
                outputStream = FileOutputStream(tempFile)

                val buffer = ByteArray(32768) // 32 KB buffer
                var bytesRead: Int
                var totalBytesRead = 0L
                var lastProgressEmitTime = 0L
                var lastBytesForSpeed = 0L
                var currentSpeedMBs = 0.0

                while (inputStream.read(buffer).also { bytesRead = it } != -1) {
                    if (cancelFlag.get()) {
                        Log.d(TAG, "Download cancelled for $modelId")
                        outputStream.close()
                        if (tempFile.exists()) tempFile.delete()

                        sendEvent(EVENT_ON_DOWNLOAD_CANCELLED, Arguments.createMap().apply {
                            putString("modelId", modelId)
                        })
                        promise.reject("ERR_CANCELLED", "Download was cancelled by user")
                        return@execute
                    }

                    outputStream.write(buffer, 0, bytesRead)
                    totalBytesRead += bytesRead

                    val now = System.currentTimeMillis()
                    if (now - lastProgressEmitTime >= 250) {
                        val timeDiffSec = (now - lastProgressEmitTime) / 1000.0
                        val bytesDiff = totalBytesRead - lastBytesForSpeed
                        if (timeDiffSec > 0) {
                            currentSpeedMBs = (bytesDiff / (1024.0 * 1024.0)) / timeDiffSec
                        }

                        val progressPercent = if (contentLength > 0) {
                            (totalBytesRead.toDouble() / contentLength.toDouble()) * 100.0
                        } else {
                            0.0
                        }

                        val progressMap = Arguments.createMap().apply {
                            putString("modelId", modelId)
                            putDouble("progress", progressPercent)
                            putDouble("bytesDownloaded", totalBytesRead.toDouble())
                            putDouble("totalBytes", contentLength.toDouble())
                            putDouble("speedMBs", currentSpeedMBs)
                        }
                        sendEvent(EVENT_ON_DOWNLOAD_PROGRESS, progressMap)

                        lastProgressEmitTime = now
                        lastBytesForSpeed = totalBytesRead
                    }
                }

                outputStream.flush()
                outputStream.close()
                outputStream = null

                if (targetFile.exists()) {
                    targetFile.delete()
                }
                if (!tempFile.renameTo(targetFile)) {
                    throw Exception("Failed to rename temporary download file to ${targetFile.name}")
                }

                Log.d(TAG, "Download completed successfully: ${targetFile.absolutePath} (${targetFile.length()} bytes)")

                val completeMap = Arguments.createMap().apply {
                    putString("modelId", modelId)
                    putString("localPath", targetFile.absolutePath)
                    putString("fileName", fileName)
                    putDouble("fileSizeBytes", targetFile.length().toDouble())
                }
                sendEvent(EVENT_ON_DOWNLOAD_COMPLETE, completeMap)
                promise.resolve(targetFile.absolutePath)
            } catch (e: Exception) {
                Log.e(TAG, "Error downloading model $modelId: ${e.message}", e)
                try {
                    outputStream?.close()
                } catch (_: Exception) {}
                if (tempFile.exists()) {
                    tempFile.delete()
                }

                val errMap = Arguments.createMap().apply {
                    putString("modelId", modelId)
                    putString("error", e.message ?: "Unknown download error")
                }
                sendEvent(EVENT_ON_DOWNLOAD_ERROR, errMap)
                promise.reject("ERR_DOWNLOAD", "Failed to download model: ${e.message}", e)
            } finally {
                try {
                    inputStream?.close()
                } catch (_: Exception) {}
                connection?.disconnect()
                activeDownloads.remove(modelId)
            }
        }
    }

    /**
     * Helper to follow HTTP 301/302/307/308 redirects
     */
    private fun openConnectionWithRedirects(initialUrl: String): HttpURLConnection {
        var url = initialUrl
        var connection: HttpURLConnection
        var redirects = 0
        val maxRedirects = 10

        while (true) {
            connection = URL(url).openConnection() as HttpURLConnection
            connection.connectTimeout = 30000
            connection.readTimeout = 30000
            connection.instanceFollowRedirects = true
            connection.setRequestProperty("User-Agent", "AOTG-Android-Downloader/1.0")

            val status = connection.responseCode
            if (status == HttpURLConnection.HTTP_MOVED_TEMP ||
                status == HttpURLConnection.HTTP_MOVED_PERM ||
                status == HttpURLConnection.HTTP_SEE_OTHER ||
                status == 307 || status == 308) {

                val newUrl = connection.getHeaderField("Location")
                connection.disconnect()
                if (newUrl == null || redirects >= maxRedirects) {
                    throw Exception("Too many redirects or invalid location header from $initialUrl")
                }
                url = newUrl
                redirects++
            } else {
                break
            }
        }
        return connection
    }

    /**
     * Cancel an ongoing model download
     */
    override fun cancelDownload(modelId: String, promise: Promise) {
        val flag = activeDownloads[modelId]
        if (flag != null) {
            flag.set(true)
            promise.resolve(true)
        } else {
            promise.resolve(false)
        }
    }

    /**
     * Creates a Backend instance from string name
     */
    private fun createBackend(name: String): Backend {
        return when (name.uppercase()) {
            "NPU" -> Backend.NPU(nativeLibraryDir = reactContext.applicationInfo.nativeLibraryDir)
            "GPU" -> Backend.GPU()
            else -> Backend.CPU()
        }
    }

    /**
     * Real LiteRT-LM Initialization with backend fallback.
     *
     * Fallback chains:
     *  - NPU  → NPU, GPU, CPU   (explicit user choice; NPU needs an NPU-compiled model + vendor libs)
     *  - GPU  → GPU, CPU
     *  - CPU  → CPU
     *  - AUTO → GPU, CPU        (catalog models are CPU/GPU builds — an NPU attempt would always fail)
     *
     * Every lifecycle operation is serialized through [lifecycleMutex]; a second
     * load request while one is in flight is rejected with ERR_BUSY instead of
     * racing the native runtime.
     */
    private data class EngineInitOutcome(
        val engine: Engine,
        val backend: String,
        val isVision: Boolean,
        val isAudio: Boolean,
        val maxTokens: Int
    )

    private fun tryInitEnginePass(
        file: File,
        backendChain: List<String>,
        useVision: Boolean,
        useAudio: Boolean,
        effectiveMaxTokens: Int,
        cacheDirPath: String
    ): Pair<EngineInitOutcome?, Throwable?> {
        var lastError: Throwable? = null
        for (targetBackend in backendChain) {
            var eng: Engine? = null
            try {
                Log.d(TAG, "Attempting LiteRT-LM init (backend=$targetBackend, vision=$useVision, audio=$useAudio, maxTokens=$effectiveMaxTokens, cacheDir=$cacheDirPath)...")
                val config = EngineConfig(
                    modelPath = file.absolutePath,
                    backend = createBackend(targetBackend),
                    visionBackend = if (useVision) createBackend(targetBackend) else null,
                    audioBackend = if (useAudio) Backend.CPU() else null,
                    maxNumTokens = effectiveMaxTokens,
                    maxNumImages = if (useVision) 1 else null,
                    cacheDir = cacheDirPath
                )
                eng = Engine(config)
                eng.initialize()
                Log.i(TAG, "Initialized LiteRT-LM on $targetBackend (vision=$useVision, audio=$useAudio, maxTokens=$effectiveMaxTokens)")
                return Pair(EngineInitOutcome(eng, targetBackend, useVision, useAudio, effectiveMaxTokens), null)
            } catch (t: Throwable) {
                Log.e(TAG, "Backend $targetBackend (vision=$useVision, audio=$useAudio, maxTokens=$effectiveMaxTokens) failed: ${t.message}", t)
                lastError = t
                closeEngineSafely(eng)
            }
        }
        return Pair(null, lastError)
    }

    private fun initializeEngineWithFallbacksLocked(
        file: File,
        backendChain: List<String>,
        wantVision: Boolean,
        wantAudio: Boolean,
        effectiveMaxTokens: Int,
        convSpec: LiveConversationSpec?
    ): EngineInitOutcome {
        val cacheDirPath = reactContext.cacheDir.absolutePath
        var fellBackWithoutAudio = false
        var outcome: EngineInitOutcome? = null
        var lastError: Throwable? = null
        val contextCandidates = listOf(effectiveMaxTokens, 8192, 4096).filter { it <= effectiveMaxTokens }.distinct()

        for (candidateMaxTokens in contextCandidates) {
            fellBackWithoutAudio = false
            val initial = tryInitEnginePass(
                file, backendChain, wantVision, wantAudio, candidateMaxTokens, cacheDirPath
            )
            outcome = initial.first
            lastError = initial.second

            if (outcome == null && wantAudio) {
                Log.w(TAG, "Initialization failed with audioBackend=CPU (maxTokens=$candidateMaxTokens). Retrying with audioBackend=null...")
                fellBackWithoutAudio = true
                val retry = tryInitEnginePass(file, backendChain, wantVision, false, candidateMaxTokens, cacheDirPath)
                outcome = retry.first
                if (retry.second != null) lastError = retry.second
            }

            if (outcome == null && wantVision) {
                Log.w(TAG, "Initialization failed with visionBackend enabled (maxTokens=$candidateMaxTokens). Retrying in text-only mode...")
                val retry = tryInitEnginePass(file, backendChain, false, false, candidateMaxTokens, cacheDirPath)
                outcome = retry.first
                if (retry.second != null) lastError = retry.second
            }

            if (outcome != null) break
        }

        if (outcome == null) {
            val errorDetail = lastError?.message ?: lastError?.javaClass?.simpleName ?: "Unknown error"
            throw Exception("Failed to initialize on backends (${backendChain.joinToString(", ")}): $errorDetail")
        }

        val resolvedMaxTokens = outcome.maxTokens
        activeMaxTokens = resolvedMaxTokens

        val conv = try {
            createConfiguredConversation(outcome.engine, convSpec)
        } catch (t: Throwable) {
            closeEngineSafely(outcome.engine)
            throw Exception("Engine loaded on ${outcome.backend} but conversation could not be created: ${t.message}", t)
        }

        engine = outcome.engine
        conversation = conv
        currentModelPath = file.absolutePath
        activeBackend = outcome.backend
        activeMaxTokens = resolvedMaxTokens
        activeIsVision = outcome.isVision
        activeIsAudio = outcome.isAudio
        audioFallbackExhausted = fellBackWithoutAudio && !outcome.isAudio
        activeLiveConversationSpec = convSpec
        conversationNeedsReset = false
        isLoaded = true
        return outcome
    }

    override fun initialize(
        modelPath: String,
        backend: String,
        isVision: Boolean,
        isAudio: Boolean,
        maxContextLength: Double,
        promise: Promise
    ) {
        if (hasAgentOwner()) {
            promise.reject("ERR_AGENT_MODEL", "Stop the agent before changing models")
            return
        }
        if (!isInitializing.compareAndSet(false, true)) {
            promise.reject("ERR_BUSY", "A model is already being loaded. Please wait for it to finish.")
            return
        }

        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    if (hasAgentOwner()) {
                        promise.reject("ERR_AGENT_MODEL", "Stop the agent before changing models")
                        return@withLock
                    }
                    val file = if (modelPath.startsWith("/") || modelPath.startsWith("file:")) {
                        File(modelPath.removePrefix("file://"))
                    } else {
                        File(getModelsDir(), modelPath)
                    }

                    Log.d(TAG, "Requesting initialization for: ${file.absolutePath} (backend=$backend, isVision=$isVision, isAudio=$isAudio)")

                    if (!file.exists() || file.length() == 0L) {
                        throw Exception("Model file does not exist at ${file.absolutePath}. Please download the model first.")
                    }

                    // Make sure nothing is decoding, then free the previous engine
                    // completely BEFORE allocating the new one (models are 2–4 GB).
                    awaitSessionAndRecreateLocked(
                        targetSession = currentSession,
                        clearSpecToDefault = true,
                        resetIfCancelled = false
                    )
                    releaseEngineResources()

                    val modelEkvCap = Regex("ekv(\\d+)", RegexOption.IGNORE_CASE).find(file.name)?.groupValues?.get(1)?.toIntOrNull()
                    val contextCap = modelEkvCap?.coerceIn(512, MAX_NUM_TOKENS) ?: MAX_NUM_TOKENS
                    val effectiveMaxTokens = if (maxContextLength > 0) {
                        minOf(maxContextLength.toInt(), contextCap)
                    } else {
                        contextCap
                    }
                    Log.i(TAG, "Configuring LiteRT-LM context window: requested=$maxContextLength, effective=$effectiveMaxTokens (capped at $MAX_NUM_TOKENS)")

                    val backendChain = if (backend.contains(",")) {
                        backend.split(",").map { it.trim().uppercase() }.filter { it.isNotEmpty() }
                    } else {
                        when (backend.uppercase()) {
                            "NPU" -> listOf("NPU", "GPU", "CPU")
                            "GPU" -> listOf("GPU", "CPU")
                            "CPU" -> listOf("CPU")
                            else -> listOf("GPU", "CPU")
                        }
                    }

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

                    val wasFallback = !outcome.backend.equals(backend, ignoreCase = true) && !backend.equals("AUTO", ignoreCase = true)

                    val eventParams = Arguments.createMap().apply {
                        putBoolean("success", true)
                        putString("modelPath", file.absolutePath)
                        putString("requestedBackend", backend)
                        putString("actualBackend", outcome.backend)
                        putBoolean("wasFallback", wasFallback)
                    }

                    val promiseParams = Arguments.createMap().apply {
                        putBoolean("success", true)
                        putString("modelPath", file.absolutePath)
                        putString("requestedBackend", backend)
                        putString("actualBackend", outcome.backend)
                        putBoolean("wasFallback", wasFallback)
                    }

                    Log.i(TAG, "Model loaded. Native heap: ${Debug.getNativeHeapAllocatedSize() / 1048576} MB")
                    sendEvent(EVENT_ON_MODEL_LOADED, eventParams)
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

    /**
     * Shared generation runner for text and multimodal prompts.
     *
     * Serializes setup/reset against the Engine Actor ([lifecycleMutex] + [actorDispatcher])
     * so a previous cancelled run's `job.join()` always finishes before recreating
     * [Conversation] once.
     */
    private fun startGenerationInternal(
        requestId: String,
        ownerId: String,
        needsVisionRestore: Boolean = false,
        buildContents: () -> Contents,
        promise: Promise
    ) {
        try {
            requireModelOwner(ownerId)
            check(ownerId.isEmpty() || AgentForegroundService.canAct(reactApplicationContext, ownerId)) { "Agent task is paused or stopped" }
        } catch (error: Exception) {
            promise.reject("ERR_MODEL_OWNER", error.message, error)
            return
        }
        if (conversation == null || engine == null || !isLoaded) {
            promise.reject("ERR_NOT_LOADED", "No LiteRT-LM model is currently loaded in memory. Please download and load a model first.")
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

        val previous = currentSession
        val session = GenerationSession(isLiveTurn = false, requestId = requestId, ownerId = ownerId)
        currentSession = session
        promise.resolve(true)

        val job = coroutineScope.launch(actorDispatcher, start = CoroutineStart.LAZY) {
            try {
                var conv: Conversation? = null
                lifecycleMutex.withLock {
                    requireModelOwner(ownerId)
                    check(ownerId.isEmpty() || AgentForegroundService.canAct(reactApplicationContext, ownerId)) { "Agent task is paused or stopped" }
                    if (session.stop.get()) {
                        session.pendingStart.set(false)
                        return@withLock
                    }

                    awaitSessionAndRecreateLocked(
                        targetSession = if (previous !== session) previous else null,
                        clearSpecToDefault = isLiveSpecActive
                    )

                    if (needsVisionRestore && requestedIsVision && !activeIsVision && currentModelPath != null) {
                        val file = File(currentModelPath!!)
                        if (file.exists() && file.length() > 0L) {
                            val savedSpec = activeLiveConversationSpec
                            val savedIsLive = isLiveSpecActive
                            releaseEngineResources()
                            initializeEngineWithFallbacksLocked(
                                file = file,
                                backendChain = currentBackendChain,
                                wantVision = true,
                                wantAudio = requestedIsAudio,
                                effectiveMaxTokens = activeMaxTokens,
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

                val sources = streamWithTools(activeConv, buildContents(), session) { chunkText ->
                    if (session.stop.get() || chunkText.isEmpty()) {
                        return@streamWithTools
                    }

                    session.text.append(chunkText)

                    val tokenMap = Arguments.createMap().apply {
                        putString("requestId", session.requestId)
                        putString("token", chunkText)
                        putString("text", session.text.toString())
                        putBoolean("isFinished", false)
                    }
                    sendEvent(EVENT_ON_TOKEN, tokenMap)
                }

                if (!session.stop.get()) {
                    sendEvent(EVENT_ON_GENERATION_COMPLETE, Arguments.createMap().apply {
                        putString("requestId", session.requestId)
                        putString("fullText", session.text.toString())
                        putString("sourcesJson", sources)
                        putBoolean("isFinished", true)
                    })
                }
            } catch (e: CancellationException) {
                Log.d(TAG, "Generation coroutine cancelled")
            } catch (t: Throwable) {
                if (session.stop.get()) {
                    Log.d(TAG, "Ignoring post-stop generation error: ${t.message}")
                } else {
                    Log.e(TAG, "Generation failed: ${t.message}", t)
                    sendEvent(EVENT_ON_GENERATION_ERROR, Arguments.createMap().apply {
                        putString("requestId", session.requestId)
                        putString("error", t.message ?: "Unknown LiteRT-LM generation error")
                    })
                }
            } finally {
                AgentToolBridge.cancel(session.requestId)
                session.pendingStart.set(false)
            }
        }
        session.job = job
        job.start()
    }

    /**
     * Real LiteRT-LM Output Generation using streaming conversation
     */
    override fun startGeneration(prompt: String, requestId: String, ownerId: String, promise: Promise) {
        startGenerationInternal(requestId, ownerId, buildContents = { Contents.of(Content.Text(prompt)) }, promise = promise)
    }

    /**
     * Multimodal generation — sends a screenshot image + text prompt to a vision-capable
     * LiteRT-LM model (e.g. PaliGemma, Gemma 3n, InternVL3).
     *
     * The [imagePath] must be an absolute path to a JPEG or PNG file on the device.
     * Falls back to text-only generation if the image file is missing.
     */
    override fun startGenerationWithImage(prompt: String, imagePath: String, requestId: String, ownerId: String, promise: Promise) {
        startGenerationInternal(requestId, ownerId, needsVisionRestore = true, buildContents = {
            val imageFile = File(imagePath)
            if (imageFile.exists() && imageFile.length() > 0) {
                Log.d(TAG, "Vision inference: using image ${imageFile.absolutePath} (${imageFile.length()} bytes)")
                Contents.of(
                    Content.ImageFile(imageFile.absolutePath),
                    Content.Text(prompt)
                )
            } else {
                Log.w(TAG, "Vision fallback: image not found at $imagePath — using text only")
                Contents.of(Content.Text(prompt))
            }
        }, promise = promise)
    }

    /**
     * Multimodal generation — sends an audio file + text prompt to an audio-capable
     * LiteRT-LM model (e.g. Gemma 4).
     *
     * The [audioPath] must be an absolute path to an audio file (WAV, MP3, etc.) on the device.
     * Falls back to text-only generation if the audio file is missing.
     */
    override fun startGenerationWithAudio(prompt: String, audioPath: String, requestId: String, ownerId: String, promise: Promise) {
        startGenerationInternal(requestId, ownerId, buildContents = {
            val audioFile = File(audioPath)
            if (audioFile.exists() && audioFile.length() > 0) {
                Log.d(TAG, "Audio inference: using audio ${audioFile.absolutePath} (${audioFile.length()} bytes)")
                Contents.of(
                    Content.AudioFile(audioFile.absolutePath),
                    Content.Text(prompt)
                )
            } else {
                Log.w(TAG, "Audio fallback: audio not found at $audioPath — using text only")
                Contents.of(Content.Text(prompt))
            }
        }, promise = promise)
    }

    /**
     * Stops the active generation. Signals native cancelProcess() immediately
     * and dispatches `job.join()` + single Conversation recreation on the serialized
     * Engine Actor (eliminating any dual-reset race).
     */
    override fun stopGeneration(ownerId: String, promise: Promise) {
        promise.resolve(stopOwnedGeneration(ownerId))
    }

    internal fun cancelAgentGeneration(taskId: String) {
        if (agentOwnerId == taskId) stopOwnedGeneration(taskId)
    }

    private fun stopOwnedGeneration(ownerId: String): Boolean {
        val session = currentSession
        if (session == null || session.ownerId != ownerId ||
            (!session.pendingStart.get() && session.job?.isActive != true) || session.stop.get()) {
            return false
        }

        session.stop.set(true)
        AgentToolBridge.cancel(session.requestId)
        conversationNeedsReset = true
        cancelProcessSafely(conversation)

        val partial = session.text.toString()
        sendEvent(EVENT_ON_GENERATION_STOPPED, Arguments.createMap().apply {
            putString("requestId", session.requestId)
            putString("reason", "cancelled")
        })
        sendEvent(EVENT_ON_GENERATION_COMPLETE, Arguments.createMap().apply {
            putString("requestId", session.requestId)
            putString("fullText", partial)
            putBoolean("isFinished", true)
        })
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    // A later generation owns its own reset; never rebuild its conversation here.
                    if (currentSession === session) {
                        awaitSessionAndRecreateLocked(session)
                        if (currentSession === session) {
                            currentSession = null
                        }
                    }
                }
            } catch (error: Throwable) {
                Log.e(TAG, "Generation cleanup failed; retaining the session until it stops", error)
            }
        }
        return true
    }

    /**
     * Whether a generation is currently running (and has not been asked to stop).
     */
    override fun isGenerating(promise: Promise) {
        promise.resolve(isGenerationBusy())
    }

    /**
     * Check whether model is currently loaded in memory
     */
    override fun isModelLoaded(promise: Promise) {
        promise.resolve(isLoaded && engine?.isInitialized() == true && conversation?.isAlive == true)
    }

    /**
     * KV-cache usage of the current conversation so JS can shrink the next prompt
     * before the context window overflows.
     */
    override fun getContextUsage(promise: Promise) {
        val conv = conversation
        var tokenCount = 0
        if (conv != null && conv.isAlive && !isGenerationActive()) {
            try {
                tokenCount = conv.getTokenCount()
            } catch (t: Throwable) {
                Log.w(TAG, "getTokenCount failed: ${t.message}")
            }
        }
        promise.resolve(Arguments.createMap().apply {
            putInt("tokenCount", tokenCount)
            putInt("maxTokens", activeMaxTokens)
            putBoolean("isLoaded", isLoaded && conv != null)
        })
    }

    /**
     * Drops the current conversation (and its KV cache) and starts a fresh one on
     * the same engine. Used when the context window is exhausted.
     */
    override fun resetConversation(ownerId: String, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    requireModelOwner(ownerId)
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
                    promise.resolve(true)
                }
            } catch (e: Exception) {
                Log.e(TAG, "resetConversation failed: ${e.message}", e)
                promise.reject("ERR_RESET", e.message, e)
            }
        }
    }

    override fun configureConversation(configJson: String, ownerId: String, promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    requireModelOwner(ownerId)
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
                    promise.resolve(true)
                }
            } catch (e: Throwable) {
                Log.e(TAG, "configureConversation failed: ${e.message}", e)
                promise.reject("ERR_CONFIGURE_CONVERSATION", e.message, e)
            }
        }
    }

    override fun runStatelessTurn(
        prompt: String,
        configJson: String,
        requestId: String,
        ownerId: String,
        promise: Promise
    ) {
        try {
            requireModelOwner(ownerId)
            check(ownerId.isEmpty() || AgentForegroundService.canAct(reactApplicationContext, ownerId)) {
                "Agent task is paused or stopped"
            }
        } catch (error: Exception) {
            promise.reject("ERR_MODEL_OWNER", error.message, error)
            return
        }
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

        val settled = AtomicBoolean(false)
        val previous = currentSession
        val session = GenerationSession(isLiveTurn = false, requestId = requestId, ownerId = ownerId)
        currentSession = session

        val job = coroutineScope.launch(actorDispatcher, start = CoroutineStart.LAZY) {
            var ephemeralConv: Conversation? = null
            try {
                lifecycleMutex.withLock {
                    requireModelOwner(ownerId)
                    check(ownerId.isEmpty() || AgentForegroundService.canAct(reactApplicationContext, ownerId)) {
                        "Agent task is paused or stopped"
                    }
                    val eng = engine
                    if (eng == null || !eng.isInitialized() || !isLoaded) {
                        if (settled.compareAndSet(false, true)) {
                            promise.reject("ERR_NOT_LOADED", "No model is loaded.")
                        }
                        return@withLock
                    }
                    if (session.stop.get()) {
                        session.pendingStart.set(false)
                        if (settled.compareAndSet(false, true)) {
                            promise.reject("ERR_CANCELLED", "Request cancelled")
                        }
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

                    closeConversationSafely()
                    ephemeralConv = createConfiguredConversation(eng, spec, catalog = null)
                    conversation = ephemeralConv
                    session.pendingStart.set(false)

                    val responseBuf = StringBuilder()
                    val activeConv = ephemeralConv!!
                    activeConv.sendMessageAsync(Message.user(Contents.of(Content.Text(prompt)))).collect { part ->
                        if (session.stop.get()) return@collect
                        val chunk = part.toString()
                        if (chunk.isNotEmpty()) {
                            responseBuf.append(chunk)
                            if (responseBuf.length >= 1500) {
                                cancelProcessSafely(activeConv)
                            }
                        }
                    }

                    if (session.stop.get()) {
                        if (settled.compareAndSet(false, true)) {
                            promise.reject("ERR_CANCELLED", "Request cancelled")
                        }
                    } else if (settled.compareAndSet(false, true)) {
                        promise.resolve(responseBuf.toString())
                    }
                }
            } catch (e: CancellationException) {
                if (settled.compareAndSet(false, true)) {
                    promise.reject("ERR_CANCELLED", "Request cancelled")
                }
            } catch (t: Throwable) {
                Log.e(TAG, "runStatelessTurn failed: ${t.message}", t)
                if (settled.compareAndSet(false, true)) {
                    promise.reject("ERR_STATELESS_TURN", t.message ?: "Stateless turn failed", t)
                }
            } finally {
                session.pendingStart.set(false)
                withContext(NonCancellable) {
                    closeConversationSafely()
                    ephemeralConv = null
                    val eng = engine
                    if (isLoaded && eng != null && eng.isInitialized()) {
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
        session.job = job
        job.start()
    }

    /**
     * Unload model from memory. Idempotent — resolves true if nothing is loaded.
     */
    override fun unloadModel(promise: Promise) {
        coroutineScope.launch(actorDispatcher) {
            try {
                lifecycleMutex.withLock {
                    requireModelOwner()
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
    // Live Audio Talk Engine Actor Entry Points (In-Process JNI -> Kotlin)
    // -------------------------------------------------------------------------

    internal fun isModelLoadedSync(): Boolean =
        isLoaded && engine?.isInitialized() == true && conversation?.isAlive == true

    internal fun isAudioBackendEnabled(): Boolean = activeIsAudio

    internal fun getActiveMaxTokens(): Int = activeMaxTokens

    internal fun getLiveContextTokenCount(): Int {
        val conv = conversation
        if (conv == null || !conv.isAlive || isGenerationActive()) return 0
        return try {
            conv.getTokenCount()
        } catch (_: Throwable) {
            0
        }
    }

    /**
     * Prepares the loaded LiteRT-LM engine for Live Talk mode:
     * - Awaits any active generation cleanly.
     * - Disables [visionBackend] (`null`) if currently allocated so Vision encoders
     *   do not exhaust memory alongside Oboe + Silero VAD + TTS, reusing `cacheDir`.
     * - Ensures [audioBackend] is configured when supported.
     * - Builds the initial [Conversation] via [ConversationConfig] (system instruction,
     *   seed history, `ThinkingConfig(false, 0)`).
     */
    internal suspend fun prepareForLiveTalk(
        systemInstruction: String?,
        seedHistory: List<LiveTurnMessage>,
        requireAudioIfSupported: Boolean,
        disableVision: Boolean = true
    ): LivePrepareResult = withContext(actorDispatcher) {
        lifecycleMutex.withLock {
            requireModelOwner()
            val eng = engine
            val modelPath = currentModelPath
            if (eng == null || !eng.isInitialized() || !isLoaded || modelPath == null) {
                return@withLock LivePrepareResult(false, false, "", 0)
            }

            awaitSessionAndRecreateLocked(currentSession)
            currentSession = null

            val spec = LiveConversationSpec(
                systemInstruction = systemInstruction,
                initialMessages = seedHistory,
                disableThinking = true
            )

            val needReloadForVision = disableVision && activeIsVision
            val needReloadForAudio =
                requireAudioIfSupported && requestedIsAudio && !activeIsAudio && !audioFallbackExhausted

            if (needReloadForVision || needReloadForAudio) {
                val file = File(modelPath)
                if (file.exists() && file.length() > 0L) {
                    val savedBackendChain = currentBackendChain
                    val savedMaxTokens = activeMaxTokens
                    val savedReqVision = requestedIsVision
                    val savedReqAudio = requestedIsAudio || requireAudioIfSupported

                    releaseEngineResources()
                    requestedIsVision = savedReqVision
                    requestedIsAudio = savedReqAudio

                    initializeEngineWithFallbacksLocked(
                        file = file,
                        backendChain = savedBackendChain,
                        wantVision = !disableVision && savedReqVision,
                        wantAudio = savedReqAudio,
                        effectiveMaxTokens = savedMaxTokens,
                        convSpec = spec
                    )
                    isLiveSpecActive = true
                    return@withLock LivePrepareResult(
                        ready = true,
                        hasAudioBackend = activeIsAudio,
                        backend = activeBackend,
                        maxTokens = activeMaxTokens
                    )
                }
            }

            closeConversationSafely()
            conversation = createConfiguredConversation(eng, spec)
            activeLiveConversationSpec = spec
            isLiveSpecActive = true
            conversationNeedsReset = false
            LivePrepareResult(
                ready = true,
                hasAudioBackend = activeIsAudio,
                backend = activeBackend,
                maxTokens = activeMaxTokens
            )
        }
    }

    /**
     * Signals native cancellation immediately without killing the Kotlin coroutine
     * before [stopAndRebuildLiveConversation] awaits `job.join()`.
     */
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

    /**
     * Immediately cancels any in-flight Live Talk inference (`cancelProcess`),
     * strictly awaits `job.join()` on the serialized Engine Actor, and rebuilds
     * [Conversation] once with watermarked shadow history.
     */
    internal suspend fun stopAndRebuildLiveConversation(
        systemInstruction: String?,
        committedHistory: List<LiveTurnMessage>,
        disableThinking: Boolean = true
    ): Boolean {
        if (hasAgentOwner()) return false
        currentSession?.let { active ->
            active.stop.set(true)
            conversationNeedsReset = true
            cancelProcessSafely(conversation)
        }
        return withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                if (hasAgentOwner()) return@withLock false
                val eng = engine
                if (eng == null || !eng.isInitialized() || !isLoaded) {
                    return@withLock false
                }
                val spec = LiveConversationSpec(
                    systemInstruction = systemInstruction,
                    initialMessages = committedHistory,
                    disableThinking = disableThinking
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

    internal suspend fun endLiveTalkSession() {
        currentSession?.let { active ->
            if (active.isLiveTurn) {
                active.stop.set(true)
                conversationNeedsReset = true
                cancelProcessSafely(conversation)
            }
        }
        withContext(actorDispatcher) {
            lifecycleMutex.withLock {
                if (hasAgentOwner()) return@withLock
                if (!isLoaded || engine == null) return@withLock
                awaitSessionAndRecreateLocked(
                    targetSession = if (currentSession?.isLiveTurn == true) currentSession else null,
                    clearSpecToDefault = true
                )
                if (currentSession?.isLiveTurn == true) {
                    currentSession = null
                }
            }
        }
    }

    /**
     * Dispatches an in-RAM 44-byte WAV ByteArray directly to LiteRT-LM on the
     * serialized Engine Actor (zero temporary disk file writes).
     */
    internal fun sendAudioBytesAsync(
        wavBytes: ByteArray,
        prompt: String,
        listener: LiveGenerationListener
    ): Job {
        val contents = if (prompt.isNotBlank()) {
            Contents.of(Content.AudioBytes(wavBytes), Content.Text(prompt))
        } else {
            Contents.of(Content.AudioBytes(wavBytes))
        }
        return startLiveTurnInternal(contents, listener)
    }

    /**
     * Text-turn Live Talk dispatch (used when device OS-ASR transcribes speech
     * for text-only `.litertlm` models).
     */
    internal fun sendLiveTextAsync(
        prompt: String,
        listener: LiveGenerationListener
    ): Job {
        return startLiveTurnInternal(Contents.of(Content.Text(prompt)), listener)
    }

    private fun startLiveTurnInternal(
        contents: Contents,
        listener: LiveGenerationListener
    ): Job {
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

                val sources = streamWithTools(activeConv, contents, session, onEvidence = listener::onSources) { chunkText ->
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
            }
        }
        session.job = job
        job.start()
        return job
    }

    /**
     * Event Listener Support for NativeEventEmitter
     */
    private suspend fun streamWithTools(
        conv: Conversation,
        contents: Contents,
        session: GenerationSession,
        onEvidence: (String) -> Unit = {},
        onChunk: (String) -> Unit
    ): String {
        try {
            return streamToolLoop(conv, contents, session, onEvidence, onChunk)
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
        if (session.ownerId.isEmpty()) AgentToolBridge.beginTurn(reactContext, session.requestId, mode)
        while (!session.stop.get()) {
            val requested = mutableListOf<com.google.ai.edge.litertlm.ToolCall>()
            var emittedInIteration = false
            conv.sendMessageAsync(message).collect { part ->
                if (!session.stop.get()) {
                    requested.addAll(part.toolCalls)
                    val text = part.toString()
                    if (text.isNotEmpty()) {
                        if (iteration > 0 && !emittedInIteration && lastChar != null && !lastChar!!.isWhitespace()) {
                            onChunk("\n\n")
                        }
                        emittedInIteration = true
                        lastChar = text.last()
                        onChunk(text)
                    }
                }
            }
            if (session.stop.get() || requested.isEmpty()) break
            iteration++
            val overToolLimit = calls + requested.size > 8 || System.nanoTime() - started >= 120_000_000_000L
            // UTF-8 bytes are a conservative upper bound for byte-fallback tokenizers.
            // Divide across a batch: its responses are appended to the KV cache together.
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
                val json = if (session.ownerId.isNotEmpty()) AgentToolBridge.unavailable("ERR_TOOLS_UNAVAILABLE_IN_AGENT")
                    else AgentToolBridge.request(reactContext, session.requestId, call.name, JSONObject(call.arguments).toString(), budget, mode) {
                        !session.stop.get() && currentSession === session
                    }
                val result = JSONObject(json)
                val refs = result.optJSONArray("sources")
                if (refs != null) for (index in 0 until minOf(25, refs.length())) {
                    val source = refs.optJSONObject(index) ?: continue
                    val url = source.optString("url")
                    if (url.startsWith("https://") && url.length <= 2048 && sources.size < 25) sources[url] = source
                }
                if (!session.stop.get() && sources.isNotEmpty()) onEvidence(JSONArray(sources.values).toString())
                // Tool responses are data in the model's dedicated tool role, never system instructions.
                Content.ToolResponse(call.name, AgentToolBridge.responseValue(result))
            }
            if (session.stop.get()) break
            message = Message.tool(Contents.of(responses))
        }
        if (session.stop.get() || sources.isEmpty()) return ""
        return JSONArray(sources.values).toString()
    }

    override fun addListener(eventName: String) {
        listenerCount++
    }

    override fun removeListeners(count: Double) {
        listenerCount -= count.toInt()
        if (listenerCount < 0) listenerCount = 0
    }

    private fun sendEvent(eventName: String, params: WritableMap?) {
        try {
            if (reactContext.hasActiveReactInstance()) {
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    ?.emit(eventName, params)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error emitting event $eventName: ${e.message}")
        }
    }
}
