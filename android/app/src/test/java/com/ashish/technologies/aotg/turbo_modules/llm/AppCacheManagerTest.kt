package com.ashish.technologies.aotg.turbo_modules.llm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class AppCacheManagerTest {

    @Test
    fun evictLruSubdirectories_evictsOldestUnprotectedAndRespectsActiveLeasesAndAbort() {
        val root = createTempDirectory("aotg_lru_cache").toFile()
        try {
            val oldestDir = File(root, "model_a").apply { mkdirs() }
            val activeDir = File(root, "model_b").apply { mkdirs() }
            val newestDir = File(root, "model_c").apply { mkdirs() }

            val fA = File(oldestDir, "weights.bin").apply { writeBytes(ByteArray(400)) }
            val fB = File(activeDir, "weights.bin").apply { writeBytes(ByteArray(500)) }
            val fC = File(newestDir, "weights.bin").apply { writeBytes(ByteArray(300)) }

            fA.setLastModified(1_000L)
            oldestDir.setLastModified(1_000L)
            fB.setLastModified(2_000L)
            activeDir.setLastModified(2_000L)
            fC.setLastModified(3_000L)
            newestDir.setLastModified(3_000L)

            // Total is 1200 bytes; budget is 800 bytes; model_b is leased/protected
            AppCacheManager.acquireModelCacheLease("model_b")
            try {
                assertTrue(AppCacheManager.isModelCacheProtected("model_b"))
                val reclaimed = AppCacheManager.evictLruSubdirectories(
                    rootDir = root,
                    budgetBytes = 800L,
                    protectedDirNames = setOf("model_b"),
                )
                assertEquals(400L, reclaimed)
                assertFalse(oldestDir.exists())
                assertTrue(activeDir.exists())
                assertTrue(newestDir.exists())
            } finally {
                AppCacheManager.releaseModelCacheLease("model_b")
                assertFalse(AppCacheManager.isModelCacheProtected("model_b"))
            }

            // Abort signal stops eviction before deleting additional entries
            val extraOld = File(root, "model_d").apply { mkdirs() }
            File(extraOld, "weights.bin").apply { writeBytes(ByteArray(400)); setLastModified(500L) }
            extraOld.setLastModified(500L)
            val abortedReclaimed = AppCacheManager.evictLruSubdirectories(
                rootDir = root,
                budgetBytes = 100L,
                shouldAbort = { true },
            )
            assertEquals(0L, abortedReclaimed)
            assertTrue(extraOld.exists())
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun pathLeases_refCountAndProtectParentAndChildCleanly() {
        val root = createTempDirectory("aotg_path_lease").toFile()
        try {
            val uuidDir = File(root, "abc-123").apply { mkdirs() }
            val mediaFile = File(uuidDir, "photo.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            val pathUri = "file://${mediaFile.absolutePath}"

            AppCacheManager.acquirePathLease(pathUri)
            AppCacheManager.acquirePathLease(mediaFile.absolutePath)
            assertTrue(AppCacheManager.isPathProtected(mediaFile))
            assertTrue(AppCacheManager.isPathProtected(uuidDir))

            AppCacheManager.releasePathLease(pathUri)
            assertTrue(AppCacheManager.isPathProtected(mediaFile))

            AppCacheManager.releasePathLease(mediaFile.absolutePath)
            assertFalse(AppCacheManager.isPathProtected(mediaFile))
            assertFalse(AppCacheManager.isPathProtected(uuidDir))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun computeModelCacheKey_isDeterministicAndDistinctPerModel() {
        val k1 = AppCacheManager.computeModelCacheKey("/storage/emulated/0/Download/gemma.litertlm")
        val k2 = AppCacheManager.computeModelCacheKey("/storage/emulated/0/Download/gemma.litertlm")
        val k3 = AppCacheManager.computeModelCacheKey("/storage/emulated/0/Download/qwen.litertlm")
        assertEquals(k1, k2)
        assertFalse(k1 == k3)
        assertEquals(16, k1.length)
    }

    @Test
    fun extractAttachmentPathsFromJson_parsesSafelyAndHandlesInvalidJson() {
        assertEquals(
            listOf("file:///data/user/0/ai.aotg.mobile/files/chat_media/pic.jpg"),
            AppCacheManager.extractAttachmentPathsFromJson("""{"uri":"file:///data/user/0/ai.aotg.mobile/files/chat_media/pic.jpg","name":"pic.jpg"}""")
        )
        assertEquals(emptyList<String>(), AppCacheManager.extractAttachmentPathsFromJson(null))
        assertEquals(emptyList<String>(), AppCacheManager.extractAttachmentPathsFromJson("{invalid"))
        assertEquals(emptyList<String>(), AppCacheManager.extractAttachmentPathsFromJson("""{"name":"doc.pdf"}"""))
    }

    @Test
    fun resolveLocalFile_and_percentDecode_handleEncodedSpacesAndLiteralPercentPaths() {
        val root = createTempDirectory("aotg_uri_decode").toFile()
        try {
            val realFile = File(root, "Ashish Resume (2).pdf").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
            val literalPercentFile = File(root, "literal%20name.pdf").apply { writeBytes(byteArrayOf(5, 6)) }

            val fileUri = "file://${root.absolutePath}/Ashish%20Resume%20(2).pdf"
            val strippedEncodedPath = "${root.absolutePath}/Ashish%20Resume%20(2).pdf"

            val resolvedFromUri = AppCacheManager.resolveLocalFile(fileUri)
            val resolvedFromStripped = AppCacheManager.resolveLocalFile(strippedEncodedPath)
            val resolvedLiteral = AppCacheManager.resolveLocalFile(literalPercentFile.absolutePath)

            assertEquals(realFile.canonicalPath, resolvedFromUri?.canonicalPath)
            assertEquals(realFile.canonicalPath, resolvedFromStripped?.canonicalPath)
            assertEquals(literalPercentFile.canonicalPath, resolvedLiteral?.canonicalPath)
            assertEquals("C+++notes (1).pdf", AppCacheManager.percentDecode("C%2B%2B+notes%20(1).pdf"))
            assertEquals("100%real.pdf", AppCacheManager.percentDecode("100%real.pdf"))

            AppCacheManager.acquirePathLease(fileUri)
            try {
                assertTrue(AppCacheManager.isPathProtected(realFile))
            } finally {
                AppCacheManager.releasePathLease(fileUri)
                assertFalse(AppCacheManager.isPathProtected(realFile))
            }
        } finally {
            root.deleteRecursively()
        }
    }
}
