package com.ashish.technologies.aotg.turbo_modules.llm

import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.CancellationException

internal object ModelImporter {
    // The picker grants access to one stream. Never trust its display name as a path.
    fun copy(input: InputStream, length: Long, models: File, cancelled: () -> Boolean): File {
        val dir = File(models, "imports")
        check(dir.isDirectory || dir.mkdirs()) { "Cannot create the model import folder." }
        check(length <= dir.usableSpace) { "Free up space for the selected model and try again." }
        val part = File.createTempFile("model-", ".part", dir)
        try {
            val buffer = ByteArray(256 * 1024)
            var size = 0L
            part.outputStream().use { out ->
                while (true) {
                    if (cancelled()) throw CancellationException()
                    val count = input.read(buffer)
                    if (count < 0) break
                    out.write(buffer, 0, count)
                    size += count
                }
                out.fd.sync()
            }
            if (cancelled()) throw CancellationException()
            check(size > 0 && (length < 0 || size == length)) { "Empty or incomplete model file." }
            val destination = File(dir, "${part.nameWithoutExtension}.litertlm")
            Files.move(part.toPath(), destination.toPath(), StandardCopyOption.ATOMIC_MOVE)
            return destination
        } finally {
            part.delete()
        }
    }
}
