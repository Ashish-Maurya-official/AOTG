package com.ashish.technologies.aotg.turbo_modules.rag

import org.jsoup.Jsoup

/**
 * Pure text normalization & format cleaning primitives for PDF, HTML/XML, and RTF documents.
 */
internal object PdfIngestor {

    private val HYPHEN_BREAK_REGEX = Regex("""([\p{L}])-\r?\n([\p{L}])""")
    private val MULTI_NEWLINE_REGEX = Regex("""\n{3,}""")
    private val MULTI_SPACE_REGEX = Regex("""[ \t]{2,}""")
    private val RTF_GROUP_DEST_REGEX = Regex("""\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|footnote)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}""", RegexOption.IGNORE_CASE)
    private val RTF_HEX_REGEX = Regex("""\\'([0-9a-fA-F]{2})""")
    private val RTF_UNICODE_REGEX = Regex("""\\u(-?\d+)\??""")
    private val RTF_CONTROL_REGEX = Regex("""\\[a-zA-Z]+-?\d* ?|\\[{}\\]""")

    fun dehyphenateLines(text: String): String {
        if (text.isEmpty()) return ""
        return HYPHEN_BREAK_REGEX.replace(text) { m ->
            "${m.groupValues[1]}${m.groupValues[2]}"
        }
    }

    /**
     * Removes repeated page headers/footers that appear on >= 3 distinct pages (and <= 90 chars wide).
     */
    fun stripRepeatedPageHeadersAndFooters(pages: List<String>): List<String> {
        if (pages.size < 3) return pages
        val edgeLineCounts = HashMap<String, Int>()
        for (page in pages) {
            val lines = page.lines().map { it.trim() }.filter { it.isNotEmpty() }
            if (lines.isEmpty()) continue
            val candidates = linkedSetOf<String>()
            lines.take(2).forEach { if (it.length <= 90 && !Regex("""^\d+$""").matches(it)) candidates.add(it) }
            lines.takeLast(2).forEach { if (it.length <= 90 && !Regex("""^\d+$""").matches(it)) candidates.add(it) }
            for (c in candidates) {
                edgeLineCounts[c] = (edgeLineCounts[c] ?: 0) + 1
            }
        }
        val threshold = maxOf(3, (pages.size * 0.5).toInt())
        val boilerplate = edgeLineCounts.filterValues { it >= threshold }.keys
        if (boilerplate.isEmpty()) return pages

        return pages.map { page ->
            val lines = page.lines()
            val filtered = lines.filterIndexed { idx, raw ->
                val trimmed = raw.trim()
                val nearEdge = idx <= 2 || idx >= lines.size - 3
                val isSolePageNum = nearEdge && Regex("""^(?:page\s+)?\d+(?:\s+of\s+\d+)?$""", RegexOption.IGNORE_CASE).matches(trimmed)
                !(nearEdge && (trimmed in boilerplate || isSolePageNum))
            }
            filtered.joinToString("\n").trim()
        }
    }

    fun normalizeExtractedPageText(raw: String): String {
        if (raw.isBlank()) return ""
        val dehyphenated = dehyphenateLines(raw.replace("\r\n", "\n").replace('\r', '\n'))
        val lines = dehyphenated.lines().map { MULTI_SPACE_REGEX.replace(it.trimEnd(), " ") }
        return MULTI_NEWLINE_REGEX.replace(lines.joinToString("\n"), "\n\n").trim()
    }

    fun needsOcrFallback(pageText: String, minCharsPerPage: Int = 35): Boolean {
        val meaningful = pageText.trim().count { it.isLetterOrDigit() }
        return meaningful < minCharsPerPage
    }

    fun extractReadableHtml(rawHtml: String): String {
        if (rawHtml.isBlank()) return ""
        val doc = Jsoup.parse(rawHtml)
        doc.select("script, style, noscript, svg, template, iframe, nav, footer, header[role=banner]").remove()
        val main = doc.selectFirst("article, main, [role=main]") ?: doc.body() ?: doc
        main.select("h1,h2,h3,h4,h5,h6,p,li,tr,blockquote,pre,br").forEach { el ->
            when (el.tagName().lowercase()) {
                "h1", "h2", "h3", "h4", "h5", "h6" -> el.prependText("\n## ").appendText("\n")
                "li" -> el.prependText("\n• ").appendText("\n")
                "tr" -> el.appendText("\n")
                "br" -> el.appendText("\n")
                else -> el.appendText("\n")
            }
        }
        val title = doc.title().trim()
        val bodyText = main.wholeText()
            .lines()
            .map { MULTI_SPACE_REGEX.replace(it.trim(), " ") }
            .joinToString("\n")
        val cleaned = MULTI_NEWLINE_REGEX.replace(bodyText, "\n\n").trim()
        return if (title.isNotEmpty() && !cleaned.startsWith(title)) {
            "# $title\n\n$cleaned"
        } else {
            cleaned
        }
    }

    fun stripXmlTags(rawXml: String): String {
        if (rawXml.isBlank()) return ""
        val doc = Jsoup.parse(rawXml, "", org.jsoup.parser.Parser.xmlParser())
        val text = doc.text().trim()
        return MULTI_SPACE_REGEX.replace(text, " ")
    }

    fun extractRtfPlainText(rawRtf: String): String {
        if (rawRtf.isBlank()) return ""
        var work = RTF_GROUP_DEST_REGEX.replace(rawRtf, " ")
        work = work.replace("\\par", "\n")
            .replace("\\line", "\n")
            .replace("\\tab", "\t")
        work = RTF_UNICODE_REGEX.replace(work) { m ->
            val code = m.groupValues[1].toIntOrNull() ?: 0
            val unsigned = if (code < 0) code + 65536 else code
            if (unsigned in 32..65535) unsigned.toChar().toString() else ""
        }
        work = RTF_HEX_REGEX.replace(work) { m ->
            val byteVal = m.groupValues[1].toIntOrNull(16) ?: 32
            if (byteVal in 32..126) byteVal.toChar().toString() else ""
        }
        work = RTF_CONTROL_REGEX.replace(work, "")
        work = work.replace("{", "").replace("}", "")
        val lines = work.lines().map { MULTI_SPACE_REGEX.replace(it.trim(), " ") }
        return MULTI_NEWLINE_REGEX.replace(lines.joinToString("\n"), "\n\n").trim()
    }
}
