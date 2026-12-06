package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.util.Log
import androidx.annotation.Keep

/**
 * Process-lifetime JNI bridge owning the C++ Oboe + Silero VAD + TTS PCM pipeline
 * independently of React Native [LiveAudioModule] lifecycle.
 */
internal object LiveAudioNativeBridge {

    private const val TAG = "LiveAudioNativeBridge"

    @Volatile
    private var nativeLibLoaded = false

    init {
        try {
            System.loadLibrary("aotg_live_audio")
            nativeLibLoaded = true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to load aotg_live_audio JNI library: ${t.message}", t)
            nativeLibLoaded = false
        }
    }

    internal interface CallbackReceiver {
        fun onNativeEvaluateVad(frame576: FloatArray): Float
        fun onNativeAudioLevel(micRms: Float, speakerRms: Float, vadProb: Float)
        fun onNativeUtteranceReady(sampleCount: Int)
        fun onNativeAsrPcmFrame(pcmBytes: ByteArray)
        fun onNativeStateChanged(prevState: Int, nextState: Int)
        fun onNativeBargeIn(committedCharOffset: Int, newTurnEpoch: Int)
        fun onNativePlaybackComplete(turnEpoch: Int)
        fun onNativeVadSpeechState(speaking: Boolean)
        fun onNativeInputSessionOpened(sessionId: Int)
        fun onNativeError(message: String)
    }

    @Volatile
    var receiver: CallbackReceiver? = null

    fun isNativeLibraryLoaded(): Boolean = nativeLibLoaded

    // JNI callbacks invoked from C++ (vadThread_ or audio control thread)
    @Keep
    fun onNativeEvaluateVad(frame576: FloatArray): Float =
        receiver?.onNativeEvaluateVad(frame576) ?: -1.0f

    @Keep
    fun onNativeAudioLevel(micRms: Float, speakerRms: Float, vadProb: Float) {
        receiver?.onNativeAudioLevel(micRms, speakerRms, vadProb)
    }

    @Keep
    fun onNativeUtteranceReady(sampleCount: Int) {
        receiver?.onNativeUtteranceReady(sampleCount)
    }

    @Keep
    fun onNativeAsrPcmFrame(pcmBytes: ByteArray) {
        receiver?.onNativeAsrPcmFrame(pcmBytes)
    }

    @Keep
    fun onNativeStateChanged(prevState: Int, nextState: Int) {
        receiver?.onNativeStateChanged(prevState, nextState)
    }

    @Keep
    fun onNativeBargeIn(committedCharOffset: Int, newTurnEpoch: Int) {
        receiver?.onNativeBargeIn(committedCharOffset, newTurnEpoch)
    }

    @Keep
    fun onNativePlaybackComplete(turnEpoch: Int) {
        receiver?.onNativePlaybackComplete(turnEpoch)
    }

    @Keep
    fun onNativeVadSpeechState(speaking: Boolean) {
        receiver?.onNativeVadSpeechState(speaking)
    }

    @Keep
    fun onNativeInputSessionOpened(sessionId: Int) {
        receiver?.onNativeInputSessionOpened(sessionId)
    }

    @Keep
    fun onNativeError(message: String) {
        receiver?.onNativeError(message)
    }

    external fun nativeInitBridge()
    external fun nativeDestroyBridge()
    external fun nativeStartAudio(standbyOnly: Boolean, vadSensitivity: Float): Boolean
    external fun nativeSetStandbyOnly(standbyOnly: Boolean): Boolean
    external fun nativeStopAudio()
    external fun nativeSetMuted(muted: Boolean)
    external fun nativeSetState(state: Int)
    external fun nativeCommitTurn()
    external fun nativeInterruptPlayback(): Int
    external fun nativeGetTurnEpoch(): Int
    external fun nativeGetHwSampleRate(): Int
    external fun nativeNotifyRouteChanged()
    external fun nativeEnqueueWavClause(
        wavBytes: ByteArray,
        turnEpoch: Int,
        clauseId: Int,
        charStartOffset: Int,
        charEndOffset: Int
    ): Boolean

    external fun nativeEnqueuePcmChunk(
        pcmBytes: ByteArray,
        sampleRate: Int,
        channels: Int,
        turnEpoch: Int,
        clauseId: Int,
        charStartOffset: Int,
        charEndOffset: Int
    ): Boolean

    external fun nativeMarkTtsFinished(turnEpoch: Int)
    external fun nativeResetChunker()
    external fun nativePushChunkerToken(rawToken: String?, isFinalFlush: Boolean): Array<String>
}
