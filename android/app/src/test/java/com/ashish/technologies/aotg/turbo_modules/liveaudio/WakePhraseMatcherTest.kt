package com.ashish.technologies.aotg.turbo_modules.liveaudio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WakePhraseMatcherTest {

    @Test
    fun matchesHeyAndHelloAssistantWithTrailingCommands() {
        val heyOnly = WakePhraseMatcher.matches("Hey Assistant!")
        assertTrue(heyOnly.matched)
        assertEquals("hey assistant", heyOnly.matchedPhrase)
        assertEquals("", heyOnly.trailingCommand)

        val heyWithCmd = WakePhraseMatcher.matches("Hey assistant, what's the capital of Japan?")
        assertTrue(heyWithCmd.matched)
        assertEquals("hey assistant", heyWithCmd.matchedPhrase)
        assertEquals("what's the capital of Japan?", heyWithCmd.trailingCommand)

        val helloFiller = WakePhraseMatcher.matches("Okay, hello assistant: tell me a story!")
        assertTrue(helloFiller.matched)
        assertEquals("hello assistant", helloFiller.matchedPhrase)
        assertEquals("tell me a story!", helloFiller.trailingCommand)
    }

    @Test
    fun matchesPhoneticAndDevanagariVariants() {
        val phonetic = WakePhraseMatcher.matches("hey assistent check weather")
        assertTrue(phonetic.matched)
        assertEquals("hey assistant", phonetic.matchedPhrase)
        assertEquals("check weather", phonetic.trailingCommand)

        val hindiHey = WakePhraseMatcher.matches("हे असिस्टेंट मौसम बताओ")
        assertTrue(hindiHey.matched)
        assertEquals("hey assistant", hindiHey.matchedPhrase)
        assertEquals("मौसम बताओ", hindiHey.trailingCommand)

        val hindiHello = WakePhraseMatcher.matches("हेलो असिस्टेंट।")
        assertTrue(hindiHello.matched)
        assertEquals("hello assistant", hindiHello.matchedPhrase)
        assertEquals("", hindiHello.trailingCommand)
    }

    @Test
    fun respectsFlagsAndRejectsNonWakeUtterances() {
        val disabledHey = WakePhraseMatcher.matches(
            "Hey Assistant",
            wakeHeyAssistant = false,
            wakeHelloAssistant = true
        )
        assertFalse(disabledHey.matched)
        assertNull(disabledHey.matchedPhrase)

        val midSentence = WakePhraseMatcher.matches("I talked to an assistant earlier")
        assertFalse(midSentence.matched)

        assertTrue(WakePhraseMatcher.isSleepCommand("Goodbye, assistant!"))
        assertTrue(WakePhraseMatcher.isSleepCommand("Stop listening"))
        assertFalse(WakePhraseMatcher.isSleepCommand("How do I stop background tasks?"))
    }
}
