package com.ashish.technologies.aotg.turbo_modules.rag

import kotlin.math.ln

internal object Bm25PlusScorer {

    private const val K1 = 1.5
    private const val B = 0.75
    private const val DELTA = 1.0

    fun scoreCorpus(
        query: String,
        chunks: List<IndexedChunk>,
    ): Map<String, Double> {
        if (chunks.isEmpty() || query.isBlank()) return emptyMap()
        val queryTerms = Tokenizer.tokenize(query).distinct()
        if (queryTerms.isEmpty()) return emptyMap()

        val docTermFreqs = ArrayList<Map<String, Int>>(chunks.size)
        val docLengths = IntArray(chunks.size)
        val docFreq = HashMap<String, Int>()
        var totalLength = 0L

        for ((idx, chunk) in chunks.withIndex()) {
            val tokens = Tokenizer.tokenize(chunk.text)
            docLengths[idx] = tokens.size
            totalLength += tokens.size
            val tf = HashMap<String, Int>(tokens.size)
            for (t in tokens) {
                tf[t] = (tf[t] ?: 0) + 1
            }
            for (term in tf.keys) {
                docFreq[term] = (docFreq[term] ?: 0) + 1
            }
            docTermFreqs.add(tf)
        }

        val avgDocLen = (totalLength.toDouble() / chunks.size.coerceAtLeast(1)).coerceAtLeast(1.0)
        val n = chunks.size.toDouble()
        val scores = HashMap<String, Double>(chunks.size)

        for ((idx, chunk) in chunks.withIndex()) {
            val tfMap = docTermFreqs[idx]
            val dl = docLengths[idx].toDouble()
            var total = 0.0
            for (term in queryTerms) {
                val tf = (tfMap[term] ?: 0).toDouble()
                if (tf <= 0.0) continue
                val df = (docFreq[term] ?: 0).toDouble()
                val idf = ln((n + 1.0) / (df + 0.5))
                val norm = K1 * (1.0 - B + B * (dl / avgDocLen))
                val tfPart = ((tf * (K1 + 1.0)) / (tf + norm)) + DELTA
                total += idf * tfPart
            }
            if (total > 0.0) {
                scores[chunk.id] = total
            }
        }
        return scores
    }

    fun scoreTrigramJaccard(
        query: String,
        chunks: List<IndexedChunk>,
    ): Map<String, Double> {
        val qGrams = Tokenizer.charTrigrams(query)
        if (qGrams.isEmpty() || chunks.isEmpty()) return emptyMap()
        val scores = HashMap<String, Double>(chunks.size)
        for (chunk in chunks) {
            val dGrams = Tokenizer.charTrigrams(chunk.text)
            if (dGrams.isEmpty()) continue
            var intersection = 0
            for (g in qGrams) {
                if (g in dGrams) intersection++
            }
            if (intersection > 0) {
                val union = qGrams.size + dGrams.size - intersection
                val jaccard = intersection.toDouble() / union.coerceAtLeast(1)
                scores[chunk.id] = jaccard
            }
        }
        return scores
    }
}
