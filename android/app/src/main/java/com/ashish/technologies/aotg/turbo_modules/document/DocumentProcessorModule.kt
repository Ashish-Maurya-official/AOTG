package com.ashish.technologies.aotg.turbo_modules.document

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Log
import com.ashish.technologies.aotg.NativeDocumentProcessorSpec
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import com.ashish.technologies.aotg.turbo_modules.llm.UriUtils
import com.ashish.technologies.aotg.turbo_modules.rag.PdfIngestor
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import kotlinx.coroutines.*
import kotlinx.coroutines.tasks.await
import org.apache.poi.extractor.ExtractorFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.URLConnection
import java.util.concurrent.atomic.AtomicBoolean

class DocumentProcessorModule(
    private val reactContext: ReactApplicationContext
) : NativeDocumentProcessorSpec(reactContext) {

    companion object {
        const val NAME = "DocumentProcessor"
        private const val TAG = "DocumentProcessorModule"

        // Safety Limits
        private const val MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024L // 50 MB
        private const val MAX_PDF_PAGES = 500
        private const val MAX_OCR_PAGES = 50 // Limit expensive OCR
    }

    private val coroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val isCancelled = AtomicBoolean(false)
    private var listenerCount = 0

    init {
        // Initialize PDFBox on Android
        PDFBoxResourceLoader.init(reactContext.applicationContext)
    }

    override fun getName(): String = NAME

    private fun queryContentDisplayName(uri: Uri): String? {
        return runCatching {
            reactContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0 && !cursor.isNull(idx)) cursor.getString(idx) else null
                } else {
                    null
                }
            }
        }.getOrNull()
    }

    override fun processDocument(filePath: String, optionsJson: String, promise: Promise) {
        isCancelled.set(false)
        coroutineScope.launch {
            var tempCopiedFile: File? = null
            var leasedPath: String? = null
            try {
                val file: File = if (filePath.startsWith("content://")) {
                    val contentUri = Uri.parse(filePath)
                    val directPath = UriUtils.getPath(reactContext, contentUri)
                    val directFile = directPath?.let { File(it) }?.takeIf {
                        it.exists() && it.isFile && it.canRead() &&
                            runCatching { FileInputStream(it).use { true } }.getOrDefault(false)
                    }
                    if (directFile != null) {
                        directFile
                    } else {
                        val displayName = queryContentDisplayName(contentUri) ?: "document"
                        AppCacheManager.copyStreamToMediaTemp(reactContext, contentUri, displayName).also {
                            tempCopiedFile = it
                        }
                    }
                } else {
                    AppCacheManager.resolveLocalFile(filePath) ?: File(filePath)
                }

                if (!file.exists() || !file.isFile) {
                    promise.resolve(createErrorResult("DOCUMENT_NOT_FOUND", "File not found at ${file.path}"))
                    return@launch
                }
                if (!file.canRead()) {
                    promise.resolve(createErrorResult("DOCUMENT_PERMISSION_DENIED", "Cannot read file at ${file.path}"))
                    return@launch
                }
                if (file.length() > MAX_FILE_SIZE_BYTES) {
                    promise.resolve(createErrorResult("DOCUMENT_TOO_LARGE", "File exceeds 50MB limit"))
                    return@launch
                }

                leasedPath = file.absolutePath
                AppCacheManager.acquirePathLease(leasedPath)

                val optionsObj = runCatching {
                    if (optionsJson.isNotBlank()) JSONObject(optionsJson) else JSONObject()
                }.getOrDefault(JSONObject())
                val mimeType = detectMimeType(file)
                sendProgress("Detected file type: $mimeType", 0.05)

                val resultJson = when {
                    mimeType == "text/html" || mimeType == "application/xhtml+xml" -> {
                        processHtml(file)
                    }
                    mimeType == "application/xml" || mimeType == "text/xml" -> {
                        processXml(file)
                    }
                    mimeType == "application/rtf" || mimeType == "text/rtf" -> {
                        processRtf(file)
                    }
                    mimeType.startsWith("text/") || mimeType == "application/json" || mimeType == "text/csv" -> {
                        processPlainText(file, mimeType)
                    }
                    mimeType == "message/rfc822" -> {
                        processEml(file)
                    }
                    mimeType == "application/pdf" -> {
                        processPdf(file, optionsObj)
                    }
                    mimeType.contains("openxmlformats-officedocument") || mimeType == "application/msword" || mimeType == "application/vnd.ms-excel" || mimeType == "application/vnd.ms-powerpoint" -> {
                        processOoxml(file, mimeType)
                    }
                    else -> {
                        createErrorResult("DOCUMENT_UNSUPPORTED", "Unsupported document type: $mimeType")
                    }
                }
                
                if (isCancelled.get()) {
                    promise.resolve(createErrorResult("DOCUMENT_CANCELLED", "Processing was cancelled"))
                } else {
                    promise.resolve(resultJson)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Document processing error", e)
                promise.resolve(createErrorResult("DOCUMENT_PROCESSING_FAILED", e.message ?: "Unknown error"))
            } finally {
                if (!leasedPath.isNullOrBlank()) {
                    AppCacheManager.releasePathLease(leasedPath)
                }
                tempCopiedFile?.delete()
            }
        }
    }

    override fun cancelProcessing(promise: Promise) {
        isCancelled.set(true)
        promise.resolve(true)
    }

    override fun addListener(eventName: String) {
        listenerCount++
    }

    override fun removeListeners(count: Double) {
        listenerCount -= count.toInt()
        if (listenerCount < 0) listenerCount = 0
    }

    private fun sendProgress(message: String, progress: Double) {
        if (listenerCount > 0 && reactContext.hasActiveReactInstance()) {
            val map = Arguments.createMap()
            map.putString("message", message)
            map.putDouble("progress", progress)
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                ?.emit("onDocumentProgress", map)
        }
    }

    private fun detectMimeType(file: File): String {
        val extension = file.extension.lowercase()
        return when (extension) {
            "pdf" -> "application/pdf"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            "doc" -> "application/msword"
            "xls" -> "application/vnd.ms-excel"
            "ppt" -> "application/vnd.ms-powerpoint"
            "eml" -> "message/rfc822"
            "msg" -> "application/vnd.ms-outlook"
            "csv" -> "text/csv"
            "json" -> "application/json"
            "txt", "md", "log" -> "text/plain"
            "html", "htm", "xhtml" -> "text/html"
            "xml" -> "application/xml"
            "rtf" -> "application/rtf"
            else -> {
                val fromStream = URLConnection.guessContentTypeFromStream(FileInputStream(file).apply {
                    // Only read signature
                })
                fromStream ?: URLConnection.guessContentTypeFromName(file.name) ?: "application/octet-stream"
            }
        }
    }

    // --- Processors ---

    private fun processPlainText(file: File, mimeType: String = "text/plain"): String {
        sendProgress("Reading text file...", 0.5)
        val text = file.readText(Charsets.UTF_8) // Best effort UTF-8
        return createSuccessResult(text, mimeType, 1)
    }

    private fun processHtml(file: File): String {
        sendProgress("Extracting clean text from HTML...", 0.5)
        val raw = file.readText(Charsets.UTF_8)
        val cleaned = PdfIngestor.extractReadableHtml(raw)
        return createSuccessResult(cleaned, "text/html", 1)
    }

    private fun processXml(file: File): String {
        sendProgress("Parsing XML document...", 0.5)
        val raw = file.readText(Charsets.UTF_8)
        val cleaned = PdfIngestor.stripXmlTags(raw)
        return createSuccessResult(cleaned, "application/xml", 1)
    }

    private fun processRtf(file: File): String {
        sendProgress("Extracting text from RTF...", 0.5)
        val raw = file.readText(Charsets.UTF_8)
        val cleaned = PdfIngestor.extractRtfPlainText(raw)
        return createSuccessResult(cleaned, "application/rtf", 1)
    }

    private fun processEml(file: File): String {
        sendProgress("Parsing EML file...", 0.5)
        // Simple EML parsing (headers + body)
        val lines = file.readLines(Charsets.UTF_8)
        val extracted = java.lang.StringBuilder()
        var inBody = false
        for (line in lines) {
            if (isCancelled.get()) break
            if (!inBody && line.isBlank()) {
                inBody = true
                continue
            }
            if (!inBody && (line.startsWith("From:") || line.startsWith("To:") || line.startsWith("Subject:") || line.startsWith("Date:"))) {
                extracted.append(line).append("\n")
            } else if (inBody && !line.startsWith("--")) {
                // Heuristic to skip MIME boundaries, very rough but works for plain text bodies
                extracted.append(line).append("\n")
            }
        }
        return createSuccessResult(extracted.toString(), "message/rfc822", 1)
    }

    private fun processOoxml(file: File, mimeType: String): String {
        // Reject legacy binary formats cleanly
        if (mimeType == "application/msword" || mimeType == "application/vnd.ms-excel" || mimeType == "application/vnd.ms-powerpoint" || file.extension.lowercase() in listOf("doc", "xls", "ppt")) {
            return createErrorResult("DOCUMENT_UNSUPPORTED", "Legacy Office formats (.doc, .xls, .ppt) are not supported. Please save as .docx, .xlsx, or .pptx.")
        }
        
        sendProgress("Extracting Office document...", 0.2)
        val extracted = java.lang.StringBuilder()
        
        try {
            FileInputStream(file).use { fis ->
                ExtractorFactory.createExtractor(fis).use { extractor ->
                    val text = extractor.text
                    extracted.append(text)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "POI extraction failed", e)
            return createErrorResult("DOCUMENT_PROCESSING_FAILED", "Failed to parse Office document structure: ${e.message}")
        }
        
        return createSuccessResult(extracted.toString(), mimeType, 1)
    }

    private suspend fun processPdf(file: File, options: JSONObject): String {
        sendProgress("Opening PDF...", 0.1)
        val warnings = mutableListOf<String>()
        val renderPageImages = options.optBoolean("renderPageImages", false)
        val maxRenderedPages = options.optInt("maxRenderedPages", 3).coerceIn(1, 5)
        val renderedPagePaths = mutableListOf<String>()
        
        // 1. Try PDFBox for text extraction
        var pdDocument: PDDocument? = null
        val pageTextMap = mutableMapOf<Int, String>()
        var totalPages = 0
        
        try {
            pdDocument = PDDocument.load(file)
            totalPages = pdDocument.numberOfPages
            
            if (totalPages > MAX_PDF_PAGES) {
                return createErrorResult("DOCUMENT_TOO_LARGE", "PDF exceeds $MAX_PDF_PAGES pages")
            }
            
            val stripper = PDFTextStripper()
            for (i in 1..totalPages) {
                if (isCancelled.get()) break
                stripper.startPage = i
                stripper.endPage = i
                val normalized = PdfIngestor.normalizeExtractedPageText(stripper.getText(pdDocument))
                if (!PdfIngestor.needsOcrFallback(normalized)) {
                    pageTextMap[i] = normalized
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "PDFBox extraction failed", e)
            warnings.add("Text extraction failed, falling back to OCR completely")
        } finally {
            pdDocument?.close()
        }
        
        if (isCancelled.get()) return createErrorResult("DOCUMENT_CANCELLED", "Cancelled")
        
        // 2. Fallback to OCR / optional page image capture for low-text pages
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        var ocrPagesCount = 0
        val finalPageTexts = ArrayList<String>(totalPages.coerceAtLeast(1))
        val pageNumbers = ArrayList<Int>(totalPages.coerceAtLeast(1))
        
        try {
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                val renderer = PdfRenderer(pfd)
                if (totalPages == 0) totalPages = renderer.pageCount
                if (totalPages > MAX_PDF_PAGES) {
                     return createErrorResult("DOCUMENT_TOO_LARGE", "PDF exceeds $MAX_PDF_PAGES pages")
                }
                
                for (i in 0 until totalPages) {
                    if (isCancelled.get()) break
                    val pageNum = i + 1
                    pageNumbers.add(pageNum)

                    val existingText = pageTextMap[pageNum]
                    if (existingText != null) {
                        finalPageTexts.add(existingText)
                    } else {
                        if (ocrPagesCount >= MAX_OCR_PAGES) {
                            warnings.add("OCR limit reached, skipped page $pageNum")
                            finalPageTexts.add("")
                            continue
                        }
                        
                        sendProgress("Scanning page $pageNum...", 0.1 + (0.85 * i / totalPages.coerceAtLeast(1)))
                        
                        val page = renderer.openPage(i)
                        val maxSide = 1280f
                        val scale = minOf(2.0f, maxSide / maxOf(page.width, page.height).coerceAtLeast(1))
                        val width = (page.width * scale).toInt().coerceAtLeast(1)
                        val height = (page.height * scale).toInt().coerceAtLeast(1)
                        
                        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                        bitmap.eraseColor(android.graphics.Color.WHITE)
                        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        page.close()
                        
                        ocrPagesCount++

                        if (renderPageImages && renderedPagePaths.size < maxRenderedPages) {
                            runCatching {
                                val tempFile = File(AppCacheManager.getMediaTempDir(reactContext), "pdf_p${pageNum}_${System.currentTimeMillis()}.png")
                                tempFile.outputStream().use { out ->
                                    bitmap.compress(Bitmap.CompressFormat.PNG, 92, out)
                                }
                                renderedPagePaths.add(tempFile.absolutePath)
                            }
                        }
                        
                        try {
                            val image = InputImage.fromBitmap(bitmap, 0)
                            val visionText = recognizer.process(image).await()
                            finalPageTexts.add(PdfIngestor.normalizeExtractedPageText(visionText.text))
                        } catch (e: Exception) {
                            Log.e(TAG, "OCR failed on page $pageNum", e)
                            warnings.add("Failed to scan page $pageNum")
                            finalPageTexts.add("")
                        } finally {
                            bitmap.recycle()
                        }
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "PdfRenderer failed", e)
            if (pageTextMap.isEmpty()) {
                return createErrorResult("DOCUMENT_PROCESSING_FAILED", "Failed to render PDF: ${e.message}")
            }
            for (i in 1..totalPages) {
                pageNumbers.add(i)
                finalPageTexts.add(pageTextMap[i].orEmpty())
            }
        }

        val cleanedPages = PdfIngestor.stripRepeatedPageHeadersAndFooters(finalPageTexts)
        val extractedText = StringBuilder()
        cleanedPages.forEachIndexed { idx, content ->
            val pNum = pageNumbers.getOrElse(idx) { idx + 1 }
            extractedText.append("[Page $pNum]\n")
            if (content.isNotBlank()) {
                extractedText.append(content).append("\n\n")
            } else {
                extractedText.append("\n")
            }
        }

        return createSuccessResult(
            extractedText.toString(),
            "application/pdf",
            totalPages,
            warnings,
            renderedPagePaths
        )
    }

    // --- Helpers ---

    private fun createSuccessResult(
        text: String,
        documentType: String,
        pageCount: Int,
        warnings: List<String> = emptyList(),
        renderedPagePaths: List<String> = emptyList(),
    ): String {
        val json = JSONObject()
        json.put("success", true)
        json.put("text", text)
        json.put("documentType", documentType)
        json.put("pageCount", pageCount)
        json.put("charCount", text.length)
        json.put("warnings", JSONArray(warnings))
        if (renderedPagePaths.isNotEmpty()) {
            json.put("renderedPagePaths", JSONArray(renderedPagePaths))
        }
        return json.toString()
    }

    private fun createErrorResult(errorCode: String, errorMessage: String): String {
        val json = JSONObject()
        json.put("success", false)
        json.put("errorCode", errorCode)
        json.put("errorMessage", errorMessage)
        return json.toString()
    }
}
