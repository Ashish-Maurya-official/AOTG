package com.ashish.technologies.aotg.turbo_modules.liveaudio

import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceSttPartialCombineTest {

    @Test
    fun `handles empty null and single-sided partial strings`() {
        assertEquals("", DeviceSttEngine.combinePartialTranscript(null, null))
        assertEquals("", DeviceSttEngine.combinePartialTranscript("   ", " "))
        assertEquals("hello world", DeviceSttEngine.combinePartialTranscript("  hello world ", null))
        assertEquals("talking now", DeviceSttEngine.combinePartialTranscript("", " talking now "))
    }

    @Test
    fun `appends unstable trailing hypothesis to stable recognized prefix`() {
        assertEquals(
            "What is the weather",
            DeviceSttEngine.combinePartialTranscript("What is the", "weather")
        )
    }

    @Test
    fun `deduplicates when unstable already equals suffix or extends full phrase`() {
        assertEquals(
            "Turn on the lights",
            DeviceSttEngine.combinePartialTranscript("Turn on the lights", "the lights")
        )
        assertEquals(
            "Turn on the bedroom lights",
            DeviceSttEngine.combinePartialTranscript("Turn on", "turn on the bedroom lights")
        )
    }
}
