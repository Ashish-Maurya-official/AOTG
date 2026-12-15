package com.ashish.technologies.aotg.turbo_modules.rag

internal data class IndexedChunk(
    val id: String,
    val docId: String,
    val sourceName: String,
    val pageLabel: String?,
    val chunkIndex: Int,
    val text: String,
    val tokenCount: Int,
    val embedding: FloatArray? = null,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is IndexedChunk) return false
        return id == other.id && docId == other.docId && chunkIndex == other.chunkIndex && text == other.text
    }

    override fun hashCode(): Int {
        var result = id.hashCode()
        result = 31 * result + docId.hashCode()
        result = 31 * result + chunkIndex
        return result
    }
}

internal data class ScoredChunk(
    val chunk: IndexedChunk,
    val score: Double,
    val bm25Score: Double = 0.0,
    val trigramScore: Double = 0.0,
    val denseScore: Double = 0.0,
)
