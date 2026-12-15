package com.ashish.technologies.aotg.turbo_modules.rag

import java.util.Locale

internal object Tokenizer {

    private val TOKEN_REGEX = Regex("""[\p{L}\p{N}_]{2,}""")

    private val STOPWORDS = setOf(
        "the", "and", "for", "that", "this", "with", "from", "your", "you", "are",
        "was", "were", "have", "has", "had", "not", "but", "what", "when", "where",
        "which", "who", "how", "why", "can", "could", "should", "would", "will",
        "into", "onto", "upon", "about", "after", "before", "over", "under", "again",
        "further", "then", "once", "here", "there", "all", "any", "both", "each",
        "few", "more", "most", "other", "some", "such", "only", "own", "same", "than",
        "too", "very", "just", "also", "its", "their", "them", "they", "she", "him",
        "his", "her", "our", "out", "off", "does", "did", "doing", "been", "being",
    )

    fun tokenize(text: String, dropStopwords: Boolean = true): List<String> {
        if (text.isBlank()) return emptyList()
        val lower = text.lowercase(Locale.ROOT)
        val out = ArrayList<String>(lower.length / 6 + 4)
        for (match in TOKEN_REGEX.findAll(lower)) {
            val token = match.value
            if (!dropStopwords || token !in STOPWORDS) {
                out.add(token)
            }
        }
        return if (out.isEmpty() && dropStopwords) {
            tokenize(text, dropStopwords = false)
        } else {
            out
        }
    }

    fun charTrigrams(text: String): Set<String> {
        val cleaned = text.lowercase(Locale.ROOT)
            .replace(Regex("""\s+"""), " ")
            .trim()
        if (cleaned.isEmpty()) return emptySet()
        if (cleaned.length <= 3) return setOf(cleaned)
        val set = HashSet<String>(cleaned.length)
        for (i in 0..(cleaned.length - 3)) {
            set.add(cleaned.substring(i, i + 3))
        }
        return set
    }

    fun estimateTokenCount(text: String): Int {
        if (text.isEmpty()) return 0
        var nonAscii = 0
        val sampleLen = minOf(text.length, 2000)
        for (i in 0 until sampleLen) {
            if (text[i].code > 0x7F) nonAscii++
        }
        val charsPerToken = if (sampleLen > 0 && nonAscii.toDouble() / sampleLen > 0.30) 1.6 else 3.5
        return kotlin.math.ceil(text.length / charsPerToken).toInt().coerceAtLeast(1)
    }
}
