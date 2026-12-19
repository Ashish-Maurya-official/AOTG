package com.ashish.technologies.aotg.turbo_modules.llm

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import com.ashish.technologies.aotg.NativeLLMSpec
import com.ashish.technologies.aotg.services.DownloadStateRecord
import com.ashish.technologies.aotg.services.ModelDownloadHelpers
import com.ashish.technologies.aotg.services.ModelDownloadService
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

class LLMModule(
    private val reactContext: ReactApplicationContext
) : NativeLLMSpec(reactContext), LifecycleEventListener {

    companion object {
        const val NAME = "LLM"
        private const val TAG = "LLMModule"

        // Event Names
        const val EVENT_ON_TOKEN = "onToken"
        const val EVENT_ON_GENERATION_COMPLETE = "onGenerationComplete"
        const val EVENT_ON_GENERATION_ERROR = "onGenerationError"
        const val EVENT_ON_GENERATION_STOPPED = "onGenerationStopped"
        const val EVENT_ON_MODEL_LOADED = "onModelLoaded"
        const val EVENT_ON_MODEL_UNLOADED = "onModelUnloaded"
        const val EVENT_ON_THERMAL_STATE_CHANGED = "onThermalStateChanged"

        // Download & Export Events
        const val EVENT_ON_DOWNLOAD_PROGRESS = "onDownloadProgress"
        const val EVENT_ON_DOWNLOAD_PAUSED = "onDownloadPaused"
        const val EVENT_ON_DOWNLOAD_COMPLETE = "onDownloadComplete"
        const val EVENT_ON_DOWNLOAD_ERROR = "onDownloadError"
        const val EVENT_ON_DOWNLOAD_CANCELLED = "onDownloadCancelled"
        const val EVENT_ON_EXPORT_PROGRESS = "onExportProgress"

        private const val EXPORT_DOC_REQUEST_CODE = 9042

        internal fun isInternalModelFile(candidateFile: File, modelsDir: File): Boolean {
            return runCatching {
                val base = modelsDir.canonicalPath.trimEnd(File.separatorChar) + File.separatorChar
                candidateFile.canonicalPath.startsWith(base)
            }.getOrDefault(false)
        }
    }

    private val coroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val exportLock = Any()
    private var pendingExportPromise: Promise? = null
    private var pendingExportSourcePath: String? = null
    private var pendingExportFileName: String? = null
    private val isExportCopying = AtomicBoolean(false)
    private var listenerCount = 0

    private val runtimeEventSink = object : LLMEngineRuntime.EventSink {
        override fun emitToken(requestId: String, token: String, fullText: String) {
            sendEvent(EVENT_ON_TOKEN, Arguments.createMap().apply {
                putString("requestId", requestId)
                putString("token", token)
                putString("text", fullText)
                putBoolean("isFinished", false)
            })
        }

        private fun metricsToWritableMap(metrics: LLMEngineRuntime.GenerationMetrics): com.facebook.react.bridge.WritableMap =
            Arguments.createMap().apply {
                putDouble("ttftMs", metrics.ttftMs)
                putDouble("decodeTokPerSec", metrics.decodeTokPerSec)
                putDouble("prefillTokPerSec", metrics.prefillTokPerSec)
                putInt("prefillTokens", metrics.prefillTokens)
                putInt("decodeTokens", metrics.decodeTokens)
                putBoolean("wasInterrupted", metrics.wasInterrupted)
            }

        override fun emitGenerationComplete(
            requestId: String,
            fullText: String,
            sourcesJson: String,
            metrics: LLMEngineRuntime.GenerationMetrics?
        ) {
            sendEvent(EVENT_ON_GENERATION_COMPLETE, Arguments.createMap().apply {
                putString("requestId", requestId)
                putString("fullText", fullText)
                putString("sourcesJson", sourcesJson)
                putBoolean("isFinished", true)
                metrics?.let { putMap("metrics", metricsToWritableMap(it)) }
            })
        }

        override fun emitGenerationError(requestId: String, error: String) {
            sendEvent(EVENT_ON_GENERATION_ERROR, Arguments.createMap().apply {
                putString("requestId", requestId)
                putString("error", error)
            })
        }

        override fun emitGenerationStopped(
            requestId: String,
            reason: String,
            partialText: String,
            metrics: LLMEngineRuntime.GenerationMetrics?
        ) {
            sendEvent(EVENT_ON_GENERATION_STOPPED, Arguments.createMap().apply {
                putString("requestId", requestId)
                putString("reason", reason)
            })
            sendEvent(EVENT_ON_GENERATION_COMPLETE, Arguments.createMap().apply {
                putString("requestId", requestId)
                putString("fullText", partialText)
                putBoolean("isFinished", true)
                metrics?.let { putMap("metrics", metricsToWritableMap(it)) }
            })
        }

        override fun emitModelLoaded(
            modelPath: String,
            requestedBackend: String,
            actualBackend: String,
            wasFallback: Boolean,
            actualMaxTokens: Int,
            actualIsVision: Boolean,
            actualIsAudio: Boolean,
            visionDowngraded: Boolean,
            audioDowngraded: Boolean,
            contextDowngraded: Boolean,
            fallbackReason: String?,
            attemptCount: Int,
        ) {
            sendEvent(EVENT_ON_MODEL_LOADED, Arguments.createMap().apply {
                putBoolean("success", true)
                putString("modelPath", modelPath)
                putString("requestedBackend", requestedBackend)
                putString("actualBackend", actualBackend)
                putBoolean("wasFallback", wasFallback)
                putInt("actualMaxTokens", actualMaxTokens)
                putBoolean("actualIsVision", actualIsVision)
                putBoolean("actualIsAudio", actualIsAudio)
                putBoolean("visionDowngraded", visionDowngraded)
                putBoolean("audioDowngraded", audioDowngraded)
                putBoolean("contextDowngraded", contextDowngraded)
                fallbackReason?.let { putString("fallbackReason", it) }
                putInt("attemptCount", attemptCount)
            })
        }

        override fun emitModelUnloaded(modelPath: String, reason: String) {
            sendEvent(EVENT_ON_MODEL_UNLOADED, Arguments.createMap().apply {
                putString("modelPath", modelPath)
                putString("reason", reason)
            })
        }

        override fun emitThermalStateChanged(status: Int, label: String, headroom: Float) {
            sendEvent(EVENT_ON_THERMAL_STATE_CHANGED, Arguments.createMap().apply {
                putInt("status", status)
                putString("label", label)
                putDouble("headroom", if (headroom.isNaN()) -1.0 else headroom.toDouble())
                putBoolean("isThrottling", status >= 2)
                putBoolean("isSevere", status >= 3)
            })
        }
    }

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

    private val downloadEventListener = object : ModelDownloadService.DownloadEventListener {
        override fun onProgress(record: DownloadStateRecord) {
            sendEvent(EVENT_ON_DOWNLOAD_PROGRESS, Arguments.createMap().apply {
                putString("modelId", record.modelId)
                putString("modelName", record.modelName)
                putString("fileName", record.fileName)
                putDouble("progress", record.progress)
                putDouble("bytesDownloaded", record.bytesDownloaded.toDouble())
                putDouble("totalBytes", record.totalBytes.toDouble())
                putDouble("speedMBs", record.speedBytesPerSec / (1024.0 * 1024.0))
                putDouble("etaSeconds", record.etaSeconds.toDouble())
            })
        }

        override fun onPaused(record: DownloadStateRecord) {
            sendEvent(EVENT_ON_DOWNLOAD_PAUSED, Arguments.createMap().apply {
                putString("modelId", record.modelId)
                putString("modelName", record.modelName)
                putString("fileName", record.fileName)
                putDouble("progress", record.progress)
                putDouble("bytesDownloaded", record.bytesDownloaded.toDouble())
                putDouble("totalBytes", record.totalBytes.toDouble())
                putString("errorMessage", record.errorMessage)
            })
        }

        override fun onComplete(record: DownloadStateRecord, localPath: String) {
            sendEvent(EVENT_ON_DOWNLOAD_COMPLETE, Arguments.createMap().apply {
                putString("modelId", record.modelId)
                putString("localPath", localPath)
                putString("fileName", record.fileName)
                putDouble("fileSizeBytes", record.bytesDownloaded.toDouble())
            })
        }

        override fun onError(modelId: String, error: String) {
            sendEvent(EVENT_ON_DOWNLOAD_ERROR, Arguments.createMap().apply {
                putString("modelId", modelId)
                putString("error", error)
            })
        }

        override fun onCancelled(modelId: String) {
            sendEvent(EVENT_ON_DOWNLOAD_CANCELLED, Arguments.createMap().apply {
                putString("modelId", modelId)
            })
        }
    }

    init {
        LLMEngineRuntime.init(reactContext)
        LLMEngineRuntime.attachEventSink(runtimeEventSink)
        reactContext.addActivityEventListener(exportActivityEventListener)
        reactContext.addLifecycleEventListener(this)
        ModelDownloadService.setEventListener(downloadEventListener)
    }

    override fun getName(): String = NAME

    override fun onHostResume() {
        LLMEngineRuntime.onAppForegrounded()
    }

    override fun onHostPause() {
        LLMEngineRuntime.onAppBackgrounded()
    }

    override fun onHostDestroy() = Unit

    override fun invalidate() {
        LocalOpenAiServer.stop()
        LLMEngineRuntime.detachEventSink(runtimeEventSink)
        LLMEngineRuntime.onUiModuleInvalidated()
        ModelDownloadService.clearEventListenerIfMatches(downloadEventListener)
        reactContext.removeActivityEventListener(exportActivityEventListener)
        reactContext.removeLifecycleEventListener(this)
        synchronized(exportLock) {
            pendingExportPromise?.reject("ERR_CANCELLED", "Export cancelled")
            pendingExportPromise = null
            pendingExportSourcePath = null
            pendingExportFileName = null
        }
        coroutineScope.cancel()
        super.invalidate()
    }

    private fun getModelsDir(): File = LLMEngineRuntime.getModelsDir(reactContext)

    override fun getModelsDirectory(promise: Promise) {
        promise.resolve(getModelsDir().absolutePath)
    }

    private fun isReadableRegularFile(file: File): Boolean {
        if (!file.exists() || !file.isFile || !file.canRead() || file.length() <= 0L) return false
        return runCatching {
            FileInputStream(file).use { it.read() != -1 }
        }.getOrDefault(false)
    }

    override fun resolveReadableUriPath(contentUri: String, promise: Promise) {
        coroutineScope.launch {
            try {
                if (contentUri.isBlank()) {
                    promise.resolve("")
                    return@launch
                }
                if (contentUri.startsWith("/") || contentUri.startsWith("file://", ignoreCase = true)) {
                    val file = resolveLocalSourceFile(contentUri)
                    promise.resolve(if (isReadableRegularFile(file)) Uri.fromFile(file).toString() else "")
                    return@launch
                }
                val realPath = UriUtils.getPath(reactContext, Uri.parse(contentUri))
                if (realPath != null) {
                    val file = File(realPath)
                    if (isReadableRegularFile(file)) {
                        promise.resolve(Uri.fromFile(file).toString())
                        return@launch
                    }
                }
                promise.resolve("")
            } catch (_: Exception) {
                promise.resolve("")
            }
        }
    }

    override fun copyMediaToTempCache(contentUri: String, fileName: String, promise: Promise) {
        coroutineScope.launch {
            try {
                val uri = Uri.parse(contentUri)
                val dest = AppCacheManager.copyStreamToMediaTemp(reactContext, uri, fileName)
                promise.resolve(Uri.fromFile(dest).toString())
            } catch (e: Exception) {
                promise.reject("ERR_MEDIA_CACHE_COPY", e.message ?: "Could not cache selected media", e)
            }
        }
    }

    override fun promoteTempMediaToChat(uriOrPath: String, promise: Promise) {
        coroutineScope.launch {
            try {
                promise.resolve(AppCacheManager.promoteTempMediaToChat(reactContext, uriOrPath))
            } catch (_: Exception) {
                promise.resolve(uriOrPath)
            }
        }
    }

    override fun deleteTempCacheFile(uriOrPath: String, promise: Promise) {
        coroutineScope.launch {
            try {
                promise.resolve(AppCacheManager.deleteTempMediaIfManaged(reactContext, uriOrPath))
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    override fun getCacheSizeBytes(promise: Promise) {
        coroutineScope.launch {
            try {
                promise.resolve(AppCacheManager.getCacheSizeBytes(reactContext).toDouble())
            } catch (_: Exception) {
                promise.resolve(0.0)
            }
        }
    }

    override fun clearAppCache(promise: Promise) {
        coroutineScope.launch {
            try {
                AppCacheManager.clearAllAppCaches(reactContext)
                promise.resolve(AppCacheManager.getCacheSizeBytes(reactContext).toDouble())
            } catch (e: Exception) {
                promise.reject("ERR_CLEAR_CACHE", e.message ?: "Failed to clear cache", e)
            }
        }
    }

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
        return when {
            path.startsWith("file://", ignoreCase = true) || path.startsWith("/") ->
                AppCacheManager.resolveLocalFile(path) ?: File(path)
            else -> File(getModelsDir(), path)
        }
    }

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

    override fun deleteDownloadedModel(pathOrName: String, promise: Promise) {
        LLMEngineRuntime.unloadIfPathMatches(
            pathOrName = pathOrName,
            onBeforeDelete = {
                val file = resolveLocalSourceFile(pathOrName)
                AppCacheManager.deleteModelCacheForPath(reactContext, file.absolutePath)

                if (!isInternalModelFile(file, getModelsDir())) {
                    AppCacheManager.scheduleDeferredCleanup(reactContext)
                    promise.resolve(true)
                    return@unloadIfPathMatches
                }

                val tempPartialFile = File(getModelsDir(), "${file.name}.tmp")
                if (tempPartialFile.exists()) {
                    tempPartialFile.delete()
                }

                if (file.exists()) {
                    val deleted = file.delete()
                    if (deleted) {
                        ModelDownloadService.clearRecordForFile(reactContext, file.name)
                    }
                    AppCacheManager.scheduleDeferredCleanup(reactContext)
                    promise.resolve(deleted)
                } else {
                    ModelDownloadService.clearRecordForFile(reactContext, file.name)
                    AppCacheManager.scheduleDeferredCleanup(reactContext)
                    promise.resolve(true)
                }
            },
            promise = promise
        )
    }

    private val importing = AtomicBoolean()
    private val cancelImport = AtomicBoolean()

    override fun cancelModelImport(promise: Promise) {
        cancelImport.set(true)
        promise.resolve(true)
    }

    override fun importModelFile(contentUri: String, fileName: String, promise: Promise) {
        if (!importing.compareAndSet(false, true)) {
            promise.reject("ERR_IMPORT_BUSY", "Another model import is in progress.")
            return
        }
        cancelImport.set(false)
        coroutineScope.launch {
            try {
                val uri = Uri.parse(contentUri)
                require(uri.scheme == "content" && fileName.endsWith(".litertlm", true)) {
                    "Choose a .litertlm model with the system file picker."
                }
                val file = reactContext.contentResolver.openAssetFileDescriptor(uri, "r")?.use { fd ->
                    fd.createInputStream().use { input ->
                        ModelImporter.copy(input, fd.length, getModelsDir(), fileName) {
                            !isActive || cancelImport.get()
                        }
                    }
                } ?: throw IOException("The selected file is no longer accessible.")
                promise.resolve(file.absolutePath)
            } catch (_: CancellationException) {
                promise.reject("ERR_IMPORT_CANCELLED", "Import cancelled.")
            } catch (e: Exception) {
                promise.reject("ERR_IMPORT_MODEL", e.message ?: "Import failed", e)
            } finally {
                importing.set(false)
            }
        }
    }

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

    override fun downloadModel(modelId: String, url: String, fileName: String, promise: Promise) {
        try {
            if (url.isBlank() || fileName.isBlank()) {
                promise.reject("ERR_DOWNLOAD", "Model URL and file name are required")
                return
            }
            ModelDownloadService.enqueueDownload(reactContext, modelId, null, url, fileName)
            val targetPath = File(ModelDownloadService.getModelsDir(reactContext), fileName).absolutePath
            promise.resolve(targetPath)
        } catch (e: Exception) {
            promise.reject("ERR_DOWNLOAD", "Failed to start background download: ${e.message}", e)
        }
    }

    override fun pauseDownload(modelId: String, promise: Promise) {
        try {
            promise.resolve(ModelDownloadService.pauseDownload(reactContext, modelId))
        } catch (e: Exception) {
            promise.reject("ERR_DOWNLOAD_PAUSE", e.message, e)
        }
    }

    override fun resumeDownload(modelId: String, promise: Promise) {
        try {
            promise.resolve(ModelDownloadService.resumeDownload(reactContext, modelId))
        } catch (e: Exception) {
            promise.reject("ERR_DOWNLOAD_RESUME", e.message, e)
        }
    }

    override fun cancelDownload(modelId: String, promise: Promise) {
        try {
            promise.resolve(ModelDownloadService.cancelDownload(reactContext, modelId))
        } catch (e: Exception) {
            promise.reject("ERR_DOWNLOAD_CANCEL", e.message, e)
        }
    }

    override fun getDownloadStates(promise: Promise) {
        try {
            val snapshot = ModelDownloadService.getDownloadStatesSnapshot(reactContext)
            promise.resolve(ModelDownloadHelpers.encodeStatesJson(snapshot))
        } catch (e: Exception) {
            promise.reject("ERR_DOWNLOAD_STATE", e.message, e)
        }
    }

    override fun initialize(
        modelPath: String,
        backend: String,
        isVision: Boolean,
        isAudio: Boolean,
        maxContextLength: Double,
        promise: Promise
    ) = LLMEngineRuntime.initialize(modelPath, backend, isVision, isAudio, maxContextLength, promise)

    override fun startGeneration(prompt: String, requestId: String, promise: Promise) =
        LLMEngineRuntime.startGeneration(prompt, requestId, promise)

    override fun startGenerationWithImage(
        prompt: String,
        imagePath: String,
        requestId: String,
        promise: Promise
    ) = LLMEngineRuntime.startGenerationWithImage(prompt, imagePath, requestId, promise)

    override fun startGenerationWithAudio(
        prompt: String,
        audioPath: String,
        requestId: String,
        promise: Promise
    ) = LLMEngineRuntime.startGenerationWithAudio(prompt, audioPath, requestId, promise)

    override fun stopGeneration(promise: Promise) =
        LLMEngineRuntime.stopGeneration(promise)

    override fun isGenerating(promise: Promise) =
        LLMEngineRuntime.isGenerating(promise)

    override fun isModelLoaded(promise: Promise) =
        LLMEngineRuntime.isModelLoaded(promise)

    override fun getContextUsage(promise: Promise) =
        LLMEngineRuntime.getContextUsage(promise)

    override fun resetConversation(promise: Promise) =
        LLMEngineRuntime.resetConversation(promise)

    override fun configureConversation(configJson: String, promise: Promise) =
        LLMEngineRuntime.configureConversation(configJson, promise)

    override fun runStatelessTurn(
        prompt: String,
        configJson: String,
        requestId: String,
        promise: Promise
    ) = LLMEngineRuntime.runStatelessTurn(prompt, configJson, requestId, promise)

    override fun unloadModel(promise: Promise) =
        LLMEngineRuntime.unloadModel(promise)

    override fun setLifecycleConfig(
        idleMinutes: Double,
        unloadInBackground: Boolean,
        thermalGuard: Boolean,
        promise: Promise
    ) = LLMEngineRuntime.setLifecycleConfig(idleMinutes.toInt(), unloadInBackground, thermalGuard, promise)

    override fun getThermalStatus(promise: Promise) =
        LLMEngineRuntime.getThermalStatus(promise)

    override fun getModelMetadata(modelPath: String, promise: Promise) =
        LLMEngineRuntime.getModelMetadata(modelPath, promise)

    override fun scanDeviceCapabilities(forceRefresh: Boolean, promise: Promise) =
        LLMEngineRuntime.scanDeviceCapabilities(forceRefresh, promise)

    override fun scanModelFile(
        pathOrUri: String,
        fileName: String,
        requestedBackend: String,
        requestedContextCap: Double,
        promise: Promise,
    ) = LLMEngineRuntime.scanModelFile(pathOrUri, fileName, requestedBackend, requestedContextCap.toInt(), promise)

    override fun runBenchmark(configJson: String, promise: Promise) =
        LLMEngineRuntime.runBenchmark(configJson, promise)

    override fun startLocalServer(
        port: Double,
        allowLan: Boolean,
        bearerToken: String,
        promise: Promise
    ) {
        val result = LocalOpenAiServer.start(port.toInt(), allowLan, bearerToken)
        result.fold(
            onSuccess = { st ->
                promise.resolve(serverStatusToMap(st))
            },
            onFailure = { err ->
                promise.reject("ERR_LOCAL_SERVER", err.message ?: "Failed to start local server", err)
            }
        )
    }

    override fun stopLocalServer(promise: Promise) {
        promise.resolve(LocalOpenAiServer.stop())
    }

    override fun getLocalServerStatus(promise: Promise) {
        promise.resolve(serverStatusToMap(LocalOpenAiServer.getStatus()))
    }

    private fun serverStatusToMap(st: LocalOpenAiServer.ServerStatus): WritableMap =
        Arguments.createMap().apply {
            putBoolean("running", st.running)
            putString("url", st.url)
            putInt("port", st.port)
            putBoolean("allowLan", st.allowLan)
            putBoolean("modelLoaded", st.modelLoaded)
            putString("modelName", st.modelName)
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
