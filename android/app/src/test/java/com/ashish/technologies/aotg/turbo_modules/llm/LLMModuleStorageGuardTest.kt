package com.ashish.technologies.aotg.turbo_modules.llm

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class LLMModuleStorageGuardTest {

    @Test
    fun isInternalModelFile_distinguishesInternalVsExternalAndTraversalPaths() {
        val root = createTempDirectory("aotg_storage_guard").toFile()
        try {
            val modelsDir = File(root, "files/models").apply { mkdirs() }
            val externalDownloads = File(root, "Download").apply { mkdirs() }

            val internalFile = File(modelsDir, "gemma-4.litertlm")
            val externalFile = File(externalDownloads, "gemma-4.litertlm")
            val traversalFile = File(modelsDir, "../../Download/gemma-4.litertlm")

            assertTrue(LLMModule.isInternalModelFile(internalFile, modelsDir))
            assertFalse(LLMModule.isInternalModelFile(externalFile, modelsDir))
            assertFalse(LLMModule.isInternalModelFile(traversalFile, modelsDir))
        } finally {
            root.deleteRecursively()
        }
    }
}
