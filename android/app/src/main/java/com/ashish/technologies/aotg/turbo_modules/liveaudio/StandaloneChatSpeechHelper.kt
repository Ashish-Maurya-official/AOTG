package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicReference

/**
 * Stateless text normalization, clause splitting, and lightweight AudioTrack sink
 * for reading individual chat messages aloud without starting full-duplex Live Talk.
 */
internal object StandaloneChatSpeechHelper {

    private const val TAG = "StandaloneChatSpeech"
    private const val MAX_CLAUSE_CHARS = 220

    private val THINK_BLOCK_REGEX = Regex("""<think>[\s\S]*?(?:</think>|$)""", RegexOption.IGNORE_CASE)
    private val FENCED_CODE_REGEX = Regex("""```[\s\S]*?```""")
    private val SOURCE_TAG_REGEX = Regex("""\[(?:Source\s*)?\d+\]""", RegexOption.IGNORE_CASE)
    private val MD_LINK_REGEX = Regex("""\[([^\]]+)\]\((https?://[^)\s]+)\)""")
    private val BARE_URL_REGEX = Regex("""https?://\S+""")
    private val INLINE_MD_REGEX = Regex("""[*_~`#>]+""")
    private val MULTI_SPACE_REGEX = Regex("""[ \t]{2,}""")

    internal fun sanitizeTextForSpeech(raw: String): String {
        if (raw.isBlank()) return ""
        var text = THINK_BLOCK_REGEX.replace(raw, " ")
        text = FENCED_CODE_REGEX.replace(text, " code block. ")
        text = MD_LINK_REGEX.replace(text) { m -> m.groupValues[1] }
        text = SOURCE_TAG_REGEX.replace(text, "")
        text = BARE_URL_REGEX.replace(text, "link")
        text = INLINE_MD_REGEX.replace(text, " ")
        text = text.replace("\r\n", "\n")
        return MULTI_SPACE_REGEX.replace(text, " ").trim()
    }

    internal fun splitTextIntoSpeechClauses(cleanText: String): List<String> {
        if (cleanText.isBlank()) return emptyList()
        val clauses = ArrayList<String>()
        val paragraphs = cleanText.split('\n')
        for (paragraph in paragraphs) {
            val trimmedPara = paragraph.trim()
            if (trimmedPara.isEmpty()) continue
            var start = 0
            for (i in trimmedPara.indices) {
                val ch = trimmedPara[i]
                val isDelimiter = ch == '.' || ch == '?' || ch == '!' || ch == '।'
                val nextIsBoundary = i == trimmedPara.lastIndex || trimmedPara[i + 1].isWhitespace()
                val sliceLen = (i - start) + 1
                if ((isDelimiter && nextIsBoundary) || (sliceLen >= MAX_CLAUSE_CHARS && ch.isWhitespace())) {
                    val piece = trimmedPara.substring(start, i + 1).trim()
                    if (piece.isNotEmpty()) {
                        clauses.add(piece)
                    }
                    start = i + 1
                }
            }
            if (start < trimmedPara.length) {
                val tail = trimmedPara.substring(start).trim()
                if (tail.isNotEmpty()) {
                    clauses.add(tail)
                }
            }
        }
        return clauses
    }

    internal data class ParsedWavAudio(
        val sampleRate: Int,
        val channels: Int,
        val pcmBytes: ByteArray
    )

    internal fun extractPcmFromWav(wavBytes: ByteArray): ParsedWavAudio? {
        if (wavBytes.size < 44) return null
        if (wavBytes[0] != 'R'.code.toByte() ||
            wavBytes[1] != 'I'.code.toByte() ||
            wavBytes[2] != 'F'.code.toByte() ||
            wavBytes[3] != 'F'.code.toByte()
        ) {
            return null
        }
        val channels = ByteBuffer.wrap(wavBytes, 22, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt().coerceIn(1, 2)
        val sampleRate = ByteBuffer.wrap(wavBytes, 24, 4).order(ByteOrder.LITTLE_ENDIAN).int.coerceIn(8000, 96000)

        var offset = 12
        while (offset + 8 <= wavBytes.size) {
            val c0 = wavBytes[offset].toInt().toChar()
            val c1 = wavBytes[offset + 1].toInt().toChar()
            val c2 = wavBytes[offset + 2].toInt().toChar()
            val c3 = wavBytes[offset + 3].toInt().toChar()
            val chunkSize = ByteBuffer.wrap(wavBytes, offset + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
            val payloadStart = offset + 8
            if (c0 == 'd' && c1 == 'a' && c2 == 't' && c3 == 'a') {
                val safeLen = if (chunkSize > 0) minOf(chunkSize, wavBytes.size - payloadStart) else (wavBytes.size - payloadStart)
                if (safeLen <= 0) return null
                return ParsedWavAudio(
                    sampleRate = sampleRate,
                    channels = channels,
                    pcmBytes = wavBytes.copyOfRange(payloadStart, payloadStart + safeLen)
                )
            }
            if (chunkSize < 0) break
            offset = payloadStart + chunkSize + (chunkSize and 1)
        }
        return null
    }
}

internal class StandaloneAudioTrackSink {

    private companion object {
        private const val TAG = "StandaloneAudioSink"
    }

    private val trackLock = Any()
    private val trackRef = AtomicReference<AudioTrack?>(null)
    private var currentSampleRate = 0
    private var currentChannels = 0

    fun writePcm(
        pcmBytes: ByteArray,
        sampleRate: Int,
        channels: Int,
        isCancelled: () -> Boolean
    ): Boolean {
        if (isCancelled()) return false
        if (pcmBytes.isEmpty()) return true
        val track = ensureTrack(sampleRate, channels) ?: return false
        var offset = 0
        while (offset < pcmBytes.size) {
            if (isCancelled()) return false
            val written = try {
                track.write(pcmBytes, offset, pcmBytes.size - offset, AudioTrack.WRITE_BLOCKING)
            } catch (t: Throwable) {
                Log.w(TAG, "AudioTrack write error: ${t.message}")
                return false
            }
            if (written < 0) return false
            if (written == 0) Thread.sleep(10) else offset += written
        }
        return true
    }

    fun writeWav(wavBytes: ByteArray, isCancelled: () -> Boolean): Boolean {
        val parsed = StandaloneChatSpeechHelper.extractPcmFromWav(wavBytes) ?: return false
        return writePcm(parsed.pcmBytes, parsed.sampleRate, parsed.channels, isCancelled)
    }

    fun drainAndStop() {
        synchronized(trackLock) {
            val track = trackRef.getAndSet(null)
            currentSampleRate = 0
            currentChannels = 0
            if (track != null) {
                runCatching {
                    track.stop()
                }
                runCatching { track.release() }
            }
        }
    }

    fun stopImmediate() {
        synchronized(trackLock) {
            val track = trackRef.getAndSet(null)
            currentSampleRate = 0
            currentChannels = 0
            if (track != null) {
                runCatching { track.pause() }
                runCatching { track.flush() }
                runCatching { track.stop() }
                runCatching { track.release() }
            }
        }
    }

    private fun ensureTrack(sampleRate: Int, channels: Int): AudioTrack? {
        val safeSr = sampleRate.coerceIn(8000, 96000)
        val safeCh = channels.coerceIn(1, 2)
        synchronized(trackLock) {
            val existing = trackRef.get()
            if (existing != null && currentSampleRate == safeSr && currentChannels == safeCh) {
                return existing
            }
            if (existing != null) {
                runCatching { existing.stop() }
                runCatching { existing.release() }
                trackRef.set(null)
            }
            val chMask = if (safeCh == 2) AudioFormat.CHANNEL_OUT_STEREO else AudioFormat.CHANNEL_OUT_MONO
            val minBuf = AudioTrack.getMinBufferSize(safeSr, chMask, AudioFormat.ENCODING_PCM_16BIT)
            if (minBuf <= 0) return null
            val targetBuf = maxOf(minBuf * 2, safeSr * safeCh * 2 / 4)
            return try {
                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(safeSr)
                            .setChannelMask(chMask)
                            .build()
                    )
                    .setBufferSizeInBytes(targetBuf)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
                track.play()
                currentSampleRate = safeSr
                currentChannels = safeCh
                trackRef.set(track)
                track
            } catch (t: Throwable) {
                Log.w(TAG, "Could not create AudioTrack: ${t.message}")
                null
            }
        }
    }
}
