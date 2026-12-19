package com.ashish.technologies.aotg.turbo_modules.llm

import android.content.Context
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.io.FileInputStream

internal object ExternalModelScanner {

    private const val HEADER_READ_BYTES = 4096
    private const val MIN_LITERTLM_CONTAINER_BYTES = 1_048_576L // 1 MiB
    private const val FAT32_LIMIT_BYTES = 4_294_967_295L
    private const val METADATA_CACHE_MAX = 32
    const val MAX_INIT_ATTEMPTS = 6

    private val LITERTLM_MAGIC = byteArrayOf(
        'L'.code.toByte(), 'I'.code.toByte(), 'T'.code.toByte(), 'E'.code.toByte(),
        'R'.code.toByte(), 'T'.code.toByte(), 'L'.code.toByte(), 'M'.code.toByte()
    )
    private val GGUF_MAGIC = byteArrayOf(
        'G'.code.toByte(), 'G'.code.toByte(), 'U'.code.toByte(), 'F'.code.toByte()
    )
    private val ZIP_MAGIC = byteArrayOf(0x50, 0x4B, 0x03, 0x04)

    private val metadataCache = object : LinkedHashMap<String, Pair<ModelTemplateProbe.InspectedModelMetadata?, String?>>(
        16, 0.75f, true
    ) {
        override fun removeEldestEntry(
            eldest: MutableMap.MutableEntry<String, Pair<ModelTemplateProbe.InspectedModelMetadata?, String?>>?
        ): Boolean = size > METADATA_CACHE_MAX
    }

    data class DiagnosticIssue(
        val code: String,
        val message: String,
    )

    data class HeaderClassification(
        val format: String,
        val isValidContainer: Boolean,
        val errorCode: String? = null,
        val errorMessage: String? = null,
    )

    data class InitPlan(
        val backendChain: List<String>,
        val contextCandidates: List<Int>,
        val useVision: Boolean,
        val useAudio: Boolean,
        val allowGpuVisionOnCpuFallback: Boolean,
        val maxAttempts: Int = MAX_INIT_ATTEMPTS,
    )

    data class CompatibilityReport(
        val verdict: String, // SUPPORTED | LIMITED | UNSUPPORTED
        val format: String,
        val isValidContainer: Boolean,
        val metadataAvailable: Boolean,
        val fileSizeBytes: Long,
        val modelType: String,
        val compiledMaxContextTokens: Int,
        val isDynamicContext: Boolean,
        val supportsVision: Boolean,
        val supportsAudio: Boolean,
        val supportsThinking: Boolean,
        val supportsFunctionCalling: Boolean,
        val hasSpeculativeDecoding: Boolean,
        val quantization: String?,
        val npuBrand: String?,
        val socName: String?,
        val reportedTextBackends: List<String>,
        val reportedVisionBackends: List<String>,
        val reportedAudioBackends: List<String>,
        val effectiveTextBackends: List<String>,
        val effectiveVisionBackends: List<String>,
        val effectiveAudioBackends: List<String>,
        val recommendedBackend: String,
        val recommendedContextCap: Int,
        val estimatedRequiredRamBytes: Long,
        val availableRamBytes: Long,
        val blockers: List<DiagnosticIssue>,
        val warnings: List<DiagnosticIssue>,
        val remediations: List<String>,
        val initPlan: InitPlan,
    )

    internal fun classifyHeaderBytes(
        bytes: ByteArray,
        length: Int,
        totalLength: Long,
        fileName: String,
    ): HeaderClassification {
        val lowerName = fileName.trim().lowercase()
        if (totalLength == 0L || length <= 0) {
            return HeaderClassification(
                format = "unknown",
                isValidContainer = false,
                errorCode = "FILE_EMPTY_OR_TRUNCATED",
                errorMessage = "Model file is empty or unreadable.",
            )
        }

        val sampleLen = length.coerceAtMost(256)
        val asciiHead = String(bytes, 0, sampleLen, Charsets.UTF_8).trimStart().lowercase()
        if (asciiHead.startsWith("version https://git-lfs")) {
            return HeaderClassification(
                format = "lfs_pointer",
                isValidContainer = false,
                errorCode = "FILE_LFS_POINTER",
                errorMessage = "This file is a Git LFS pointer instead of the actual model weights.",
            )
        }
        if (asciiHead.startsWith("<!doctype") || asciiHead.startsWith("<html") || asciiHead.startsWith("<head")) {
            return HeaderClassification(
                format = "html",
                isValidContainer = false,
                errorCode = "FILE_HTML_OR_GATE_PAGE",
                errorMessage = "Downloaded file is an HTML login/error page. Add a Hugging Face token and accept the model license.",
            )
        }
        if (asciiHead.startsWith("{\"error") || asciiHead.startsWith("{\"message")) {
            return HeaderClassification(
                format = "json",
                isValidContainer = false,
                errorCode = "FILE_HTML_OR_GATE_PAGE",
                errorMessage = "Downloaded file is an API error response instead of a model.",
            )
        }

        if (startsWithMagic(bytes, length, LITERTLM_MAGIC)) {
            if (totalLength in 1 until MIN_LITERTLM_CONTAINER_BYTES) {
                return HeaderClassification(
                    format = "litertlm",
                    isValidContainer = false,
                    errorCode = "FILE_EMPTY_OR_TRUNCATED",
                    errorMessage = "LiteRT-LM file appears incomplete or truncated (${totalLength} bytes).",
                )
            }
            return HeaderClassification(format = "litertlm", isValidContainer = true)
        }

        if (startsWithMagic(bytes, length, GGUF_MAGIC) || lowerName.endsWith(".gguf")) {
            return HeaderClassification(
                format = "gguf",
                isValidContainer = false,
                errorCode = "FORMAT_GGUF_UNSUPPORTED",
                errorMessage = "GGUF (llama.cpp) models are not supported by the LiteRT-LM runtime.",
            )
        }

        if (length >= 8 &&
            bytes[4] == 'T'.code.toByte() &&
            bytes[5] == 'F'.code.toByte() &&
            bytes[6] == 'L'.code.toByte() &&
            bytes[7] == '3'.code.toByte()
        ) {
            return HeaderClassification(
                format = "tflite",
                isValidContainer = false,
                errorCode = "FORMAT_TFLITE_UNSUPPORTED",
                errorMessage = "Raw .tflite graphs are not standalone LiteRT-LM LLM bundles.",
            )
        }

        if (lowerName.endsWith(".task") || (startsWithMagic(bytes, length, ZIP_MAGIC) && lowerName.endsWith(".task"))) {
            return HeaderClassification(
                format = "task",
                isValidContainer = false,
                errorCode = "FORMAT_TASK_UNSUPPORTED",
                errorMessage = "MediaPipe .task bundles are incompatible with LiteRT-LM Engine 0.20.0. Use a .litertlm model instead.",
            )
        }

        if (lowerName.endsWith(".onnx")) {
            return HeaderClassification(
                format = "onnx",
                isValidContainer = false,
                errorCode = "FORMAT_INVALID_HEADER",
                errorMessage = "ONNX files cannot be loaded by the LiteRT-LM LLM engine.",
            )
        }

        return HeaderClassification(
            format = "unknown",
            isValidContainer = false,
            errorCode = "FORMAT_INVALID_HEADER",
            errorMessage = "File header does not match the LITERTLM container format.",
        )
    }

    private fun startsWithMagic(bytes: ByteArray, length: Int, magic: ByteArray): Boolean {
        if (length < magic.size) return false
        for (i in magic.indices) {
            if (bytes[i] != magic[i]) return false
        }
        return true
    }

    internal fun classifyNativeInitError(rawMessage: String?): Pair<String, String> {
        val msg = rawMessage.orEmpty()
        val lower = msg.lowercase()
        return when {
            lower.contains("no usable dispatch runtime") || lower.contains("dispatch_delegate") ->
                Pair("NPU_RUNTIME_MISSING", "No vendor NPU dispatch runtime is bundled for this device.")
            lower.contains("unsupported or unknown file format") || lower.contains("flatbuffer") || lower.contains("schema") ->
                Pair("SCHEMA_UNSUPPORTED", "Model schema/architecture is not supported by LiteRT-LM ${DeviceCapabilityScanner.LITERTLM_RUNTIME_VERSION}.")
            lower.contains("opencl") || lower.contains("libopencl") || lower.contains("egl") || lower.contains("mldrift") ->
                Pair("GPU_DRIVER_UNAVAILABLE", "GPU OpenCL/shader driver failed to initialize on this device.")
            lower.contains("exceeding the maximum number of tokens") || lower.contains("kv_cache") ->
                Pair("CONTEXT_EXCEEDED", "Configured context window exceeds what this model supports.")
            lower.contains("out of memory") || lower.contains("oom") || lower.contains("resource_exhausted") ||
                lower.contains("failed to allocate") || lower.contains("alloc") ->
                Pair("RAM_INSUFFICIENT", "Insufficient memory or GPU buffer space to load this model.")
            lower.contains("permission") ->
                Pair("PERMISSION_DENIED", "Storage permission denied while reading this model file.")
            else -> Pair("ENGINE_INIT_FAILED", msg.ifBlank { "LiteRT-LM engine initialization failed." })
        }
    }

    private fun estimateRuntimeRamBytes(
        fileSizeBytes: Long,
        contextTokens: Int,
        isVision: Boolean,
        isAudio: Boolean,
    ): Long {
        val weights = maxOf(256L * 1024L * 1024L, fileSizeBytes)
        val kv = maxOf(96L * 1024L * 1024L, contextTokens.toLong() * 45L * 1024L)
        val projectors = (if (isVision) 260L * 1024L * 1024L else 0L) +
            (if (isAudio) 180L * 1024L * 1024L else 0L)
        return (weights.toDouble() * 1.15).toLong() + kv + projectors + 160L * 1024L * 1024L
    }

    private fun parseRequestedBackends(requestedBackend: String?): List<String> {
        val clean = requestedBackend?.trim()?.uppercase().orEmpty()
        if (clean.isEmpty() || clean == "AUTO") return listOf("NPU", "GPU", "CPU")
        return if (clean.contains(",")) {
            clean.split(",").map { it.trim() }.filter { it in setOf("NPU", "GPU", "CPU") }.distinct()
                .ifEmpty { listOf("GPU", "CPU") }
        } else {
            when (clean) {
                "NPU" -> listOf("NPU", "GPU", "CPU")
                "GPU" -> listOf("GPU", "CPU")
                "CPU" -> listOf("CPU")
                else -> listOf("GPU", "CPU")
            }
        }
    }

    private fun isSocMatch(device: DeviceCapabilityScanner.DeviceSnapshot, npuBrand: String?, socName: String?): Boolean {
        val brand = npuBrand?.trim()?.lowercase().orEmpty()
        val soc = socName?.trim()?.lowercase().orEmpty()
        if (brand.isEmpty() && soc.isEmpty()) return true
        val vendorMatches = when {
            brand.isEmpty() || brand == "unknown" || brand == "none" -> true
            brand.contains("tensor") || brand.contains("google") -> device.socVendor == "google_tensor"
            brand.contains("qualcomm") || brand.contains("qnn") || brand.contains("hexagon") -> device.socVendor == "qualcomm"
            brand.contains("mediatek") || brand.contains("neuropilot") -> device.socVendor == "mediatek"
            brand.contains("samsung") || brand.contains("exynos") -> device.socVendor == "samsung"
            else -> true
        }
        if (!vendorMatches) return false
        if (soc.isNotEmpty() && soc != "unknown" && device.socModel.isNotBlank()) {
            val normalizedTarget = soc.replace(Regex("[^a-z0-9]"), "")
            val normalizedDevice = device.socModel.lowercase().replace(Regex("[^a-z0-9]"), "")
            if (normalizedTarget.length >= 2 && normalizedDevice.length >= 2 &&
                !normalizedDevice.contains(normalizedTarget) &&
                !normalizedTarget.contains(normalizedDevice)
            ) {
                // Only reject strict chip codes like g3/g4/sm8650/mt6989 when vendor itself already differs
                // or explicit generation number mismatches.
                if (Regex("(g[2-6]|sm\\d{4}|mt\\d{4})").containsMatchIn(normalizedTarget)) {
                    return false
                }
            }
        }
        return true
    }

    internal fun evaluateCompatibility(
        device: DeviceCapabilityScanner.DeviceSnapshot,
        header: HeaderClassification,
        meta: ModelTemplateProbe.InspectedModelMetadata?,
        metaError: String?,
        fileSizeBytes: Long,
        fileName: String,
        requestedBackend: String? = "AUTO",
        requestedContextCap: Int = 4096,
        wantVisionRequested: Boolean? = null,
        wantAudioRequested: Boolean? = null,
    ): CompatibilityReport {
        val blockers = mutableListOf<DiagnosticIssue>()
        val warnings = mutableListOf<DiagnosticIssue>()
        val remediations = mutableListOf<String>()

        if (!device.is64Bit) {
            blockers.add(DiagnosticIssue("ABI_32BIT_UNSUPPORTED", "This device is running a 32-bit process; LiteRT-LM requires 64-bit (arm64-v8a)."))
            remediations.add("Use a 64-bit Android device (arm64-v8a).")
        }

        if (!header.isValidContainer) {
            val code = header.errorCode ?: "FORMAT_INVALID_HEADER"
            blockers.add(DiagnosticIssue(code, header.errorMessage ?: "Invalid model container."))
            when (code) {
                "FORMAT_TASK_UNSUPPORTED" -> remediations.add("Download a .litertlm model instead of a MediaPipe .task file.")
                "FILE_HTML_OR_GATE_PAGE" -> remediations.add("Add a valid Hugging Face token in HF Hub and accept the model license.")
                "FILE_LFS_POINTER" -> remediations.add("Download the full binary weights file rather than the Git LFS pointer.")
                "FILE_EMPTY_OR_TRUNCATED" -> remediations.add("Delete the partial file and re-download or re-import it.")
                else -> remediations.add("Select a valid .litertlm bundle.")
            }
        } else if (meta == null && !metaError.isNullOrBlank()) {
            val (code, detail) = classifyNativeInitError(metaError)
            blockers.add(DiagnosticIssue(code, detail))
            remediations.add("Use a model built for LiteRT-LM ${device.runtimeVersion} or wait for a runtime update.")
        }

        val filenameCtx = ModelTemplateProbe.parseContextCapFromFileName(fileName)
        val compiledCtx = when {
            meta != null && meta.maxContextTokens > 0 && filenameCtx > 0 -> minOf(meta.maxContextTokens, filenameCtx)
            meta != null && meta.maxContextTokens > 0 -> meta.maxContextTokens
            filenameCtx > 0 -> filenameCtx
            else -> 0
        }

        val safeReqCtx = requestedContextCap.coerceIn(512, LLMEngineRuntime.MAX_NUM_TOKENS)
        val baseEffectiveCtx = if (compiledCtx > 0) minOf(safeReqCtx, compiledCtx) else safeReqCtx
        val effectiveCtx = if (device.thermalIsSevere) minOf(baseEffectiveCtx, 2048) else baseEffectiveCtx
        if (compiledCtx in 1 until safeReqCtx) {
            warnings.add(DiagnosticIssue("CONTEXT_CAPPED", "Context capped to $compiledCtx tokens based on model limits."))
        }
        if (device.thermalIsSevere && effectiveCtx < baseEffectiveCtx) {
            warnings.add(DiagnosticIssue("THERMAL_THROTTLE", "Device is hot (${device.thermalLabel}); context capped to $effectiveCtx tokens."))
        }
        if (fileSizeBytes > FAT32_LIMIT_BYTES) {
            warnings.add(DiagnosticIssue("OVER_4GB_FAT32_RISK", "File exceeds 4 GB (cannot be exported to FAT32 external storage)."))
        }

        val reportedText = meta?.supportedTextBackends.orEmpty()
        val reportedVision = meta?.supportedVisionBackends.orEmpty()
        val reportedAudio = meta?.supportedAudioBackends.orEmpty()
        val lowerName = fileName.lowercase()
        val isGpuPackaged = lowerName.contains("-gpu.") || lowerName.contains("_gpu.") || lowerName.endsWith("gpu.litertlm")
        val isNpuPackaged = !isGpuPackaged && (lowerName.contains("-npu.") || lowerName.contains("_npu.") || lowerName.contains("tensor_g"))

        val modelAllowedText = if (reportedText.isNotEmpty()) {
            reportedText
        } else if (isNpuPackaged && !lowerName.contains("gpu") && !lowerName.contains("cpu")) {
            listOf("NPU")
        } else {
            listOf("GPU", "CPU")
        }

        val hasNpuSupport = "NPU" in modelAllowedText
        val npuSocOk = isSocMatch(device, meta?.npuBrand, meta?.socName)
        if (hasNpuSupport && !device.hasAnyNpuRuntime) {
            if (modelAllowedText == listOf("NPU")) {
                blockers.add(DiagnosticIssue("NPU_RUNTIME_MISSING", "This model requires an NPU backend, but no LiteRT NPU dispatch runtime is bundled in this app build."))
                remediations.add("Choose a GPU/CPU-compatible .litertlm variant of this model.")
            }
        } else if (hasNpuSupport && !npuSocOk) {
            val targetLabel = listOfNotNull(meta?.npuBrand, meta?.socName).filter { it.isNotBlank() }.joinToString(" ")
            if (modelAllowedText == listOf("NPU")) {
                blockers.add(DiagnosticIssue("NPU_SOC_MISMATCH", "This NPU model targets ${targetLabel.ifBlank { "a different SoC" }}, which does not match this device (${device.socVendor})."))
                remediations.add("Download a generic GPU/CPU .litertlm build instead.")
            } else {
                warnings.add(DiagnosticIssue("NPU_SOC_MISMATCH", "Model NPU section targets ${targetLabel.ifBlank { "another SoC" }}; skipping NPU."))
            }
        }

        val effectiveText = modelAllowedText.filter { backend ->
            when (backend) {
                "NPU" -> device.hasAnyNpuRuntime && npuSocOk
                "GPU" -> true
                "CPU" -> true
                else -> false
            }
        }

        if (effectiveText.isEmpty()) {
            if (blockers.none { it.code == "NPU_RUNTIME_MISSING" || it.code == "NPU_SOC_MISMATCH" }) {
                blockers.add(DiagnosticIssue("NO_COMPATIBLE_BACKEND", "No supported execution backend is available on this device for this model."))
                remediations.add("Choose a model supporting GPU or CPU execution.")
            }
        } else {
            if ("GPU" in effectiveText && device.isEmulator) {
                warnings.add(DiagnosticIssue("GPU_EMULATOR", "Emulator detected; GPU backend may be unstable—CPU fallback will be prioritized if needed."))
            } else if ("GPU" in effectiveText && !device.openClAvailable) {
                warnings.add(DiagnosticIssue("GPU_OPENCL_MISSING", "OpenCL driver library was not detected; GPU may fall back to CPU."))
            }
            if (effectiveText == listOf("CPU")) {
                warnings.add(DiagnosticIssue("CPU_ONLY_FALLBACK", "Only CPU execution is available for this model on this device; inference will be slower."))
            }
        }

        val baseChain = parseRequestedBackends(requestedBackend)
        val isAuto = requestedBackend.isNullOrBlank() || requestedBackend.equals("AUTO", ignoreCase = true)
        val orderedPlan = if (isAuto && !isNpuPackaged && effectiveText.size > 1) {
            baseChain.filter { it != "NPU" && it in effectiveText } +
                if ("NPU" in effectiveText && isNpuPackaged) listOf("NPU") else emptyList()
        } else {
            baseChain.filter { it in effectiveText }
        }.ifEmpty { effectiveText }

        val finalChain = if (device.thermalIsSevere && "CPU" in effectiveText) {
            listOf("CPU")
        } else {
            orderedPlan
        }

        val modelSupportsVision = meta?.supportsVision ?: wantVisionRequested ?: false
        val modelSupportsAudio = meta?.supportsAudio ?: wantAudioRequested ?: false
        val wantVision = (wantVisionRequested ?: modelSupportsVision) && modelSupportsVision
        val wantAudio = (wantAudioRequested ?: modelSupportsAudio) && modelSupportsAudio

        if (wantVisionRequested == true && meta != null && !meta.supportsVision) {
            warnings.add(DiagnosticIssue("VISION_UNAVAILABLE", "Model metadata reports no vision encoder; running text-only."))
        }
        if (wantAudioRequested == true && meta != null && !meta.supportsAudio) {
            warnings.add(DiagnosticIssue("AUDIO_UNAVAILABLE", "Model metadata reports no audio encoder; running without audio."))
        }

        val effectiveVision = if (!modelSupportsVision) {
            emptyList()
        } else {
            (if (reportedVision.isNotEmpty()) reportedVision else effectiveText).filter { b ->
                if (b == "NPU") device.hasAnyNpuRuntime && npuSocOk else b in setOf("GPU", "CPU")
            }
        }

        val effectiveAudio = if (!modelSupportsAudio) {
            emptyList()
        } else {
            (if (reportedAudio.isNotEmpty()) reportedAudio else listOf("CPU")).filter { b ->
                if (b == "NPU") device.hasAnyNpuRuntime && npuSocOk else b in setOf("GPU", "CPU")
            }
        }

        val requiredRam = estimateRuntimeRamBytes(fileSizeBytes, effectiveCtx, wantVision, wantAudio)
        val ceiling = maxOf(
            (device.availableRamBytes * 0.88).toLong(),
            ((device.totalRamBytes * 0.56) - ((device.totalRamBytes - device.availableRamBytes) * 0.15)).toLong()
        ).coerceAtLeast(1L)
        val ramRatio = requiredRam.toDouble() / ceiling.toDouble()
        if (fileSizeBytes > 0L && (device.isLowRamDevice && requiredRam > device.availableRamBytes || ramRatio > 1.25)) {
            blockers.add(DiagnosticIssue("RAM_INSUFFICIENT", "Estimated RAM footprint (${requiredRam / (1024 * 1024)} MB) exceeds safe device memory."))
            remediations.add("Close background apps, lower context length to 2048, or choose a smaller quantized model.")
        } else if (fileSizeBytes > 0L && ramRatio > 0.82) {
            warnings.add(DiagnosticIssue("RAM_TIGHT", "Memory headroom is tight for this model; lowering context cap is recommended."))
        }

        val modelType = meta?.modelType ?: "LLM"
        if (modelType.uppercase() != "LLM" && modelType.uppercase() != "UNKNOWN") {
            warnings.add(DiagnosticIssue("MODEL_TYPE_NON_CHAT", "Detected model type '$modelType'; non-chat models cannot be used for standard conversation."))
        }

        val contextCandidates = buildList {
            add(effectiveCtx)
            for (step in listOf(8192, 4096, 2048, 1024)) {
                if (step in 512 until effectiveCtx && (compiledCtx <= 0 || step <= compiledCtx)) {
                    add(step)
                }
            }
            if (compiledCtx in 512 until effectiveCtx) add(compiledCtx)
        }.distinct().sortedDescending()

        val allowGpuVisionOnCpuFallback =
            device.openClAvailable &&
                !device.isEmulator &&
                !device.thermalIsSevere &&
                reportedVision.contains("GPU")

        val verdict = when {
            blockers.isNotEmpty() -> "UNSUPPORTED"
            warnings.isNotEmpty() -> "LIMITED"
            else -> "SUPPORTED"
        }

        return CompatibilityReport(
            verdict = verdict,
            format = header.format,
            isValidContainer = header.isValidContainer,
            metadataAvailable = meta != null,
            fileSizeBytes = fileSizeBytes,
            modelType = modelType,
            compiledMaxContextTokens = compiledCtx,
            isDynamicContext = meta?.isDynamicContext == true,
            supportsVision = modelSupportsVision,
            supportsAudio = modelSupportsAudio,
            supportsThinking = meta?.supportsThinking == true,
            supportsFunctionCalling = meta?.supportsFunctionCalling == true,
            hasSpeculativeDecoding = meta?.hasSpeculativeDecoding == true,
            quantization = meta?.quantizationHint ?: ModelTemplateProbe.inferQuantizationFromFileName(fileName),
            npuBrand = meta?.npuBrand,
            socName = meta?.socName,
            reportedTextBackends = reportedText,
            reportedVisionBackends = reportedVision,
            reportedAudioBackends = reportedAudio,
            effectiveTextBackends = effectiveText,
            effectiveVisionBackends = effectiveVision,
            effectiveAudioBackends = effectiveAudio,
            recommendedBackend = finalChain.firstOrNull() ?: "CPU",
            recommendedContextCap = effectiveCtx,
            estimatedRequiredRamBytes = requiredRam,
            availableRamBytes = device.availableRamBytes,
            blockers = blockers,
            warnings = warnings,
            remediations = remediations.distinct(),
            initPlan = InitPlan(
                backendChain = finalChain,
                contextCandidates = contextCandidates,
                useVision = wantVision,
                useAudio = wantAudio,
                allowGpuVisionOnCpuFallback = allowGpuVisionOnCpuFallback,
            ),
        )
    }

    fun inspectCachedMetadata(file: File): Pair<ModelTemplateProbe.InspectedModelMetadata?, String?> {
        val canonical = runCatching { file.canonicalPath }.getOrDefault(file.absolutePath)
        val cacheKey = "$canonical|${file.length()}|${file.lastModified()}|${DeviceCapabilityScanner.LITERTLM_RUNTIME_VERSION}"
        synchronized(metadataCache) {
            metadataCache[cacheKey]?.let { return it }
        }
        val result = ModelTemplateProbe.inspectModelDetailed(file.absolutePath)
        synchronized(metadataCache) {
            metadataCache[cacheKey] = result
        }
        return result
    }

    fun scanFile(
        context: Context,
        file: File,
        requestedBackend: String? = "AUTO",
        requestedContextCap: Int = 4096,
        wantVisionRequested: Boolean? = null,
        wantAudioRequested: Boolean? = null,
        fileNameOverride: String? = null,
    ): CompatibilityReport {
        val device = DeviceCapabilityScanner.scan(context)
        val displayName = fileNameOverride?.takeIf { it.isNotBlank() } ?: file.name
        if (!file.exists() || !file.isFile || !file.canRead()) {
            val missing = HeaderClassification(
                format = "unknown",
                isValidContainer = false,
                errorCode = if (file.exists()) "PERMISSION_DENIED" else "FILE_MISSING",
                errorMessage = if (file.exists()) "Storage permission denied reading model file." else "Model file does not exist on device.",
            )
            return evaluateCompatibility(
                device = device,
                header = missing,
                meta = null,
                metaError = null,
                fileSizeBytes = 0L,
                fileName = displayName,
                requestedBackend = requestedBackend,
                requestedContextCap = requestedContextCap,
                wantVisionRequested = wantVisionRequested,
                wantAudioRequested = wantAudioRequested,
            )
        }
        val buf = ByteArray(HEADER_READ_BYTES)
        val bytesRead = runCatching {
            FileInputStream(file).use { it.read(buf) }
        }.getOrDefault(-1)
        val length = file.length()
        val header = classifyHeaderBytes(buf, bytesRead.coerceAtLeast(0), length, displayName)
        val (meta, metaError) = if (header.isValidContainer) inspectCachedMetadata(file) else Pair(null, null)
        return evaluateCompatibility(
            device = device,
            header = header,
            meta = meta,
            metaError = metaError,
            fileSizeBytes = length,
            fileName = displayName,
            requestedBackend = requestedBackend,
            requestedContextCap = requestedContextCap,
            wantVisionRequested = wantVisionRequested,
            wantAudioRequested = wantAudioRequested,
        )
    }

    fun scanPathOrUri(
        context: Context,
        pathOrUri: String,
        fileName: String = "",
        requestedBackend: String = "AUTO",
        requestedContextCap: Int = 4096,
    ): CompatibilityReport {
        val trimmed = pathOrUri.trim()
        if (trimmed.startsWith("content://", ignoreCase = true)) {
            val device = DeviceCapabilityScanner.scan(context)
            val uri = Uri.parse(trimmed)
            val buf = ByteArray(HEADER_READ_BYTES)
            var readCount = 0
            var totalLen = -1L
            val readOk = runCatching {
                context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                    totalLen = afd.length
                    afd.createInputStream().use { input ->
                        readCount = input.read(buf).coerceAtLeast(0)
                    }
                } != null
            }.getOrDefault(false)
            val header = if (!readOk) {
                HeaderClassification(
                    format = "unknown",
                    isValidContainer = false,
                    errorCode = "PERMISSION_DENIED",
                    errorMessage = "Selected file URI is no longer readable.",
                )
            } else {
                classifyHeaderBytes(buf, readCount, totalLen, fileName.ifBlank { uri.lastPathSegment.orEmpty() })
            }
            return evaluateCompatibility(
                device = device,
                header = header,
                meta = null,
                metaError = null,
                fileSizeBytes = totalLen.coerceAtLeast(0L),
                fileName = fileName.ifBlank { uri.lastPathSegment.orEmpty() },
                requestedBackend = requestedBackend,
                requestedContextCap = requestedContextCap,
            )
        }

        val resolved = when {
            trimmed.startsWith("file://", ignoreCase = true) ->
                AppCacheManager.resolveLocalFile(trimmed) ?: File(trimmed.removePrefix("file://"))
            trimmed.startsWith("/") -> File(trimmed)
            else -> File(LLMEngineRuntime.getModelsDir(context), trimmed)
        }
        return scanFile(
            context = context,
            file = resolved,
            requestedBackend = requestedBackend,
            requestedContextCap = requestedContextCap,
            fileNameOverride = fileName.takeIf { it.isNotBlank() },
        )
    }

    private fun issuesToWritableArray(issues: List<DiagnosticIssue>): WritableArray =
        Arguments.createArray().apply {
            issues.forEach { issue ->
                pushMap(Arguments.createMap().apply {
                    putString("code", issue.code)
                    putString("message", issue.message)
                })
            }
        }

    fun toWritableMap(report: CompatibilityReport): WritableMap = Arguments.createMap().apply {
        putString("verdict", report.verdict)
        putString("format", report.format)
        putBoolean("isValidContainer", report.isValidContainer)
        putBoolean("metadataAvailable", report.metadataAvailable)
        putDouble("fileSizeBytes", report.fileSizeBytes.toDouble())
        putString("modelType", report.modelType)
        putInt("compiledMaxContextTokens", report.compiledMaxContextTokens)
        putBoolean("isDynamicContext", report.isDynamicContext)
        putBoolean("supportsVision", report.supportsVision)
        putBoolean("supportsAudio", report.supportsAudio)
        putBoolean("supportsThinking", report.supportsThinking)
        putBoolean("supportsFunctionCalling", report.supportsFunctionCalling)
        putBoolean("hasSpeculativeDecoding", report.hasSpeculativeDecoding)
        report.quantization?.let { putString("quantization", it) }
        report.npuBrand?.let { putString("npuBrand", it) }
        report.socName?.let { putString("socName", it) }
        putArray("reportedTextBackends", Arguments.createArray().apply { report.reportedTextBackends.forEach { pushString(it) } })
        putArray("reportedVisionBackends", Arguments.createArray().apply { report.reportedVisionBackends.forEach { pushString(it) } })
        putArray("reportedAudioBackends", Arguments.createArray().apply { report.reportedAudioBackends.forEach { pushString(it) } })
        putArray("effectiveTextBackends", Arguments.createArray().apply { report.effectiveTextBackends.forEach { pushString(it) } })
        putArray("effectiveVisionBackends", Arguments.createArray().apply { report.effectiveVisionBackends.forEach { pushString(it) } })
        putArray("effectiveAudioBackends", Arguments.createArray().apply { report.effectiveAudioBackends.forEach { pushString(it) } })
        putString("recommendedBackend", report.recommendedBackend)
        putInt("recommendedContextCap", report.recommendedContextCap)
        putDouble("estimatedRequiredRamBytes", report.estimatedRequiredRamBytes.toDouble())
        putDouble("availableRamBytes", report.availableRamBytes.toDouble())
        putArray("blockers", issuesToWritableArray(report.blockers))
        putArray("warnings", issuesToWritableArray(report.warnings))
        putArray("remediations", Arguments.createArray().apply { report.remediations.forEach { pushString(it) } })
    }
}
