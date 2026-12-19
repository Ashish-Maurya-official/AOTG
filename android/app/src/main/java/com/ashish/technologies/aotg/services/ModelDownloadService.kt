package com.ashish.technologies.aotg.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import com.ashish.technologies.aotg.MainActivity
import com.ashish.technologies.aotg.R
import com.ashish.technologies.aotg.turbo_modules.memory.SecureTokenStore
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class ModelDownloadActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val modelId = intent?.getStringExtra(ModelDownloadService.EXTRA_MODEL_ID) ?: return
        when (intent.action) {
            ModelDownloadService.ACTION_BROADCAST_PAUSE -> {
                ModelDownloadService.pauseDownload(context.applicationContext, modelId)
            }
            ModelDownloadService.ACTION_BROADCAST_CANCEL -> {
                ModelDownloadService.cancelDownload(context.applicationContext, modelId)
            }
        }
    }
}

class ModelDownloadService : Service() {

    interface DownloadEventListener {
        fun onProgress(record: DownloadStateRecord)
        fun onPaused(record: DownloadStateRecord)
        fun onComplete(record: DownloadStateRecord, localPath: String)
        fun onError(modelId: String, error: String)
        fun onCancelled(modelId: String)
    }

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    private val downloadExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "AOTG-ModelDownloader").apply { isDaemon = false }
    }

    @Volatile
    private var activeCall: Call? = null

    @Volatile
    private var activeModelId: String? = null

    private val workerRunning = AtomicBoolean(false)
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isServiceInstanceAlive = true
        ensureNotificationChannels(this)
        hydrateStoreIfNeeded(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureNotificationChannels(this)
        hydrateStoreIfNeeded(this)

        when (intent?.action) {
            ACTION_ENQUEUE -> {
                val modelId = intent.getStringExtra(EXTRA_MODEL_ID)
                val url = intent.getStringExtra(EXTRA_URL)
                val fileName = intent.getStringExtra(EXTRA_FILE_NAME)
                val modelName = intent.getStringExtra(EXTRA_MODEL_NAME)
                if (!modelId.isNullOrBlank() && !url.isNullOrBlank() && !fileName.isNullOrBlank()) {
                    upsertQueuedRecord(this, modelId, modelName, url, fileName)
                }
            }
            ACTION_RESUME -> {
                val modelId = intent.getStringExtra(EXTRA_MODEL_ID)
                if (!modelId.isNullOrBlank()) {
                    prepareRecordForResume(this, modelId)
                }
            }
            ACTION_PAUSE -> {
                val modelId = intent.getStringExtra(EXTRA_MODEL_ID)
                if (!modelId.isNullOrBlank()) {
                    pauseDownloadInternal(modelId)
                    return START_NOT_STICKY
                }
            }
            ACTION_CANCEL -> {
                val modelId = intent.getStringExtra(EXTRA_MODEL_ID)
                if (!modelId.isNullOrBlank()) {
                    cancelDownloadInternal(modelId)
                    return START_NOT_STICKY
                }
            }
            null -> {
                // OS recreated sticky service after process eviction; resume any previously active records
                promoteInterruptedDownloadsOnRestart(this)
            }
        }

        val nextEntry = findNextPendingEntry()
        if (nextEntry == null) {
            stopForegroundSafely()
            stopSelf()
            return START_NOT_STICKY
        }

        val promoted = promoteToForegroundSafe(nextEntry)
        if (!promoted) {
            // Foreground promotion blocked by OS policy; persist as paused cleanly
            markEntryPausedWithoutRunning(nextEntry)
            stopSelf()
            return START_NOT_STICKY
        }

        scheduleWorkerLoop()
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep running uninterrupted when user swipes app from Recents
        Log.i(TAG, "App task removed from recents; continuing background model downloads")
        super.onTaskRemoved(rootIntent)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(TAG, "Foreground service dataSync timeout reached; pausing cleanly")
        val currentId = activeModelId
        if (currentId != null) {
            pauseDownload(applicationContext, currentId)
        }
        synchronized(stateLock) {
            stateMap.values
                .filter {
                    it.status == ModelDownloadHelpers.STATUS_DOWNLOADING ||
                        it.status == ModelDownloadHelpers.STATUS_QUEUED
                }
                .forEach { entry ->
                    val pausedRecord = entry.copy(
                        status = ModelDownloadHelpers.STATUS_PAUSED,
                        speedBytesPerSec = 0L,
                        etaSeconds = -1L,
                        updatedAtMs = System.currentTimeMillis()
                    )
                    stateMap[entry.modelId] = pausedRecord
                    notifyPaused(pausedRecord)
                    postPausedNotification(applicationContext, pausedRecord)
                }
            persistStatesLocked(applicationContext)
        }
        activeCall?.cancel()
        stopForegroundSafely()
        stopSelf()
    }

    override fun onDestroy() {
        isServiceInstanceAlive = false
        releaseLocks()
        downloadExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun scheduleWorkerLoop() {
        if (!workerRunning.compareAndSet(false, true)) {
            return
        }
        downloadExecutor.execute {
            acquireLocks()
            try {
                while (true) {
                    val nextEntry = claimNextEntryForDownload() ?: break
                    executeDownload(nextEntry)
                }
            } finally {
                activeModelId = null
                activeCall = null
                workerRunning.set(false)
                releaseLocks()

                if (findNextPendingEntry() != null) {
                    scheduleWorkerLoop()
                } else {
                    stopForegroundSafely()
                    stopSelf()
                }
            }
        }
    }

    private fun executeDownload(initialEntry: DownloadStateRecord) {
        val modelId = initialEntry.modelId
        activeModelId = modelId
        pauseFlags[modelId] = AtomicBoolean(false)
        cancelFlags[modelId] = AtomicBoolean(false)

        val modelsDir = getModelsDir(this)
        val targetFile = File(modelsDir, initialEntry.fileName)
        val tempFile = File(modelsDir, "${initialEntry.fileName}.tmp")

        clearSecondaryNotification(this, modelId)
        updateForegroundNotification(initialEntry)

        var outputStream: FileOutputStream? = null
        try {
            val requestedOffset = if (tempFile.exists()) tempFile.length() else 0L
            val requestBuilder = Request.Builder()
                .url(initialEntry.url)
                .header("User-Agent", USER_AGENT)
            if (initialEntry.url.startsWith("https://huggingface.co/", ignoreCase = true)) {
                val hfToken = SecureTokenStore.getToken(this, "hf_pat")
                if (hfToken.isNotBlank()) {
                    requestBuilder.header("Authorization", "Bearer $hfToken")
                }
            }
            if (requestedOffset > 0L) {
                requestBuilder.header("Range", "bytes=$requestedOffset-")
                if (!initialEntry.eTag.isNullOrBlank()) {
                    requestBuilder.header("If-Range", initialEntry.eTag)
                }
            }

            val call = client.newCall(requestBuilder.build())
            activeCall = call

            val response = call.execute()
            response.use { resp ->
                val responseETag = resp.header("ETag")?.takeIf { it.isNotBlank() } ?: initialEntry.eTag
                val contentLength = resp.header("Content-Length")?.toLongOrNull() ?: -1L
                val decision = ModelDownloadHelpers.resolveHttpRangeDecision(
                    responseCode = resp.code,
                    requestedOffset = requestedOffset,
                    contentRangeHeader = resp.header("Content-Range"),
                    contentLength = contentLength,
                    previouslyKnownTotal = initialEntry.totalBytes
                )

                if (decision.action == RangeResponseAction.HTTP_ERROR) {
                    val errorDetail = when (resp.code) {
                        401, 403 -> "Authentication required (HTTP ${resp.code}). Add a Hugging Face token and accept the model license."
                        404 -> "Model file not found on remote server (HTTP 404)."
                        else -> "Server returned HTTP ${resp.code}"
                    }
                    throw IOException(errorDetail)
                }

                val contentType = resp.header("Content-Type")?.lowercase().orEmpty()
                if (resp.code in 200..299 &&
                    (contentType.startsWith("text/html") || contentType.startsWith("text/plain"))
                ) {
                    if (tempFile.exists()) tempFile.delete()
                    throw IOException("Server returned a web page/text response instead of model weights. Check Hugging Face access or token.")
                }

                if (decision.action == RangeResponseAction.ALREADY_COMPLETE) {
                    if (!tempFile.exists() || tempFile.length() <= 0L) {
                        throw IOException("Temporary file missing after HTTP 416")
                    }
                    finalizeCompletedFile(initialEntry, tempFile, targetFile, decision.totalBytes, responseETag)
                    return
                }

                val appendMode = decision.action == RangeResponseAction.APPEND
                val remainingBytes = if (decision.totalBytes > 0L) {
                    (decision.totalBytes - decision.startingBytes).coerceAtLeast(0L)
                } else {
                    -1L
                }
                val availableDiskBytes = com.ashish.technologies.aotg.MemoryModule.readAvailableDiskBytes(modelsDir)
                if (remainingBytes > 0L && !ModelDownloadHelpers.hasEnoughDiskSpace(availableDiskBytes, remainingBytes)) {
                    throw IOException(ModelDownloadHelpers.formatInsufficientDiskMessage(availableDiskBytes, remainingBytes))
                }
                if (!appendMode && tempFile.exists()) {
                    tempFile.delete()
                }

                val body = resp.body ?: throw IOException("Empty HTTP response body")
                val inputStream = body.byteStream()
                outputStream = FileOutputStream(tempFile, appendMode)

                var totalBytesRead = decision.startingBytes
                val totalBytes = if (decision.totalBytes > 0L) decision.totalBytes else -1L
                var currentRecord = initialEntry.copy(
                    status = ModelDownloadHelpers.STATUS_DOWNLOADING,
                    bytesDownloaded = totalBytesRead,
                    totalBytes = totalBytes,
                    progress = ModelDownloadHelpers.calculateProgressPercent(totalBytesRead, totalBytes),
                    eTag = responseETag,
                    errorMessage = null,
                    updatedAtMs = System.currentTimeMillis()
                )
                updateStateRecord(currentRecord)
                notifyProgress(currentRecord)
                updateForegroundNotification(currentRecord)

                val buffer = ByteArray(65536)
                var lastUiEmitTime = System.currentTimeMillis()
                var lastPersistTime = lastUiEmitTime
                var lastWindowTime = lastUiEmitTime
                var lastWindowBytes = totalBytesRead
                var smoothedSpeedBps = 0L

                while (true) {
                    if (isCancelledOrPaused(modelId)) {
                        handlePauseOrCancelInterruption(modelId, tempFile, currentRecord, outputStream)
                        return
                    }

                    val bytesRead = inputStream.read(buffer)
                    if (bytesRead == -1) break

                    if (isCancelledOrPaused(modelId)) {
                        handlePauseOrCancelInterruption(modelId, tempFile, currentRecord, outputStream)
                        return
                    }

                    outputStream?.write(buffer, 0, bytesRead)
                    totalBytesRead += bytesRead

                    val now = System.currentTimeMillis()
                    if (now - lastUiEmitTime >= NOTIF_UPDATE_INTERVAL_MS) {
                        val windowMs = now - lastWindowTime
                        if (windowMs >= 250L) {
                            val instantBps = ((totalBytesRead - lastWindowBytes) * 1000L) / windowMs
                            smoothedSpeedBps = if (smoothedSpeedBps <= 0L) {
                                instantBps
                            } else {
                                ((smoothedSpeedBps * 7L) + (instantBps * 3L)) / 10L
                            }
                            lastWindowTime = now
                            lastWindowBytes = totalBytesRead
                        }

                        val etaSec = if (totalBytes > 0L && smoothedSpeedBps > 0L && totalBytes >= totalBytesRead) {
                            (totalBytes - totalBytesRead) / smoothedSpeedBps
                        } else {
                            -1L
                        }

                        currentRecord = currentRecord.copy(
                            bytesDownloaded = totalBytesRead,
                            totalBytes = totalBytes,
                            progress = ModelDownloadHelpers.calculateProgressPercent(totalBytesRead, totalBytes),
                            speedBytesPerSec = smoothedSpeedBps,
                            etaSeconds = etaSec,
                            updatedAtMs = now
                        )
                        updateStateRecord(currentRecord)
                        notifyProgress(currentRecord)
                        updateForegroundNotification(currentRecord)
                        lastUiEmitTime = now

                        if (now - lastPersistTime >= STATE_PERSIST_INTERVAL_MS) {
                            synchronized(stateLock) {
                                persistStatesLocked(this)
                            }
                            lastPersistTime = now
                        }
                    }
                }

                if (isCancelledOrPaused(modelId)) {
                    handlePauseOrCancelInterruption(modelId, tempFile, currentRecord, outputStream)
                    return
                }

                outputStream?.flush()
                outputStream?.close()
                outputStream = null

                if (totalBytes > 0L && totalBytesRead < totalBytes) {
                    throw IOException("Connection closed early ($totalBytesRead of $totalBytes bytes received)")
                }

                finalizeCompletedFile(
                    currentRecord.copy(bytesDownloaded = totalBytesRead, totalBytes = totalBytes),
                    tempFile,
                    targetFile,
                    totalBytes,
                    responseETag
                )
            }
        } catch (e: Exception) {
            if (isCancelledOrPaused(modelId)) {
                val latest = synchronized(stateLock) { stateMap[modelId] } ?: initialEntry
                val actualBytes = if (tempFile.exists()) tempFile.length() else latest.bytesDownloaded
                handlePauseOrCancelInterruption(
                    modelId,
                    tempFile,
                    latest.copy(bytesDownloaded = actualBytes),
                    outputStream
                )
                return
            }

            runCatching { outputStream?.close() }
            val actualBytes = if (tempFile.exists()) tempFile.length() else initialEntry.bytesDownloaded
            val msg = e.message?.takeIf { it.isNotBlank() } ?: "Download failed"
            Log.e(TAG, "Error downloading model $modelId: $msg", e)

            val errorRecord = (synchronized(stateLock) { stateMap[modelId] } ?: initialEntry).copy(
                status = ModelDownloadHelpers.STATUS_ERROR,
                bytesDownloaded = actualBytes,
                speedBytesPerSec = 0L,
                etaSeconds = -1L,
                errorMessage = msg,
                updatedAtMs = System.currentTimeMillis()
            )
            synchronized(stateLock) {
                stateMap[modelId] = errorRecord
                persistStatesLocked(this)
            }
            notifyError(modelId, msg)
            postErrorNotification(this, errorRecord, msg)
        } finally {
            runCatching { outputStream?.close() }
            activeCall = null
            pauseFlags.remove(modelId)
            cancelFlags.remove(modelId)
        }
    }

    private fun finalizeCompletedFile(
        record: DownloadStateRecord,
        tempFile: File,
        targetFile: File,
        totalBytes: Long,
        eTag: String?
    ) {
        if (targetFile.name.endsWith(".litertlm", ignoreCase = true)) {
            val headerBytes = ByteArray(4096)
            val readLen = runCatching {
                tempFile.inputStream().use { it.read(headerBytes) }
            }.getOrDefault(-1)
            val header = com.ashish.technologies.aotg.turbo_modules.llm.ExternalModelScanner.classifyHeaderBytes(
                bytes = headerBytes,
                length = readLen.coerceAtLeast(0),
                totalLength = tempFile.length(),
                fileName = targetFile.name,
            )
            if (!header.isValidContainer) {
                tempFile.delete()
                throw IOException(header.errorMessage ?: "Downloaded file is not a valid .litertlm container.")
            }
        }
        if (targetFile.exists()) {
            targetFile.delete()
        }
        if (!tempFile.renameTo(targetFile)) {
            throw IOException("Failed to rename temporary download file to ${targetFile.name}")
        }
        val finalSize = targetFile.length()
        val resolvedTotal = if (totalBytes > 0L) totalBytes else finalSize
        val completedRecord = record.copy(
            status = ModelDownloadHelpers.STATUS_COMPLETED,
            bytesDownloaded = finalSize,
            totalBytes = resolvedTotal,
            progress = 100.0,
            speedBytesPerSec = 0L,
            etaSeconds = 0L,
            eTag = eTag,
            errorMessage = null,
            updatedAtMs = System.currentTimeMillis()
        )
        synchronized(stateLock) {
            stateMap[record.modelId] = completedRecord
            persistStatesLocked(this)
        }
        notifyComplete(completedRecord, targetFile.absolutePath)
        postCompletedNotification(this, completedRecord)
    }

    private fun handlePauseOrCancelInterruption(
        modelId: String,
        tempFile: File,
        latestRecord: DownloadStateRecord,
        outputStream: FileOutputStream?
    ) {
        runCatching {
            outputStream?.flush()
            outputStream?.close()
        }
        if (cancelFlags[modelId]?.get() == true) {
            if (tempFile.exists()) {
                tempFile.delete()
            }
            synchronized(stateLock) {
                stateMap.remove(modelId)
                persistStatesLocked(this)
            }
            clearSecondaryNotification(this, modelId)
            notifyCancelled(modelId)
            return
        }

        val savedBytes = if (tempFile.exists()) tempFile.length() else latestRecord.bytesDownloaded
        val totalBytes = latestRecord.totalBytes
        val pausedRecord = latestRecord.copy(
            status = ModelDownloadHelpers.STATUS_PAUSED,
            bytesDownloaded = savedBytes,
            progress = ModelDownloadHelpers.calculateProgressPercent(savedBytes, totalBytes),
            speedBytesPerSec = 0L,
            etaSeconds = -1L,
            errorMessage = null,
            updatedAtMs = System.currentTimeMillis()
        )
        synchronized(stateLock) {
            stateMap[modelId] = pausedRecord
            persistStatesLocked(this)
        }
        notifyPaused(pausedRecord)
        postPausedNotification(this, pausedRecord)
    }

    private fun isCancelledOrPaused(modelId: String): Boolean {
        return cancelFlags[modelId]?.get() == true || pauseFlags[modelId]?.get() == true
    }

    private fun pauseDownloadInternal(modelId: String) {
        pauseFlags[modelId]?.set(true)
        if (activeModelId == modelId) {
            activeCall?.cancel()
            return
        }
        synchronized(stateLock) {
            val existing = stateMap[modelId] ?: return
            if (existing.status == ModelDownloadHelpers.STATUS_QUEUED ||
                existing.status == ModelDownloadHelpers.STATUS_DOWNLOADING
            ) {
                val paused = existing.copy(
                    status = ModelDownloadHelpers.STATUS_PAUSED,
                    speedBytesPerSec = 0L,
                    etaSeconds = -1L,
                    updatedAtMs = System.currentTimeMillis()
                )
                stateMap[modelId] = paused
                persistStatesLocked(this)
                notifyPaused(paused)
                postPausedNotification(this, paused)
            }
        }
    }

    private fun cancelDownloadInternal(modelId: String) {
        cancelFlags[modelId]?.set(true)
        if (activeModelId == modelId) {
            activeCall?.cancel()
            return
        }
        cancelRecordStatic(this, modelId)
    }

    private fun claimNextEntryForDownload(): DownloadStateRecord? {
        synchronized(stateLock) {
            val candidate = stateMap.values
                .firstOrNull {
                    it.status == ModelDownloadHelpers.STATUS_DOWNLOADING ||
                        it.status == ModelDownloadHelpers.STATUS_QUEUED
                }
                ?: return null
            val active = candidate.copy(
                status = ModelDownloadHelpers.STATUS_DOWNLOADING,
                errorMessage = null,
                updatedAtMs = System.currentTimeMillis()
            )
            stateMap[candidate.modelId] = active
            persistStatesLocked(this)
            return active
        }
    }

    private fun findNextPendingEntry(): DownloadStateRecord? {
        synchronized(stateLock) {
            return stateMap.values.firstOrNull {
                it.status == ModelDownloadHelpers.STATUS_DOWNLOADING ||
                    it.status == ModelDownloadHelpers.STATUS_QUEUED
            }
        }
    }

    private fun updateStateRecord(record: DownloadStateRecord) {
        synchronized(stateLock) {
            if (stateMap.containsKey(record.modelId)) {
                stateMap[record.modelId] = record
            }
        }
    }

    private fun markEntryPausedWithoutRunning(entry: DownloadStateRecord) {
        val paused = entry.copy(
            status = ModelDownloadHelpers.STATUS_PAUSED,
            speedBytesPerSec = 0L,
            etaSeconds = -1L,
            updatedAtMs = System.currentTimeMillis()
        )
        synchronized(stateLock) {
            stateMap[entry.modelId] = paused
            persistStatesLocked(this)
        }
        notifyPaused(paused)
        postPausedNotification(this, paused)
    }

    private fun promoteToForegroundSafe(entry: DownloadStateRecord): Boolean {
        val notification = buildActiveNotification(this, entry, countQueuedOthers(entry.modelId))
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    FOREGROUND_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(FOREGROUND_NOTIFICATION_ID, notification)
            }
            true
        } catch (e: Exception) {
            Log.e(TAG, "Unable to promote ModelDownloadService to foreground: ${e.message}", e)
            false
        }
    }

    private fun updateForegroundNotification(entry: DownloadStateRecord) {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val notification = buildActiveNotification(this, entry, countQueuedOthers(entry.modelId))
        manager.notify(FOREGROUND_NOTIFICATION_ID, notification)
    }

    private fun stopForegroundSafely() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
    }

    private fun countQueuedOthers(excludeModelId: String): Int {
        synchronized(stateLock) {
            return stateMap.values.count {
                it.modelId != excludeModelId && it.status == ModelDownloadHelpers.STATUS_QUEUED
            }
        }
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AOTG:ModelDownloadWakeLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(WAKE_LOCK_TIMEOUT_MS)
            }
        } catch (e: Exception) {
            Log.w(TAG, "WakeLock acquire skipped: ${e.message}")
        }

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "AOTG:ModelDownloadWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (e: Exception) {
            Log.w(TAG, "WifiLock acquire skipped: ${e.message}")
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }
        try {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        } catch (_: Exception) {
        }
    }

    companion object {
        private const val TAG = "ModelDownloadService"
        private const val USER_AGENT = "AOTG-Android-Downloader/1.0"
        private const val STATE_FILE_NAME = ".download_state.json"

        private const val CHANNEL_PROGRESS_ID = "aotg_model_downloads"
        private const val CHANNEL_ALERTS_ID = "aotg_model_download_alerts"
        private const val FOREGROUND_NOTIFICATION_ID = 9101
        private const val SECONDARY_NOTIFICATION_BASE = 9200

        private const val NOTIF_UPDATE_INTERVAL_MS = 350L
        private const val STATE_PERSIST_INTERVAL_MS = 1500L
        private const val WAKE_LOCK_TIMEOUT_MS = 4 * 60 * 60 * 1000L

        const val ACTION_ENQUEUE = "com.ashish.technologies.aotg.action.MODEL_DOWNLOAD_ENQUEUE"
        const val ACTION_PAUSE = "com.ashish.technologies.aotg.action.MODEL_DOWNLOAD_PAUSE"
        const val ACTION_RESUME = "com.ashish.technologies.aotg.action.MODEL_DOWNLOAD_RESUME"
        const val ACTION_CANCEL = "com.ashish.technologies.aotg.action.MODEL_DOWNLOAD_CANCEL"
        const val ACTION_BROADCAST_PAUSE = "com.ashish.technologies.aotg.broadcast.MODEL_DOWNLOAD_PAUSE"
        const val ACTION_BROADCAST_CANCEL = "com.ashish.technologies.aotg.broadcast.MODEL_DOWNLOAD_CANCEL"

        const val EXTRA_MODEL_ID = "extra_model_id"
        const val EXTRA_MODEL_NAME = "extra_model_name"
        const val EXTRA_URL = "extra_url"
        const val EXTRA_FILE_NAME = "extra_file_name"

        private val stateLock = Any()
        private val stateMap = LinkedHashMap<String, DownloadStateRecord>()
        private val pauseFlags = ConcurrentHashMap<String, AtomicBoolean>()
        private val cancelFlags = ConcurrentHashMap<String, AtomicBoolean>()

        @Volatile
        private var storeHydrated = false

        @Volatile
        private var isServiceInstanceAlive = false

        internal fun isDownloadRunning(): Boolean = isServiceInstanceAlive

        @Volatile
        private var listener: DownloadEventListener? = null

        fun setEventListener(newListener: DownloadEventListener?) {
            listener = newListener
        }

        fun clearEventListenerIfMatches(target: DownloadEventListener) {
            if (listener === target) {
                listener = null
            }
        }

        fun getModelsDir(context: Context): File {
            val dir = File(context.applicationContext.filesDir, "models")
            if (!dir.exists()) {
                dir.mkdirs()
            }
            return dir
        }

        fun enqueueDownload(
            context: Context,
            modelId: String,
            modelName: String?,
            url: String,
            fileName: String
        ) {
            val appContext = context.applicationContext
            ensureNotificationChannels(appContext)
            hydrateStoreIfNeeded(appContext)
            val record = upsertQueuedRecord(appContext, modelId, modelName, url, fileName)
            notifyProgress(record)

            val intent = Intent(appContext, ModelDownloadService::class.java).apply {
                action = ACTION_ENQUEUE
                putExtra(EXTRA_MODEL_ID, modelId)
                putExtra(EXTRA_MODEL_NAME, record.modelName)
                putExtra(EXTRA_URL, url)
                putExtra(EXTRA_FILE_NAME, fileName)
            }
            startForegroundDownloadService(appContext, intent, record)
        }

        fun pauseDownload(context: Context, modelId: String): Boolean {
            val appContext = context.applicationContext
            ensureNotificationChannels(appContext)
            hydrateStoreIfNeeded(appContext)

            val hadEntry = synchronized(stateLock) { stateMap.containsKey(modelId) }
            if (!hadEntry) return false

            pauseFlags[modelId]?.set(true)
            if (isServiceInstanceAlive) {
                val intent = Intent(appContext, ModelDownloadService::class.java).apply {
                    action = ACTION_PAUSE
                    putExtra(EXTRA_MODEL_ID, modelId)
                }
                runCatching { appContext.startService(intent) }
                return true
            }

            synchronized(stateLock) {
                val existing = stateMap[modelId] ?: return false
                val paused = existing.copy(
                    status = ModelDownloadHelpers.STATUS_PAUSED,
                    speedBytesPerSec = 0L,
                    etaSeconds = -1L,
                    updatedAtMs = System.currentTimeMillis()
                )
                stateMap[modelId] = paused
                persistStatesLocked(appContext)
                notifyPaused(paused)
                postPausedNotification(appContext, paused)
            }
            return true
        }

        fun resumeDownload(context: Context, modelId: String): Boolean {
            val appContext = context.applicationContext
            ensureNotificationChannels(appContext)
            hydrateStoreIfNeeded(appContext)

            val prepared = prepareRecordForResume(appContext, modelId) ?: return false
            clearSecondaryNotification(appContext, modelId)
            notifyProgress(prepared)

            val intent = Intent(appContext, ModelDownloadService::class.java).apply {
                action = ACTION_RESUME
                putExtra(EXTRA_MODEL_ID, modelId)
            }
            return startForegroundDownloadService(appContext, intent, prepared)
        }

        fun cancelDownload(context: Context, modelId: String): Boolean {
            val appContext = context.applicationContext
            ensureNotificationChannels(appContext)
            hydrateStoreIfNeeded(appContext)

            val hadEntry = synchronized(stateLock) { stateMap.containsKey(modelId) }
            if (!hadEntry) return false

            cancelFlags[modelId]?.set(true)
            if (isServiceInstanceAlive) {
                val intent = Intent(appContext, ModelDownloadService::class.java).apply {
                    action = ACTION_CANCEL
                    putExtra(EXTRA_MODEL_ID, modelId)
                }
                runCatching { appContext.startService(intent) }
                return true
            }

            return cancelRecordStatic(appContext, modelId)
        }

        fun clearRecordForFile(context: Context, fileName: String) {
            val appContext = context.applicationContext
            hydrateStoreIfNeeded(appContext)
            var removedId: String? = null
            synchronized(stateLock) {
                val targetKey = stateMap.entries.firstOrNull { it.value.fileName == fileName }?.key
                if (targetKey != null) {
                    val entry = stateMap[targetKey]
                    if (entry != null &&
                        entry.status != ModelDownloadHelpers.STATUS_DOWNLOADING &&
                        entry.status != ModelDownloadHelpers.STATUS_QUEUED
                    ) {
                        stateMap.remove(targetKey)
                        persistStatesLocked(appContext)
                        removedId = targetKey
                    }
                }
            }
            removedId?.let { clearSecondaryNotification(appContext, it) }
        }

        fun getDownloadStatesSnapshot(context: Context): List<DownloadStateRecord> {
            val appContext = context.applicationContext
            hydrateStoreIfNeeded(appContext)
            val modelsDir = getModelsDir(appContext)
            synchronized(stateLock) {
                var mutated = false
                val snapshot = stateMap.values.map { entry ->
                    val targetFile = File(modelsDir, entry.fileName)
                    val tempFile = File(modelsDir, "${entry.fileName}.tmp")
                    when {
                        entry.status == ModelDownloadHelpers.STATUS_COMPLETED &&
                            (!targetFile.exists() || targetFile.length() <= 0L) -> {
                            mutated = true
                            null
                        }
                        !isServiceInstanceAlive &&
                            (entry.status == ModelDownloadHelpers.STATUS_DOWNLOADING ||
                                entry.status == ModelDownloadHelpers.STATUS_QUEUED) -> {
                            val actualBytes = if (tempFile.exists()) tempFile.length() else entry.bytesDownloaded
                            val reconciled = entry.copy(
                                status = ModelDownloadHelpers.STATUS_PAUSED,
                                bytesDownloaded = actualBytes,
                                progress = ModelDownloadHelpers.calculateProgressPercent(actualBytes, entry.totalBytes),
                                speedBytesPerSec = 0L,
                                etaSeconds = -1L,
                                updatedAtMs = System.currentTimeMillis()
                            )
                            stateMap[entry.modelId] = reconciled
                            mutated = true
                            reconciled
                        }
                        else -> entry
                    }
                }.filterNotNull()

                if (mutated) {
                    val keepIds = snapshot.mapTo(HashSet()) { it.modelId }
                    stateMap.keys.retainAll(keepIds)
                    persistStatesLocked(appContext)
                }
                return snapshot
            }
        }

        private fun startForegroundDownloadService(
            appContext: Context,
            intent: Intent,
            record: DownloadStateRecord
        ): Boolean {
            return try {
                appContext.startForegroundService(intent)
                true
            } catch (e: Exception) {
                Log.e(TAG, "startForegroundService failed for ${record.modelId}: ${e.message}", e)
                val paused = record.copy(
                    status = ModelDownloadHelpers.STATUS_PAUSED,
                    speedBytesPerSec = 0L,
                    etaSeconds = -1L,
                    errorMessage = "Tap Resume to continue download in background",
                    updatedAtMs = System.currentTimeMillis()
                )
                synchronized(stateLock) {
                    stateMap[record.modelId] = paused
                    persistStatesLocked(appContext)
                }
                notifyPaused(paused)
                postPausedNotification(appContext, paused)
                false
            }
        }

        private fun upsertQueuedRecord(
            context: Context,
            modelId: String,
            modelName: String?,
            url: String,
            fileName: String
        ): DownloadStateRecord {
            val modelsDir = getModelsDir(context)
            val tempFile = File(modelsDir, "$fileName.tmp")
            val existingTempBytes = if (tempFile.exists()) tempFile.length() else 0L
            synchronized(stateLock) {
                val previous = stateMap[modelId]
                val totalBytes = if (previous != null && previous.fileName == fileName && previous.totalBytes > 0L) {
                    previous.totalBytes
                } else {
                    -1L
                }
                val displayName = ModelDownloadHelpers.deriveDisplayName(fileName, modelName ?: previous?.modelName)
                val record = DownloadStateRecord(
                    modelId = modelId,
                    modelName = displayName,
                    url = url,
                    fileName = fileName,
                    status = ModelDownloadHelpers.STATUS_QUEUED,
                    bytesDownloaded = existingTempBytes,
                    totalBytes = totalBytes,
                    progress = ModelDownloadHelpers.calculateProgressPercent(existingTempBytes, totalBytes),
                    speedBytesPerSec = 0L,
                    etaSeconds = -1L,
                    eTag = if (previous?.fileName == fileName) previous.eTag else null,
                    errorMessage = null,
                    updatedAtMs = System.currentTimeMillis()
                )
                stateMap[modelId] = record
                persistStatesLocked(context)
                return record
            }
        }

        private fun prepareRecordForResume(context: Context, modelId: String): DownloadStateRecord? {
            val modelsDir = getModelsDir(context)
            synchronized(stateLock) {
                val existing = stateMap[modelId] ?: return null
                if (existing.url.isBlank()) return null
                val tempFile = File(modelsDir, "${existing.fileName}.tmp")
                val actualBytes = if (tempFile.exists()) tempFile.length() else existing.bytesDownloaded
                val queued = existing.copy(
                    status = ModelDownloadHelpers.STATUS_QUEUED,
                    bytesDownloaded = actualBytes,
                    progress = ModelDownloadHelpers.calculateProgressPercent(actualBytes, existing.totalBytes),
                    speedBytesPerSec = 0L,
                    etaSeconds = -1L,
                    errorMessage = null,
                    updatedAtMs = System.currentTimeMillis()
                )
                stateMap[modelId] = queued
                persistStatesLocked(context)
                return queued
            }
        }

        private fun promoteInterruptedDownloadsOnRestart(context: Context) {
            synchronized(stateLock) {
                val modelsDir = getModelsDir(context)
                var changed = false
                stateMap.entries.forEach { (id, entry) ->
                    if (entry.status == ModelDownloadHelpers.STATUS_DOWNLOADING && entry.url.isNotBlank()) {
                        val tempFile = File(modelsDir, "${entry.fileName}.tmp")
                        val savedBytes = if (tempFile.exists()) tempFile.length() else entry.bytesDownloaded
                        stateMap[id] = entry.copy(
                            status = ModelDownloadHelpers.STATUS_QUEUED,
                            bytesDownloaded = savedBytes,
                            progress = ModelDownloadHelpers.calculateProgressPercent(savedBytes, entry.totalBytes),
                            speedBytesPerSec = 0L,
                            etaSeconds = -1L,
                            updatedAtMs = System.currentTimeMillis()
                        )
                        changed = true
                    }
                }
                if (changed) {
                    persistStatesLocked(context)
                }
            }
        }

        private fun cancelRecordStatic(context: Context, modelId: String): Boolean {
            val modelsDir = getModelsDir(context)
            val removed = synchronized(stateLock) {
                val entry = stateMap.remove(modelId)
                persistStatesLocked(context)
                entry
            } ?: return false

            val tempFile = File(modelsDir, "${removed.fileName}.tmp")
            if (tempFile.exists()) {
                tempFile.delete()
            }
            clearSecondaryNotification(context, modelId)
            notifyCancelled(modelId)
            return true
        }

        private fun hydrateStoreIfNeeded(context: Context) {
            if (storeHydrated) return
            synchronized(stateLock) {
                if (storeHydrated) return
                val stateFile = File(getModelsDir(context), STATE_FILE_NAME)
                if (stateFile.exists()) {
                    try {
                        val raw = stateFile.readText(Charsets.UTF_8)
                        ModelDownloadHelpers.decodeStatesJson(raw).forEach { record ->
                            stateMap[record.modelId] = record
                        }
                    } catch (e: Exception) {
                        Log.w(TAG, "Could not parse download state file: ${e.message}")
                    }
                }
                storeHydrated = true
            }
        }

        private fun persistStatesLocked(context: Context) {
            try {
                val dir = getModelsDir(context)
                val targetFile = File(dir, STATE_FILE_NAME)
                val tmpFile = File(dir, "$STATE_FILE_NAME.tmp")
                val json = ModelDownloadHelpers.encodeStatesJson(stateMap.values.toList())
                tmpFile.writeText(json, Charsets.UTF_8)
                if (targetFile.exists()) {
                    targetFile.delete()
                }
                if (!tmpFile.renameTo(targetFile)) {
                    targetFile.writeText(json, Charsets.UTF_8)
                    tmpFile.delete()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed persisting download state: ${e.message}")
            }
        }

        private fun ensureNotificationChannels(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            if (manager.getNotificationChannel(CHANNEL_PROGRESS_ID) == null) {
                val progressChannel = NotificationChannel(
                    CHANNEL_PROGRESS_ID,
                    "Model Downloads",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Ongoing and paused on-device LLM download progress"
                    setShowBadge(false)
                }
                manager.createNotificationChannel(progressChannel)
            }
            if (manager.getNotificationChannel(CHANNEL_ALERTS_ID) == null) {
                val alertsChannel = NotificationChannel(
                    CHANNEL_ALERTS_ID,
                    "Download Alerts",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = "Completed or failed on-device LLM download notifications"
                }
                manager.createNotificationChannel(alertsChannel)
            }
        }

        private fun buildActiveNotification(
            context: Context,
            entry: DownloadStateRecord,
            queuedCount: Int
        ): Notification {
            val isPaused = entry.status == ModelDownloadHelpers.STATUS_PAUSED
            val pct = entry.progress.toInt().coerceIn(0, 100)
            val indeterminate = !isPaused && entry.totalBytes <= 0L
            val percentText = if (entry.totalBytes > 0L) "$pct%" else "..."
            val speedText = if (isPaused) {
                "Paused"
            } else {
                ModelDownloadHelpers.formatSpeed(entry.speedBytesPerSec).ifEmpty { "Connecting..." }
            }
            val metricsText = ModelDownloadHelpers.buildMetricsSummary(entry)
            val collapsedSubtitle = if (isPaused) {
                metricsText
            } else if (entry.totalBytes > 0L) {
                "${ModelDownloadHelpers.formatByteCount(entry.bytesDownloaded)} / ${ModelDownloadHelpers.formatByteCount(entry.totalBytes)} \u2022 .litertlm"
            } else {
                "Downloading model \u2022 .litertlm"
            }

            val collapsed = RemoteViews(context.packageName, R.layout.notification_model_download_collapsed).apply {
                setTextViewText(R.id.notif_title, entry.modelName)
                setTextViewText(R.id.notif_subtitle, collapsedSubtitle)
                setTextViewText(R.id.notif_speed, speedText)
                setTextViewText(R.id.notif_percent, percentText)
                setTextViewText(R.id.notif_percent_paused, percentText)
                setViewVisibility(R.id.notif_percent, if (isPaused) View.GONE else View.VISIBLE)
                setViewVisibility(R.id.notif_percent_paused, if (isPaused) View.VISIBLE else View.GONE)
                setProgressBar(R.id.notif_progress_active, 100, pct, indeterminate)
                setProgressBar(R.id.notif_progress_paused, 100, pct, false)
                setViewVisibility(R.id.notif_progress_active, if (isPaused) View.GONE else View.VISIBLE)
                setViewVisibility(R.id.notif_progress_paused, if (isPaused) View.VISIBLE else View.GONE)
            }

            val pausePendingIntent = buildBroadcastActionPendingIntent(
                context,
                ACTION_BROADCAST_PAUSE,
                entry.modelId
            )
            val resumePendingIntent = buildResumeForegroundPendingIntent(context, entry.modelId)
            val cancelPendingIntent = buildBroadcastActionPendingIntent(
                context,
                ACTION_BROADCAST_CANCEL,
                entry.modelId
            )

            val expanded = RemoteViews(context.packageName, R.layout.notification_model_download_expanded).apply {
                setTextViewText(R.id.notif_title, entry.modelName)
                setTextViewText(R.id.notif_metrics, metricsText)
                setTextViewText(R.id.notif_percent, percentText)
                setTextViewText(R.id.notif_percent_paused, percentText)
                setViewVisibility(R.id.notif_percent, if (isPaused) View.GONE else View.VISIBLE)
                setViewVisibility(R.id.notif_percent_paused, if (isPaused) View.VISIBLE else View.GONE)
                setViewVisibility(R.id.notif_status_pill_paused, if (isPaused) View.VISIBLE else View.GONE)
                if (queuedCount > 0) {
                    setTextViewText(R.id.notif_queue_badge, "+$queuedCount queued")
                    setViewVisibility(R.id.notif_queue_badge, View.VISIBLE)
                } else {
                    setViewVisibility(R.id.notif_queue_badge, View.GONE)
                }
                setProgressBar(R.id.notif_progress_active, 100, pct, indeterminate)
                setProgressBar(R.id.notif_progress_paused, 100, pct, false)
                setViewVisibility(R.id.notif_progress_active, if (isPaused) View.GONE else View.VISIBLE)
                setViewVisibility(R.id.notif_progress_paused, if (isPaused) View.VISIBLE else View.GONE)

                setViewVisibility(R.id.notif_btn_pause, if (isPaused) View.GONE else View.VISIBLE)
                setViewVisibility(R.id.notif_btn_resume, if (isPaused) View.VISIBLE else View.GONE)
                setOnClickPendingIntent(R.id.notif_btn_pause, pausePendingIntent)
                setOnClickPendingIntent(R.id.notif_btn_resume, resumePendingIntent)
                setOnClickPendingIntent(R.id.notif_btn_cancel, cancelPendingIntent)
            }

            val builder = Notification.Builder(context, CHANNEL_PROGRESS_ID)
                .setSmallIcon(R.drawable.ic_stat_aotg_download)
                .setColor(context.getColor(R.color.aotg_notif_brand))
                .setContentTitle(if (isPaused) "${entry.modelName} paused" else "Downloading ${entry.modelName}")
                .setContentText(metricsText)
                .setContentIntent(buildOpenAppPendingIntent(context))
                .setOnlyAlertOnce(true)
                .setOngoing(!isPaused)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            }

            return try {
                builder
                    .setStyle(Notification.DecoratedCustomViewStyle())
                    .setCustomContentView(collapsed)
                    .setCustomBigContentView(expanded)
                    .build()
            } catch (e: Exception) {
                Log.w(TAG, "Falling back to standard notification style: ${e.message}")
                builder
                    .setProgress(100, pct, indeterminate)
                    .build()
            }
        }

        private fun postPausedNotification(context: Context, entry: DownloadStateRecord) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            val notification = buildActiveNotification(context, entry, 0)
            manager.notify(secondaryNotificationId(entry.modelId), notification)
        }

        private fun postCompletedNotification(context: Context, entry: DownloadStateRecord) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            val sizeText = ModelDownloadHelpers.formatByteCount(
                if (entry.bytesDownloaded > 0L) entry.bytesDownloaded else entry.totalBytes
            )
            val notification = Notification.Builder(context, CHANNEL_ALERTS_ID)
                .setSmallIcon(R.drawable.ic_stat_aotg_download)
                .setColor(context.getColor(R.color.aotg_notif_brand))
                .setContentTitle("${entry.modelName}")
                .setContentText(context.getString(R.string.notif_download_complete_fmt, sizeText))
                .setContentIntent(buildOpenAppPendingIntent(context))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_STATUS)
                .build()
            manager.notify(secondaryNotificationId(entry.modelId), notification)
        }

        private fun postErrorNotification(
            context: Context,
            entry: DownloadStateRecord,
            errorMessage: String
        ) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            val resumePendingIntent = buildResumeForegroundPendingIntent(context, entry.modelId)
            val resumeAction = Notification.Action.Builder(null, "Retry", resumePendingIntent).build()
            val notification = Notification.Builder(context, CHANNEL_ALERTS_ID)
                .setSmallIcon(R.drawable.ic_stat_aotg_download)
                .setColor(context.getColor(R.color.aotg_notif_paused))
                .setContentTitle("${entry.modelName} download interrupted")
                .setContentText(errorMessage)
                .setContentIntent(buildOpenAppPendingIntent(context))
                .setAutoCancel(true)
                .addAction(resumeAction)
                .setCategory(Notification.CATEGORY_ERROR)
                .build()
            manager.notify(secondaryNotificationId(entry.modelId), notification)
        }

        private fun clearSecondaryNotification(context: Context, modelId: String) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            manager.cancel(secondaryNotificationId(modelId))
        }

        private fun secondaryNotificationId(modelId: String): Int {
            return SECONDARY_NOTIFICATION_BASE + (modelId.hashCode() and 0x0FFF)
        }

        private fun buildOpenAppPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("openModelSelector", true)
            }
            return PendingIntent.getActivity(
                context,
                9100,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun buildBroadcastActionPendingIntent(
            context: Context,
            action: String,
            modelId: String
        ): PendingIntent {
            val intent = Intent(context, ModelDownloadActionReceiver::class.java).apply {
                this.action = action
                putExtra(EXTRA_MODEL_ID, modelId)
            }
            val reqCode = (action.hashCode() * 31) xor modelId.hashCode()
            return PendingIntent.getBroadcast(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun buildResumeForegroundPendingIntent(
            context: Context,
            modelId: String
        ): PendingIntent {
            val intent = Intent(context, ModelDownloadService::class.java).apply {
                action = ACTION_RESUME
                putExtra(EXTRA_MODEL_ID, modelId)
            }
            val reqCode = (ACTION_RESUME.hashCode() * 31) xor modelId.hashCode()
            return PendingIntent.getForegroundService(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun notifyProgress(record: DownloadStateRecord) {
            listener?.onProgress(record)
        }

        private fun notifyPaused(record: DownloadStateRecord) {
            listener?.onPaused(record)
        }

        private fun notifyComplete(record: DownloadStateRecord, localPath: String) {
            listener?.onComplete(record, localPath)
        }

        private fun notifyError(modelId: String, error: String) {
            listener?.onError(modelId, error)
        }

        private fun notifyCancelled(modelId: String) {
            listener?.onCancelled(modelId)
        }
    }
}
