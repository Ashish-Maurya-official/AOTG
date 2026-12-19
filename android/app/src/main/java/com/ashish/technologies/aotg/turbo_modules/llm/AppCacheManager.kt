package com.ashish.technologies.aotg.turbo_modules.llm

import android.content.Context
import android.net.Uri
import android.util.Log
import com.ashish.technologies.aotg.services.ModelDownloadHelpers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal object AppCacheManager {

    private const val TAG = "AppCacheManager"
    private const val LLM_CACHE_DIR_NAME = "litertlm_cache"
    private const val MEDIA_TEMP_DIR_NAME = "media_tmp"
    private const val CHAT_MEDIA_DIR_NAME = "chat_media"
    private const val TTS_TEMP_DIR_NAME = "live_tts_tmp"
    private const val MODELS_DIR_NAME = "models"
    private const val DOWNLOAD_STATE_FILE_NAME = ".download_state.json"

    const val DEFAULT_LLM_CACHE_BUDGET_BYTES = 1_536L * 1024L * 1024L // 1.5 GiB
    const val DEFAULT_MEDIA_TEMP_BUDGET_BYTES = 128L * 1024L * 1024L // 128 MiB
    const val MEDIA_TEMP_MAX_AGE_MS = 3_600_000L // 1 hour
    private const val IDLE_MAINTENANCE_DELAY_MS = 20_000L

    private val URI_FIELD_REGEX = Regex(""""uri"\s*:\s*"((?:\\.|[^"\\])*)"""")

    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val cleanupLock = Any()
    private val leaseLock = Any()
    private val activeModelKeys = ConcurrentHashMap<String, Int>()
    private val protectedPaths = ConcurrentHashMap<String, Int>()

    @Volatile
    private var idleJob: Job? = null

    @Volatile
    private var busyPredicate: (() -> Boolean)? = null

    @Volatile
    private var activeSpeechDownloadIdsProvider: (() -> Set<String>)? = null

    @Volatile
    private var phononDownloadActiveProvider: (() -> Boolean)? = null

    fun configureWorkloadHooks(
        isBusy: () -> Boolean,
        activeSpeechDownloads: () -> Set<String> = { emptySet() },
        isPhononDownloading: () -> Boolean = { false },
    ) {
        busyPredicate = isBusy
        activeSpeechDownloadIdsProvider = activeSpeechDownloads
        phononDownloadActiveProvider = isPhononDownloading
    }

    fun getLlmCacheRootDir(context: Context): File =
        File(context.applicationContext.cacheDir, LLM_CACHE_DIR_NAME)

    fun getMediaTempDir(context: Context): File =
        File(context.applicationContext.cacheDir, MEDIA_TEMP_DIR_NAME)

    fun getChatMediaDir(context: Context): File =
        File(context.applicationContext.filesDir, CHAT_MEDIA_DIR_NAME)

    fun getTtsTempDir(context: Context): File =
        File(context.applicationContext.cacheDir, TTS_TEMP_DIR_NAME)

    fun computeModelCacheKey(canonicalModelPath: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(canonicalModelPath.toByteArray(Charsets.UTF_8))
        return digest.take(8).joinToString("") { "%02x".format(it) }
    }

    fun computeModelCacheVariantKey(
        canonicalModelPath: String,
        sizeBytes: Long,
        lastModifiedMs: Long,
        runtimeVersion: String,
        backend: String,
    ): String {
        val payload = "$canonicalModelPath|$sizeBytes|$lastModifiedMs|$runtimeVersion|${backend.uppercase()}"
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(payload.toByteArray(Charsets.UTF_8))
        return digest.take(8).joinToString("") { "%02x".format(it) }
    }

    fun getOrCreateModelCacheDir(context: Context, canonicalModelPath: String): File {
        val key = computeModelCacheKey(canonicalModelPath)
        val dir = File(getLlmCacheRootDir(context), key)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        runCatching { dir.setLastModified(System.currentTimeMillis()) }
        return dir
    }

    fun getOrCreateModelCacheDir(
        context: Context,
        file: File,
        runtimeVersion: String,
        backend: String,
    ): File {
        val canonical = runCatching { file.canonicalPath }.getOrDefault(file.absolutePath)
        val pathKey = computeModelCacheKey(canonical)
        val variantKey = computeModelCacheVariantKey(
            canonicalModelPath = canonical,
            sizeBytes = file.length(),
            lastModifiedMs = file.lastModified(),
            runtimeVersion = runtimeVersion,
            backend = backend,
        )
        val dir = File(File(getLlmCacheRootDir(context), pathKey), variantKey)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        runCatching {
            dir.parentFile?.setLastModified(System.currentTimeMillis())
            dir.setLastModified(System.currentTimeMillis())
        }
        return dir
    }

    fun acquireModelCacheLease(cacheKey: String) {
        if (cacheKey.isBlank()) return
        synchronized(leaseLock) {
            activeModelKeys[cacheKey] = (activeModelKeys[cacheKey] ?: 0) + 1
        }
    }

    fun releaseModelCacheLease(cacheKey: String) {
        if (cacheKey.isBlank()) return
        synchronized(leaseLock) {
            val next = (activeModelKeys[cacheKey] ?: 0) - 1
            if (next <= 0) {
                activeModelKeys.remove(cacheKey)
            } else {
                activeModelKeys[cacheKey] = next
            }
        }
    }

    fun acquirePathLease(uriOrPath: String) {
        val key = canonicalPathKey(uriOrPath) ?: return
        synchronized(leaseLock) {
            protectedPaths[key] = (protectedPaths[key] ?: 0) + 1
        }
    }

    fun releasePathLease(uriOrPath: String) {
        val key = canonicalPathKey(uriOrPath) ?: return
        synchronized(leaseLock) {
            val next = (protectedPaths[key] ?: 0) - 1
            if (next <= 0) {
                protectedPaths.remove(key)
            } else {
                protectedPaths[key] = next
            }
        }
    }

    internal fun isModelCacheProtected(cacheKey: String): Boolean =
        synchronized(leaseLock) { (activeModelKeys[cacheKey] ?: 0) > 0 }

    internal fun isPathProtected(file: File): Boolean {
        val key = runCatching { file.canonicalPath }.getOrDefault(file.absolutePath)
        return synchronized(leaseLock) {
            protectedPaths.keys.any { protectedKey ->
                protectedKey == key || protectedKey.startsWith(key.trimEnd(File.separatorChar) + File.separatorChar)
            }
        }
    }

    private fun canonicalPathKey(uriOrPath: String): String? {
        val file = resolveLocalFile(uriOrPath) ?: return null
        return runCatching { file.canonicalPath }.getOrDefault(file.absolutePath)
    }

    internal fun percentDecode(value: String): String {
        if (!value.contains('%')) return value
        val baos = ByteArrayOutputStream(value.length)
        var i = 0
        val len = value.length
        while (i < len) {
            val ch = value[i]
            if (ch == '%' && i + 2 < len) {
                val hi = Character.digit(value[i + 1], 16)
                val lo = Character.digit(value[i + 2], 16)
                if (hi >= 0 && lo >= 0) {
                    baos.write((hi shl 4) or lo)
                    i += 3
                    continue
                }
            }
            if (ch.code < 0x80) {
                baos.write(ch.code)
                i++
            } else {
                val end = if (Character.isHighSurrogate(ch) && i + 1 < len && Character.isLowSurrogate(value[i + 1])) {
                    i + 2
                } else {
                    i + 1
                }
                val bytes = value.substring(i, end).toByteArray(Charsets.UTF_8)
                baos.write(bytes, 0, bytes.size)
                i = end
            }
        }
        return baos.toString(Charsets.UTF_8.name())
    }

    internal fun normalizeUriToPath(uriOrPath: String?): String? {
        if (uriOrPath.isNullOrBlank()) return null
        val trimmed = uriOrPath.trim()
        if (trimmed.startsWith("content://")) return null
        val path = if (trimmed.startsWith("file://", ignoreCase = true)) {
            val parsed = runCatching { Uri.parse(trimmed).path }.getOrNull()
            if (!parsed.isNullOrBlank()) parsed else percentDecode(trimmed.substring(7))
        } else {
            trimmed
        }
        return path.takeIf { it.isNotBlank() }
    }

    internal fun resolveLocalFile(uriOrPath: String?): File? {
        val normalized = normalizeUriToPath(uriOrPath) ?: return null
        val direct = File(normalized)
        if (direct.exists()) return direct
        val decoded = percentDecode(normalized)
        if (decoded != normalized) {
            val decodedFile = File(decoded)
            if (decodedFile.exists()) return decodedFile
        }
        return direct
    }

    internal fun isInsideDir(candidate: File, dir: File): Boolean {
        return runCatching {
            val base = dir.canonicalPath.trimEnd(File.separatorChar) + File.separatorChar
            candidate.canonicalPath.startsWith(base)
        }.getOrDefault(false)
    }

    fun isManagedTempMediaFile(context: Context, file: File): Boolean {
        if (isInsideDir(file, getMediaTempDir(context))) return true
        val parent = file.parentFile ?: return false
        val appCacheDir = context.applicationContext.cacheDir
        if (runCatching { parent.canonicalPath == appCacheDir.canonicalPath }.getOrDefault(false)) {
            return file.name.startsWith("photo_") ||
                file.name.startsWith("video_") ||
                file.name.startsWith("gallery_")
        }
        val grandParent = parent.parentFile ?: return false
        return runCatching { grandParent.canonicalPath == appCacheDir.canonicalPath }.getOrDefault(false) &&
            UUID_DIR_REGEX.matches(parent.name)
    }

    fun copyStreamToMediaTemp(context: Context, uri: Uri, fileName: String): File {
        val tempDir = getMediaTempDir(context)
        if (!tempDir.exists()) {
            tempDir.mkdirs()
        }
        val safeBase = File(fileName).name.ifBlank { "media_file" }
        val target = File(tempDir, "${UUID.randomUUID().toString().take(8)}_$safeBase")
        acquirePathLease(target.absolutePath)
        return try {
            val input = context.contentResolver.openInputStream(uri)
                ?: throw IllegalStateException("Cannot read selected file stream.")
            input.use { src ->
                FileOutputStream(target).use { dst ->
                    src.copyTo(dst, bufferSize = 32_768)
                    dst.flush()
                }
            }
            if (!target.exists() || target.length() <= 0L) {
                target.delete()
                throw IllegalStateException("Selected file is empty.")
            }
            target
        } catch (t: Throwable) {
            target.delete()
            throw t
        } finally {
            releasePathLease(target.absolutePath)
        }
    }

    fun promoteTempMediaToChat(context: Context, uriOrPath: String): String {
        val sourceFile = resolveLocalFile(uriOrPath) ?: return uriOrPath
        if (!sourceFile.exists() || !sourceFile.isFile) return uriOrPath
        if (isInsideDir(sourceFile, getChatMediaDir(context))) {
            return Uri.fromFile(sourceFile).toString()
        }
        if (!isManagedTempMediaFile(context, sourceFile)) {
            // Keep external device paths untouched in user storage
            return uriOrPath
        }

        val chatMediaDir = getChatMediaDir(context)
        if (!chatMediaDir.exists()) {
            chatMediaDir.mkdirs()
        }
        val destFile = File(chatMediaDir, "${System.currentTimeMillis()}_${sourceFile.name}")
        acquirePathLease(sourceFile.absolutePath)
        acquirePathLease(destFile.absolutePath)
        return try {
            val moved = sourceFile.renameTo(destFile)
            if (!moved) {
                FileInputStream(sourceFile).use { input ->
                    FileOutputStream(destFile).use { output ->
                        input.copyTo(output, bufferSize = 32_768)
                        output.flush()
                    }
                }
                if (destFile.exists() && destFile.length() == sourceFile.length()) {
                    deleteManagedFileWithEmptyUuidParent(context, sourceFile)
                }
            } else {
                cleanupEmptyLegacyUuidParent(context, sourceFile.parentFile)
            }
            if (destFile.exists() && destFile.length() > 0L) {
                Uri.fromFile(destFile).toString()
            } else {
                uriOrPath
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed promoting media to chat storage: ${e.message}")
            if (destFile.exists()) destFile.delete()
            uriOrPath
        } finally {
            releasePathLease(sourceFile.absolutePath)
            releasePathLease(destFile.absolutePath)
        }
    }

    fun deleteTempMediaIfManaged(context: Context, uriOrPath: String?): Boolean {
        val file = resolveLocalFile(uriOrPath) ?: return false
        if (!isManagedTempMediaFile(context, file)) return false
        if (isPathProtected(file)) return false
        return deleteManagedFileWithEmptyUuidParent(context, file)
    }

    fun deleteUnreferencedChatMedia(
        context: Context,
        candidateUris: Iterable<String>,
        isStillReferenced: (String) -> Boolean,
    ) {
        val chatMediaDir = getChatMediaDir(context)
        candidateUris.forEach { uriOrPath ->
            val file = resolveLocalFile(uriOrPath) ?: return@forEach
            if (!isInsideDir(file, chatMediaDir) && !isManagedTempMediaFile(context, file)) {
                return@forEach
            }
            if (isPathProtected(file)) return@forEach
            if (!isStillReferenced(uriOrPath) && !isStillReferenced(file.name)) {
                deleteManagedFileWithEmptyUuidParent(context, file)
            }
        }
    }

    fun deleteModelCacheForPath(context: Context, canonicalModelPath: String) {
        val key = computeModelCacheKey(canonicalModelPath)
        if (isModelCacheProtected(key)) return
        synchronized(cleanupLock) {
            if (isModelCacheProtected(key)) return
            val dir = File(getLlmCacheRootDir(context), key)
            if (dir.exists()) {
                dir.deleteRecursively()
            }
        }
    }

    fun scheduleDeferredCleanup(context: Context, delayMs: Long = IDLE_MAINTENANCE_DELAY_MS) {
        val appCtx = context.applicationContext
        idleJob?.cancel()
        idleJob = ioScope.launch {
            delay(delayMs)
            runIdleMaintenance(appCtx)
        }
    }

    fun runIdleMaintenance(context: Context) {
        if (shouldDeferMaintenance()) {
            scheduleDeferredCleanup(context, IDLE_MAINTENANCE_DELAY_MS)
            return
        }
        synchronized(cleanupLock) {
            if (shouldDeferMaintenance()) return
            cleanupLegacyRootArtifacts(context)
            if (shouldDeferMaintenance()) return
            val protectedKeys = synchronized(leaseLock) { activeModelKeys.keys.toSet() }
            evictLruSubdirectories(
                rootDir = getLlmCacheRootDir(context),
                budgetBytes = DEFAULT_LLM_CACHE_BUDGET_BYTES,
                protectedDirNames = protectedKeys,
                shouldAbort = ::shouldDeferMaintenance,
            )
            if (shouldDeferMaintenance()) return
            cleanupMediaTempLocked(context, maxAgeMs = MEDIA_TEMP_MAX_AGE_MS, budgetBytes = DEFAULT_MEDIA_TEMP_BUDGET_BYTES)
            if (shouldDeferMaintenance()) return
            val ttsTmp = getTtsTempDir(context)
            if (ttsTmp.exists() && !shouldDeferMaintenance()) {
                ttsTmp.listFiles()?.forEach { file ->
                    if (!isPathProtected(file)) file.delete()
                }
            }
            cleanupOrphanedDownloadTempsLocked(context)
        }
    }

    fun getCacheSizeBytes(context: Context): Long {
        val appCacheDir = context.applicationContext.cacheDir
        if (!appCacheDir.exists()) return 0L
        return computeDirectoryBytes(appCacheDir)
    }

    fun clearAllAppCaches(context: Context): Long {
        val appCtx = context.applicationContext
        val beforeBytes = getCacheSizeBytes(appCtx)
        synchronized(cleanupLock) {
            val protectedKeys = synchronized(leaseLock) { activeModelKeys.keys.toSet() }
            val llmRoot = getLlmCacheRootDir(appCtx)
            if (llmRoot.exists()) {
                llmRoot.listFiles()?.forEach { child ->
                    if (child.name !in protectedKeys) {
                        child.deleteRecursively()
                    }
                }
            }

            cleanupLegacyRootArtifacts(appCtx)

            val mediaTmp = getMediaTempDir(appCtx)
            if (mediaTmp.exists()) {
                mediaTmp.listFiles()?.forEach { file ->
                    if (!isPathProtected(file)) file.deleteRecursively()
                }
            }

            val cacheChildren = appCtx.cacheDir.listFiles()
            cacheChildren?.forEach { child ->
                if (child.isDirectory && UUID_DIR_REGEX.matches(child.name)) {
                    val hasProtected = child.walkBottomUp().any { it.isFile && isPathProtected(it) }
                    if (!hasProtected) {
                        child.deleteRecursively()
                    }
                } else if (child.isFile && (child.name.startsWith("photo_") || child.name.startsWith("video_") || child.name.startsWith("gallery_"))) {
                    if (!isPathProtected(child)) child.delete()
                }
            }

            val ttsTmp = getTtsTempDir(appCtx)
            if (ttsTmp.exists() && busyPredicate?.invoke() != true) {
                ttsTmp.listFiles()?.forEach { if (!isPathProtected(it)) it.deleteRecursively() }
            }

            cleanupOrphanedDownloadTempsLocked(appCtx)
        }
        val afterBytes = getCacheSizeBytes(appCtx)
        return (beforeBytes - afterBytes).coerceAtLeast(0L)
    }

    internal fun computeDirectoryBytes(root: File): Long {
        if (!root.exists()) return 0L
        if (root.isFile) return root.length()
        var total = 0L
        val stack = ArrayDeque<File>()
        stack.addLast(root)
        while (stack.isNotEmpty()) {
            val current = stack.removeLast()
            val children = current.listFiles() ?: continue
            for (child in children) {
                if (child.isDirectory) {
                    stack.addLast(child)
                } else if (child.isFile) {
                    total += child.length()
                }
            }
        }
        return total
    }

    internal fun evictLruSubdirectories(
        rootDir: File,
        budgetBytes: Long,
        protectedDirNames: Set<String> = emptySet(),
        shouldAbort: () -> Boolean = { false },
    ): Long {
        if (!rootDir.exists() || !rootDir.isDirectory) return 0L
        val dirs = rootDir.listFiles()?.filter { it.isDirectory } ?: return 0L
        data class DirEntry(val dir: File, val sizeBytes: Long, val lastUsedMs: Long)

        val entries = dirs.map { dir ->
            DirEntry(dir, computeDirectoryBytes(dir), latestModifiedMs(dir))
        }
        var total = entries.sumOf { it.sizeBytes }
        if (total <= budgetBytes) return 0L

        var reclaimed = 0L
        val evictCandidates = entries
            .filter { it.dir.name !in protectedDirNames }
            .sortedBy { it.lastUsedMs }

        for (candidate in evictCandidates) {
            if (total <= budgetBytes || shouldAbort()) break
            if (candidate.dir.deleteRecursively()) {
                total -= candidate.sizeBytes
                reclaimed += candidate.sizeBytes
            }
        }
        return reclaimed
    }

    private val UUID_DIR_REGEX = Regex(
        "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )

    internal fun extractAttachmentPathsFromJson(rawJson: String?): List<String> {
        if (rawJson.isNullOrBlank()) return emptyList()
        val trimmed = rawJson.trim()
        if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return emptyList()
        val match = URI_FIELD_REGEX.find(trimmed) ?: return emptyList()
        val rawUri = match.groupValues[1]
            .replace("\\/", "/")
            .replace("\\\\", "\\")
            .replace("\\\"", "\"")
            .trim()
        return if (rawUri.isNotEmpty()) listOf(rawUri) else emptyList()
    }

    private fun latestModifiedMs(dir: File): Long {
        var latest = dir.lastModified()
        val stack = ArrayDeque<File>()
        stack.addLast(dir)
        while (stack.isNotEmpty()) {
            val cur = stack.removeLast()
            if (cur.lastModified() > latest) latest = cur.lastModified()
            cur.listFiles()?.forEach { child ->
                if (child.lastModified() > latest) latest = child.lastModified()
                if (child.isDirectory) stack.addLast(child)
            }
        }
        return latest
    }

    private fun shouldDeferMaintenance(): Boolean = busyPredicate?.invoke() == true

    private fun cleanupLegacyRootArtifacts(context: Context) {
        val appCacheDir = context.applicationContext.cacheDir
        val files = appCacheDir.listFiles() ?: return
        for (file in files) {
            if (!file.isFile) continue
            val name = file.name
            val isLegacyLlmArtifact =
                name.endsWith(".xnnpack_cache") ||
                    name.contains("_mldrift_") ||
                    name.endsWith(".program_cache")
            if (isLegacyLlmArtifact && !isPathProtected(file)) {
                file.delete()
            }
        }
    }

    private fun cleanupMediaTempLocked(context: Context, maxAgeMs: Long, budgetBytes: Long) {
        val now = System.currentTimeMillis()
        val tempDir = getMediaTempDir(context)
        if (tempDir.exists()) {
            val files = tempDir.listFiles()?.filter { it.isFile } ?: emptyList()
            val kept = mutableListOf<File>()
            var totalBytes = 0L
            for (file in files) {
                if (isPathProtected(file)) {
                    totalBytes += file.length()
                    continue
                }
                if (now - file.lastModified() > maxAgeMs) {
                    file.delete()
                } else {
                    totalBytes += file.length()
                    kept.add(file)
                }
            }
            if (totalBytes > budgetBytes) {
                for (file in kept.sortedBy { it.lastModified() }) {
                    if (totalBytes <= budgetBytes) break
                    val len = file.length()
                    if (file.delete()) {
                        totalBytes -= len
                    }
                }
            }
        }

        val rootFiles = context.applicationContext.cacheDir.listFiles() ?: return
        for (file in rootFiles) {
            if (file.isFile && (file.name.startsWith("photo_") || file.name.startsWith("video_") || file.name.startsWith("gallery_"))) {
                if (!isPathProtected(file) && now - file.lastModified() > maxAgeMs) {
                    file.delete()
                }
            }
        }
    }

    private fun cleanupOrphanedDownloadTempsLocked(context: Context) {
        val modelsDir = File(context.applicationContext.filesDir, MODELS_DIR_NAME)
        if (modelsDir.exists()) {
            val activeTmpNames = readTrackedDownloadTempNames(modelsDir)
            modelsDir.listFiles()?.forEach { file ->
                if (file.isFile && file.name.endsWith(".tmp") &&
                    file.name != "$DOWNLOAD_STATE_FILE_NAME.tmp" &&
                    file.name !in activeTmpNames &&
                    !isPathProtected(file)
                ) {
                    file.delete()
                }
            }

            val activeSpeechIds = activeSpeechDownloadIdsProvider?.invoke() ?: emptySet()
            val ttsDir = File(modelsDir, "tts")
            if (ttsDir.exists()) {
                ttsDir.listFiles()?.forEach { entry ->
                    val name = entry.name
                    if (name.endsWith(".tar.bz2.tmp")) {
                        val id = name.removeSuffix(".tar.bz2.tmp")
                        if (id !in activeSpeechIds) entry.delete()
                    } else if (name.endsWith(".staging")) {
                        val id = name.removeSuffix(".staging")
                        if (id !in activeSpeechIds) entry.deleteRecursively()
                    }
                }
            }

            val phononActive = phononDownloadActiveProvider?.invoke() ?: false
            val phononDir = File(modelsDir, "phonon-31m-en")
            if (phononDir.exists() && !phononActive) {
                phononDir.walkBottomUp().forEach { entry ->
                    if (entry.isFile && entry.name.endsWith(".tmp")) {
                        entry.delete()
                    }
                }
            }
        }
    }

    private fun readTrackedDownloadTempNames(modelsDir: File): Set<String> {
        val stateFile = File(modelsDir, DOWNLOAD_STATE_FILE_NAME)
        if (!stateFile.exists()) return emptySet()
        return runCatching {
            val raw = stateFile.readText(Charsets.UTF_8)
            ModelDownloadHelpers.decodeStatesJson(raw)
                .filter { it.url.isNotBlank() && it.status != ModelDownloadHelpers.STATUS_COMPLETED }
                .map { "${it.fileName}.tmp" }
                .toSet()
        }.getOrDefault(emptySet())
    }

    private fun deleteManagedFileWithEmptyUuidParent(context: Context, file: File): Boolean {
        val deleted = if (file.exists()) file.delete() else true
        cleanupEmptyLegacyUuidParent(context, file.parentFile)
        return deleted
    }

    private fun cleanupEmptyLegacyUuidParent(context: Context, parent: File?) {
        if (parent == null || !parent.isDirectory) return
        val appCacheDir = context.applicationContext.cacheDir
        val isLegacyUuid = runCatching {
            parent.parentFile?.canonicalPath == appCacheDir.canonicalPath &&
                UUID_DIR_REGEX.matches(parent.name)
        }.getOrDefault(false)
        if (isLegacyUuid && (parent.listFiles()?.isEmpty() == true)) {
            parent.delete()
        }
    }
}
