package com.ashish.technologies.aotg.turbo_modules.llm

import android.util.Log
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ExperimentalApi
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.Modality
import com.google.ai.edge.litertlm.ModelInfo
import java.io.File

/**
 * Inspects `.litertlm` model metadata and rendered Jinja templates using LiteRT-LM 0.20.0 APIs
 * (`ModelInfo.from` & `Conversation.render*IntoString`) without breaking on older/mocked files.
 */
internal object ModelTemplateProbe {

    private const val TAG = "ModelTemplateProbe"
    private val EKV_REGEX = Regex("ekv(\\d+)", RegexOption.IGNORE_CASE)
    private val CTX_REGEX = Regex("(?:^|[^a-z0-9])ctx[_-]?(\\d+)(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)
    private val C_CAP_REGEX = Regex("[_-]c(\\d{3,6})(?:[_.-]|$)", RegexOption.IGNORE_CASE)
    private val SEQ_REGEX = Regex("(?:^|[^a-z0-9])seq(\\d+)(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)
    private val K_CAP_REGEX = Regex("(?:^|[^a-z0-9])(\\d{1,4})k(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)
    private val QUANT_REGEX = Regex("(?:^|[^a-z0-9])(int2|int4|int8|wi4b\\d+|wi8|q4|q8|fp16|fp32)(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)

    data class InspectedModelMetadata(
        val modelType: String,
        val maxContextTokens: Int,
        val isDynamicContext: Boolean,
        val supportsVision: Boolean,
        val supportsAudio: Boolean,
        val supportsThinking: Boolean,
        val supportsFunctionCalling: Boolean,
        val hasSpeculativeDecoding: Boolean,
        val defaultTemperature: Double,
        val defaultTopK: Int,
        val defaultTopP: Double,
        val supportedTextBackends: List<String>,
        val supportedVisionBackends: List<String>,
        val supportedAudioBackends: List<String> = emptyList(),
        val npuBrand: String?,
        val socName: String?,
        val filenameContextCap: Int = 0,
        val quantizationHint: String? = null,
    )

    internal fun parseContextCapFromFileName(fileName: String?): Int {
        if (fileName.isNullOrBlank()) return 0
        val explicit = listOf(EKV_REGEX, CTX_REGEX, C_CAP_REGEX, SEQ_REGEX)
            .firstNotNullOfOrNull { regex -> regex.find(fileName)?.groupValues?.get(1)?.toIntOrNull() }
        if (explicit != null && explicit >= 128) return explicit
        val kMatch = K_CAP_REGEX.find(fileName)?.groupValues?.get(1)?.toIntOrNull()
        if (kMatch != null && kMatch in 1..2048) return kMatch * 1024
        return 0
    }

    internal fun inferQuantizationFromFileName(fileName: String?): String? {
        if (fileName.isNullOrBlank()) return null
        val raw = QUANT_REGEX.find(fileName)?.groupValues?.get(1)?.lowercase() ?: return null
        return when {
            raw.startsWith("wi4") -> "int4"
            raw.startsWith("wi8") -> "int8"
            else -> raw
        }
    }

    fun inspectModel(modelPath: String): InspectedModelMetadata? = inspectModelDetailed(modelPath).first

    fun inspectModelDetailed(modelPath: String): Pair<InspectedModelMetadata?, String?> {
        if (modelPath.isBlank()) return Pair(null, "Empty model path")
        val fileName = File(modelPath).name
        val filenameContextCap = parseContextCapFromFileName(fileName)
        val quantHint = inferQuantizationFromFileName(fileName)
        return try {
            ModelInfo.from(modelPath).use { info ->
                val modalities = runCatching { info.inputModalities() }.getOrNull()
                val textBackends = runCatching {
                    info.supportedBackends(Modality.TEXT).map { it.name.uppercase() }
                }.getOrDefault(emptyList())
                val visionBackends = runCatching {
                    info.supportedBackends(Modality.VISION).map { it.name.uppercase() }
                }.getOrDefault(emptyList())
                val audioBackends = runCatching {
                    info.supportedBackends(Modality.AUDIO).map { it.name.uppercase() }
                }.getOrDefault(emptyList())

                val llmInfo = info as? ModelInfo.Llm
                val sampler = runCatching { llmInfo?.defaultSamplerParams() }.getOrNull()
                val defaultTemp = sampler?.temperature?.toDouble()
                    ?.takeIf { it.isFinite() && it >= 0.0 && it <= 2.0 }
                    ?: 0.7
                val defaultTopK = sampler?.topK?.takeIf { it in 1..500 } ?: 40
                val defaultTopP = sampler?.topP?.toDouble()
                    ?.takeIf { it.isFinite() && it > 0.0 && it <= 1.0 }
                    ?: 0.95

                Pair(
                    InspectedModelMetadata(
                        modelType = runCatching { info.modelType.name }.getOrDefault("LLM"),
                        maxContextTokens = runCatching { info.maxContextTokens() }.getOrDefault(0).coerceAtLeast(0),
                        isDynamicContext = runCatching { info.isDynamicContext() }.getOrDefault(false),
                        supportsVision = modalities?.vision == true,
                        supportsAudio = modalities?.audio == true,
                        supportsThinking = runCatching { llmInfo?.supportsThinking() == true }.getOrDefault(false),
                        supportsFunctionCalling = runCatching { llmInfo?.supportsFunctionCalling() == true }.getOrDefault(false),
                        hasSpeculativeDecoding = runCatching { llmInfo?.hasSpeculativeDecodingSupport() == true }.getOrDefault(false),
                        defaultTemperature = defaultTemp,
                        defaultTopK = defaultTopK,
                        defaultTopP = defaultTopP,
                        supportedTextBackends = textBackends,
                        supportedVisionBackends = visionBackends,
                        supportedAudioBackends = audioBackends,
                        npuBrand = runCatching { info.npuBrand(Modality.TEXT).name }.getOrNull(),
                        socName = runCatching { info.socName(Modality.TEXT) }.getOrNull(),
                        filenameContextCap = filenameContextCap,
                        quantizationHint = quantHint,
                    ),
                    null,
                )
            }
        } catch (t: Throwable) {
            val detail = t.message?.takeIf { it.isNotBlank() } ?: t.javaClass.simpleName
            Log.d(TAG, "ModelInfo inspection skipped for $modelPath: $detail")
            Pair(null, detail)
        }
    }

    fun detectDialectFromTemplateString(rendered: String?): ToolDialect.Syntax {
        if (rendered.isNullOrBlank()) return ToolDialect.Syntax.NATIVE_OPENAPI
        val lower = rendered.lowercase()
        return when {
            lower.contains("<start_function_call>") ||
                lower.contains("<start_function_declaration>") ||
                lower.contains("<start_of_turn>") -> ToolDialect.Syntax.GEMMA_CALL
            lower.contains("<tool_call>") ||
                lower.contains("<|im_start|>") -> ToolDialect.Syntax.HERMES_XML
            else -> ToolDialect.Syntax.NATIVE_OPENAPI
        }
    }

    @OptIn(ExperimentalApi::class)
    fun probeConversationDialect(conv: Conversation): ToolDialect.Syntax {
        return try {
            val preface = runCatching { conv.renderPrefaceIntoString() }.getOrNull().orEmpty()
            val sampleMsg = runCatching {
                conv.renderMessageIntoString(Message.user("ping"))
            }.getOrNull().orEmpty()
            detectDialectFromTemplateString("$preface\n$sampleMsg")
        } catch (_: Throwable) {
            ToolDialect.Syntax.NATIVE_OPENAPI
        }
    }
}
