package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Handles Composer Voice Dictation cleanly without colliding with Live Talk:
 * prefers bundled offline ONNX ASR ([OfflineSttEngine]) with raw 16kHz AudioRecord
 * when installed, and otherwise uses Android [SpeechRecognizer] in direct mic mode.
 */
internal class DictationController(
    private val context: Context,
    private val offlineSttEngine: OfflineSttEngine,
    private val scope: CoroutineScope
) {
    interface Sink {
        fun onDictationStateChanged(state: String, error: String?)
        fun onDictationResult(text: String, isFinal: Boolean)
        fun onDictationFinished()
    }

    companion object {
        private const val TAG = "DictationController"
        private const val SAMPLE_RATE = 16000
        private const val EXTRA_UNSTABLE_TEXT = "android.speech.extra.UNSTABLE_TEXT"
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessionSeq = AtomicInteger(0)
    private val activeBackend = AtomicReference<String>("")

    @Volatile private var sink: Sink? = null
    @Volatile private var offlineJob: Job? = null
    @Volatile private var offlineEpoch: Int = 0
    @Volatile private var systemRecognizer: SpeechRecognizer? = null
    @Volatile private var latestPartial: String = ""

    fun setSink(s: Sink?) {
        sink = s
    }

    fun isActive(): Boolean = activeBackend.get().isNotEmpty()

    fun start(language: String, allowExternal: Boolean): Pair<Boolean, String?> {
        if (ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return false to "Microphone permission is required for dictation."
        }
        cancel()

        val seq = sessionSeq.incrementAndGet()
        latestPartial = ""
        val normalizedLang = when (language.trim().lowercase()) {
            "hi", "hi-in", "hindi" -> "hi"
            "en", "en-us", "en-gb", "en-in", "english" -> "en"
            else -> "auto"
        }

        if (offlineSttEngine.detectInstalledModelDir() != null) {
            offlineSttEngine.preferredLanguage = normalizedLang
            if (offlineSttEngine.initializeIfInstalled()) {
                return startOfflineCapture(seq)
            }
        }

        val hasOnDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
        if (!hasOnDevice && !allowExternal) {
            return false to "On-device speech recognition is unavailable on this device."
        }
        if (!hasOnDevice && !SpeechRecognizer.isRecognitionAvailable(appContext)) {
            return false to "No speech recognition provider is installed on this device."
        }

        return startSystemRecognizer(seq, normalizedLang, hasOnDevice)
    }

    fun stop() {
        val backend = activeBackend.get()
        if (backend.isEmpty()) return

        if (backend == "offline") {
            val epoch = offlineEpoch
            val job = offlineJob
            offlineJob = null
            job?.cancel()
            activeBackend.set("")
            sink?.onDictationStateChanged("processing", null)
            scope.launch {
                val decoded = runCatching {
                    offlineSttEngine.finishUtteranceAndDecode(epoch)
                }.getOrDefault("")
                if (decoded.isNotEmpty()) {
                    sink?.onDictationResult(decoded, true)
                }
                sink?.onDictationStateChanged("idle", null)
                sink?.onDictationFinished()
            }
            return
        }

        mainHandler.post {
            runCatching { systemRecognizer?.stopListening() }
        }
    }

    fun cancel() {
        val hadActive = activeBackend.getAndSet("").isNotEmpty()
        sessionSeq.incrementAndGet()
        offlineJob?.cancel()
        offlineJob = null
        offlineSttEngine.cancelCurrent()
        mainHandler.post {
            runCatching { systemRecognizer?.cancel() }
            runCatching { systemRecognizer?.destroy() }
            systemRecognizer = null
        }
        if (hadActive) {
            sink?.onDictationStateChanged("idle", null)
            sink?.onDictationFinished()
        }
    }

    private fun startOfflineCapture(seq: Int): Pair<Boolean, String?> {
        if (ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return false to "Microphone permission denied."
        }
        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) {
            return false to "AudioRecord could not initialize 16kHz mono capture."
        }
        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf * 2, SAMPLE_RATE)
            )
        } catch (t: Throwable) {
            return false to (t.message ?: "Failed to open microphone.")
        }
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { recorder.release() }
            return false to "Microphone hardware did not initialize cleanly."
        }

        offlineEpoch = seq
        activeBackend.set("offline")
        offlineSttEngine.beginUtterance(seq)
        sink?.onDictationStateChanged("listening", null)

        offlineJob = scope.launch(Dispatchers.IO) {
            val buf = ByteArray(1024)
            try {
                recorder.startRecording()
                while (isActive && sessionSeq.get() == seq && activeBackend.get() == "offline") {
                    val read = recorder.read(buf, 0, buf.size)
                    if (read > 0) {
                        offlineSttEngine.feedPcmFrame(buf.copyOf(read))
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Offline dictation capture warning: ${t.message}")
            } finally {
                runCatching { recorder.stop() }
                runCatching { recorder.release() }
            }
        }
        return true to null
    }

    private fun startSystemRecognizer(
        seq: Int,
        normalizedLang: String,
        useOnDevice: Boolean
    ): Pair<Boolean, String?> {
        activeBackend.set("system")
        sink?.onDictationStateChanged("listening", null)

        mainHandler.post {
            if (sessionSeq.get() != seq || activeBackend.get() != "system") return@post
            try {
                val sr = if (useOnDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
                } else {
                    SpeechRecognizer.createSpeechRecognizer(appContext)
                }
                sr.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) = Unit
                    override fun onBeginningOfSpeech() = Unit
                    override fun onRmsChanged(rmsdB: Float) = Unit
                    override fun onBufferReceived(buffer: ByteArray?) = Unit
                    override fun onEndOfSpeech() {
                        if (sessionSeq.get() == seq) {
                            sink?.onDictationStateChanged("processing", null)
                        }
                    }

                    override fun onError(error: Int) {
                        if (sessionSeq.get() != seq) return
                        activeBackend.set("")
                        destroyRecognizer()
                        val partial = latestPartial.trim()
                        if (partial.isNotEmpty()) {
                            sink?.onDictationResult(partial, true)
                        }
                        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                            sink?.onDictationStateChanged("idle", null)
                        } else {
                            sink?.onDictationStateChanged("error", "Speech recognition error ($error)")
                        }
                        sink?.onDictationFinished()
                    }

                    override fun onResults(results: Bundle?) {
                        if (sessionSeq.get() != seq) return
                        activeBackend.set("")
                        destroyRecognizer()
                        val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()?.trim().orEmpty()
                        val resolved = if (text.isNotEmpty()) text else latestPartial.trim()
                        if (resolved.isNotEmpty()) {
                            sink?.onDictationResult(resolved, true)
                        }
                        sink?.onDictationStateChanged("idle", null)
                        sink?.onDictationFinished()
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        if (sessionSeq.get() != seq) return
                        val stable = partialResults
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                        val unstable = partialResults
                            ?.getStringArrayList(EXTRA_UNSTABLE_TEXT)
                            ?.firstOrNull()
                        val combined = DeviceSttEngine.combinePartialTranscript(stable, unstable)
                        if (combined.isNotEmpty()) {
                            latestPartial = combined
                            sink?.onDictationResult(combined, false)
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) = Unit
                })

                val explicitLang: String? = when (normalizedLang) {
                    "hi" -> "hi-IN"
                    "en" -> if (Locale.getDefault().language == "en") Locale.getDefault().toLanguageTag() else Locale.US.toLanguageTag()
                    else -> null
                }
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    if (explicitLang != null) {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE, explicitLang)
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true)
                    }
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                }
                systemRecognizer = sr
                sr.startListening(intent)
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to start SpeechRecognizer: ${t.message}")
                activeBackend.set("")
                destroyRecognizer()
                sink?.onDictationStateChanged("error", t.message ?: "Dictation failed.")
                sink?.onDictationFinished()
            }
        }
        return true to null
    }

    private fun destroyRecognizer() {
        mainHandler.post {
            runCatching { systemRecognizer?.destroy() }
            systemRecognizer = null
        }
    }
}
