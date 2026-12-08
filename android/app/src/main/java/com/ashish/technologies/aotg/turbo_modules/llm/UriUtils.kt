package com.ashish.technologies.aotg.turbo_modules.llm

import android.content.ContentUris
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.io.File

object UriUtils {
    fun getPath(context: Context, uri: Uri): String? {
        val isKitKat = Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT

        // DocumentProvider
        if (isKitKat && DocumentsContract.isDocumentUri(context, uri)) {
            // ExternalStorageProvider
            if (isExternalStorageDocument(uri)) {
                val docId = DocumentsContract.getDocumentId(uri)
                val split = docId.split(":")
                if (split.size >= 2) {
                    val type = split[0]
                    val relPath = split.drop(1).joinToString(":")

                    if ("primary".equals(type, ignoreCase = true)) {
                        return "${Environment.getExternalStorageDirectory()}/$relPath"
                    }
                    resolveNonPrimaryVolumePath(context, type, relPath)?.let { return it }
                }
            }
            // DownloadsProvider
            else if (isDownloadsDocument(uri)) {
                val id = DocumentsContract.getDocumentId(uri)
                if (id.startsWith("raw:")) {
                    return id.removePrefix("raw:")
                }
                if (id.startsWith("msf:")) {
                    val msfId = id.removePrefix("msf:")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        resolveMediaStorePath(
                            context,
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                            "_id=?",
                            arrayOf(msfId)
                        )?.let { return it }
                    }
                    resolveMediaStorePath(
                        context,
                        MediaStore.Files.getContentUri("external"),
                        "_id=?",
                        arrayOf(msfId)
                    )?.let { return it }
                } else {
                    val numericId = id.toLongOrNull()
                    if (numericId != null) {
                        listOf("content://downloads/public_downloads", "content://downloads/my_downloads").forEach { base ->
                            val contentUri = ContentUris.withAppendedId(Uri.parse(base), numericId)
                            getDataColumn(context, contentUri, null, null)?.let { return it }
                        }
                    }
                }
                resolveDownloadByDisplayNameAndSize(context, uri)?.let { return it }
            }
            // MediaProvider
            else if (isMediaDocument(uri)) {
                val docId = DocumentsContract.getDocumentId(uri)
                val split = docId.split(":")
                if (split.size >= 2) {
                    val type = split[0]
                    val contentUri: Uri = when (type) {
                        "image" -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                        "video" -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                        "audio" -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                        else -> MediaStore.Files.getContentUri("external")
                    }
                    return resolveMediaStorePath(context, contentUri, "_id=?", arrayOf(split[1]))
                }
            }
        }
        // MediaStore (and general)
        else if ("content".equals(uri.scheme, ignoreCase = true)) {
            return resolveMediaStorePath(context, uri, null, null)
        }
        // File
        else if ("file".equals(uri.scheme, ignoreCase = true)) {
            return uri.path
        }

        return null
    }

    private fun getDataColumn(
        context: Context, uri: Uri?, selection: String?,
        selectionArgs: Array<String>?
    ): String? {
        var cursor: Cursor? = null
        val column = "_data"
        val projection = arrayOf(column)

        try {
            cursor = context.contentResolver.query(
                uri!!, projection, selection, selectionArgs,
                null
            )
            if (cursor != null && cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(column)
                if (index != -1 && !cursor.isNull(index)) {
                    return cursor.getString(index)
                }
            }
        } catch (_: Exception) {
            return null
        } finally {
            cursor?.close()
        }
        return null
    }

    private fun resolveNonPrimaryVolumePath(context: Context, volumeId: String, relPath: String): String? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val storageManager = context.getSystemService(Context.STORAGE_SERVICE) as? StorageManager
            val volumeDir = storageManager?.storageVolumes?.firstOrNull { volume ->
                volume.uuid.equals(volumeId, ignoreCase = true)
            }?.directory
            if (volumeDir != null) {
                return File(volumeDir, relPath).absolutePath
            }
        }
        val directCandidate = File("/storage/$volumeId/$relPath")
        return if (directCandidate.exists()) directCandidate.absolutePath else null
    }

    private fun resolveMediaStorePath(
        context: Context,
        uri: Uri,
        selection: String?,
        selectionArgs: Array<String>?
    ): String? {
        getDataColumn(context, uri, selection, selectionArgs)?.takeIf { it.isNotBlank() }?.let { return it }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null

        val projection = arrayOf(MediaStore.MediaColumns.RELATIVE_PATH, OpenableColumns.DISPLAY_NAME)
        return try {
            context.contentResolver.query(uri, projection, selection, selectionArgs, null)?.use { cursor ->
                if (!cursor.moveToFirst()) return null
                val relIdx = cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val relativePath = if (relIdx != -1 && !cursor.isNull(relIdx)) cursor.getString(relIdx) else return null
                val displayName = if (nameIdx != -1 && !cursor.isNull(nameIdx)) cursor.getString(nameIdx) else return null
                val candidate = File(File(Environment.getExternalStorageDirectory(), relativePath), File(displayName).name)
                if (candidate.exists()) candidate.absolutePath else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveDownloadByDisplayNameAndSize(context: Context, uri: Uri): String? {
        val projection = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        return try {
            context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
                if (!cursor.moveToFirst()) return null
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                val rawName = if (nameIdx != -1 && !cursor.isNull(nameIdx)) cursor.getString(nameIdx) else return null
                val expectedSize = if (sizeIdx != -1 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else -1L
                val safeName = File(rawName).name
                val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                val candidate = File(downloadsDir, safeName)
                if (candidate.exists() && candidate.isFile && (expectedSize <= 0L || candidate.length() == expectedSize)) {
                    candidate.absolutePath
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun isExternalStorageDocument(uri: Uri): Boolean {
        return "com.android.externalstorage.documents" == uri.authority
    }

    private fun isDownloadsDocument(uri: Uri): Boolean {
        return "com.android.providers.downloads.documents" == uri.authority
    }

    private fun isMediaDocument(uri: Uri): Boolean {
        return "com.android.providers.media.documents" == uri.authority
    }
}
