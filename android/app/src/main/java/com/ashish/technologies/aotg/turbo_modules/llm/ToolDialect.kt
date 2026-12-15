package com.ashish.technologies.aotg.turbo_modules.llm

/**
 * Fallback parser and stream filter for models that emit textual tool calls
 * (`<tool_call>...</tool_call>`, Gemma `<start_function_call>call:...`, or ````tool_code``)
 * when LiteRT-LM's native `Message.toolCalls` parser yields none.
 */
internal object ToolDialect {

    enum class Syntax {
        NATIVE_OPENAPI,
        HERMES_XML,
        GEMMA_CALL,
    }

    data class ParsedToolCall(
        val name: String,
        val arguments: Map<String, Any?>,
        val argumentsJson: String,
    )

    private val HERMES_OPEN_REGEX = Regex(
        """<tool_call>\s*""",
        setOf(RegexOption.IGNORE_CASE)
    )

    private val GEMMA_CALL_REGEX = Regex(
        """<start_function_call>\s*call:([A-Za-z0-9_.\-]+)\s*\{([\s\S]*?)\}\s*(?:<end_function_call>|$)""",
        setOf(RegexOption.IGNORE_CASE)
    )

    private val TOOL_CODE_BLOCK_REGEX = Regex(
        """```tool_code\s*\n?\s*([A-Za-z0-9_.\-]+)\s*\(([\s\S]*?)\)\s*(?:```|$)""",
        setOf(RegexOption.IGNORE_CASE)
    )

    private val TOOL_MARKUP_MARKERS = listOf(
        "<tool_call>",
        "<start_function_call>",
        "```tool_code",
    )

    fun mayStartToolMarkup(buffer: String): Boolean {
        val lower = buffer.lowercase()
        if (TOOL_MARKUP_MARKERS.any { lower.contains(it) }) return true
        // Check trailing partial prefix so we don't flush "<tool" prematurely.
        val tail = lower.takeLast(24)
        return TOOL_MARKUP_MARKERS.any { marker ->
            for (len in 2 until marker.length) {
                if (tail.endsWith(marker.substring(0, len))) return@any true
            }
            false
        }
    }

    fun extractFallbackToolCalls(
        rawText: String,
        allowedToolNames: Set<String>
    ): List<ParsedToolCall> {
        if (rawText.isBlank() || allowedToolNames.isEmpty()) return emptyList()
        val calls = mutableListOf<ParsedToolCall>()

        HERMES_OPEN_REGEX.findAll(rawText).forEach { match ->
            val startBrace = match.range.last + 1
            if (startBrace >= rawText.length || rawText[startBrace] != '{') return@forEach
            val jsonSlice = extractBalancedJsonObject(rawText, startBrace) ?: return@forEach
            val obj = parseJsonObject(jsonSlice) ?: return@forEach
            val name = (obj["name"] as? String).orEmpty().trim().removePrefix("call:")
            if (name.isEmpty() || name !in allowedToolNames) return@forEach
            @Suppress("UNCHECKED_CAST")
            val argsMap: Map<String, Any?> = when (val rawArgs = obj["arguments"]) {
                is Map<*, *> -> rawArgs as Map<String, Any?>
                is String -> parseJsonObject(rawArgs) ?: emptyMap()
                else -> emptyMap()
            }
            calls.add(
                ParsedToolCall(
                    name = name,
                    arguments = argsMap,
                    argumentsJson = valueToJsonString(argsMap),
                )
            )
        }
        if (calls.isNotEmpty()) return calls

        GEMMA_CALL_REGEX.findAll(rawText).forEach { match ->
            val name = match.groupValues[1].trim()
            if (name !in allowedToolNames) return@forEach
            val argsMap = parseKeyValueBodyToMap(match.groupValues[2])
            calls.add(
                ParsedToolCall(
                    name = name,
                    arguments = argsMap,
                    argumentsJson = valueToJsonString(argsMap),
                )
            )
        }
        if (calls.isNotEmpty()) return calls

        TOOL_CODE_BLOCK_REGEX.findAll(rawText).forEach { match ->
            val name = match.groupValues[1].trim().removePrefix("call:")
            if (name !in allowedToolNames) return@forEach
            val argsMap = parseKeyValueBodyToMap(match.groupValues[2])
            calls.add(
                ParsedToolCall(
                    name = name,
                    arguments = argsMap,
                    argumentsJson = valueToJsonString(argsMap),
                )
            )
        }
        return calls
    }

    fun stripToolMarkup(rawText: String): String {
        if (rawText.isEmpty()) return ""
        return stripHermesBlocks(rawText)
            .replace(GEMMA_CALL_REGEX, "")
            .replace(TOOL_CODE_BLOCK_REGEX, "")
            .replace(Regex("""</?(?:tool_call|start_function_call|end_function_call)>""", RegexOption.IGNORE_CASE), "")
            .trim()
    }

    private fun stripHermesBlocks(rawText: String): String {
        val sb = StringBuilder(rawText.length)
        var cursor = 0
        val matches = HERMES_OPEN_REGEX.findAll(rawText)
        for (match in matches) {
            if (match.range.first < cursor) continue
            val startBrace = match.range.last + 1
            if (startBrace < rawText.length && rawText[startBrace] == '{') {
                val slice = extractBalancedJsonObject(rawText, startBrace)
                if (slice != null) {
                    sb.append(rawText, cursor, match.range.first)
                    var afterEnd = startBrace + slice.length
                    while (afterEnd < rawText.length && rawText[afterEnd].isWhitespace()) {
                        afterEnd++
                    }
                    if (rawText.regionMatches(afterEnd, "</tool_call>", 0, 12, ignoreCase = true)) {
                        afterEnd += 12
                    }
                    cursor = afterEnd
                    continue
                }
            }
        }
        if (cursor < rawText.length) {
            sb.append(rawText, cursor, rawText.length)
        }
        return sb.toString()
    }

    private fun extractBalancedJsonObject(input: String, openIndex: Int): String? {
        var depth = 0
        var inString = false
        var escaped = false
        for (i in openIndex until input.length) {
            val ch = input[i]
            if (escaped) {
                escaped = false
                continue
            }
            if (inString) {
                when (ch) {
                    '\\' -> escaped = true
                    '"' -> inString = false
                }
                continue
            }
            when (ch) {
                '"' -> inString = true
                '{' -> depth++
                '}' -> {
                    depth--
                    if (depth == 0) {
                        return input.substring(openIndex, i + 1)
                    }
                }
            }
        }
        return null
    }

    private fun parseKeyValueBodyToMap(body: String): Map<String, Any?> {
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return emptyMap()
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
            parseJsonObject(trimmed)?.let { return it }
        }
        val result = linkedMapOf<String, Any?>()
        // Parse key:value or key=value pairs respecting quotes and <escape>...</escape>
        val pairs = splitTopLevelArgs(trimmed)
        for (pair in pairs) {
            val sepIdx = findFirstUnquotedSeparator(pair)
            if (sepIdx <= 0) continue
            val key = pair.substring(0, sepIdx).trim().trim('"', '\'')
            val rawVal = pair.substring(sepIdx + 1).trim()
            if (key.isEmpty()) continue
            result[key] = decodeScalarValue(rawVal)
        }
        return result
    }

    private fun splitTopLevelArgs(input: String): List<String> {
        val parts = mutableListOf<String>()
        val cur = StringBuilder()
        var inSingle = false
        var inDouble = false
        var depth = 0
        var i = 0
        while (i < input.length) {
            if (input.startsWith("<escape>", i)) {
                val end = input.indexOf("<escape>", i + 8)
                if (end > i) {
                    cur.append(input.substring(i, end + 8))
                    i = end + 8
                    continue
                }
            }
            val ch = input[i]
            when {
                ch == '\\' && i + 1 < input.length -> {
                    cur.append(ch).append(input[i + 1])
                    i += 2
                    continue
                }
                ch == '\'' && !inDouble -> inSingle = !inSingle
                ch == '"' && !inSingle -> inDouble = !inDouble
                !inSingle && !inDouble && (ch == '{' || ch == '[') -> depth++
                !inSingle && !inDouble && (ch == '}' || ch == ']') -> depth = (depth - 1).coerceAtLeast(0)
                !inSingle && !inDouble && depth == 0 && ch == ',' -> {
                    parts.add(cur.toString())
                    cur.setLength(0)
                    i++
                    continue
                }
            }
            cur.append(ch)
            i++
        }
        if (cur.isNotEmpty()) parts.add(cur.toString())
        return parts
    }

    private fun findFirstUnquotedSeparator(pair: String): Int {
        var inQuote = false
        var quoteChar = '\u0000'
        for (i in pair.indices) {
            val ch = pair[i]
            if (inQuote) {
                if (ch == quoteChar && pair.getOrNull(i - 1) != '\\') inQuote = false
                continue
            }
            if (ch == '"' || ch == '\'') {
                inQuote = true
                quoteChar = ch
            } else if (ch == ':' || ch == '=') {
                return i
            }
        }
        return -1
    }

    private fun decodeScalarValue(raw: String): Any? {
        val unescaped = if (raw.startsWith("<escape>") && raw.endsWith("<escape>") && raw.length >= 16) {
            return raw.substring(8, raw.length - 8)
        } else {
            raw
        }
        if ((unescaped.startsWith("\"") && unescaped.endsWith("\"")) ||
            (unescaped.startsWith("'") && unescaped.endsWith("'"))
        ) {
            return if (unescaped.length >= 2) unescaped.substring(1, unescaped.length - 1) else ""
        }
        if (unescaped.equals("null", ignoreCase = true)) return null
        if (unescaped.equals("true", ignoreCase = true)) return true
        if (unescaped.equals("false", ignoreCase = true)) return false
        unescaped.toLongOrNull()?.let { return it }
        unescaped.toDoubleOrNull()?.let { return it }
        if (unescaped.startsWith("[") && unescaped.endsWith("]")) {
            parseJsonArray(unescaped)?.let { return it }
        }
        if (unescaped.startsWith("{") && unescaped.endsWith("}")) {
            parseJsonObject(unescaped)?.let { return it }
        }
        return unescaped
    }

    private fun parseJsonObject(raw: String): Map<String, Any?>? {
        return runCatching {
            val reader = JsonReader(raw)
            val parsed = reader.parseValue()
            reader.skipWhitespace()
            if (!reader.isAtEnd()) return null
            @Suppress("UNCHECKED_CAST")
            parsed as? Map<String, Any?>
        }.getOrNull()
    }

    private fun parseJsonArray(raw: String): List<Any?>? {
        return runCatching {
            val reader = JsonReader(raw)
            val parsed = reader.parseValue()
            reader.skipWhitespace()
            if (!reader.isAtEnd()) return null
            @Suppress("UNCHECKED_CAST")
            parsed as? List<Any?>
        }.getOrNull()
    }

    private fun valueToJsonString(value: Any?): String = when (value) {
        null -> "null"
        is Boolean, is Number -> value.toString()
        is String -> buildString {
            append('"')
            for (ch in value) {
                when (ch) {
                    '"' -> append("\\\"")
                    '\\' -> append("\\\\")
                    '\b' -> append("\\b")
                    '\u000C' -> append("\\f")
                    '\n' -> append("\\n")
                    '\r' -> append("\\r")
                    '\t' -> append("\\t")
                    else -> if (ch.code < 0x20) {
                        append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        append(ch)
                    }
                }
            }
            append('"')
        }
        is Map<*, *> -> value.entries.joinToString(",", "{", "}") { (k, v) ->
            "${valueToJsonString(k?.toString().orEmpty())}:${valueToJsonString(v)}"
        }
        is Iterable<*> -> value.joinToString(",", "[", "]") { item ->
            valueToJsonString(item)
        }
        else -> valueToJsonString(value.toString())
    }

    private class JsonReader(private val src: String) {
        private var pos = 0

        fun isAtEnd(): Boolean = pos >= src.length

        fun skipWhitespace() {
            while (pos < src.length && src[pos].isWhitespace()) pos++
        }

        fun parseValue(): Any? {
            skipWhitespace()
            if (pos >= src.length) throw IllegalArgumentException("Unexpected EOF")
            return when (src[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't', 'f' -> parseBoolean()
                'n' -> parseNull()
                else -> parseNumber()
            }
        }

        private fun parseObject(): Map<String, Any?> {
            expect('{')
            val map = linkedMapOf<String, Any?>()
            skipWhitespace()
            if (peek('}')) {
                pos++
                return map
            }
            while (true) {
                skipWhitespace()
                val key = parseString()
                skipWhitespace()
                expect(':')
                val value = parseValue()
                map[key] = value
                skipWhitespace()
                when {
                    peek(',') -> pos++
                    peek('}') -> {
                        pos++
                        return map
                    }
                    else -> throw IllegalArgumentException("Expected ',' or '}' at $pos")
                }
            }
        }

        private fun parseArray(): List<Any?> {
            expect('[')
            val list = mutableListOf<Any?>()
            skipWhitespace()
            if (peek(']')) {
                pos++
                return list
            }
            while (true) {
                list.add(parseValue())
                skipWhitespace()
                when {
                    peek(',') -> pos++
                    peek(']') -> {
                        pos++
                        return list
                    }
                    else -> throw IllegalArgumentException("Expected ',' or ']' at $pos")
                }
            }
        }

        private fun parseString(): String {
            expect('"')
            val sb = StringBuilder()
            while (pos < src.length) {
                val ch = src[pos++]
                when (ch) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        if (pos >= src.length) throw IllegalArgumentException("Unterminated escape")
                        when (val esc = src[pos++]) {
                            '"', '\\', '/' -> sb.append(esc)
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > src.length) throw IllegalArgumentException("Bad unicode escape")
                                val code = src.substring(pos, pos + 4).toInt(16)
                                sb.append(code.toChar())
                                pos += 4
                            }
                            else -> throw IllegalArgumentException("Invalid escape \\$esc")
                        }
                    }
                    else -> sb.append(ch)
                }
            }
            throw IllegalArgumentException("Unterminated string")
        }

        private fun parseBoolean(): Boolean {
            return if (src.startsWith("true", pos)) {
                pos += 4
                true
            } else if (src.startsWith("false", pos)) {
                pos += 5
                false
            } else {
                throw IllegalArgumentException("Invalid boolean at $pos")
            }
        }

        private fun parseNull(): Any? {
            if (src.startsWith("null", pos)) {
                pos += 4
                return null
            }
            throw IllegalArgumentException("Invalid null at $pos")
        }

        private fun parseNumber(): Number {
            val start = pos
            if (pos < src.length && src[pos] == '-') pos++
            while (pos < src.length && src[pos].isDigit()) pos++
            var isFloat = false
            if (pos < src.length && src[pos] == '.') {
                isFloat = true
                pos++
                while (pos < src.length && src[pos].isDigit()) pos++
            }
            if (pos < src.length && (src[pos] == 'e' || src[pos] == 'E')) {
                isFloat = true
                pos++
                if (pos < src.length && (src[pos] == '+' || src[pos] == '-')) pos++
                while (pos < src.length && src[pos].isDigit()) pos++
            }
            val token = src.substring(start, pos)
            if (token.isEmpty() || token == "-") throw IllegalArgumentException("Invalid number at $start")
            return if (isFloat) token.toDouble() else token.toLong()
        }

        private fun peek(expected: Char): Boolean = pos < src.length && src[pos] == expected

        private fun expect(expected: Char) {
            if (pos >= src.length || src[pos] != expected) {
                throw IllegalArgumentException("Expected '$expected' at $pos")
            }
            pos++
        }
    }
}
