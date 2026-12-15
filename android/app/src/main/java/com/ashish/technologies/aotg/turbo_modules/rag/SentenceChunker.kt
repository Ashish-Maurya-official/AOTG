package com.ashish.technologies.aotg.turbo_modules.rag

internal object SentenceChunker {

    data class RawChunk(
        val index: Int,
        val pageLabel: String?,
        val text: String,
        val tokenCount: Int,
    )

    private val PAGE_HEADER_REGEX = Regex("""^\[Page\s+(\d+)\]\s*$""", RegexOption.IGNORE_CASE)
    private val HEADING_REGEX = Regex("""^#{1,6}\s+.+$""")

    /**
     * Splits text into sentence-boundary-preserving chunks (~220 tokens target, 2-sentence overlap)
     * while tracking `[Page N]` headers and keeping fenced code blocks or markdown tables intact.
     */
    fun chunk(
        text: String,
        targetTokens: Int = 220,
        overlapSentences: Int = 2,
        maxChunkTokens: Int = 340,
    ): List<RawChunk> {
        val normalized = text.replace("\r\n", "\n").replace('\r', '\n').trim()
        if (normalized.isEmpty()) return emptyList()

        val safeTarget = targetTokens.coerceIn(60, 800)
        val safeMax = maxChunkTokens.coerceAtLeast(safeTarget + 40)
        val segments = splitPreservingBlocksAndPages(normalized)
        if (segments.isEmpty()) return emptyList()

        val out = mutableListOf<RawChunk>()
        val curSegments = mutableListOf<Segment>()
        var curTokens = 0
        var curPage: String? = null
        var curHeading: String? = null

        fun flushChunk() {
            if (curSegments.isEmpty()) return
            val body = curSegments.joinToString("\n") { it.text }.trim()
            if (body.isNotEmpty()) {
                val headingPrefix = if (curHeading != null && !body.startsWith(curHeading!!)) {
                    "${curHeading}\n"
                } else {
                    ""
                }
                val finalText = (headingPrefix + body).trim()
                val pageLabel = curSegments.firstNotNullOfOrNull { it.pageLabel } ?: curPage
                out.add(
                    RawChunk(
                        index = out.size,
                        pageLabel = pageLabel,
                        text = finalText,
                        tokenCount = Tokenizer.estimateTokenCount(finalText),
                    )
                )
            }
            if (overlapSentences > 0) {
                val kept = curSegments
                    .filter { !it.isAtomicBlock && !it.isOverlap }
                    .takeLast(overlapSentences)
                    .map { it.copy(pageLabel = null, isOverlap = true) }
                curSegments.clear()
                curSegments.addAll(kept)
                curTokens = curSegments.sumOf { it.tokens }
            } else {
                curSegments.clear()
                curTokens = 0
            }
        }

        for (seg in segments) {
            if (seg.pageLabel != null && seg.pageLabel != curPage && curSegments.isNotEmpty()) {
                flushChunk()
            }
            if (seg.pageLabel != null) {
                curPage = seg.pageLabel
            }
            if (seg.isHeading) {
                if (curSegments.isNotEmpty() && curTokens >= safeTarget / 2) {
                    flushChunk()
                }
                curHeading = seg.text
            }
            if (curTokens + seg.tokens > safeTarget && curSegments.isNotEmpty()) {
                if (curTokens >= safeTarget / 2 || curTokens + seg.tokens > safeMax) {
                    flushChunk()
                }
            }
            if (seg.tokens > safeMax) {
                if (curSegments.isNotEmpty()) flushChunk()
                for (slice in splitOversizedText(seg.text, safeTarget)) {
                    out.add(
                        RawChunk(
                            index = out.size,
                            pageLabel = seg.pageLabel ?: curPage,
                            text = slice,
                            tokenCount = Tokenizer.estimateTokenCount(slice),
                        )
                    )
                }
                continue
            }
            curSegments.add(seg)
            curTokens += seg.tokens
        }
        if (curSegments.isNotEmpty()) {
            val remainderOnlyOverlap =
                out.isNotEmpty() && curSegments.all { it.isOverlap }
            if (!remainderOnlyOverlap) {
                flushChunk()
            }
        }
        return out
    }

    private data class Segment(
        val text: String,
        val tokens: Int,
        val pageLabel: String?,
        val isHeading: Boolean = false,
        val isAtomicBlock: Boolean = false,
        val isOverlap: Boolean = false,
    )

    private fun splitPreservingBlocksAndPages(input: String): List<Segment> {
        val lines = input.split('\n')
        val result = mutableListOf<Segment>()
        val paraBuf = StringBuilder()
        var currentPage: String? = null
        var inCodeFence = false
        val blockBuf = StringBuilder()

        fun flushParagraph() {
            val p = paraBuf.toString().trim()
            paraBuf.setLength(0)
            if (p.isEmpty()) return
            for (sentence in splitSentences(p)) {
                result.add(
                    Segment(
                        text = sentence,
                        tokens = Tokenizer.estimateTokenCount(sentence),
                        pageLabel = currentPage,
                    )
                )
            }
        }

        var idx = 0
        while (idx < lines.size) {
            val line = lines[idx]
            val trimmed = line.trim()

            if (trimmed.startsWith("```")) {
                if (!inCodeFence) {
                    flushParagraph()
                    inCodeFence = true
                    blockBuf.setLength(0)
                    blockBuf.append(line)
                } else {
                    blockBuf.append('\n').append(line)
                    val block = blockBuf.toString().trim()
                    blockBuf.setLength(0)
                    inCodeFence = false
                    if (block.isNotEmpty()) {
                        result.add(
                            Segment(
                                text = block,
                                tokens = Tokenizer.estimateTokenCount(block),
                                pageLabel = currentPage,
                                isAtomicBlock = true,
                            )
                        )
                    }
                }
                idx++
                continue
            }

            if (inCodeFence) {
                blockBuf.append('\n').append(line)
                idx++
                continue
            }

            val pageMatch = PAGE_HEADER_REGEX.matchEntire(trimmed)
            if (pageMatch != null) {
                flushParagraph()
                currentPage = "Page ${pageMatch.groupValues[1]}"
                idx++
                continue
            }

            // Detect markdown table block
            if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
                flushParagraph()
                val tableBuf = StringBuilder()
                while (idx < lines.size && lines[idx].trim().startsWith("|")) {
                    if (tableBuf.isNotEmpty()) tableBuf.append('\n')
                    tableBuf.append(lines[idx])
                    idx++
                }
                val tableText = tableBuf.toString().trim()
                if (tableText.isNotEmpty()) {
                    result.add(
                        Segment(
                            text = tableText,
                            tokens = Tokenizer.estimateTokenCount(tableText),
                            pageLabel = currentPage,
                            isAtomicBlock = true,
                        )
                    )
                }
                continue
            }

            if (HEADING_REGEX.matches(trimmed)) {
                flushParagraph()
                result.add(
                    Segment(
                        text = trimmed,
                        tokens = Tokenizer.estimateTokenCount(trimmed),
                        pageLabel = currentPage,
                        isHeading = true,
                    )
                )
                idx++
                continue
            }

            if (trimmed.isEmpty()) {
                flushParagraph()
            } else {
                if (paraBuf.isNotEmpty()) paraBuf.append(' ')
                paraBuf.append(trimmed)
            }
            idx++
        }

        if (inCodeFence && blockBuf.isNotEmpty()) {
            val block = blockBuf.toString().trim()
            result.add(
                Segment(
                    text = block,
                    tokens = Tokenizer.estimateTokenCount(block),
                    pageLabel = currentPage,
                    isAtomicBlock = true,
                )
            )
        }
        flushParagraph()
        return result
    }

    private fun splitSentences(paragraph: String): List<String> {
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        var i = 0
        while (i < paragraph.length) {
            val ch = paragraph[i]
            cur.append(ch)
            val isTerminator = ch == '.' || ch == '!' || ch == '?' || ch == '।' || ch == '。'
            if (isTerminator) {
                val next = paragraph.getOrNull(i + 1)
                val prev = paragraph.getOrNull(i - 1)
                // Avoid splitting abbreviations like "e.g." / numbers "3.14"
                val looksLikeDecimal = ch == '.' && prev?.isDigit() == true && next?.isDigit() == true
                if (!looksLikeDecimal && (next == null || next.isWhitespace())) {
                    val sent = cur.toString().trim()
                    if (sent.isNotEmpty()) out.add(sent)
                    cur.setLength(0)
                }
            }
            i++
        }
        val rem = cur.toString().trim()
        if (rem.isNotEmpty()) out.add(rem)
        return out
    }

    private fun splitOversizedText(text: String, targetTokens: Int): List<String> {
        val maxChars = (targetTokens * 3.5).toInt().coerceAtLeast(180)
        val out = mutableListOf<String>()
        var start = 0
        while (start < text.length) {
            var end = minOf(text.length, start + maxChars)
            if (end < text.length) {
                val spaceBreak = text.lastIndexOf(' ', end)
                val lineBreak = text.lastIndexOf('\n', end)
                val bestBreak = maxOf(spaceBreak, lineBreak)
                if (bestBreak > start + maxChars / 2) {
                    end = bestBreak
                }
            }
            val slice = text.substring(start, end).trim()
            if (slice.isNotEmpty()) out.add(slice)
            start = end.coerceAtLeast(start + 1)
        }
        return out
    }
}
