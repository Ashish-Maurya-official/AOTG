package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.content.Context
import android.util.Log
import com.ashish.technologies.aotg.MemoryModule
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineMoonshineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * In-process offline speech recognition using the bundled `sherpa-onnx` AAR
 * (`OfflineRecognizer` supporting Moonshine, Whisper, and SenseVoice ONNX models)
 * fed directly from the active Oboe 16kHz PCM ring without Android cloud ASR IPC.
 *
 * When no offline ASR model directory is present under `filesDir/models/asr/`,
 * [isReady] returns false and [LiveTalkCoordinator] falls back seamlessly to
 * [DeviceSttEngine].
 */
internal class OfflineSttEngine(private val context: Context) {

    companion object {
        private const val TAG = "OfflineSttEngine"
        private const val SAMPLE_RATE = 16000
        private const val MAX_SAMPLES = SAMPLE_RATE * 30 // 30s hard cap
    }

    private val lock = Any()
    @Volatile private var recognizer: OfflineRecognizer? = null
    @Volatile private var loadedModelDir: String? = null
    @Volatile private var loadedFamily: String = ""
    @Volatile private var loadedLanguage: String = ""

    private val currentTurnEpoch = AtomicInteger(0)
    @Volatile private var capturing = false
    private val sampleChunks = ArrayList<FloatArray>()
    private var totalBufferedSamples = 0

    var preferredLanguage: String = "auto"

    fun getModelsRootDir(): File = File(context.filesDir, "models/asr")

    fun detectInstalledModelDir(): File? {
        val root = getModelsRootDir()
        if (!root.isDirectory) return null
        val dirs = root.listFiles()?.filter { it.isDirectory } ?: return null
        return dirs.firstOrNull { dir ->
            File(dir, "tokens.txt").isFile &&
                (hasWhisperFiles(dir) || hasMoonshineFiles(dir) || hasSenseVoiceFiles(dir))
        }
    }

    fun isReady(): Boolean = synchronized(lock) { recognizer != null }

    fun activeFamily(): String = loadedFamily

    fun initializeIfInstalled(explicitDir: String? = null): Boolean {
        val dir = explicitDir?.takeIf { it.isNotBlank() }?.let(::File) ?: detectInstalledModelDir()
            ?: return false
        if (!dir.isDirectory) return false

        synchronized(lock) {
            if (loadedModelDir == dir.absolutePath && loadedLanguage == preferredLanguage && recognizer != null) {
                return true
            }
            releaseLocked()
            val tokensFile = File(dir, "tokens.txt")
            if (!tokensFile.isFile) return false

            val config = buildRecognizerConfig(dir, tokensFile.absolutePath) ?: return false
            return try {
                recognizer = OfflineRecognizer(assetManager = null, config = config)
                loadedModelDir = dir.absolutePath
                loadedLanguage = preferredLanguage
                Log.i(TAG, "OfflineRecognizer initialized ($loadedFamily, lang=$loadedLanguage) at ${dir.name}")
                true
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to initialize OfflineRecognizer from ${dir.name}: ${t.message}")
                releaseLocked()
                false
            }
        }
    }

    fun beginUtterance(turnEpoch: Int) {
        currentTurnEpoch.set(turnEpoch)
        synchronized(sampleChunks) {
            sampleChunks.clear()
            totalBufferedSamples = 0
            capturing = true
        }
    }

    fun feedPcmFrame(pcmBytes: ByteArray) {
        if (!capturing || pcmBytes.size < 2) return
        val count = pcmBytes.size / 2
        val floats = FloatArray(count)
        for (i in 0 until count) {
            val lo = pcmBytes[i * 2].toInt() and 0xFF
            val hi = pcmBytes[i * 2 + 1].toInt()
            val sample = ((hi shl 8) or lo).toShort()
            floats[i] = sample / 32768.0f
        }
        synchronized(sampleChunks) {
            if (!capturing) return
            if (totalBufferedSamples + floats.size <= MAX_SAMPLES) {
                sampleChunks.add(floats)
                totalBufferedSamples += floats.size
            }
        }
    }

    fun cancelCurrent() {
        synchronized(sampleChunks) {
            capturing = false
            sampleChunks.clear()
            totalBufferedSamples = 0
        }
    }

    suspend fun finishUtteranceAndDecode(turnEpoch: Int): String {
        if (turnEpoch != currentTurnEpoch.get()) return ""
        val audio = synchronized(sampleChunks) {
            capturing = false
            if (totalBufferedSamples <= 0) return@synchronized null
            val merged = FloatArray(totalBufferedSamples)
            var offset = 0
            for (chunk in sampleChunks) {
                System.arraycopy(chunk, 0, merged, offset, chunk.size)
                offset += chunk.size
            }
            sampleChunks.clear()
            totalBufferedSamples = 0
            merged
        } ?: return ""

        return withContext(Dispatchers.Default) {
            if (turnEpoch != currentTurnEpoch.get()) return@withContext ""
            synchronized(lock) {
                val rec = recognizer ?: return@synchronized ""
                var stream: com.k2fsa.sherpa.onnx.OfflineStream? = null
                try {
                    stream = rec.createStream()
                    stream.acceptWaveform(audio, SAMPLE_RATE)
                    rec.decode(stream)
                    rec.getResult(stream).text.trim()
                } catch (t: Throwable) {
                    Log.w(TAG, "OfflineRecognizer decode error: ${t.message}")
                    ""
                } finally {
                    runCatching { stream?.release() }
                }
            }
        }
    }

    fun release() {
        cancelCurrent()
        synchronized(lock) {
            releaseLocked()
        }
    }

    private fun releaseLocked() {
        val prev = recognizer
        recognizer = null
        loadedModelDir = null
        loadedFamily = ""
        loadedLanguage = ""
        if (prev != null) {
            runCatching { prev.release() }
            MemoryModule.purgeAllocatorSafely()
        }
    }

    private fun hasMoonshineFiles(dir: File): Boolean =
        File(dir, "preprocess.onnx").isFile &&
            (File(dir, "encode.int8.onnx").isFile || File(dir, "encode.onnx").isFile) &&
            (File(dir, "uncached_decode.int8.onnx").isFile || File(dir, "uncached_decode.onnx").isFile) &&
            (File(dir, "cached_decode.int8.onnx").isFile || File(dir, "cached_decode.onnx").isFile)

    private fun hasWhisperFiles(dir: File): Boolean {
        val files = dir.listFiles()?.map { it.name.lowercase() }.orEmpty()
        return files.any { it.contains("encoder") && it.endsWith(".onnx") } &&
            files.any { it.contains("decoder") && it.endsWith(".onnx") }
    }

    private fun hasSenseVoiceFiles(dir: File): Boolean =
        File(dir, "model.int8.onnx").isFile || File(dir, "model.onnx").isFile

    private fun pickExisting(dir: File, vararg names: String): String =
        names.firstNotNullOfOrNull { n -> File(dir, n).takeIf { it.isFile }?.absolutePath }.orEmpty()

    private fun buildRecognizerConfig(dir: File, tokensPath: String): OfflineRecognizerConfig? {
        val modelConfig = OfflineModelConfig(
            tokens = tokensPath,
            numThreads = 2,
            provider = "cpu",
        )
        when {
            hasMoonshineFiles(dir) -> {
                loadedFamily = "moonshine"
                modelConfig.moonshine = OfflineMoonshineModelConfig(
                    preprocessor = File(dir, "preprocess.onnx").absolutePath,
                    encoder = pickExisting(dir, "encode.int8.onnx", "encode.onnx"),
                    uncachedDecoder = pickExisting(dir, "uncached_decode.int8.onnx", "uncached_decode.onnx"),
                    cachedDecoder = pickExisting(dir, "cached_decode.int8.onnx", "cached_decode.onnx"),
                )
            }
            hasWhisperFiles(dir) -> {
                loadedFamily = "whisper"
                val files = dir.listFiles()?.filter { it.isFile && it.name.endsWith(".onnx") }.orEmpty()
                val enc = files.firstOrNull { it.name.contains("encoder", ignoreCase = true) }?.absolutePath.orEmpty()
                val dec = files.firstOrNull { it.name.contains("decoder", ignoreCase = true) }?.absolutePath.orEmpty()
                val lang = when (preferredLanguage) {
                    "hi" -> "hi"
                    "en" -> "en"
                    else -> ""
                }
                modelConfig.whisper = OfflineWhisperModelConfig(
                    encoder = enc,
                    decoder = dec,
                    language = lang,
                    task = "transcribe",
                )
            }
            hasSenseVoiceFiles(dir) -> {
                loadedFamily = "sensevoice"
                modelConfig.senseVoice = OfflineSenseVoiceModelConfig(
                    model = pickExisting(dir, "model.int8.onnx", "model.onnx"),
                    language = if (preferredLanguage == "auto") "" else preferredLanguage,
                    useInverseTextNormalization = true,
                )
            }
            else -> return null
        }

        return OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
            modelConfig = modelConfig,
            decodingMethod = "greedy_search",
        )
    }
}
