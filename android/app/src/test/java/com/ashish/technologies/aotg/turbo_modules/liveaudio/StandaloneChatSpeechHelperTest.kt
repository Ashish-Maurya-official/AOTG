package com.ashish.technologies.aotg.turbo_modules.liveaudio

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StandaloneChatSpeechHelperTest {

    @Test
    fun stripsThinkingCodeLinksAndCitationsFromSpeech() {
        val raw = """
            <think>Internal scratchpad reasoning</think>
            Here is **bold** guidance [Source 1] with [Docs](https://example.com/guide).
            ```kotlin
            println("ignored")
            ```
            See https://example.com for more.
        """.trimIndent()

        val clean = StandaloneChatSpeechHelper.sanitizeTextForSpeech(raw)
        assertTrue(!clean.contains("scratchpad"))
        assertTrue(!clean.contains("[Source 1]"))
        assertTrue(!clean.contains("println"))
        assertTrue(clean.contains("Here is bold guidance with Docs."))
        assertTrue(clean.contains("code block."))
        assertTrue(clean.contains("See link for more."))
    }

    @Test
    fun splitsClausesAtSentenceBoundariesAndLongLines() {
        val input = "First sentence. Second Hindi वाक्य। " + "word ".repeat(60)
        val clauses = StandaloneChatSpeechHelper.splitTextIntoSpeechClauses(input)
        assertTrue(clauses.size >= 3)
        assertEquals("First sentence.", clauses[0])
        assertEquals("Second Hindi वाक्य।", clauses[1])
        assertTrue(clauses.all { it.length <= 240 })
    }

    @Test
    fun parsesStandardWavAndSkipsExtendedChunks() {
        val pcm = byteArrayOf(1, 2, 3, 4, 5, 6)
        val header = ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray())
        header.putInt(36 + pcm.size)
        header.put("WAVE".toByteArray())
        header.put("fmt ".toByteArray())
        header.putInt(16)
        header.putShort(1)
        header.putShort(1)
        header.putInt(22050)
        header.putInt(22050 * 2)
        header.putShort(2)
        header.putShort(16)
        header.put("data".toByteArray())
        header.putInt(pcm.size)
        header.put(pcm)

        val parsed = StandaloneChatSpeechHelper.extractPcmFromWav(header.array())
        assertNotNull(parsed)
        assertEquals(22050, parsed!!.sampleRate)
        assertEquals(1, parsed.channels)
        assertArrayEquals(pcm, parsed.pcmBytes)

        assertNull(StandaloneChatSpeechHelper.extractPcmFromWav(byteArrayOf(0, 1, 2)))
    }
}
