package com.ashish.technologies.aotg.turbo_modules.llm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import kotlin.io.path.createTempDirectory

class ExternalModelScannerTest {

    private fun baseDevice(
        is64Bit: Boolean = true,
        isEmulator: Boolean = false,
        socVendor: String = "qualcomm",
        socModel: String = "SM8650",
        openClAvailable: Boolean = true,
        hasAnyNpuRuntime: Boolean = false,
        npuRuntimeVendors: List<String> = emptyList(),
        totalRamBytes: Long = 8L * 1024 * 1024 * 1024,
        availableRamBytes: Long = 4L * 1024 * 1024 * 1024,
        isLowRamDevice: Boolean = false,
        thermalIsSevere: Boolean = false,
    ) = DeviceCapabilityScanner.DeviceSnapshot(
        platform = "android",
        runtimeVersion = "0.20.0",
        sdkInt = 35,
        is64Bit = is64Bit,
        supportedAbis = if (is64Bit) listOf("arm64-v8a") else listOf("armeabi-v7a"),
        cpuCores = 8,
        cpuFeatures = listOf("asimd", "fp16", "dotprod"),
        isEmulator = isEmulator,
        socModel = socModel,
        hardware = "qcom",
        board = "pineapple",
        socVendor = socVendor,
        glEsVersion = "3.2",
        vulkanSupported = true,
        vulkanHardwareVersion = 0x00403000,
        vulkanHardwareLevel = 1,
        openClAvailable = openClAvailable,
        openClLibraries = if (openClAvailable) listOf("libOpenCL.so") else emptyList(),
        hasAnyNpuRuntime = hasAnyNpuRuntime,
        npuDispatchLibraries = if (hasAnyNpuRuntime) listOf("libLiteRtDispatch_Qualcomm.so") else emptyList(),
        npuRuntimeVendors = npuRuntimeVendors,
        totalRamBytes = totalRamBytes,
        availableRamBytes = availableRamBytes,
        memoryClassMb = 256,
        largeMemoryClassMb = 512,
        isLowRamDevice = isLowRamDevice,
        freeDiskBytes = 20L * 1024 * 1024 * 1024,
        thermalStatus = if (thermalIsSevere) 3 else 0,
        thermalLabel = if (thermalIsSevere) "Hot" else "Cool",
        thermalHeadroom = 0.5f,
        thermalIsSevere = thermalIsSevere,
        scannedAtMs = 1L,
    )

    @Test
    fun classifyHeaderBytes_detectsContainerAndFailureFormats() {
        val litert = "LITERTLM\u0000\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1)
        assertTrue(ExternalModelScanner.classifyHeaderBytes(litert, litert.size, 250_000_000L, "model.litertlm").isValidContainer)
        assertEquals(
            "FILE_EMPTY_OR_TRUNCATED",
            ExternalModelScanner.classifyHeaderBytes(litert, litert.size, 4096L, "model.litertlm").errorCode,
        )

        val lfs = "version https://git-lfs.github.com/spec/v1\noid sha256:abc".toByteArray()
        assertEquals(
            "FILE_LFS_POINTER",
            ExternalModelScanner.classifyHeaderBytes(lfs, lfs.size, lfs.size.toLong(), "model.litertlm").errorCode,
        )

        val html = "<!DOCTYPE html><html><body>Access denied</body></html>".toByteArray()
        assertEquals(
            "FILE_HTML_OR_GATE_PAGE",
            ExternalModelScanner.classifyHeaderBytes(html, html.size, html.size.toLong(), "model.litertlm").errorCode,
        )

        val jsonErr = "{\"error\":\"Unauthorized\"}".toByteArray()
        assertEquals(
            "FILE_HTML_OR_GATE_PAGE",
            ExternalModelScanner.classifyHeaderBytes(jsonErr, jsonErr.size, jsonErr.size.toLong(), "model.litertlm").errorCode,
        )

        val zip = byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00)
        assertEquals(
            "FORMAT_TASK_UNSUPPORTED",
            ExternalModelScanner.classifyHeaderBytes(zip, zip.size, 200_000_000L, "gemma.task").errorCode,
        )

        val gguf = "GGUF\u0003\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1)
        assertEquals(
            "FORMAT_GGUF_UNSUPPORTED",
            ExternalModelScanner.classifyHeaderBytes(gguf, gguf.size, 200_000_000L, "qwen.gguf").errorCode,
        )

        val tfl3 = byteArrayOf(0x00, 0x00, 0x00, 0x00, 'T'.code.toByte(), 'F'.code.toByte(), 'L'.code.toByte(), '3'.code.toByte())
        assertEquals(
            "FORMAT_TFLITE_UNSUPPORTED",
            ExternalModelScanner.classifyHeaderBytes(tfl3, tfl3.size, 200_000_000L, "model.tflite").errorCode,
        )

        assertEquals(
            "FILE_EMPTY_OR_TRUNCATED",
            ExternalModelScanner.classifyHeaderBytes(ByteArray(0), 0, 0L, "empty.litertlm").errorCode,
        )
    }

    @Test
    fun templateProbe_parsesContextCapsAndQuantization() {
        assertEquals(1280, ModelTemplateProbe.parseContextCapFromFileName("qwen3_0.6b_nothink_q4_block32_ekv1280.litertlm"))
        assertEquals(4096, ModelTemplateProbe.parseContextCapFromFileName("LFM3-VL-2B_int4_ctx4096.litertlm"))
        assertEquals(2048, ModelTemplateProbe.parseContextCapFromFileName("lfm3-audio-2b_int4_b128_c2048_h30.litertlm"))
        assertEquals(256, ModelTemplateProbe.parseContextCapFromFileName("EmbeddingGemma-300M_seq256_Google_Tensor_G4.litertlm"))
        assertEquals(4096, ModelTemplateProbe.parseContextCapFromFileName("bonsai-1.7b-int2pc-4k-fp32.litertlm"))
        assertEquals(0, ModelTemplateProbe.parseContextCapFromFileName("gemma-4-E2B-it-gpu.litertlm"))

        assertEquals("int4", ModelTemplateProbe.inferQuantizationFromFileName("Qwen3-1.7B_dynamic_wi4b32_afp32.litertlm"))
        assertEquals("int8", ModelTemplateProbe.inferQuantizationFromFileName("MiniCPM5-1B_dynamic_wi8_afp32.litertlm"))
        assertEquals("q4", ModelTemplateProbe.inferQuantizationFromFileName("OLMo-2-1B-Instruct_q4_block32_ekv4096.litertlm"))
        assertEquals("fp16", ModelTemplateProbe.inferQuantizationFromFileName("granite-4.0-h-350m_fp16.litertlm"))
        assertNull(ModelTemplateProbe.inferQuantizationFromFileName("SmolLM2_360M_instruct.litertlm"))
    }

    @Test
    fun deviceScannerHelpers_identifySocFeaturesVendorsAndEmulator() {
        assertEquals(
            listOf("asimd", "fp16", "asimdhp", "asimddp"),
            DeviceCapabilityScanner.parseCpuFeaturesLine("Features\t: fp asimd evtstrm fp16 asimdhp asimddp"),
        )
        assertEquals("google_tensor", DeviceCapabilityScanner.detectSocVendor("Tensor G4", "zuma_pro", "comet", "Google"))
        assertEquals("qualcomm", DeviceCapabilityScanner.detectSocVendor("SM8650", "qcom", "pineapple", "QUALCOMM"))
        assertEquals("mediatek", DeviceCapabilityScanner.detectSocVendor("MT6989", "mt6989", "k6989", "MediaTek"))
        assertEquals(
            listOf("qualcomm", "google_tensor"),
            DeviceCapabilityScanner.detectNpuVendors(listOf("libQnnHtp.so", "libLiteRtDispatch_GoogleTensor.so")),
        )
        assertTrue(DeviceCapabilityScanner.isLikelyEmulator("ranchu", "google/sdk_gphone64_arm64", "sdk_gphone64"))
        assertFalse(DeviceCapabilityScanner.isLikelyEmulator("qcom", "samsung/dm3q/dm3q", "SM-S918B"))
    }

    @Test
    fun evaluateCompatibility_enforcesNpuRuntimeSocThermalAndContextRules() {
        val validHeader = ExternalModelScanner.HeaderClassification(format = "litertlm", isValidContainer = true)

        // 1. NPU-only model without bundled dispatch libs -> UNSUPPORTED
        val npuOnlyMeta = ModelTemplateProbe.InspectedModelMetadata(
            modelType = "LLM",
            maxContextTokens = 4096,
            isDynamicContext = false,
            supportsVision = false,
            supportsAudio = false,
            supportsThinking = false,
            supportsFunctionCalling = false,
            hasSpeculativeDecoding = false,
            defaultTemperature = 0.7,
            defaultTopK = 40,
            defaultTopP = 0.95,
            supportedTextBackends = listOf("NPU"),
            supportedVisionBackends = emptyList(),
            npuBrand = "GOOGLE_TENSOR",
            socName = "G3",
        )
        val noRuntimeReport = ExternalModelScanner.evaluateCompatibility(
            device = baseDevice(hasAnyNpuRuntime = false),
            header = validHeader,
            meta = npuOnlyMeta,
            metaError = null,
            fileSizeBytes = 834_000_000L,
            fileName = "Gemma3-1B-IT_G3.litertlm",
        )
        assertEquals("UNSUPPORTED", noRuntimeReport.verdict)
        assertTrue(noRuntimeReport.blockers.any { it.code == "NPU_RUNTIME_MISSING" })

        // 2. Tensor G3 model on Qualcomm even when NPU runtime is present -> NPU_SOC_MISMATCH
        val socMismatch = ExternalModelScanner.evaluateCompatibility(
            device = baseDevice(hasAnyNpuRuntime = true, npuRuntimeVendors = listOf("qualcomm"), socVendor = "qualcomm", socModel = "SM8650"),
            header = validHeader,
            meta = npuOnlyMeta,
            metaError = null,
            fileSizeBytes = 834_000_000L,
            fileName = "Gemma3-1B-IT_G3.litertlm",
        )
        assertEquals("UNSUPPORTED", socMismatch.verdict)
        assertTrue(socMismatch.blockers.any { it.code == "NPU_SOC_MISMATCH" })

        // 3. GPU-only model under severe thermal must NOT force CPU
        val gpuOnlyMeta = npuOnlyMeta.copy(supportedTextBackends = listOf("GPU"), npuBrand = null, socName = null)
        val thermalGpu = ExternalModelScanner.evaluateCompatibility(
            device = baseDevice(thermalIsSevere = true),
            header = validHeader,
            meta = gpuOnlyMeta,
            metaError = null,
            fileSizeBytes = 500_000_000L,
            fileName = "model-gpu.litertlm",
        )
        assertEquals(listOf("GPU"), thermalGpu.initPlan.backendChain)
        assertEquals(2048, thermalGpu.recommendedContextCap)

        // 4. Context candidates drop cleanly below 4096 and respect compiled cap
        val smallCtxMeta = npuOnlyMeta.copy(
            maxContextTokens = 2048,
            supportedTextBackends = listOf("GPU", "CPU"),
            npuBrand = null,
            socName = null,
        )
        val smallCtxReport = ExternalModelScanner.evaluateCompatibility(
            device = baseDevice(openClAvailable = false),
            header = validHeader,
            meta = smallCtxMeta,
            metaError = null,
            fileSizeBytes = 400_000_000L,
            fileName = "model_ekv2048.litertlm",
            requestedContextCap = 8192,
        )
        assertEquals(2048, smallCtxReport.recommendedContextCap)
        assertEquals(listOf(2048, 1024), smallCtxReport.initPlan.contextCandidates)
        assertFalse(smallCtxReport.initPlan.allowGpuVisionOnCpuFallback)

        // 5. 32-bit ABI is blocked
        val abi32 = ExternalModelScanner.evaluateCompatibility(
            device = baseDevice(is64Bit = false),
            header = validHeader,
            meta = smallCtxMeta,
            metaError = null,
            fileSizeBytes = 400_000_000L,
            fileName = "model.litertlm",
        )
        assertEquals("UNSUPPORTED", abi32.verdict)
        assertTrue(abi32.blockers.any { it.code == "ABI_32BIT_UNSUPPORTED" })
    }

    @Test
    fun variantCacheKey_and_modelImporterHeaderGuard_behaveSafely() {
        val k1 = AppCacheManager.computeModelCacheVariantKey("/m/a.litertlm", 100L, 10L, "0.20.0", "GPU")
        val k2 = AppCacheManager.computeModelCacheVariantKey("/m/a.litertlm", 100L, 10L, "0.20.0", "CPU")
        val k3 = AppCacheManager.computeModelCacheVariantKey("/m/a.litertlm", 101L, 10L, "0.20.0", "GPU")
        val k4 = AppCacheManager.computeModelCacheVariantKey("/m/a.litertlm", 100L, 10L, "0.21.0", "GPU")
        assertTrue(k1 != k2 && k1 != k3 && k1 != k4)

        val dir = createTempDirectory("aotg_import_guard").toFile()
        try {
            val html = "<html>login</html>".toByteArray()
            var rejected = false
            try {
                ModelImporter.copy(ByteArrayInputStream(html), html.size.toLong(), dir, "bad.litertlm") { false }
            } catch (e: IllegalStateException) {
                rejected = e.message?.contains("HTML", ignoreCase = true) == true
            }
            assertTrue(rejected)
        } finally {
            dir.deleteRecursively()
        }
    }
}
