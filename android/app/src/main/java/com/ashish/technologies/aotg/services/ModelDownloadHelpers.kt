package com.ashish.technologies.aotg.services

import java.util.Locale

data class DownloadStateRecord(
    val modelId: String,
    val modelName: String,
    val url: String,
    val fileName: String,
    val status: String,
    val bytesDownloaded: Long,
    val totalBytes: Long,
    val progress: Double,
    val speedBytesPerSec: Long = 0L,
    val etaSeconds: Long = -1L,
    val eTag: String? = null,
    val errorMessage: String? = null,
    val updatedAtMs: Long = 0L
)

data class ContentRangeInfo(
    val start: Long,
    val end: Long,
    val total: Long
)

enum class RangeResponseAction {
    APPEND,
    RESTART_FROM_ZERO,
    ALREADY_COMPLETE,
    HTTP_ERROR
}

data class RangeDecision(
    val action: RangeResponseAction,
    val totalBytes: Long,
    val startingBytes: Long
)

object ModelDownloadHelpers {

    const val STATUS_QUEUED = "queued"
    const val STATUS_DOWNLOADING = "downloading"
    const val STATUS_PAUSED = "paused"
    const val STATUS_COMPLETED = "completed"
    const val STATUS_ERROR = "error"
    const val STATUS_CANCELLED = "cancelled"

    private val CONTENT_RANGE_REGEX =
        Regex("""^bytes\s+(\d+)-(\d+)/(\d+|\*)$""", RegexOption.IGNORE_CASE)
    private val CONTENT_RANGE_UNSATISFIABLE_REGEX =
        Regex("""^bytes\s+\*/(\d+)$""", RegexOption.IGNORE_CASE)

    fun parseContentRangeHeader(header: String?): ContentRangeInfo? {
        val raw = header?.trim() ?: return null
        val match = CONTENT_RANGE_REGEX.matchEntire(raw) ?: return null
        val start = match.groupValues[1].toLongOrNull() ?: return null
        val end = match.groupValues[2].toLongOrNull() ?: return null
        if (end < start) return null
        val totalToken = match.groupValues[3]
        val total = if (totalToken == "*") -1L else (totalToken.toLongOrNull() ?: return null)
        return ContentRangeInfo(start = start, end = end, total = total)
    }

    fun parseUnsatisfiableTotal(header: String?): Long? {
        val raw = header?.trim() ?: return null
        val match = CONTENT_RANGE_UNSATISFIABLE_REGEX.matchEntire(raw) ?: return null
        return match.groupValues[1].toLongOrNull()
    }

    fun resolveHttpRangeDecision(
        responseCode: Int,
        requestedOffset: Long,
        contentRangeHeader: String?,
        contentLength: Long,
        previouslyKnownTotal: Long
    ): RangeDecision {
        return when (responseCode) {
            206 -> {
                val range = parseContentRangeHeader(contentRangeHeader)
                if (range != null && range.start == requestedOffset) {
                    val resolvedTotal = when {
                        range.total > 0L -> range.total
                        contentLength > 0L -> requestedOffset + contentLength
                        previouslyKnownTotal > 0L -> previouslyKnownTotal
                        else -> -1L
                    }
                    RangeDecision(
                        action = RangeResponseAction.APPEND,
                        totalBytes = resolvedTotal,
                        startingBytes = requestedOffset
                    )
                } else {
                    val fallbackTotal = when {
                        range != null && range.total > 0L -> range.total
                        contentLength > 0L && requestedOffset == 0L -> contentLength
                        else -> -1L
                    }
                    RangeDecision(
                        action = RangeResponseAction.RESTART_FROM_ZERO,
                        totalBytes = fallbackTotal,
                        startingBytes = 0L
                    )
                }
            }
            200 -> {
                val resolvedTotal = if (contentLength > 0L) contentLength else -1L
                RangeDecision(
                    action = RangeResponseAction.RESTART_FROM_ZERO,
                    totalBytes = resolvedTotal,
                    startingBytes = 0L
                )
            }
            416 -> {
                val completeTotal = parseUnsatisfiableTotal(contentRangeHeader)
                if (completeTotal != null && completeTotal > 0L && requestedOffset >= completeTotal) {
                    RangeDecision(
                        action = RangeResponseAction.ALREADY_COMPLETE,
                        totalBytes = completeTotal,
                        startingBytes = completeTotal
                    )
                } else {
                    RangeDecision(
                        action = RangeResponseAction.RESTART_FROM_ZERO,
                        totalBytes = completeTotal ?: -1L,
                        startingBytes = 0L
                    )
                }
            }
            else -> RangeDecision(
                action = RangeResponseAction.HTTP_ERROR,
                totalBytes = previouslyKnownTotal,
                startingBytes = requestedOffset
            )
        }
    }

    fun calculateProgressPercent(bytesDownloaded: Long, totalBytes: Long): Double {
        if (totalBytes <= 0L || bytesDownloaded <= 0L) return 0.0
        val pct = (bytesDownloaded.toDouble() / totalBytes.toDouble()) * 100.0
        return pct.coerceIn(0.0, 100.0)
    }

    fun deriveDisplayName(fileName: String, explicitName: String?): String {
        val candidate = explicitName?.trim()
        if (!candidate.isNullOrEmpty()) return candidate
        val stripped = fileName
            .removeSuffix(".litertlm")
            .removeSuffix(".bin")
            .removeSuffix(".gguf")
            .trim()
        return stripped.ifEmpty { fileName }
    }

    fun formatByteCount(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val kb = 1024.0
        val mb = kb * 1024.0
        val gb = mb * 1024.0
        return when {
            bytes >= gb -> String.format(Locale.US, "%.2f GB", bytes / gb)
            bytes >= mb -> String.format(Locale.US, "%.1f MB", bytes / mb)
            bytes >= kb -> String.format(Locale.US, "%d KB", (bytes / kb).toLong().coerceAtLeast(1L))
            else -> "$bytes B"
        }
    }

    const val DISK_PREFLIGHT_MULTIPLIER = 1.2

    fun requiredDiskBytesWithBuffer(remainingBytes: Long): Long {
        if (remainingBytes <= 0L) return 0L
        return kotlin.math.ceil(remainingBytes.toDouble() * DISK_PREFLIGHT_MULTIPLIER).toLong()
    }

    fun hasEnoughDiskSpace(availableBytes: Long, remainingBytes: Long): Boolean {
        if (availableBytes < 0L || remainingBytes <= 0L) return true
        return availableBytes >= requiredDiskBytesWithBuffer(remainingBytes)
    }

    fun formatInsufficientDiskMessage(availableBytes: Long, remainingBytes: Long): String {
        val neededWithBuffer = requiredDiskBytesWithBuffer(remainingBytes)
        return "Not enough storage space. Need ${formatByteCount(neededWithBuffer)} free (including 20% safety headroom), only ${formatByteCount(availableBytes.coerceAtLeast(0L))} available."
    }

    fun formatSpeed(bytesPerSec: Long): String {
        if (bytesPerSec <= 0L) return ""
        val kb = 1024.0
        val mb = kb * 1024.0
        return when {
            bytesPerSec >= mb -> String.format(Locale.US, "%.1f MB/s", bytesPerSec / mb)
            bytesPerSec >= kb -> String.format(Locale.US, "%d KB/s", (bytesPerSec / kb).toLong().coerceAtLeast(1L))
            else -> "$bytesPerSec B/s"
        }
    }

    fun formatEta(etaSeconds: Long): String {
        if (etaSeconds < 0L) return ""
        return when {
            etaSeconds >= 3600L -> {
                val hours = etaSeconds / 3600L
                val mins = (etaSeconds % 3600L) / 60L
                if (mins > 0L) "~${hours}h ${mins}m left" else "~${hours}h left"
            }
            etaSeconds >= 60L -> {
                val mins = etaSeconds / 60L
                val secs = etaSeconds % 60L
                if (secs > 0L) "~${mins}m ${secs}s left" else "~${mins}m left"
            }
            else -> "~${etaSeconds}s left"
        }
    }

    fun buildMetricsSummary(record: DownloadStateRecord): String {
        val bytesText = if (record.totalBytes > 0L) {
            "${formatByteCount(record.bytesDownloaded)} / ${formatByteCount(record.totalBytes)}"
        } else {
            "${formatByteCount(record.bytesDownloaded)} downloaded"
        }
        if (record.status == STATUS_PAUSED) {
            return "Paused \u2022 $bytesText saved"
        }
        val parts = mutableListOf(bytesText)
        val speedText = formatSpeed(record.speedBytesPerSec)
        if (speedText.isNotEmpty()) parts.add(speedText)
        val etaText = formatEta(record.etaSeconds)
        if (etaText.isNotEmpty()) parts.add(etaText)
        return parts.joinToString(" \u2022 ")
    }

    fun encodeStatesJson(records: List<DownloadStateRecord>): String {
        val sb = StringBuilder()
        sb.append("[")
        records.forEachIndexed { index, r ->
            if (index > 0) sb.append(",")
            sb.append("{")
            sb.append("\"modelId\":\"").append(escapeJson(r.modelId)).append("\",")
            sb.append("\"modelName\":\"").append(escapeJson(r.modelName)).append("\",")
            sb.append("\"url\":\"").append(escapeJson(r.url)).append("\",")
            sb.append("\"fileName\":\"").append(escapeJson(r.fileName)).append("\",")
            sb.append("\"status\":\"").append(escapeJson(r.status)).append("\",")
            sb.append("\"bytesDownloaded\":").append(r.bytesDownloaded).append(",")
            sb.append("\"totalBytes\":").append(r.totalBytes).append(",")
            sb.append("\"progress\":").append(String.format(Locale.US, "%.2f", r.progress)).append(",")
            sb.append("\"speedBytesPerSec\":").append(r.speedBytesPerSec).append(",")
            sb.append("\"etaSeconds\":").append(r.etaSeconds).append(",")
            if (r.eTag != null) {
                sb.append("\"eTag\":\"").append(escapeJson(r.eTag)).append("\",")
            } else {
                sb.append("\"eTag\":null,")
            }
            if (r.errorMessage != null) {
                sb.append("\"errorMessage\":\"").append(escapeJson(r.errorMessage)).append("\",")
            } else {
                sb.append("\"errorMessage\":null,")
            }
            sb.append("\"updatedAtMs\":").append(r.updatedAtMs)
            sb.append("}")
        }
        sb.append("]")
        return sb.toString()
    }

    fun decodeStatesJson(raw: String): List<DownloadStateRecord> {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed == "[]") return emptyList()
        val parser = SimpleJsonParser(trimmed)
        val parsed = parser.parseValue() as? List<*> ?: return emptyList()
        return parsed.mapNotNull { item ->
            val obj = item as? Map<*, *> ?: return@mapNotNull null
            val modelId = obj["modelId"] as? String ?: return@mapNotNull null
            val url = obj["url"] as? String ?: ""
            val fileName = obj["fileName"] as? String ?: return@mapNotNull null
            val modelName = (obj["modelName"] as? String)?.takeIf { it.isNotEmpty() }
                ?: deriveDisplayName(fileName, null)
            val status = obj["status"] as? String ?: STATUS_PAUSED
            val bytesDownloaded = (obj["bytesDownloaded"] as? Number)?.toLong() ?: 0L
            val totalBytes = (obj["totalBytes"] as? Number)?.toLong() ?: -1L
            val progress = (obj["progress"] as? Number)?.toDouble()
                ?: calculateProgressPercent(bytesDownloaded, totalBytes)
            val speedBytesPerSec = (obj["speedBytesPerSec"] as? Number)?.toLong() ?: 0L
            val etaSeconds = (obj["etaSeconds"] as? Number)?.toLong() ?: -1L
            val eTag = obj["eTag"] as? String
            val errorMessage = obj["errorMessage"] as? String
            val updatedAtMs = (obj["updatedAtMs"] as? Number)?.toLong() ?: 0L
            DownloadStateRecord(
                modelId = modelId,
                modelName = modelName,
                url = url,
                fileName = fileName,
                status = status,
                bytesDownloaded = bytesDownloaded,
                totalBytes = totalBytes,
                progress = progress,
                speedBytesPerSec = speedBytesPerSec,
                etaSeconds = etaSeconds,
                eTag = eTag,
                errorMessage = errorMessage,
                updatedAtMs = updatedAtMs
            )
        }
    }

    private fun escapeJson(value: String): String {
        val sb = StringBuilder(value.length + 8)
        for (ch in value) {
            when (ch) {
                '\\' -> sb.append("\\\\")
                '"' -> sb.append("\\\"")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                else -> {
                    if (ch.code < 0x20) {
                        sb.append(String.format(Locale.US, "\\u%04x", ch.code))
                    } else {
                        sb.append(ch)
                    }
                }
            }
        }
        return sb.toString()
    }

    private class SimpleJsonParser(private val input: String) {
        private var pos = 0

        fun parseValue(): Any? {
            skipWhitespace()
            if (pos >= input.length) return null
            return when (val ch = input[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't', 'f' -> parseBoolean()
                'n' -> parseNull()
                '-', in '0'..'9' -> parseNumber()
                else -> throw IllegalArgumentException("Unexpected char '$ch' at $pos")
            }
        }

        private fun parseObject(): Map<String, Any?> {
            pos++ // skip '{'
            val map = LinkedHashMap<String, Any?>()
            skipWhitespace()
            if (pos < input.length && input[pos] == '}') {
                pos++
                return map
            }
            while (pos < input.length) {
                skipWhitespace()
                val key = parseString()
                skipWhitespace()
                if (pos >= input.length || input[pos] != ':') {
                    throw IllegalArgumentException("Expected ':' at $pos")
                }
                pos++
                val value = parseValue()
                map[key] = value
                skipWhitespace()
                if (pos >= input.length) break
                when (input[pos]) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return map
                    }
                    else -> throw IllegalArgumentException("Expected ',' or '}' at $pos")
                }
            }
            return map
        }

        private fun parseArray(): List<Any?> {
            pos++ // skip '['
            val list = ArrayList<Any?>()
            skipWhitespace()
            if (pos < input.length && input[pos] == ']') {
                pos++
                return list
            }
            while (pos < input.length) {
                list.add(parseValue())
                skipWhitespace()
                if (pos >= input.length) break
                when (input[pos]) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return list
                    }
                    else -> throw IllegalArgumentException("Expected ',' or ']' at $pos")
                }
            }
            return list
        }

        private fun parseString(): String {
            pos++ // skip '"'
            val sb = StringBuilder()
            while (pos < input.length) {
                val ch = input[pos++]
                when (ch) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        if (pos >= input.length) break
                        when (val esc = input[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 <= input.length) {
                                    val hex = input.substring(pos, pos + 4)
                                    pos += 4
                                    hex.toIntOrNull(16)?.let { sb.append(it.toChar()) }
                                }
                            }
                            else -> sb.append(esc)
                        }
                    }
                    else -> sb.append(ch)
                }
            }
            return sb.toString()
        }

        private fun parseBoolean(): Boolean {
            return if (input.startsWith("true", pos)) {
                pos += 4
                true
            } else if (input.startsWith("false", pos)) {
                pos += 5
                false
            } else {
                throw IllegalArgumentException("Invalid boolean at $pos")
            }
        }

        private fun parseNull(): Any? {
            if (input.startsWith("null", pos)) {
                pos += 4
                return null
            }
            throw IllegalArgumentException("Invalid null at $pos")
        }

        private fun parseNumber(): Number {
            val start = pos
            while (pos < input.length) {
                val ch = input[pos]
                if (ch in '0'..'9' || ch == '-' || ch == '+' || ch == '.' || ch == 'e' || ch == 'E') {
                    pos++
                } else {
                    break
                }
            }
            val token = input.substring(start, pos)
            return if (token.contains('.') || token.contains('e') || token.contains('E')) {
                token.toDouble()
            } else {
                token.toLong()
            }
        }

        private fun skipWhitespace() {
            while (pos < input.length && input[pos].isWhitespace()) {
                pos++
            }
        }
    }
}
