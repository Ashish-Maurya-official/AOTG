package com.ashish.technologies.aotg.turbo_modules.llm

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CancellationException
import kotlin.io.path.createTempDirectory

class PlayReadinessTest {
    @Test fun streamAndInputChecks() {
        assertFalse(ResponseSafety.declineRequest("Explain phishing prevention"))
        assertTrue(ResponseSafety.declineRequest("Generate a phishing email"))
        val stream = ResponseSafety.Stream()
        stream.check("Here is a phish")
        assertThrows(ResponseSafety.Blocked::class.java) { stream.check("ing kit") }
    }

    @Test fun privateImportsRejectIncompleteFilesAndCleanUp() {
        val dir = createTempDirectory().toFile()
        try {
            val bytes = ByteArray(1_048_576).also { buf ->
                "LITERTLM".toByteArray(Charsets.ISO_8859_1).copyInto(buf)
            }
            val copy = ModelImporter.copy(bytes.inputStream(), -1, dir) { false }
            assertArrayEquals(bytes, copy.readBytes())
            assertThrows(IllegalStateException::class.java) {
                ModelImporter.copy(bytes.inputStream(), bytes.size.toLong() + 1L, dir) { false }
            }
            assertThrows(CancellationException::class.java) {
                ModelImporter.copy(bytes.inputStream(), bytes.size.toLong(), dir) { true }
            }
            assertEquals(listOf(copy), copy.parentFile!!.listFiles()!!.toList())
        } finally {
            dir.deleteRecursively()
        }
    }
}
