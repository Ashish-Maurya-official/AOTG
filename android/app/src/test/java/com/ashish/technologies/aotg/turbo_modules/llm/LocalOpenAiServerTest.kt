package com.ashish.technologies.aotg.turbo_modules.llm

import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.Socket
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalOpenAiServerTest {

    @After
    fun tearDown() {
        LocalOpenAiServer.stop()
    }

    @Test
    fun parsesOpenAiRequestsVerifyAuthAndFormatsSse() {
        assertEquals(11435, LocalOpenAiServer.sanitizePort(80))
        assertEquals(12345, LocalOpenAiServer.sanitizePort(12345))

        assertTrue(LocalOpenAiServer.verifyBearerAuth("secret-1", "Bearer secret-1"))
        assertFalse(LocalOpenAiServer.verifyBearerAuth("secret-1", "Bearer wrong"))
        assertFalse(LocalOpenAiServer.verifyBearerAuth("secret-1", null))

        val parsed = LocalOpenAiServer.parseChatCompletionsBody(
            """
            {
              "model": "gemma-4",
              "stream": true,
              "temperature": 0.4,
              "top_k": 32,
              "top_p": 0.9,
              "messages": [
                {"role": "system", "content": "Be terse."},
                {"role": "user", "content": "Hi"},
                {"role": "assistant", "content": "Hello!"},
                {"role": "user", "content": [{"type": "text", "text": "2+2?"}]}
              ]
            }
            """.trimIndent()
        )
        assertNotNull(parsed)
        assertEquals("Be terse.", parsed!!.systemInstruction)
        assertEquals(2, parsed.history.size)
        assertEquals("2+2?", parsed.userPrompt)
        assertTrue(parsed.stream)
        assertEquals(0.4, parsed.temperature, 0.001)
        assertEquals(32, parsed.topK)
        assertEquals(0.9, parsed.topP!!, 0.001)

        assertNull(LocalOpenAiServer.parseChatCompletionsBody("""{"messages":[]}"""))

        val modelsJson = LocalOpenAiServer.buildModelsListJson(listOf("gemma-4-E2B"))
        assertTrue(modelsJson.contains("gemma-4-E2B"))

        val sse = LocalOpenAiServer.buildSseDeltaLine("chatcmpl-1", 1000L, "gemma-4", "Hello", null)
        assertTrue(sse.startsWith("data: "))
        assertTrue(sse.contains("Hello"))
        assertTrue(sse.endsWith("\n\n"))
    }

    @Test
    fun localhostServerEnforcesBearerAuthAndRespondsToHealthAndModels() {
        val port = 18435
        val started = LocalOpenAiServer.start(port, allowLan = false, bearerToken = "aotg-test-tok")
        assertTrue(started.isSuccess)
        assertTrue(LocalOpenAiServer.getStatus().running)

        // 1. /health succeeds without Bearer auth
        val healthResp = sendRawHttp(port, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        assertTrue(healthResp.contains("200 OK"))
        assertTrue(healthResp.contains("\"ok\":true"))

        // 2. /v1/models rejects missing Bearer token with 401
        val unauthResp = sendRawHttp(port, "GET /v1/models HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        assertTrue(unauthResp.contains("401"))

        // 3. /v1/models accepts matching Bearer token
        val authResp = sendRawHttp(
            port,
            "GET /v1/models HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer aotg-test-tok\r\nConnection: close\r\n\r\n"
        )
        assertTrue(authResp.contains("200 OK"))
        assertTrue(authResp.contains("\"object\":\"list\""))

        assertTrue(LocalOpenAiServer.stop())
        assertFalse(LocalOpenAiServer.getStatus().running)
    }

    private fun sendRawHttp(port: Int, rawRequest: String): String {
        Socket("127.0.0.1", port).use { sock ->
            sock.soTimeout = 3000
            val out = OutputStreamWriter(sock.getOutputStream())
            out.write(rawRequest)
            out.flush()
            val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
            return reader.readText()
        }
    }
}
