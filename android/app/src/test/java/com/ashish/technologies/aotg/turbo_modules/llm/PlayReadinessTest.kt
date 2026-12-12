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
            val bytes = byteArrayOf(1, 2, 3)
            val copy = ModelImporter.copy(bytes.inputStream(), -1, dir) { false }
            assertArrayEquals(bytes, copy.readBytes())
            assertThrows(IllegalStateException::class.java) {
                ModelImporter.copy(bytes.inputStream(), 4, dir) { false }
            }
            assertThrows(CancellationException::class.java) {
                ModelImporter.copy(bytes.inputStream(), 3, dir) { true }
            }
            assertEquals(listOf(copy), copy.parentFile!!.listFiles()!!.toList())
        } finally {
            dir.deleteRecursively()
        }
    }
}
