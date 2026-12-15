package com.ashish.technologies.aotg.turbo_modules.rag

import android.util.Log
import com.ashish.technologies.aotg.MemoryModule
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.EmbeddingEngine
import com.google.ai.edge.litertlm.EmbeddingEngineConfig
import com.google.ai.edge.litertlm.EmbeddingOptions
import com.google.ai.edge.litertlm.InputData
import java.io.File

/**
 * Hardware-safe LiteRT-LM 0.20.0 [EmbeddingEngine] wrapper producing compact 128-dim
 * L2-normalized Matryoshka vectors on CPU, degrading cleanly to null when no
 * embedding model is configured or installed.
 */
internal object LiteRtEmbeddingEngine {

    private const val TAG = "LiteRtEmbeddingEngine"
    const val DEFAULT_OUTPUT_DIM = 128

    private val lock = Any()
    @Volatile private var engine: EmbeddingEngine? = null
    @Volatile private var activeModelPath: String? = null
    @Volatile private var activeModelId: String = ""

    fun configure(modelPath: String?): Boolean {
        val clean = modelPath?.removePrefix("file://")?.trim().orEmpty()
        synchronized(lock) {
            if (clean.isEmpty()) {
                unloadLocked()
                return false
            }
            if (clean == activeModelPath && engine?.isInitialized() == true) {
                return true
            }
            unloadLocked()
            val file = File(clean)
            if (!file.exists() || !file.isFile || !file.canRead() || file.length() <= 0L) {
                return false
            }
            return try {
                val cfg = EmbeddingEngineConfig(
                    modelPath = file.absolutePath,
                    backend = Backend.CPU(),
                )
                val next = EmbeddingEngine(cfg)
                next.initialize()
                engine = next
                activeModelPath = file.absolutePath
                activeModelId = file.nameWithoutExtension
                Log.i(TAG, "EmbeddingEngine ready: ${file.name}")
                true
            } catch (t: Throwable) {
                Log.w(TAG, "EmbeddingEngine init failed (${file.name}): ${t.message}")
                unloadLocked()
                false
            }
        }
    }

    fun isReady(): Boolean = synchronized(lock) { engine?.isInitialized() == true }

    fun currentModelId(): String = activeModelId

    fun embedText(text: String, outputDim: Int = DEFAULT_OUTPUT_DIM): FloatArray? {
        if (text.isBlank()) return null
        synchronized(lock) {
            val eng = engine ?: return null
            if (!eng.isInitialized()) return null
            return try {
                val opts = EmbeddingOptions(
                    normalize = true,
                    insertSpecialTokens = true,
                    outputSize = outputDim,
                )
                val raw = eng.computeEmbedding(listOf(InputData.Text(text)), opts).embedding
                VectorMath.truncateAndNormalize(raw, outputDim)
            } catch (t: Throwable) {
                Log.w(TAG, "computeEmbedding failed: ${t.message}")
                null
            }
        }
    }

    fun embedTextsBatch(texts: List<String>, outputDim: Int = DEFAULT_OUTPUT_DIM): List<FloatArray?> {
        if (texts.isEmpty()) return emptyList()
        synchronized(lock) {
            val eng = engine ?: return List(texts.size) { null }
            if (!eng.isInitialized()) return List(texts.size) { null }
            return try {
                val opts = EmbeddingOptions(
                    normalize = true,
                    insertSpecialTokens = true,
                    outputSize = outputDim,
                )
                val inputs = texts.map { listOf(InputData.Text(it)) }
                val responses = eng.computeEmbeddingBatch(inputs, opts)
                responses.map { VectorMath.truncateAndNormalize(it.embedding, outputDim) }
            } catch (t: Throwable) {
                Log.w(TAG, "computeEmbeddingBatch failed: ${t.message}")
                texts.map { embedText(it, outputDim) }
            }
        }
    }

    fun unload() {
        synchronized(lock) {
            unloadLocked()
        }
    }

    private fun unloadLocked() {
        val prev = engine
        engine = null
        activeModelPath = null
        activeModelId = ""
        if (prev != null) {
            runCatching { prev.close() }
            MemoryModule.purgeAllocatorSafely()
        }
    }
}
