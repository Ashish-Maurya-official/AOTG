package com.ashish.technologies.aotg.turbo_modules.rag

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

internal object VectorMath {

    fun truncateAndNormalize(vec: FloatArray, targetDim: Int = 128): FloatArray {
        val dim = minOf(vec.size, targetDim).coerceAtLeast(0)
        if (dim == 0) return FloatArray(0)
        val out = FloatArray(dim)
        var normSq = 0.0
        for (i in 0 until dim) {
            val v = vec[i]
            out[i] = v
            normSq += v.toDouble() * v.toDouble()
        }
        val norm = sqrt(normSq)
        if (norm > 1e-12) {
            val inv = (1.0 / norm).toFloat()
            for (i in 0 until dim) {
                out[i] *= inv
            }
        }
        return out
    }

    fun cosineSimilarity(a: FloatArray, b: FloatArray): Double {
        val dim = minOf(a.size, b.size)
        if (dim == 0) return 0.0
        var dot = 0.0
        var na = 0.0
        var nb = 0.0
        for (i in 0 until dim) {
            val x = a[i].toDouble()
            val y = b[i].toDouble()
            dot += x * y
            na += x * x
            nb += y * y
        }
        val denom = sqrt(na) * sqrt(nb)
        return if (denom > 1e-12) dot / denom else 0.0
    }

    fun toLittleEndianBytes(vec: FloatArray): ByteArray {
        val buf = ByteBuffer.allocate(vec.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (v in vec) {
            buf.putFloat(v)
        }
        return buf.array()
    }

    fun fromLittleEndianBytes(bytes: ByteArray): FloatArray {
        val count = bytes.size / 4
        if (count <= 0) return FloatArray(0)
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val out = FloatArray(count)
        for (i in 0 until count) {
            out[i] = buf.getFloat()
        }
        return out
    }
}
