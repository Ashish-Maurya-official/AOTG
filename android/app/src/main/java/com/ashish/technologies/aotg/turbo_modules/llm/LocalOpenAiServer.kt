package com.ashish.technologies.aotg.turbo_modules.llm

import android.util.Log
import java.io.BufferedInputStream
import java.io.BufferedWriter
import java.io.OutputStreamWriter
import java.net.InetAddress
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.runBlocking

/**
 * Embedded HTTP/1.1 OpenAI-compatible local server (`/v1/models`, `/v1/chat/completions`)
 * backed directly by [LLMEngineRuntime]'s currently loaded LiteRT-LM model.
 */
internal object LocalOpenAiServer {

    private const val TAG = "LocalOpenAiServer"
    private const val DEFAULT_PORT = 11435

    data class ParsedOpenAiRequest(
        val model: String,
        val systemInstruction: String?,
        val history: List<Pair<String, String>>,
        val userPrompt: String,
        val stream: Boolean,
        val temperature: Double,
        val topK: Int?,
        val topP: Double?
    )

    data class ServerStatus(
        val running: Boolean,
        val url: String,
        val port: Int,
        val allowLan: Boolean,
        val modelLoaded: Boolean,
        val modelName: String
    )

    private val lock = Any()
    private val runningFlag = AtomicBoolean(false)
    @Volatile private var serverSocket: ServerSocket? = null
    @Volatile private var acceptThread: Thread? = null
    @Volatile private var workerPool: ExecutorService? = null
    @Volatile private var activePort: Int = DEFAULT_PORT
    @Volatile private var activeAllowLan: Boolean = false
    @Volatile private var expectedToken: String = ""

    fun start(
        port: Int,
        allowLan: Boolean,
        bearerToken: String
    ): Result<ServerStatus> {
        val safePort = sanitizePort(port)
        synchronized(lock) {
            stopLocked()
            val bindAddress = if (allowLan) {
                InetAddress.getByName("0.0.0.0")
            } else {
                InetAddress.getByName("127.0.0.1")
            }
            return try {
                val socket = ServerSocket(safePort, 16, bindAddress)
                val pool = Executors.newCachedThreadPool { r ->
                    Thread(r, "AOTG-LocalApiWorker").apply { isDaemon = true }
                }
                serverSocket = socket
                workerPool = pool
                activePort = socket.localPort
                activeAllowLan = allowLan
                expectedToken = bearerToken.trim()
                runningFlag.set(true)

                val accepter = Thread({
                    acceptLoop(socket, pool)
                }, "AOTG-LocalApiAccept").apply { isDaemon = true }
                acceptThread = accepter
                accepter.start()
                Result.success(getStatus())
            } catch (t: Throwable) {
                safeLogWarn("Failed to bind local OpenAI server on $safePort: ${t.message}")
                stopLocked()
                Result.failure(t)
            }
        }
    }

    fun stop(): Boolean {
        synchronized(lock) {
            val wasRunning = runningFlag.get()
            stopLocked()
            return wasRunning
        }
    }

    fun getStatus(): ServerStatus {
        val isUp = runningFlag.get()
        val host = if (activeAllowLan) resolveLocalLanIp() ?: "127.0.0.1" else "127.0.0.1"
        val loaded = LLMEngineRuntime.isModelLoadedSync()
        val modelPath = LLMEngineRuntime.getCurrentModelPath().orEmpty()
        val modelName = modelPath.substringAfterLast('/').substringBeforeLast('.').ifBlank {
            if (loaded) "litert-local" else ""
        }
        return ServerStatus(
            running = isUp,
            url = "http://$host:$activePort/v1",
            port = activePort,
            allowLan = activeAllowLan,
            modelLoaded = loaded,
            modelName = modelName
        )
    }

    private fun stopLocked() {
        runningFlag.set(false)
        runCatching { serverSocket?.close() }
        serverSocket = null
        acceptThread?.interrupt()
        acceptThread = null
        workerPool?.shutdownNow()
        workerPool = null
    }

    private fun acceptLoop(socket: ServerSocket, pool: ExecutorService) {
        while (runningFlag.get() && !socket.isClosed) {
            try {
                val client = socket.accept()
                client.soTimeout = 30_000
                pool.execute { handleClient(client) }
            } catch (_: Throwable) {
                if (!runningFlag.get() || socket.isClosed) break
            }
        }
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            try {
                val input = BufferedInputStream(sock.getInputStream())
                val headerBytes = readHttpHeaderBytes(input) ?: return
                val headerText = String(headerBytes, StandardCharsets.US_ASCII)
                val lines = headerText.split("\r\n")
                if (lines.isEmpty()) return

                val requestParts = lines[0].split(' ')
                if (requestParts.size < 2) {
                    writeJsonError(sock, 400, "invalid_request_error", "Malformed HTTP request line")
                    return
                }
                val method = requestParts[0].uppercase()
                val rawPath = requestParts[1].substringBefore('?')
                val headers = HashMap<String, String>()
                for (i in 1 until lines.size) {
                    val line = lines[i]
                    val colon = line.indexOf(':')
                    if (colon > 0) {
                        headers[line.substring(0, colon).trim().lowercase()] =
                            line.substring(colon + 1).trim()
                    }
                }

                if (method == "OPTIONS") {
                    writeCorsPreflight(sock)
                    return
                }

                if (rawPath == "/health" && method == "GET") {
                    val st = getStatus()
                    val body =
                        """{"ok":true,"modelLoaded":${st.modelLoaded},"model":${jsonQuote(st.modelName)}}"""
                    writeJsonResponse(sock, 200, body)
                    return
                }

                if (!verifyBearerAuth(expectedToken, headers["authorization"])) {
                    writeJsonError(sock, 401, "authentication_error", "Invalid or missing Bearer API key")
                    return
                }

                if (rawPath == "/v1/models" && method == "GET") {
                    val st = getStatus()
                    val ids = if (st.modelLoaded && st.modelName.isNotEmpty()) listOf(st.modelName) else emptyList()
                    writeJsonResponse(sock, 200, buildModelsListJson(ids))
                    return
                }

                if (rawPath == "/v1/chat/completions" && method == "POST") {
                    val contentLength = headers["content-length"]?.toIntOrNull()?.coerceIn(0, 2 * 1024 * 1024) ?: 0
                    val bodyBytes = ByteArray(contentLength)
                    var readTotal = 0
                    while (readTotal < contentLength) {
                        val n = input.read(bodyBytes, readTotal, contentLength - readTotal)
                        if (n <= 0) break
                        readTotal += n
                    }
                    val parsed = parseChatCompletionsBody(String(bodyBytes, 0, readTotal, StandardCharsets.UTF_8))
                    if (parsed == null) {
                        writeJsonError(sock, 400, "invalid_request_error", "Expected JSON with non-empty messages array")
                        return
                    }
                    if (!LLMEngineRuntime.isModelLoadedSync()) {
                        writeJsonError(sock, 503, "service_unavailable", "No LiteRT-LM model is currently loaded on the device")
                        return
                    }
                    executeCompletionOnRuntime(sock, parsed)
                    return
                }

                writeJsonError(sock, 404, "not_found", "Unknown endpoint: $rawPath")
            } catch (t: Throwable) {
                safeLogWarn("Client handler error: ${t.message}")
            }
        }
    }

    private fun executeCompletionOnRuntime(sock: Socket, req: ParsedOpenAiRequest) {
        val status = getStatus()
        val modelId = status.modelName.ifBlank { req.model.ifBlank { "litert-local" } }
        val cmplId = "chatcmpl-${UUID.randomUUID().toString().replace("-", "").take(12)}"
        val createdSec = System.currentTimeMillis() / 1000L

        if (req.stream) {
            val writer = BufferedWriter(OutputStreamWriter(sock.getOutputStream(), StandardCharsets.UTF_8))
            writer.write("HTTP/1.1 200 OK\r\n")
            writer.write("Content-Type: text/event-stream; charset=utf-8\r\n")
            writer.write("Cache-Control: no-cache\r\n")
            writer.write("Connection: close\r\n")
            writer.write(corsHeadersBlock())
            writer.write("\r\n")
            writer.flush()

            try {
                runBlocking {
                    LLMEngineRuntime.runOpenAiCompletionTurn(
                        systemInstruction = req.systemInstruction,
                        history = req.history,
                        userPrompt = req.userPrompt,
                        temperature = req.temperature,
                        topK = req.topK,
                        topP = req.topP,
                    ) { chunk ->
                        if (chunk.isNotEmpty()) {
                            writer.write(buildSseDeltaLine(cmplId, createdSec, modelId, chunk, finishReason = null))
                            writer.flush()
                        }
                    }
                }
                writer.write(buildSseDeltaLine(cmplId, createdSec, modelId, deltaContent = null, finishReason = "stop"))
                writer.write("data: [DONE]\n\n")
                writer.flush()
            } catch (t: Throwable) {
                val errChunk = """{"error":{"message":${jsonQuote(t.message ?: "Generation failed")}}}"""
                runCatching {
                    writer.write("data: $errChunk\n\n")
                    writer.write("data: [DONE]\n\n")
                    writer.flush()
                }
            }
            return
        }

        try {
            val fullText = runBlocking {
                LLMEngineRuntime.runOpenAiCompletionTurn(
                    systemInstruction = req.systemInstruction,
                    history = req.history,
                    userPrompt = req.userPrompt,
                    temperature = req.temperature,
                    topK = req.topK,
                    topP = req.topP,
                    onDelta = {},
                )
            }
            val body = buildCompletionJson(cmplId, createdSec, modelId, fullText)
            writeJsonResponse(sock, 200, body)
        } catch (t: Throwable) {
            val code = if (t.message?.contains("BUSY") == true) 429 else 500
            writeJsonError(sock, code, "engine_error", t.message ?: "Completion failed")
        }
    }

    private fun readHttpHeaderBytes(input: BufferedInputStream): ByteArray? {
        val buf = ArrayList<Byte>(512)
        var tail = 0
        while (buf.size < 32768) {
            val b = input.read()
            if (b < 0) return null
            buf.add(b.toByte())
            tail = ((tail shl 8) or (b and 0xFF))
            if (tail == 0x0D0A0D0A) {
                return buf.toByteArray()
            }
        }
        return null
    }

    private fun corsHeadersBlock(): String =
        "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Headers: Authorization, Content-Type\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"

    private fun writeCorsPreflight(sock: Socket) {
        val out = sock.getOutputStream()
        val resp = "HTTP/1.1 204 No Content\r\n${corsHeadersBlock()}Connection: close\r\n\r\n"
        out.write(resp.toByteArray(StandardCharsets.UTF_8))
        out.flush()
    }

    private fun writeJsonResponse(sock: Socket, status: Int, jsonBody: String) {
        val payload = jsonBody.toByteArray(StandardCharsets.UTF_8)
        val header =
            "HTTP/1.1 $status ${if (status == 200) "OK" else "Error"}\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: ${payload.size}\r\n" +
                corsHeadersBlock() +
                "Connection: close\r\n\r\n"
        val out = sock.getOutputStream()
        out.write(header.toByteArray(StandardCharsets.UTF_8))
        out.write(payload)
        out.flush()
    }

    private fun writeJsonError(sock: Socket, status: Int, type: String, message: String) {
        val body = """{"error":{"message":${jsonQuote(message)},"type":${jsonQuote(type)}}}"""
        writeJsonResponse(sock, status, body)
    }

    private fun safeLogWarn(message: String) {
        runCatching { Log.w(TAG, message) }
    }

    private fun jsonQuote(value: String): String {
        val sb = StringBuilder(value.length + 4)
        sb.append('"')
        for (ch in value) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> if (ch.code < 0x20) {
                    sb.append(String.format("\\u%04x", ch.code))
                } else {
                    sb.append(ch)
                }
            }
        }
        sb.append('"')
        return sb.toString()
    }

    private fun resolveLocalLanIp(): String? {
        return runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            while (interfaces.hasMoreElements()) {
                val nif = interfaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        return@runCatching addr.hostAddress
                    }
                }
            }
            null
        }.getOrNull()
    }

    internal fun sanitizePort(port: Int): Int =
        if (port in 1024..65535) port else DEFAULT_PORT

    internal fun verifyBearerAuth(expected: String, authHeader: String?): Boolean {
        if (expected.isBlank()) return true
        val raw = authHeader?.trim().orEmpty()
        if (!raw.startsWith("Bearer ", ignoreCase = true)) return false
        return raw.substring(7).trim() == expected
    }

    internal fun buildModelsListJson(modelIds: List<String>): String {
        val now = System.currentTimeMillis() / 1000L
        val items = modelIds.joinToString(",") { id ->
            """{"id":${jsonQuote(id)},"object":"model","created":$now,"owned_by":"aotg-litertlm"}"""
        }
        return """{"object":"list","data":[$items]}"""
    }

    internal fun buildSseDeltaLine(
        id: String,
        createdSec: Long,
        model: String,
        deltaContent: String?,
        finishReason: String?
    ): String {
        val deltaJson = if (deltaContent != null) """{"content":${jsonQuote(deltaContent)}}""" else "{}"
        val finishJson = if (finishReason != null) jsonQuote(finishReason) else "null"
        val json = """{"id":${jsonQuote(id)},"object":"chat.completion.chunk","created":$createdSec,"model":${jsonQuote(model)},"choices":[{"index":0,"delta":$deltaJson,"finish_reason":$finishJson}]}"""
        return "data: $json\n\n"
    }

    internal fun buildCompletionJson(
        id: String,
        createdSec: Long,
        model: String,
        content: String
    ): String {
        return """{"id":${jsonQuote(id)},"object":"chat.completion","created":$createdSec,"model":${jsonQuote(model)},"choices":[{"index":0,"message":{"role":"assistant","content":${jsonQuote(content)}},"finish_reason":"stop"}]}"""
    }

    @Suppress("UNCHECKED_CAST")
    internal fun parseChatCompletionsBody(rawJson: String): ParsedOpenAiRequest? {
        if (rawJson.isBlank()) return null
        val obj = runCatching { MiniJsonReader(rawJson).parse() as? Map<String, Any?> }.getOrNull()
            ?: return null
        val messages = obj["messages"] as? List<*> ?: return null
        if (messages.isEmpty()) return null

        val systemParts = ArrayList<String>()
        val nonSystem = ArrayList<Pair<String, String>>()
        for (rawMsg in messages) {
            val m = rawMsg as? Map<*, *> ?: continue
            val role = (m["role"] as? String)?.trim()?.lowercase() ?: "user"
            val content = extractTextContent(m["content"]).trim()
            if (content.isEmpty()) continue
            if (role == "system") {
                systemParts.add(content)
            } else {
                nonSystem.add(role to content)
            }
        }
        if (nonSystem.isEmpty()) return null

        val userPrompt = nonSystem.last().second
        val history = if (nonSystem.size > 1) nonSystem.dropLast(1) else emptyList()
        val tempNum = (obj["temperature"] as? Number)?.toDouble()
        val temp = if (tempNum != null && tempNum.isFinite()) tempNum.coerceIn(0.0, 2.0) else 0.7
        val topKNum = (obj["top_k"] as? Number)?.toInt()
        val topK = topKNum?.takeIf { it in 1..200 }
        val topPNum = (obj["top_p"] as? Number)?.toDouble()
        val topP = if (topPNum != null && topPNum.isFinite()) topPNum.coerceIn(0.05, 1.0) else null

        return ParsedOpenAiRequest(
            model = (obj["model"] as? String)?.trim().orEmpty(),
            systemInstruction = systemParts.joinToString("\n").takeIf { it.isNotEmpty() },
            history = history,
            userPrompt = userPrompt,
            stream = obj["stream"] as? Boolean ?: false,
            temperature = temp,
            topK = topK,
            topP = topP
        )
    }

    private fun extractTextContent(raw: Any?): String {
        if (raw is String) return raw
        if (raw is List<*>) {
            val sb = StringBuilder()
            for (item in raw) {
                val part = item as? Map<*, *> ?: continue
                if (part["type"] == "text") {
                    if (sb.isNotEmpty()) sb.append('\n')
                    sb.append((part["text"] as? String).orEmpty())
                }
            }
            return sb.toString()
        }
        return ""
    }

    private class MiniJsonReader(private val input: String) {
        private var pos = 0

        fun parse(): Any? {
            val v = readValue(0)
            skipWs()
            if (pos != input.length) throw IllegalArgumentException("Trailing JSON content")
            return v
        }

        private fun skipWs() {
            while (pos < input.length && input[pos] in charArrayOf(' ', '\t', '\r', '\n')) {
                pos++
            }
        }

        private fun readValue(depth: Int): Any? {
            if (depth > 64) throw IllegalArgumentException("JSON nesting too deep")
            skipWs()
            if (pos >= input.length) throw IllegalArgumentException("Unexpected EOF")
            return when (val ch = input[pos]) {
                '{' -> readObject(depth)
                '[' -> readArray(depth)
                '"' -> readString()
                't' -> expectLiteral("true", true)
                'f' -> expectLiteral("false", false)
                'n' -> expectLiteral("null", null)
                '-', in '0'..'9' -> readNumber()
                else -> throw IllegalArgumentException("Unexpected char '$ch' at $pos")
            }
        }

        private fun readObject(depth: Int): Map<String, Any?> {
            pos++ // '{'
            skipWs()
            val map = LinkedHashMap<String, Any?>()
            if (pos < input.length && input[pos] == '}') {
                pos++
                return map
            }
            while (true) {
                skipWs()
                if (pos >= input.length || input[pos] != '"') {
                    throw IllegalArgumentException("Expected object key at $pos")
                }
                val key = readString()
                skipWs()
                if (pos >= input.length || input[pos] != ':') {
                    throw IllegalArgumentException("Expected ':' at $pos")
                }
                pos++
                map[key] = readValue(depth + 1)
                skipWs()
                if (pos < input.length && input[pos] == ',') {
                    pos++
                } else if (pos < input.length && input[pos] == '}') {
                    pos++
                    return map
                } else {
                    throw IllegalArgumentException("Expected ',' or '}' at $pos")
                }
            }
        }

        private fun readArray(depth: Int): List<Any?> {
            pos++ // '['
            skipWs()
            val list = ArrayList<Any?>()
            if (pos < input.length && input[pos] == ']') {
                pos++
                return list
            }
            while (true) {
                list.add(readValue(depth + 1))
                skipWs()
                if (pos < input.length && input[pos] == ',') {
                    pos++
                } else if (pos < input.length && input[pos] == ']') {
                    pos++
                    return list
                } else {
                    throw IllegalArgumentException("Expected ',' or ']' at $pos")
                }
            }
        }

        private fun readString(): String {
            pos++ // '"'
            val sb = StringBuilder()
            while (pos < input.length) {
                val ch = input[pos++]
                if (ch == '"') return sb.toString()
                if (ch == '\\') {
                    if (pos >= input.length) throw IllegalArgumentException("Unterminated escape")
                    when (val esc = input[pos++]) {
                        '"', '\\', '/' -> sb.append(esc)
                        'b' -> sb.append('\b')
                        'f' -> sb.append('\u000C')
                        'n' -> sb.append('\n')
                        'r' -> sb.append('\r')
                        't' -> sb.append('\t')
                        'u' -> {
                            if (pos + 4 > input.length) throw IllegalArgumentException("Invalid \\u escape")
                            val code = input.substring(pos, pos + 4).toInt(16)
                            pos += 4
                            sb.append(code.toChar())
                        }
                        else -> throw IllegalArgumentException("Invalid escape '\\$esc'")
                    }
                } else {
                    sb.append(ch)
                }
            }
            throw IllegalArgumentException("Unterminated string")
        }

        private fun expectLiteral(literal: String, value: Any?): Any? {
            if (!input.startsWith(literal, pos)) {
                throw IllegalArgumentException("Expected $literal at $pos")
            }
            pos += literal.length
            return value
        }

        private fun readNumber(): Number {
            val start = pos
            if (input[pos] == '-') pos++
            while (pos < input.length && input[pos] in '0'..'9') pos++
            if (pos < input.length && input[pos] == '.') {
                pos++
                while (pos < input.length && input[pos] in '0'..'9') pos++
            }
            if (pos < input.length && (input[pos] == 'e' || input[pos] == 'E')) {
                pos++
                if (pos < input.length && (input[pos] == '+' || input[pos] == '-')) pos++
                while (pos < input.length && input[pos] in '0'..'9') pos++
            }
            return input.substring(start, pos).toDouble()
        }
    }
}
