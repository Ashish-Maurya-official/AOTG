package com.ashish.technologies.aotg.turbo_modules.rag

internal object HybridRetriever {

    data class RetrievalResult(
        val selected: List<ScoredChunk>,
        val contextText: String,
    )

    fun retrieve(
        query: String,
        chunks: List<IndexedChunk>,
        maxChars: Int,
        queryEmbedding: FloatArray? = null,
        maxChunksPerDoc: Int = 3,
    ): RetrievalResult {
        if (chunks.isEmpty() || maxChars <= 0) {
            return RetrievalResult(emptyList(), "")
        }

        if (query.isBlank()) {
            val leading = chunks.sortedBy { it.chunkIndex }.map { ScoredChunk(it, 1.0) }
            val chosen = BudgetAllocator.selectWithinBudget(leading, maxChars, maxChunksPerDoc)
            return RetrievalResult(chosen, formatContext(chosen))
        }

        val bm25 = Bm25PlusScorer.scoreCorpus(query, chunks)
        val trigrams = Bm25PlusScorer.scoreTrigramJaccard(query, chunks)
        val dense = HashMap<String, Double>()
        if (queryEmbedding != null && queryEmbedding.isNotEmpty()) {
            for (c in chunks) {
                val vec = c.embedding ?: continue
                val sim = VectorMath.cosineSimilarity(queryEmbedding, vec)
                if (sim > 0.0) dense[c.id] = sim
            }
        }

        val signals = mutableListOf(
            Rrf.RankedSignal(weight = 1.0, scoresById = bm25),
            Rrf.RankedSignal(weight = 0.55, scoresById = trigrams),
        )
        if (dense.isNotEmpty()) {
            signals.add(Rrf.RankedSignal(weight = 1.15, scoresById = dense))
        }

        val fused = Rrf.fuse(signals)
        val ranked = if (fused.isNotEmpty()) {
            chunks.mapNotNull { chunk ->
                val score = fused[chunk.id] ?: return@mapNotNull null
                ScoredChunk(
                    chunk = chunk,
                    score = score,
                    bm25Score = bm25[chunk.id] ?: 0.0,
                    trigramScore = trigrams[chunk.id] ?: 0.0,
                    denseScore = dense[chunk.id] ?: 0.0,
                )
            }.sortedByDescending { it.score }
        } else {
            // Query matched zero lexical/dense terms: still provide first chunk from each doc for orientation
            chunks.sortedBy { it.chunkIndex }.take(6).mapIndexed { i, c ->
                ScoredChunk(chunk = c, score = 1.0 / (i + 1))
            }
        }

        val selected = BudgetAllocator.selectWithinBudget(ranked, maxChars, maxChunksPerDoc)
        return RetrievalResult(selected, formatContext(selected))
    }

    fun formatContext(chunks: List<ScoredChunk>): String {
        if (chunks.isEmpty()) return ""
        return chunks.joinToString("\n\n") { item ->
            val loc = item.chunk.pageLabel?.let { ", $it" }.orEmpty()
            "[Source: ${item.chunk.sourceName}$loc]\n${item.chunk.text}"
        }
    }
}
