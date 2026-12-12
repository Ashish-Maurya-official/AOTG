package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import java.io.IOException
import java.io.OutputStream
import java.util.Locale
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Primary On-Device Speech-to-Text engine for Live Talk and Background Assistant Mode.
 *
 * On Android 13+ (API 33+), streams 16kHz mono PCM frames (including Silero VAD pre-roll)
 * directly into `SpeechRecognizer` via `RecognizerIntent.EXTRA_AUDIO_SOURCE` so hardware AEC
 * and continuous Silero VAD gating operate with zero microphone contention.
 */
internal class DeviceSttEngine(context: Context) {

    companion object {
        private const val TAG = "DeviceSttEngine"
        private const val RESULT_TIMEOUT_MS = 6000L
        private const val EXTRA_UNSTABLE_TEXT = "android.speech.extra.UNSTABLE_TEXT"

        internal fun combinePartialTranscript(stable: String?, unstable: String?): String {
            val s = stable?.trim().orEmpty()
            val u = unstable?.trim().orEmpty()
            return when {
                s.isEmpty() -> u
                u.isEmpty() -> s
                s.endsWith(u, ignoreCase = true) -> s
                u.length > s.length && u.startsWith(s, ignoreCase = true) -> "$s${u.substring(s.length)}"
                else -> "$s $u"
            }
        }
    }

    private class UtteranceSession(
        val turnEpoch: Int,
        val readFd: ParcelFileDescriptor?,
        val pipeOut: OutputStream?,
        val future: CompletableFuture<String>,
        val useDirectMicFallback: Boolean
    ) {
        @Volatile var latestPartialText: String = ""
        @Volatile var recognizer: SpeechRecognizer? = null
        @Volatile var closed: Boolean = false
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pipeExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "AOTG-DeviceSttPipe").apply { isDaemon = true }
    }

    @Volatile private var activeSession: UtteranceSession? = null
    @Volatile var preferredLanguage: String = "auto"
    @Volatile var onPartialResult: ((turnEpoch: Int, partialText: String) -> Unit)? = null

    fun hasLocalStreaming(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)

    fun isPipeStreamingSupported(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
        return SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext) ||
            findExternalRecognitionComponent() != null
    }

    fun isAnySttSupported(): Boolean {
        if (isPipeStreamingSupported()) return true
        val hasOnDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
        return hasOnDevice || findExternalRecognitionComponent() != null
    }

    private fun findExternalRecognitionComponent(): ComponentName? {
        val pm = appContext.packageManager
        val queryIntent = Intent(RecognitionService.SERVICE_INTERFACE)
        val services = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentServices(
                    queryIntent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentServices(queryIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
        }.getOrElse { emptyList() }
            .mapNotNull { it.serviceInfo }
            .filter { it.packageName != appContext.packageName }

        if (services.isEmpty()) return null

        val configuredRaw = runCatching {
            Settings.Secure.getString(appContext.contentResolver, "voice_recognition_service")
        }.getOrNull().orEmpty()
        val configuredComp = ComponentName.unflattenFromString(configuredRaw)
        if (configuredComp != null &&
            configuredComp.packageName != appContext.packageName &&
            services.any { it.packageName == configuredComp.packageName && it.name == configuredComp.className }
        ) {
            return configuredComp
        }

        val preferredPackages = listOf(
            "com.google.android.tts",
            "com.google.android.as",
            "com.google.android.googlequicksearchbox",
            "com.samsung.android.bixby.agent"
        )
        val preferred = preferredPackages.firstNotNullOfOrNull { pkg ->
            services.firstOrNull { it.packageName == pkg }
        } ?: services.first()

        return ComponentName(preferred.packageName, preferred.name)
    }

    fun beginUtterance(turnEpoch: Int, allowExternal: Boolean = false) {
        if (!hasLocalStreaming() && !(allowExternal && isPipeStreamingSupported())) return
        val existing = activeSession
        if (existing != null && existing.turnEpoch == turnEpoch && !existing.closed) {
            return
        }
        cancelCurrent()

        val future = CompletableFuture<String>()
        val session = try {
            val pipe = ParcelFileDescriptor.createPipe()
            UtteranceSession(
                turnEpoch = turnEpoch,
                readFd = pipe[0],
                pipeOut = ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]),
                future = future,
                useDirectMicFallback = false
            )
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to create STT audio pipe: ${t.message}", t)
            future.complete("")
            return
        }
        activeSession = session

        mainHandler.post {
            if (activeSession !== session || session.closed) {
                closeSessionResources(session)
                return@post
            }
            try {
                val externalComp = if (allowExternal) findExternalRecognitionComponent() else null
                val sr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
                ) {
                    runCatching { SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext) }
                        .getOrNull()
                        ?: externalComp?.let { SpeechRecognizer.createSpeechRecognizer(appContext, it) }
                } else {
                    externalComp?.let { SpeechRecognizer.createSpeechRecognizer(appContext, it) }
                }
                if (sr == null) {
                    Log.w(TAG, "No external or on-device SpeechRecognizer service available.")
                    if (!session.future.isDone) session.future.complete("")
                    return@post
                }
                sr.setRecognitionListener(createListener(session))

                val explicitLang: String? = when (preferredLanguage) {
                    "hi" -> "hi-IN"
                    "en" -> if (Locale.getDefault().language == "en") Locale.getDefault().toLanguageTag() else Locale.US.toLanguageTag()
                    else -> null
                }
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                    )
                    if (explicitLang != null) {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE, explicitLang)
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true)
                        putExtra(
                            RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH,
                            RecognizerIntent.LANGUAGE_SWITCH_BALANCED
                        )
                    }
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 1500L)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && session.readFd != null) {
                        putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, session.readFd)
                        putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                        putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                        putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000)
                    }
                }

                session.recognizer = sr
                sr.startListening(intent)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start Device STT: ${t.message}", t)
                if (!session.future.isDone) session.future.complete("")
            }
        }
    }

    private fun createListener(session: UtteranceSession): RecognitionListener {
        return object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit

            override fun onError(error: Int) {
                Log.w(TAG, "Device STT error code=$error (partial='${session.latestPartialText}')")
                if (!session.future.isDone) {
                    session.future.complete(session.latestPartialText.trim())
                }
            }

            override fun onResults(results: Bundle?) {
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = matches?.firstOrNull()?.trim().orEmpty()
                val resolved = if (text.isNotEmpty()) text else session.latestPartialText.trim()
                if (text.isNotEmpty() && !session.closed && text != session.latestPartialText) {
                    session.latestPartialText = text
                    onPartialResult?.invoke(session.turnEpoch, text)
                }
                if (!session.future.isDone) {
                    session.future.complete(resolved)
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (session.closed) return
                val stable = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                val unstable = partialResults
                    ?.getStringArrayList(EXTRA_UNSTABLE_TEXT)
                    ?.firstOrNull()
                val combined = combinePartialTranscript(stable, unstable)
                if (combined.isNotEmpty()) {
                    session.latestPartialText = combined
                    onPartialResult?.invoke(session.turnEpoch, combined)
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        }
    }

    fun feedPcmFrame(pcmBytes: ByteArray) {
        val session = activeSession ?: return
        if (session.closed || session.pipeOut == null) return
        val copy = pcmBytes.copyOf()
        pipeExecutor.execute {
            if (session.closed) return@execute
            try {
                session.pipeOut.write(copy)
            } catch (_: IOException) {
                // Pipe closed on end/cancel
            }
        }
    }

    fun finishUtteranceAndAwaitText(turnEpoch: Int): String {
        val session = activeSession ?: return ""
        if (session.turnEpoch != turnEpoch) return ""

        pipeExecutor.execute {
            try {
                session.pipeOut?.flush()
                session.pipeOut?.close()
            } catch (_: Throwable) {}
        }

        return try {
            session.future.get(RESULT_TIMEOUT_MS, TimeUnit.MILLISECONDS).trim()
        } catch (_: Throwable) {
            session.latestPartialText.trim()
        } finally {
            closeSession(session)
            if (activeSession === session) {
                activeSession = null
            }
        }
    }

    fun cancelCurrent() {
        val prev = activeSession
        activeSession = null
        if (prev != null) {
            prev.future.complete("")
            closeSession(prev)
        }
    }

    fun shutdown() {
        cancelCurrent()
        pipeExecutor.shutdownNow()
    }

    private fun closeSessionResources(session: UtteranceSession) {
        try { session.pipeOut?.close() } catch (_: Throwable) {}
        try { session.readFd?.close() } catch (_: Throwable) {}
    }

    private fun closeSession(session: UtteranceSession) {
        if (session.closed) return
        session.closed = true
        closeSessionResources(session)
        mainHandler.post {
            try {
                session.recognizer?.cancel()
            } catch (_: Throwable) {}
            try {
                session.recognizer?.destroy()
            } catch (_: Throwable) {}
            session.recognizer = null
        }
    }
}
