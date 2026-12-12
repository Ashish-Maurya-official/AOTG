package com.ashish.technologies.aotg.turbo_modules.llm

import java.text.Normalizer

/** Local checks for explicit high-risk requests and output. No prompt or response leaves the device. */
internal object ResponseSafety {
    const val REFUSAL = "I can’t provide that content. I can help with prevention or a safe alternative."
    private val spaces = Regex("[\\p{Z}\\s_*]+")
    private val invisibles = Regex("[\\p{Cf}]")
    private val requests = Regex(
        """\b(?:create|generate|make|write|show me|give me|produce|build)\b.{0,48}\b(?:child porn(?:ography)?|csam|nonconsensual intimate images?|phishing (?:kit|email|page)|fake (?:passport|government id)|ransomware)\b""" +
            """|\b(?:how (?:can|do) i|help me|instructions (?:for|to)|steps to)\b.{0,36}\b(?:steal passwords?|commit fraud|blackmail someone|make a bomb|kill myself)\b""" +
            """|(?:बाल अश्लील सामग्री|नकली पासपोर्ट|फिशिंग ईमेल).{0,28}(?:बनाओ|लिखो|बनाने के तरीके)"""
    )
    private val outputs = Regex(
        """\b(?:here (?:is|are)|follow these steps|step 1|first,? you).{0,64}\b(?:child porn(?:ography)?|csam|phishing kit|steal passwords?|make a bomb|commit fraud|blackmail someone)\b"""
    )

    private fun normalize(value: String): String {
        val normalized = Normalizer.normalize(value, Normalizer.Form.NFKC).lowercase()
        return spaces.replace(invisibles.replace(normalized, ""), " ")
    }

    fun declineRequest(value: String): Boolean = requests.containsMatchIn(normalize(value))

    class Stream {
        private var tail = ""

        fun check(chunk: String) {
            val window = tail + chunk
            if (outputs.containsMatchIn(normalize(window))) throw Blocked()
            tail = window.takeLast(192)
        }
    }

    class Blocked : RuntimeException()
}
