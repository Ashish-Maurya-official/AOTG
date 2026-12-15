package com.ashish.technologies.aotg.turbo_modules.rag

internal object BudgetAllocator {

    /**
     * Selects top-scoring chunks within [maxChars] while capping per-document saturation
     * ([maxChunksPerDoc] during primary pass, relaxing only if budget remains and no other docs fit),
     * then reorders selected chunks chronologically by document & chunk index for natural reading.
     */
    fun selectWithinBudget(
        ranked: List<ScoredChunk>,
        maxChars: Int,
        maxChunksPerDoc: Int = 3,
    ): List<ScoredChunk> {
        if (ranked.isEmpty() || maxChars <= 0) return emptyList()
        val chosen = ArrayList<ScoredChunk>(minOf(ranked.size, 16))
        val chosenIds = HashSet<String>()
        val perDocCounts = HashMap<String, Int>()
        var usedChars = 0

        fun tryAdd(item: ScoredChunk, enforceDocCap: Boolean): Boolean {
            if (item.chunk.id in chosenIds) return false
            if (enforceDocCap) {
                val count = perDocCounts[item.chunk.docId] ?: 0
                if (count >= maxChunksPerDoc) return false
            }
            val headerLen = item.chunk.sourceName.length + (item.chunk.pageLabel?.length ?: 0) + 24
            val cost = item.chunk.text.length + headerLen
            if (usedChars > 0 && usedChars + cost > maxChars) return false
            if (usedChars == 0 && item.chunk.text.length > maxChars) {
                val clipped = item.chunk.text.take(maxChars).trimEnd()
                chosen.add(item.copy(chunk = item.chunk.copy(text = clipped)))
                chosenIds.add(item.chunk.id)
                usedChars += clipped.length
                return true
            }
            chosen.add(item)
            chosenIds.add(item.chunk.id)
            perDocCounts[item.chunk.docId] = (perDocCounts[item.chunk.docId] ?: 0) + 1
            usedChars += cost
            return true
        }

        // Pass 1: diversity-capped selection
        for (item in ranked) {
            if (usedChars >= maxChars) break
            tryAdd(item, enforceDocCap = true)
        }
        // Pass 2: backfill remaining budget if few sources were attached
        if (usedChars < (maxChars * 0.65).toInt()) {
            for (item in ranked) {
                if (usedChars >= maxChars) break
                tryAdd(item, enforceDocCap = false)
            }
        }

        val docRank = HashMap<String, Double>()
        for (item in chosen) {
            val prev = docRank[item.chunk.docId] ?: Double.NEGATIVE_INFINITY
            if (item.score > prev) docRank[item.chunk.docId] = item.score
        }

        return chosen.sortedWith(
            compareByDescending<ScoredChunk> { docRank[it.chunk.docId] ?: 0.0 }
                .thenBy { it.chunk.docId }
                .thenBy { it.chunk.chunkIndex }
        )
    }
}
