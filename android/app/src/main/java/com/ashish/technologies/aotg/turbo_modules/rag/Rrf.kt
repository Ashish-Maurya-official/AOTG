package com.ashish.technologies.aotg.turbo_modules.rag

internal object Rrf {

    data class RankedSignal(
        val weight: Double,
        val scoresById: Map<String, Double>,
    )

    fun fuse(
        signals: List<RankedSignal>,
        k: Double = 60.0,
    ): Map<String, Double> {
        if (signals.isEmpty()) return emptyMap()
        val fused = HashMap<String, Double>()
        for (sig in signals) {
            if (sig.weight <= 0.0 || sig.scoresById.isEmpty()) continue
            val sorted = sig.scoresById.entries
                .asSequence()
                .filter { it.value > 0.0 && it.value.isFinite() }
                .sortedByDescending { it.value }
                .toList()
            sorted.forEachIndexed { rankIndex, entry ->
                val contrib = sig.weight / (k + rankIndex + 1)
                fused[entry.key] = (fused[entry.key] ?: 0.0) + contrib
            }
        }
        return fused
    }
}
