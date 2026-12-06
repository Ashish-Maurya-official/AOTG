package com.ashish.technologies.aotg.turbo_modules.liveaudio

/**
 * Deterministic normalization and matching for wake phrases ("Hey Assistant", "Hello Assistant")
 * plus trailing command extraction and spoken sleep commands.
 */
internal object WakePhraseMatcher {

    data class WakeMatchResult(
        val matched: Boolean,
        val matchedPhrase: String?,
        val trailingCommand: String
    )

    private val HEY_VARIANTS = listOf(
        "hey assistant",
        "hey assistent",
        "hey assistants",
        "hey asistant",
        "a assistant",
        "a assistent",
        "hey a assistant",
        "हे असिस्टेंट",
        "हेय असिस्टेंट",
        "हे असिस्टंट"
    )

    private val HELLO_VARIANTS = listOf(
        "hello assistant",
        "hello assistent",
        "hello assistants",
        "hello asistant",
        "helo assistant",
        "हेलो असिस्टेंट",
        "हेल्लो असिस्टेंट",
        "हेलो असिस्टंट"
    )

    private val OPTIONAL_FILLERS = setOf("ok", "okay", "um", "uh", "please")

    private val SLEEP_COMMANDS = setOf(
        "stop listening",
        "goodbye assistant",
        "good bye assistant",
        "bye assistant",
        "go to sleep",
        "assistant sleep",
        "stop assistant",
        "अलविदा असिस्टेंट",
        "सुनना बंद करो"
    )

    fun matches(
        transcript: String,
        wakeHeyAssistant: Boolean = true,
        wakeHelloAssistant: Boolean = true
    ): WakeMatchResult {
        val rawTrimmed = transcript.trim()
        if (rawTrimmed.isEmpty() || (!wakeHeyAssistant && !wakeHelloAssistant)) {
            return WakeMatchResult(false, null, "")
        }

        val candidates = ArrayList<Pair<String, String>>(HEY_VARIANTS.size + HELLO_VARIANTS.size)
        if (wakeHeyAssistant) {
            HEY_VARIANTS.forEach { candidates.add(it to "hey assistant") }
        }
        if (wakeHelloAssistant) {
            HELLO_VARIANTS.forEach { candidates.add(it to "hello assistant") }
        }

        // Tokenize original transcript with exact character spans so trailingCommand keeps natural casing/punctuation.
        val tokens = tokenizeWithSpans(rawTrimmed)
        if (tokens.isEmpty()) {
            return WakeMatchResult(false, null, "")
        }

        // Allow at most 1 optional conversational filler at start (e.g., "Okay, hey assistant...")
        val maxStartIdx = if (tokens.size >= 3 && tokens[0].normalized in OPTIONAL_FILLERS) 1 else 0

        for (startIdx in 0..maxStartIdx) {
            val remainingTokens = tokens.subList(startIdx, tokens.size)
            for ((variant, canonical) in candidates) {
                val variantWords = variant.split(' ')
                if (remainingTokens.size < variantWords.size) continue
                var allEqual = true
                for (i in variantWords.indices) {
                    if (remainingTokens[i].normalized != variantWords[i]) {
                        allEqual = false
                        break
                    }
                }
                if (allEqual) {
                    val lastMatchedToken = remainingTokens[variantWords.size - 1]
                    val rawTail = rawTrimmed.substring(lastMatchedToken.endExclusive)
                    val trailing = cleanTrailingCommand(rawTail)
                    return WakeMatchResult(
                        matched = true,
                        matchedPhrase = canonical,
                        trailingCommand = trailing
                    )
                }
            }
        }

        return WakeMatchResult(false, null, "")
    }

    fun isSleepCommand(transcript: String): Boolean {
        val normalized = normalizePlain(transcript)
        if (normalized.isEmpty()) return false
        return normalized in SLEEP_COMMANDS
    }

    private data class TokenSpan(
        val normalized: String,
        val endExclusive: Int
    )

    private fun tokenizeWithSpans(text: String): List<TokenSpan> {
        val tokens = ArrayList<TokenSpan>()
        var i = 0
        while (i < text.length) {
            while (i < text.length && isSeparatorOrPunct(text[i])) {
                i++
            }
            if (i >= text.length) break
            val start = i
            while (i < text.length && !isSeparatorOrPunct(text[i])) {
                i++
            }
            val rawWord = text.substring(start, i)
            val norm = normalizeWord(rawWord)
            if (norm.isNotEmpty()) {
                tokens.add(TokenSpan(norm, i))
            }
        }
        return tokens
    }

    private fun isSeparatorOrPunct(c: Char): Boolean {
        return c.isWhitespace() || c in charArrayOf(
            ',', '.', '!', '?', ';', ':', '"', '\'', '(', ')', '[', ']', '-', '–', '—', '।', '…'
        )
    }

    private fun normalizeWord(word: String): String {
        val sb = StringBuilder(word.length)
        for (ch in word) {
            if (Character.isLetterOrDigit(ch) || ch in '\u0900'..'\u097F') {
                sb.append(ch.lowercaseChar())
            }
        }
        return sb.toString()
    }

    private fun normalizePlain(text: String): String {
        return tokenizeWithSpans(text).joinToString(" ") { it.normalized }
    }

    private fun cleanTrailingCommand(rawTail: String): String {
        var idx = 0
        while (idx < rawTail.length && isSeparatorOrPunct(rawTail[idx])) {
            idx++
        }
        return rawTail.substring(idx).trim()
    }
}
