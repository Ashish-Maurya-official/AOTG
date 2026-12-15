package com.ashish.technologies.aotg.turbo_modules.rag

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class HybridRagPrimitivesTest {

    @Test
    fun tokenizer_handlesNonAsciiDensityWithoutCollapsing() {
        val ascii = "This is a clean English sentence about machine learning."
        val hindi = "यह एक हिंदी वाक्य है जिसमें मशीन लर्निंग के बारे में बताया गया है।"
        val asciiTokens = Tokenizer.estimateTokenCount(ascii)
        val hindiTokens = Tokenizer.estimateTokenCount(hindi)
        assertTrue("ASCII tokens should be ~length/3.5", asciiTokens in 10..25)
        assertTrue("Non-ASCII tokens should use denser ~1.6 chars/token", hindiTokens >= 30)
    }

    @Test
    fun sentenceChunker_preservesPagesCodeBlocksAndOverlap() {
        val text = buildString {
            appendLine("[Page 1]")
            appendLine("# Architecture")
            appendLine("First sentence explains the core pipeline. Second sentence adds detail. Third sentence covers memory.")
            appendLine("```kotlin")
            appendLine("fun keepIntact(x: Int): Int = x * 2")
            appendLine("```")
            appendLine("[Page 2]")
            appendLine("Fourth sentence begins page two with new context. Fifth sentence completes the section.")
        }
        val chunks = SentenceChunker.chunk(text, targetTokens = 70, overlapSentences = 1, maxChunkTokens = 140)
        assertTrue("Should produce multiple chunks", chunks.size >= 2)
        assertEquals("Page 1", chunks.first().pageLabel)
        assertTrue(chunks.any { it.text.contains("fun keepIntact") && it.text.contains("```") })
        assertTrue(chunks.any { it.pageLabel == "Page 2" })
    }

    @Test
    fun bm25PlusAndTrigrams_rankRelevantChunksFirst() {
        val chunks = listOf(
            IndexedChunk("c1", "d1", "notes.pdf", "1", 0, "The quick brown fox jumps over the lazy dog.", 12),
            IndexedChunk("c2", "d1", "notes.pdf", "2", 1, "LiteRT-LM uses OpenCL delegates on Pixel Tensor GPUs for fast decoding.", 15),
            IndexedChunk("c3", "d2", "manual.txt", "1", 2, "PostgreSQL vacuum tuning reduces bloat and improves index scans.", 12),
        )
        val bm25 = Bm25PlusScorer.scoreCorpus("Pixel Tensor GPU LiteRT", chunks)
        val topId = bm25.entries.maxByOrNull { it.value }?.key
        assertEquals("c2", topId)

        val trigram = Bm25PlusScorer.scoreTrigramJaccard("PostgreSql vacuum", chunks)
        assertEquals("c3", trigram.entries.maxByOrNull { it.value }?.key)
    }

    @Test
    fun rrf_fusesMultipleRankedSignalsAccurately() {
        val fused = Rrf.fuse(
            listOf(
                Rrf.RankedSignal(weight = 1.0, scoresById = mapOf("a" to 9.0, "b" to 4.0, "zero" to 0.0)),
                Rrf.RankedSignal(weight = 1.2, scoresById = mapOf("b" to 0.95, "a" to 0.40)),
            ),
            k = 60.0,
        )
        assertFalse("Zero scores should be excluded", fused.containsKey("zero"))
        assertTrue("Consensus items combine both weights", (fused["b"] ?: 0.0) > (fused["a"] ?: 0.0))
    }

    @Test
    fun vectorMath_normalizesTruncatesAndRoundTripsBytes() {
        val raw = FloatArray(256) { if (it < 128) 3f else 99f }
        val normalized = VectorMath.truncateAndNormalize(raw, targetDim = 128)
        assertEquals(128, normalized.size)
        val simSelf = VectorMath.cosineSimilarity(normalized, normalized)
        assertTrue("Normalized self similarity should be 1.0", abs(simSelf - 1.0) < 1e-5)

        val ortho = FloatArray(128) { if (it % 2 == 0) 1f else -1f }
        val simOrtho = VectorMath.cosineSimilarity(normalized, ortho)
        assertTrue("Alternating vector is orthogonal to constant vector", abs(simOrtho) < 1e-4)

        val bytes = VectorMath.toLittleEndianBytes(normalized)
        val decoded = VectorMath.fromLittleEndianBytes(bytes)
        assertEquals(normalized.size, decoded.size)
        for (i in normalized.indices) {
            assertEquals(normalized[i], decoded[i], 1e-6f)
        }
    }

    @Test
    fun budgetAllocator_capsPerDocSaturationAndPreservesOrder() {
        val ranked = listOf(
            ScoredChunk(IndexedChunk("c1", "docA", "A.pdf", "1", 0, "A".repeat(200), 50), 0.95),
            ScoredChunk(IndexedChunk("c2", "docA", "A.pdf", "2", 1, "B".repeat(200), 50), 0.90),
            ScoredChunk(IndexedChunk("c3", "docA", "A.pdf", "3", 2, "C".repeat(200), 50), 0.85),
            ScoredChunk(IndexedChunk("c4", "docB", "B.pdf", "1", 0, "D".repeat(200), 50), 0.80),
        )
        val selected = BudgetAllocator.selectWithinBudget(ranked, maxChars = 750, maxChunksPerDoc = 2)
        val fromDocA = selected.count { it.chunk.docId == "docA" }
        val fromDocB = selected.count { it.chunk.docId == "docB" }
        assertEquals(2, fromDocA)
        assertEquals(1, fromDocB)
    }

    @Test
    fun pdfIngestor_cleansHyphensRepeatedHeadersHtmlXmlAndRtf() {
        assertEquals("architecture\ndesign", PdfIngestor.dehyphenateLines("archi-\ntecture\ndesign"))

        val pages = listOf(
            "ACME Confidential\nFirst page unique body content.\nPage 1 of 4",
            "ACME Confidential\nSecond page unique body content.\nPage 2 of 4",
            "ACME Confidential\nThird page unique body content.\nPage 3 of 4",
            "ACME Confidential\nFourth page unique body content.\nPage 4 of 4",
        )
        val stripped = PdfIngestor.stripRepeatedPageHeadersAndFooters(pages)
        assertTrue(stripped.all { !it.contains("ACME Confidential") && it.contains("unique body content") })

        assertTrue(PdfIngestor.needsOcrFallback("   12   "))
        assertFalse(PdfIngestor.needsOcrFallback("This page has plenty of searchable digital text for extraction."))

        val html = "<html><head><title>Spec</title><script>alert(1)</script></head><body><nav>Menu</nav><main><h1>Overview</h1><p>Clean content.</p><ul><li>Item 1</li></ul></main></body></html>"
        val cleanHtml = PdfIngestor.extractReadableHtml(html)
        assertTrue(cleanHtml.contains("# Spec"))
        assertTrue(cleanHtml.contains("Clean content."))
        assertFalse(cleanHtml.contains("alert(1)"))

        assertEquals("Hello World", PdfIngestor.stripXmlTags("<root><msg>Hello</msg> <msg>World</msg></root>"))

        val rtf = "{\\rtf1{\\fonttbl{\\f0 Arial;}}\\pard Hello\\par World!}"
        val cleanRtf = PdfIngestor.extractRtfPlainText(rtf)
        assertTrue(cleanRtf.contains("Hello") && cleanRtf.contains("World!"))
        assertFalse(cleanRtf.contains("Arial"))
    }
}
