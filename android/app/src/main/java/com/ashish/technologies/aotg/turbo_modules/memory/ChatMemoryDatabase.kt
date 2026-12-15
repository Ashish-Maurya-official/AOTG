package com.ashish.technologies.aotg.turbo_modules.memory

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import com.ashish.technologies.aotg.turbo_modules.rag.HybridRetriever
import com.ashish.technologies.aotg.turbo_modules.rag.IndexedChunk
import com.ashish.technologies.aotg.turbo_modules.rag.LiteRtEmbeddingEngine
import com.ashish.technologies.aotg.turbo_modules.rag.SentenceChunker
import com.ashish.technologies.aotg.turbo_modules.rag.Tokenizer
import com.ashish.technologies.aotg.turbo_modules.rag.VectorMath
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Local SQLite + FTS4 persistence for chat sessions, messages, and
 * cross-session user personalization/memory on Android.
 */
internal class ChatMemoryDatabase private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    private val appContext: Context = context.applicationContext

    companion object {
        private const val DB_NAME = "aotg_chat_memory.db"
        private const val DB_VERSION = 3
        private const val MAX_SESSIONS = 200
        private const val KEY_ACTIVE_SESSION_ID = "active_session_id"
        private const val KEY_LEGACY_MIGRATED = "legacy_v1_migrated"

        @Volatile
        private var instance: ChatMemoryDatabase? = null

        fun get(context: Context): ChatMemoryDatabase =
            instance ?: synchronized(this) {
                instance ?: ChatMemoryDatabase(context).also { instance = it }
            }
    }

    private data class IncognitoDocEntry(
        val id: String,
        val fileName: String,
        val mimeType: String,
        val sourceUri: String,
        val pageCount: Int,
        val charCount: Int,
        val createdAt: Long,
        val chunks: List<IndexedChunk>,
    )

    private data class IncognitoWebEntry(
        val url: String,
        val title: String,
        val textContent: String,
        val fetchedAt: Long,
        val expiresAt: Long,
    )

    private val incognitoDocsBySession = ConcurrentHashMap<String, MutableList<IncognitoDocEntry>>()
    private val incognitoWebByUrl = ConcurrentHashMap<String, IncognitoWebEntry>()

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.setForeignKeyConstraintsEnabled(true)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                title_locked INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                message_count INTEGER NOT NULL DEFAULT 0,
                last_preview TEXT NOT NULL DEFAULT '',
                model_name TEXT,
                backend TEXT,
                rolling_summary TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_chat_sessions_order ON chat_sessions(archived, pinned DESC, updated_at DESC)",
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS chat_messages (
                session_id TEXT NOT NULL,
                id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                role TEXT NOT NULL,
                text TEXT NOT NULL,
                attachment_json TEXT,
                model_name TEXT,
                backend TEXT,
                tool_activity_json TEXT,
                PRIMARY KEY (session_id, id),
                FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, seq)",
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_chat_messages_attachments ON chat_messages(attachment_json) WHERE attachment_json IS NOT NULL",
        )
        db.execSQL(
            "CREATE VIRTUAL TABLE IF NOT EXISTS chat_messages_fts USING fts4(session_id, title, body, notindexed=session_id, tokenize=unicode61)",
        )
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS personalization_profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                schema_version INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                auto_extract INTEGER NOT NULL DEFAULT 1,
                display_name TEXT NOT NULL DEFAULT '',
                role_or_context TEXT NOT NULL DEFAULT '',
                custom_instructions TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS user_memories (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                category TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_user_memories_order ON user_memories(pinned DESC, updated_at DESC)",
        )
        db.execSQL(
            "CREATE VIRTUAL TABLE IF NOT EXISTS user_memories_fts USING fts4(memory_id, text, notindexed=memory_id, tokenize=unicode61)",
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS session_documents (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                file_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                source_uri TEXT NOT NULL DEFAULT '',
                page_count INTEGER NOT NULL DEFAULT 1,
                char_count INTEGER NOT NULL DEFAULT 0,
                chunk_count INTEGER NOT NULL DEFAULT 0,
                summary TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_session_documents_session ON session_documents(session_id, created_at DESC)",
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS document_chunks (
                id TEXT PRIMARY KEY,
                doc_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                chunk_index INTEGER NOT NULL,
                page_label TEXT,
                text TEXT NOT NULL,
                token_count INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (doc_id) REFERENCES session_documents(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_document_chunks_session ON document_chunks(session_id, doc_id, chunk_index)",
        )
        db.execSQL(
            "CREATE VIRTUAL TABLE IF NOT EXISTS document_chunks_fts USING fts4(chunk_id, session_id, doc_id, text, notindexed=chunk_id, notindexed=session_id, notindexed=doc_id, tokenize=unicode61)",
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS chunk_embeddings (
                chunk_id TEXT PRIMARY KEY,
                dims INTEGER NOT NULL,
                vector BLOB NOT NULL,
                model_id TEXT NOT NULL,
                FOREIGN KEY (chunk_id) REFERENCES document_chunks(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS web_page_cache (
                url_hash TEXT PRIMARY KEY,
                session_id TEXT,
                url TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                text_content TEXT NOT NULL,
                fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_web_page_cache_session ON web_page_cache(session_id, expires_at DESC)",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Development-phase clean schema recreation (no legacy migration logic required).
        db.execSQL("DROP TABLE IF EXISTS chunk_embeddings")
        db.execSQL("DROP TABLE IF EXISTS document_chunks_fts")
        db.execSQL("DROP TABLE IF EXISTS document_chunks")
        db.execSQL("DROP TABLE IF EXISTS session_documents")
        db.execSQL("DROP TABLE IF EXISTS web_page_cache")
        db.execSQL("DROP TABLE IF EXISTS user_memories_fts")
        db.execSQL("DROP TABLE IF EXISTS user_memories")
        db.execSQL("DROP TABLE IF EXISTS personalization_profile")
        db.execSQL("DROP TABLE IF EXISTS chat_messages_fts")
        db.execSQL("DROP TABLE IF EXISTS chat_messages")
        db.execSQL("DROP TABLE IF EXISTS chat_sessions")
        db.execSQL("DROP TABLE IF EXISTS app_meta")
        onCreate(db)
    }

    fun migrateLegacyJson(
        sessionsJson: String,
        activeSessionId: String,
        personalizationJson: String,
    ): Boolean {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val alreadyMigrated = queryMeta(db, KEY_LEGACY_MIGRATED) == "1"
            val hasSessions = countRows(db, "chat_sessions") > 0

            if (!alreadyMigrated) {
                if (!hasSessions && sessionsJson.isNotBlank()) {
                    val arr = JSONArray(sessionsJson)
                    for (i in 0 until minOf(arr.length(), MAX_SESSIONS)) {
                        val obj = arr.optJSONObject(i) ?: continue
                        upsertSessionInternal(db, obj)
                    }
                    pruneSessionsInternal(db)
                }

                if (activeSessionId.isNotBlank() && queryMeta(db, KEY_ACTIVE_SESSION_ID).isNullOrEmpty()) {
                    setMetaInternal(db, KEY_ACTIVE_SESSION_ID, activeSessionId)
                }

                val hasProfile = countRows(db, "personalization_profile") > 0
                if (!hasProfile && personalizationJson.isNotBlank()) {
                    savePersonalizationInternal(db, JSONObject(personalizationJson))
                }

                setMetaInternal(db, KEY_LEGACY_MIGRATED, "1")
            }

            db.setTransactionSuccessful()
            return true
        } finally {
            db.endTransaction()
        }
    }

    fun listSessionIndexJson(): String {
        val db = readableDatabase
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                   message_count, last_preview, model_name, backend, rolling_summary
            FROM chat_sessions
            ORDER BY pinned DESC, updated_at DESC
            """.trimIndent(),
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                arr.put(cursorToSummaryJson(cursor))
            }
        }
        return arr.toString()
    }

    fun getSessionJson(sessionId: String): String {
        if (sessionId.isBlank()) return ""
        val db = readableDatabase
        val sessionObj: JSONObject = db.rawQuery(
            """
            SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                   message_count, last_preview, model_name, backend, rolling_summary
            FROM chat_sessions
            WHERE id = ?
            """.trimIndent(),
            arrayOf(sessionId),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return ""
            cursorToSummaryJson(cursor)
        }
        sessionObj.put("messages", loadMessagesForSession(db, sessionId))
        return sessionObj.toString()
    }

    fun exportAllSessionsJson(): String {
        val db = readableDatabase
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                   message_count, last_preview, model_name, backend, rolling_summary
            FROM chat_sessions
            ORDER BY updated_at DESC
            """.trimIndent(),
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val obj = cursorToSummaryJson(cursor)
                obj.put("messages", loadMessagesForSession(db, obj.getString("id")))
                arr.put(obj)
            }
        }
        return arr.toString()
    }

    fun upsertSessionJson(sessionJson: String): Boolean {
        val obj = JSONObject(sessionJson)
        val db = writableDatabase
        var prunedAttachments: Set<String> = emptySet()
        db.beginTransaction()
        try {
            upsertSessionInternal(db, obj)
            prunedAttachments = pruneSessionsInternal(db)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        cleanupUnreferencedAttachments(db, prunedAttachments)
        return true
    }

    fun updateSessionFieldsJson(sessionId: String, patchJson: String): String {
        if (sessionId.isBlank()) return ""
        val patch = JSONObject(patchJson)
        val db = writableDatabase
        db.beginTransaction()
        try {
            val existing = db.rawQuery(
                """
                SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                       message_count, last_preview, model_name, backend, rolling_summary
                FROM chat_sessions
                WHERE id = ?
                """.trimIndent(),
                arrayOf(sessionId),
            ).use { cursor ->
                if (!cursor.moveToFirst()) return ""
                cursorToSummaryJson(cursor)
            }

            val values = ContentValues()
            if (patch.has("title")) {
                val title = patch.optString("title").trim()
                if (title.isNotEmpty()) {
                    values.put("title", title)
                    existing.put("title", title)
                }
            }
            if (patch.has("titleLocked")) {
                val locked = if (patch.optBoolean("titleLocked")) 1 else 0
                values.put("title_locked", locked)
                existing.put("titleLocked", locked == 1)
            }
            if (patch.has("pinned")) {
                val pinned = if (patch.optBoolean("pinned")) 1 else 0
                values.put("pinned", pinned)
                existing.put("pinned", pinned == 1)
            }
            if (patch.has("archived")) {
                val archived = if (patch.optBoolean("archived")) 1 else 0
                values.put("archived", archived)
                existing.put("archived", archived == 1)
            }
            if (patch.has("rollingSummary")) {
                val summary = patch.optString("rollingSummary")
                values.put("rolling_summary", summary)
                existing.put("rollingSummary", summary)
            }
            if (patch.has("updatedAt")) {
                val updatedAt = patch.optLong("updatedAt", existing.optLong("updatedAt"))
                values.put("updated_at", updatedAt)
                existing.put("updatedAt", updatedAt)
            }

            if (values.size() > 0) {
                db.update("chat_sessions", values, "id = ?", arrayOf(sessionId))
                if (patch.has("title")) {
                    val messages = loadMessagesForSession(db, sessionId)
                    syncSessionFts(db, sessionId, existing.optString("title"), messages)
                }
            }

            db.setTransactionSuccessful()
            return existing.toString()
        } finally {
            db.endTransaction()
        }
    }

    fun deleteSession(sessionId: String): Boolean {
        if (sessionId.isBlank()) return false
        val db = writableDatabase
        var candidateUris: Set<String> = emptySet()
        var removed = 0
        incognitoDocsBySession.remove(sessionId)
        db.beginTransaction()
        try {
            candidateUris = collectSessionAttachmentUris(db, listOf(sessionId))
            db.delete("document_chunks_fts", "session_id = ?", arrayOf(sessionId))
            db.delete("web_page_cache", "session_id = ?", arrayOf(sessionId))
            db.delete("chat_messages_fts", "session_id = ?", arrayOf(sessionId))
            removed = db.delete("chat_sessions", "id = ?", arrayOf(sessionId))
            if (queryMeta(db, KEY_ACTIVE_SESSION_ID) == sessionId) {
                db.delete("app_meta", "key = ?", arrayOf(KEY_ACTIVE_SESSION_ID))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (removed > 0) {
            cleanupUnreferencedAttachments(db, candidateUris)
        }
        return removed > 0
    }

    fun clearAllSessions(): Boolean {
        incognitoDocsBySession.clear()
        incognitoWebByUrl.clear()
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("chunk_embeddings", null, null)
            db.delete("document_chunks_fts", null, null)
            db.delete("document_chunks", null, null)
            db.delete("session_documents", null, null)
            db.delete("web_page_cache", null, null)
            db.delete("chat_messages_fts", null, null)
            db.delete("chat_messages", null, null)
            db.delete("chat_sessions", null, null)
            db.delete("app_meta", "key = ?", arrayOf(KEY_ACTIVE_SESSION_ID))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        val chatMediaDir = AppCacheManager.getChatMediaDir(appContext)
        chatMediaDir.listFiles()?.forEach { file ->
            if (!AppCacheManager.isPathProtected(file)) {
                file.delete()
            }
        }
        return true
    }

    fun searchSessionsJson(query: String, includeArchived: Boolean): String {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            val all = JSONArray()
            val db = readableDatabase
            val whereClause = if (includeArchived) "" else "WHERE archived = 0"
            db.rawQuery(
                """
                SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                       message_count, last_preview, model_name, backend, rolling_summary
                FROM chat_sessions
                $whereClause
                ORDER BY pinned DESC, updated_at DESC
                """.trimIndent(),
                null,
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    all.put(cursorToSummaryJson(cursor))
                }
            }
            return all.toString()
        }

        val db = readableDatabase
        val matchedIds = linkedSetOf<String>()
        val tokens = Regex("[\\p{L}\\p{M}\\p{N}]+")
            .findAll(trimmed.take(200))
            .map { it.value.lowercase() }
            .distinct()
            .filter { it.isNotEmpty() }
            .take(8)
            .toList()

        if (tokens.isNotEmpty()) {
            val ftsTerms = tokens.joinToString(" AND ") { tok ->
                if (tok.length >= 2 && tok !in setOf("and", "or", "not", "near")) {
                    "$tok*"
                } else {
                    "\"$tok\""
                }
            }
            try {
                db.rawQuery(
                    "SELECT DISTINCT session_id FROM chat_messages_fts WHERE chat_messages_fts MATCH ?",
                    arrayOf(ftsTerms),
                ).use { cursor ->
                    while (cursor.moveToNext()) {
                        matchedIds.add(cursor.getString(0))
                    }
                }
            } catch (_: Exception) {
                // Fall back cleanly to parameterized LIKE matching below.
            }
        }

        val likePattern = "%${trimmed.lowercase()}%"
        val archiveFilter = if (includeArchived) "1=1" else "archived = 0"
        val out = JSONArray()
        if (matchedIds.isEmpty()) {
            db.rawQuery(
                """
                SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                       message_count, last_preview, model_name, backend, rolling_summary
                FROM chat_sessions
                WHERE $archiveFilter
                  AND (LOWER(title) LIKE ? OR LOWER(last_preview) LIKE ? OR LOWER(rolling_summary) LIKE ?)
                ORDER BY pinned DESC, updated_at DESC
                """.trimIndent(),
                arrayOf(likePattern, likePattern, likePattern),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    out.put(cursorToSummaryJson(cursor))
                }
            }
            return out.toString()
        }

        val placeholders = matchedIds.joinToString(",") { "?" }
        val args = arrayOf(likePattern, likePattern, likePattern) + matchedIds.toTypedArray()
        db.rawQuery(
            """
            SELECT id, title, title_locked, created_at, updated_at, pinned, archived,
                   message_count, last_preview, model_name, backend, rolling_summary
            FROM chat_sessions
            WHERE $archiveFilter
              AND (LOWER(title) LIKE ? OR LOWER(last_preview) LIKE ? OR LOWER(rolling_summary) LIKE ? OR id IN ($placeholders))
            ORDER BY pinned DESC, updated_at DESC
            """.trimIndent(),
            args,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                out.put(cursorToSummaryJson(cursor))
            }
        }
        return out.toString()
    }

    fun getActiveSessionId(): String = queryMeta(readableDatabase, KEY_ACTIVE_SESSION_ID) ?: ""

    fun setActiveSessionId(sessionId: String): Boolean {
        val db = writableDatabase
        db.beginTransaction()
        try {
            if (sessionId.isBlank()) {
                db.delete("app_meta", "key = ?", arrayOf(KEY_ACTIVE_SESSION_ID))
            } else {
                setMetaInternal(db, KEY_ACTIVE_SESSION_ID, sessionId)
            }
            db.setTransactionSuccessful()
            return true
        } finally {
            db.endTransaction()
        }
    }

    fun getPersonalizationJson(): String {
        val db = readableDatabase
        val obj = db.rawQuery(
            """
            SELECT schema_version, enabled, auto_extract, display_name, role_or_context, custom_instructions
            FROM personalization_profile
            WHERE id = 1
            """.trimIndent(),
            null,
        ).use { cursor ->
            if (!cursor.moveToFirst()) return ""
            JSONObject()
                .put("schemaVersion", cursor.getInt(0))
                .put("enabled", cursor.getInt(1) == 1)
                .put("autoExtract", cursor.getInt(2) == 1)
                .put("displayName", cursor.getString(3))
                .put("roleOrContext", cursor.getString(4))
                .put("customInstructions", cursor.getString(5))
        }

        val memories = JSONArray()
        db.rawQuery(
            """
            SELECT id, text, category, pinned, source, created_at, updated_at
            FROM user_memories
            ORDER BY pinned DESC, updated_at DESC
            """.trimIndent(),
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                memories.put(
                    JSONObject()
                        .put("id", cursor.getString(0))
                        .put("text", cursor.getString(1))
                        .put("category", cursor.getString(2))
                        .put("pinned", cursor.getInt(3) == 1)
                        .put("source", cursor.getString(4))
                        .put("createdAt", cursor.getLong(5))
                        .put("updatedAt", cursor.getLong(6)),
                )
            }
        }
        obj.put("memories", memories)
        return obj.toString()
    }

    fun savePersonalizationJson(stateJson: String): Boolean {
        val obj = JSONObject(stateJson)
        val db = writableDatabase
        db.beginTransaction()
        try {
            savePersonalizationInternal(db, obj)
            db.setTransactionSuccessful()
            return true
        } finally {
            db.endTransaction()
        }
    }

    private fun savePersonalizationInternal(db: SQLiteDatabase, obj: JSONObject) {
        val profileValues = ContentValues().apply {
            put("id", 1)
            put("schema_version", obj.optInt("schemaVersion", 1))
            put("enabled", if (obj.optBoolean("enabled", true)) 1 else 0)
            put("auto_extract", if (obj.optBoolean("autoExtract", true)) 1 else 0)
            put("display_name", obj.optString("displayName", ""))
            put("role_or_context", obj.optString("roleOrContext", ""))
            put("custom_instructions", obj.optString("customInstructions", ""))
        }
        db.insertWithOnConflict("personalization_profile", null, profileValues, SQLiteDatabase.CONFLICT_REPLACE)

        db.delete("user_memories_fts", null, null)
        db.delete("user_memories", null, null)

        val memories = obj.optJSONArray("memories") ?: return
        for (i in 0 until memories.length()) {
            val m = memories.optJSONObject(i) ?: continue
            val memId = m.optString("id").trim()
            val text = m.optString("text").trim()
            if (memId.isEmpty() || text.isEmpty()) continue
            val memValues = ContentValues().apply {
                put("id", memId)
                put("text", text)
                put("category", m.optString("category", "fact"))
                put("pinned", if (m.optBoolean("pinned", false)) 1 else 0)
                put("source", m.optString("source", "manual"))
                put("created_at", m.optLong("createdAt", System.currentTimeMillis()))
                put("updated_at", m.optLong("updatedAt", System.currentTimeMillis()))
            }
            db.insertWithOnConflict("user_memories", null, memValues, SQLiteDatabase.CONFLICT_REPLACE)
            db.insert(
                "user_memories_fts",
                null,
                ContentValues().apply {
                    put("memory_id", memId)
                    put("text", text)
                },
            )
        }
    }

    private fun upsertSessionInternal(db: SQLiteDatabase, obj: JSONObject) {
        val id = obj.optString("id").trim()
        if (id.isEmpty()) return
        val messages = obj.optJSONArray("messages") ?: JSONArray()
        val now = System.currentTimeMillis()
        var existingLocked = false
        var existingPinned = false
        var existingArchived = false
        var existingSummary = ""
        db.rawQuery(
            "SELECT title_locked, pinned, archived, rolling_summary FROM chat_sessions WHERE id = ?",
            arrayOf(id),
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                existingLocked = cursor.getInt(0) == 1
                existingPinned = cursor.getInt(1) == 1
                existingArchived = cursor.getInt(2) == 1
                existingSummary = cursor.getString(3)
            }
        }
        val title = obj.optString("title", "New Chat").ifBlank { "New Chat" }
        val lastPreview = obj.optString("lastPreview", "").ifBlank { deriveLastPreview(messages) }
        val messageCount = if (obj.has("messageCount")) obj.optInt("messageCount", messages.length()) else messages.length()

        val values = ContentValues().apply {
            put("id", id)
            put("title", title)
            put(
                "title_locked",
                if (if (obj.has("titleLocked")) obj.optBoolean("titleLocked", false) else existingLocked) 1 else 0,
            )
            put("created_at", obj.optLong("createdAt", now))
            put("updated_at", obj.optLong("updatedAt", now))
            put(
                "pinned",
                if (if (obj.has("pinned")) obj.optBoolean("pinned", false) else existingPinned) 1 else 0,
            )
            put(
                "archived",
                if (if (obj.has("archived")) obj.optBoolean("archived", false) else existingArchived) 1 else 0,
            )
            put("message_count", messageCount)
            put("last_preview", lastPreview)
            if (obj.has("modelName") && !obj.isNull("modelName")) {
                put("model_name", obj.optString("modelName"))
            } else {
                putNull("model_name")
            }
            if (obj.has("backend") && !obj.isNull("backend")) {
                put("backend", obj.optString("backend"))
            } else {
                putNull("backend")
            }
            put(
                "rolling_summary",
                if (obj.has("rollingSummary") && !obj.isNull("rollingSummary")) {
                    obj.optString("rollingSummary", "")
                } else {
                    existingSummary
                },
            )
        }
        db.insertWithOnConflict("chat_sessions", null, values, SQLiteDatabase.CONFLICT_REPLACE)

        db.delete("chat_messages", "session_id = ?", arrayOf(id))
        for (idx in 0 until messages.length()) {
            val msg = messages.optJSONObject(idx) ?: continue
            val msgId = msg.optString("id").ifBlank { "${id}_m_$idx" }
            val attachmentObj = msg.optJSONObject("attachment")
            val toolActivityObj = msg.optJSONObject("toolActivity")
            val msgValues = ContentValues().apply {
                put("session_id", id)
                put("id", msgId)
                put("seq", idx)
                put("role", msg.optString("role", "user"))
                put("text", msg.optString("text", ""))
                if (attachmentObj != null) put("attachment_json", attachmentObj.toString()) else putNull("attachment_json")
                if (msg.has("modelName") && !msg.isNull("modelName")) put("model_name", msg.optString("modelName")) else putNull("model_name")
                if (msg.has("backend") && !msg.isNull("backend")) put("backend", msg.optString("backend")) else putNull("backend")
                if (toolActivityObj != null) put("tool_activity_json", toolActivityObj.toString()) else putNull("tool_activity_json")
            }
            db.insertWithOnConflict("chat_messages", null, msgValues, SQLiteDatabase.CONFLICT_REPLACE)
        }

        syncSessionFts(db, id, title, messages)
    }

    private fun syncSessionFts(db: SQLiteDatabase, sessionId: String, title: String, messages: JSONArray) {
        db.delete("chat_messages_fts", "session_id = ?", arrayOf(sessionId))
        val bodyBuilder = StringBuilder()
        for (i in 0 until messages.length()) {
            val msg = messages.optJSONObject(i) ?: continue
            val msgId = msg.optString("id")
            if (msgId.endsWith("-ctx") || msgId.endsWith("-warn")) continue
            val text = msg.optString("text").trim()
            if (text.isNotEmpty()) {
                if (bodyBuilder.isNotEmpty()) bodyBuilder.append('\n')
                bodyBuilder.append(text.take(4000))
            }
        }
        db.insert(
            "chat_messages_fts",
            null,
            ContentValues().apply {
                put("session_id", sessionId)
                put("title", title)
                put("body", bodyBuilder.toString())
            },
        )
    }

    private fun pruneSessionsInternal(db: SQLiteDatabase): Set<String> {
        val total = countRows(db, "chat_sessions")
        if (total <= MAX_SESSIONS) return emptySet()
        val excess = total - MAX_SESSIONS
        val idsToDrop = mutableListOf<String>()
        db.rawQuery(
            """
            SELECT id FROM chat_sessions
            WHERE pinned = 0
            ORDER BY archived DESC, updated_at ASC
            LIMIT ?
            """.trimIndent(),
            arrayOf(excess.toString()),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                idsToDrop.add(cursor.getString(0))
            }
        }
        if (idsToDrop.isEmpty()) return emptySet()
        val droppedAttachments = collectSessionAttachmentUris(db, idsToDrop)
        idsToDrop.forEach { dropId ->
            db.delete("document_chunks_fts", "session_id = ?", arrayOf(dropId))
            db.delete("web_page_cache", "session_id = ?", arrayOf(dropId))
            db.delete("chat_messages_fts", "session_id = ?", arrayOf(dropId))
            db.delete("chat_sessions", "id = ?", arrayOf(dropId))
        }
        return droppedAttachments
    }

    private fun collectSessionAttachmentUris(db: SQLiteDatabase, sessionIds: List<String>): Set<String> {
        if (sessionIds.isEmpty()) return emptySet()
        val result = HashSet<String>()
        sessionIds.chunked(100).forEach { chunk ->
            val placeholders = chunk.joinToString(",") { "?" }
            db.rawQuery(
                "SELECT attachment_json FROM chat_messages WHERE session_id IN ($placeholders) AND attachment_json IS NOT NULL AND attachment_json != ''",
                chunk.toTypedArray(),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    result.addAll(AppCacheManager.extractAttachmentPathsFromJson(cursor.getString(0)))
                }
            }
        }
        return result
    }

    private fun cleanupUnreferencedAttachments(db: SQLiteDatabase, candidateUris: Set<String>) {
        if (candidateUris.isEmpty()) return
        val remainingAttachments = HashSet<String>()
        db.rawQuery(
            "SELECT attachment_json FROM chat_messages WHERE attachment_json IS NOT NULL AND attachment_json != ''",
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                remainingAttachments.addAll(AppCacheManager.extractAttachmentPathsFromJson(cursor.getString(0)))
            }
        }
        AppCacheManager.deleteUnreferencedChatMedia(appContext, candidateUris) { token ->
            remainingAttachments.any { uri -> uri == token || uri.endsWith("/$token") }
        }
    }

    private fun loadMessagesForSession(db: SQLiteDatabase, sessionId: String): JSONArray {
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT id, role, text, attachment_json, model_name, backend, tool_activity_json
            FROM chat_messages
            WHERE session_id = ?
            ORDER BY seq ASC
            """.trimIndent(),
            arrayOf(sessionId),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val msg = JSONObject()
                    .put("id", cursor.getString(0))
                    .put("role", cursor.getString(1))
                    .put("text", cursor.getString(2))
                val attRaw = cursor.getString(3)
                if (!attRaw.isNullOrBlank()) {
                    try {
                        msg.put("attachment", JSONObject(attRaw))
                    } catch (_: Exception) {
                    }
                }
                val modelName = cursor.getString(4)
                if (!modelName.isNullOrBlank()) msg.put("modelName", modelName)
                val backend = cursor.getString(5)
                if (!backend.isNullOrBlank()) msg.put("backend", backend)
                val toolRaw = cursor.getString(6)
                if (!toolRaw.isNullOrBlank()) {
                    try {
                        msg.put("toolActivity", JSONObject(toolRaw))
                    } catch (_: Exception) {
                    }
                }
                arr.put(msg)
            }
        }
        return arr
    }

    private fun cursorToSummaryJson(cursor: android.database.Cursor): JSONObject {
        val obj = JSONObject()
            .put("id", cursor.getString(0))
            .put("title", cursor.getString(1))
            .put("titleLocked", cursor.getInt(2) == 1)
            .put("createdAt", cursor.getLong(3))
            .put("updatedAt", cursor.getLong(4))
            .put("pinned", cursor.getInt(5) == 1)
            .put("archived", cursor.getInt(6) == 1)
            .put("messageCount", cursor.getInt(7))
            .put("lastPreview", cursor.getString(8))
        val modelName = cursor.getString(9)
        if (!modelName.isNullOrBlank()) obj.put("modelName", modelName)
        val backend = cursor.getString(10)
        if (!backend.isNullOrBlank()) obj.put("backend", backend)
        val rollingSummary = cursor.getString(11)
        if (!rollingSummary.isNullOrBlank()) obj.put("rollingSummary", rollingSummary)
        return obj
    }

    private fun deriveLastPreview(messages: JSONArray): String {
        for (i in messages.length() - 1 downTo 0) {
            val msg = messages.optJSONObject(i) ?: continue
            val msgId = msg.optString("id")
            if (msgId.endsWith("-ctx") || msgId.endsWith("-warn")) continue
            val rawText = msg.optString("text").replace(Regex("\\s+"), " ").trim()
            if (rawText.isNotEmpty()) {
                return if (rawText.length <= 90) rawText else rawText.take(89).trimEnd() + "…"
            }
            val attName = msg.optJSONObject("attachment")?.optString("name")?.trim()
            if (!attName.isNullOrEmpty()) {
                return "[Attachment: $attName]"
            }
        }
        return ""
    }

    private fun queryMeta(db: SQLiteDatabase, key: String): String? =
        db.rawQuery("SELECT value FROM app_meta WHERE key = ?", arrayOf(key)).use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }

    private fun setMetaInternal(db: SQLiteDatabase, key: String, value: String) {
        db.insertWithOnConflict(
            "app_meta",
            null,
            ContentValues().apply {
                put("key", key)
                put("value", value)
            },
            SQLiteDatabase.CONFLICT_REPLACE,
        )
    }

    private fun countRows(db: SQLiteDatabase, table: String): Int =
        db.rawQuery("SELECT COUNT(*) FROM $table", null).use { cursor ->
            if (cursor.moveToFirst()) cursor.getInt(0) else 0
        }

    // -------------------------------------------------------------------------
    // Component A: Session Document RAG & Web Cache
    // -------------------------------------------------------------------------

    fun configureEmbeddingModel(modelPath: String): Boolean =
        LiteRtEmbeddingEngine.configure(modelPath)

    fun indexSessionDocumentJson(
        sessionId: String,
        docId: String,
        fileName: String,
        mimeType: String,
        sourceUri: String,
        text: String,
        pageCount: Int,
        isIncognito: Boolean,
    ): String {
        val cleanSession = sessionId.trim()
        val cleanName = fileName.trim().ifEmpty { "document" }
        val resolvedDocId = docId.trim().ifEmpty { "doc_${UUID.randomUUID()}" }
        val rawChunks = SentenceChunker.chunk(text)
        val now = System.currentTimeMillis()

        val embeddings = if (LiteRtEmbeddingEngine.isReady() && rawChunks.isNotEmpty() && rawChunks.size <= 160) {
            LiteRtEmbeddingEngine.embedTextsBatch(rawChunks.map { it.text })
        } else {
            List(rawChunks.size) { null }
        }
        var embeddedCount = 0

        if (isIncognito || cleanSession.isEmpty()) {
            val entries = rawChunks.mapIndexed { idx, rc ->
                val vec = embeddings.getOrNull(idx)
                if (vec != null) embeddedCount++
                IndexedChunk(
                    id = "${resolvedDocId}_$idx",
                    docId = resolvedDocId,
                    sourceName = cleanName,
                    pageLabel = rc.pageLabel,
                    chunkIndex = rc.index,
                    text = rc.text,
                    tokenCount = rc.tokenCount,
                    embedding = vec,
                )
            }
            if (cleanSession.isNotEmpty()) {
                val list = incognitoDocsBySession.getOrPut(cleanSession) { java.util.concurrent.CopyOnWriteArrayList() }
                list.removeAll { it.id == resolvedDocId || (sourceUri.isNotBlank() && it.sourceUri == sourceUri) }
                list.add(
                    IncognitoDocEntry(
                        id = resolvedDocId,
                        fileName = cleanName,
                        mimeType = mimeType,
                        sourceUri = sourceUri,
                        pageCount = pageCount.coerceAtLeast(1),
                        charCount = text.length,
                        createdAt = now,
                        chunks = entries,
                    )
                )
            }
            return JSONObject()
                .put("docId", resolvedDocId)
                .put("fileName", cleanName)
                .put("chunkCount", entries.size)
                .put("charCount", text.length)
                .put("embeddedCount", embeddedCount)
                .put("isIncognito", true)
                .toString()
        }

        val db = writableDatabase
        db.beginTransaction()
        try {
            // Ensure parent session row exists if RAG indexing runs on first attachment turn
            ensurePlaceholderSessionInternal(db, cleanSession, now)

            if (sourceUri.isNotBlank()) {
                val existingIds = mutableListOf<String>()
                db.rawQuery(
                    "SELECT id FROM session_documents WHERE session_id = ? AND source_uri = ?",
                    arrayOf(cleanSession, sourceUri),
                ).use { c ->
                    while (c.moveToNext()) existingIds.add(c.getString(0))
                }
                for (oldId in existingIds) {
                    db.delete("document_chunks_fts", "doc_id = ?", arrayOf(oldId))
                    db.delete("session_documents", "id = ?", arrayOf(oldId))
                }
            }
            db.delete("document_chunks_fts", "doc_id = ?", arrayOf(resolvedDocId))
            db.delete("session_documents", "id = ?", arrayOf(resolvedDocId))

            val summary = text.trim().replace(Regex("""\s+"""), " ").take(240)
            db.insertWithOnConflict(
                "session_documents",
                null,
                ContentValues().apply {
                    put("id", resolvedDocId)
                    put("session_id", cleanSession)
                    put("file_name", cleanName)
                    put("mime_type", mimeType)
                    put("source_uri", sourceUri)
                    put("page_count", pageCount.coerceAtLeast(1))
                    put("char_count", text.length)
                    put("chunk_count", rawChunks.size)
                    put("summary", summary)
                    put("created_at", now)
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )

            val embedModelId = LiteRtEmbeddingEngine.currentModelId()
            rawChunks.forEachIndexed { idx, rc ->
                val chunkId = "${resolvedDocId}_$idx"
                db.insertWithOnConflict(
                    "document_chunks",
                    null,
                    ContentValues().apply {
                        put("id", chunkId)
                        put("doc_id", resolvedDocId)
                        put("session_id", cleanSession)
                        put("chunk_index", rc.index)
                        put("page_label", rc.pageLabel)
                        put("text", rc.text)
                        put("token_count", rc.tokenCount)
                    },
                    SQLiteDatabase.CONFLICT_REPLACE,
                )
                db.insert(
                    "document_chunks_fts",
                    null,
                    ContentValues().apply {
                        put("chunk_id", chunkId)
                        put("session_id", cleanSession)
                        put("doc_id", resolvedDocId)
                        put("text", rc.text)
                    },
                )
                val vec = embeddings.getOrNull(idx)
                if (vec != null && vec.isNotEmpty()) {
                    embeddedCount++
                    db.insertWithOnConflict(
                        "chunk_embeddings",
                        null,
                        ContentValues().apply {
                            put("chunk_id", chunkId)
                            put("dims", vec.size)
                            put("vector", VectorMath.toLittleEndianBytes(vec))
                            put("model_id", embedModelId)
                        },
                        SQLiteDatabase.CONFLICT_REPLACE,
                    )
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        return JSONObject()
            .put("docId", resolvedDocId)
            .put("fileName", cleanName)
            .put("chunkCount", rawChunks.size)
            .put("charCount", text.length)
            .put("embeddedCount", embeddedCount)
            .put("isIncognito", false)
            .toString()
    }

    fun listSessionDocumentsJson(sessionId: String): String {
        val cleanSession = sessionId.trim()
        val arr = JSONArray()
        if (cleanSession.isEmpty()) return arr.toString()

        incognitoDocsBySession[cleanSession]?.forEach { doc ->
            arr.put(
                JSONObject()
                    .put("id", doc.id)
                    .put("fileName", doc.fileName)
                    .put("mimeType", doc.mimeType)
                    .put("sourceUri", doc.sourceUri)
                    .put("pageCount", doc.pageCount)
                    .put("charCount", doc.charCount)
                    .put("chunkCount", doc.chunks.size)
                    .put("createdAt", doc.createdAt)
                    .put("isIncognito", true),
            )
        }

        val db = readableDatabase
        db.rawQuery(
            """
            SELECT id, file_name, mime_type, source_uri, page_count, char_count, chunk_count, summary, created_at
            FROM session_documents
            WHERE session_id = ?
            ORDER BY created_at DESC
            """.trimIndent(),
            arrayOf(cleanSession),
        ).use { c ->
            while (c.moveToNext()) {
                arr.put(
                    JSONObject()
                        .put("id", c.getString(0))
                        .put("fileName", c.getString(1))
                        .put("mimeType", c.getString(2))
                        .put("sourceUri", c.getString(3))
                        .put("pageCount", c.getInt(4))
                        .put("charCount", c.getInt(5))
                        .put("chunkCount", c.getInt(6))
                        .put("summary", c.getString(7))
                        .put("createdAt", c.getLong(8))
                        .put("isIncognito", false),
                )
            }
        }
        return arr.toString()
    }

    fun deleteSessionDocument(docId: String): Boolean {
        if (docId.isBlank()) return false
        var removedIncognito = false
        for ((_, docs) in incognitoDocsBySession) {
            if (docs.removeAll { it.id == docId }) {
                removedIncognito = true
            }
        }
        val db = writableDatabase
        var removedSql = 0
        db.beginTransaction()
        try {
            db.delete("document_chunks_fts", "doc_id = ?", arrayOf(docId))
            removedSql = db.delete("session_documents", "id = ?", arrayOf(docId))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return removedIncognito || removedSql > 0
    }

    fun querySessionRagJson(
        sessionId: String,
        query: String,
        maxChars: Int,
        docIdsJson: String,
    ): String {
        val cleanSession = sessionId.trim()
        val filterDocIds = HashSet<String>().apply {
            if (docIdsJson.isNotBlank()) {
                runCatching {
                    val arr = JSONArray(docIdsJson)
                    for (i in 0 until arr.length()) {
                        arr.optString(i).takeIf { it.isNotBlank() }?.let(::add)
                    }
                }
            }
        }

        val candidates = ArrayList<IndexedChunk>()
        val incognitoEntries = if (cleanSession.isNotEmpty()) incognitoDocsBySession[cleanSession] else null
        incognitoEntries?.forEach { doc ->
            if (filterDocIds.isEmpty() || doc.id in filterDocIds) {
                candidates.addAll(doc.chunks)
            }
        }

        if (cleanSession.isNotEmpty()) {
            val db = readableDatabase
            val totalDbChunks = db.rawQuery(
                "SELECT COUNT(*) FROM document_chunks WHERE session_id = ?",
                arrayOf(cleanSession),
            ).use { if (it.moveToFirst()) it.getInt(0) else 0 }

            val ftsCandidateIds = if (totalDbChunks > 250 && query.isNotBlank()) {
                val terms = Tokenizer.tokenize(query).take(8)
                if (terms.isNotEmpty()) {
                    val ftsExpr = terms.joinToString(" OR ") { "${it.replace("\"", "")}*" }
                    val ids = LinkedHashSet<String>()
                    runCatching {
                        db.rawQuery(
                            "SELECT chunk_id FROM document_chunks_fts WHERE session_id = ? AND text MATCH ? LIMIT 200",
                            arrayOf(cleanSession, ftsExpr),
                        ).use { c ->
                            while (c.moveToNext()) ids.add(c.getString(0))
                        }
                    }
                    ids
                } else emptySet()
            } else emptySet()

            val useFtsFilter = ftsCandidateIds.size >= 25
            db.rawQuery(
                """
                SELECT dc.id, dc.doc_id, sd.file_name, dc.page_label, dc.chunk_index, dc.text, dc.token_count, ce.vector
                FROM document_chunks dc
                JOIN session_documents sd ON sd.id = dc.doc_id
                LEFT JOIN chunk_embeddings ce ON ce.chunk_id = dc.id
                WHERE dc.session_id = ?
                ORDER BY dc.doc_id, dc.chunk_index ASC
                """.trimIndent(),
                arrayOf(cleanSession),
            ).use { c ->
                while (c.moveToNext()) {
                    val chunkId = c.getString(0)
                    val dId = c.getString(1)
                    if (filterDocIds.isNotEmpty() && dId !in filterDocIds) continue
                    if (useFtsFilter && chunkId !in ftsCandidateIds) continue
                    val blob = if (!c.isNull(7)) c.getBlob(7) else null
                    val vec = blob?.let { VectorMath.fromLittleEndianBytes(it) }?.takeIf { it.isNotEmpty() }
                    candidates.add(
                        IndexedChunk(
                            id = chunkId,
                            docId = dId,
                            sourceName = c.getString(2),
                            pageLabel = c.getString(3),
                            chunkIndex = c.getInt(4),
                            text = c.getString(5),
                            tokenCount = c.getInt(6),
                            embedding = vec,
                        )
                    )
                }
            }
        }

        val hasAnyEmbeddings = candidates.any { it.embedding != null }
        val queryVec = if (hasAnyEmbeddings && query.isNotBlank() && LiteRtEmbeddingEngine.isReady()) {
            LiteRtEmbeddingEngine.embedText(query)
        } else {
            null
        }

        val result = HybridRetriever.retrieve(
            query = query,
            chunks = candidates,
            maxChars = maxChars.coerceIn(400, 32000),
            queryEmbedding = queryVec,
        )

        val hitsArr = JSONArray()
        for (sc in result.selected) {
            hitsArr.put(
                JSONObject()
                    .put("id", sc.chunk.id)
                    .put("docId", sc.chunk.docId)
                    .put("sourceName", sc.chunk.sourceName)
                    .put("pageLabel", sc.chunk.pageLabel ?: JSONObject.NULL)
                    .put("chunkIndex", sc.chunk.chunkIndex)
                    .put("text", sc.chunk.text)
                    .put("score", sc.score)
            )
        }

        return JSONObject()
            .put("totalCandidates", candidates.size)
            .put("usedEmbeddings", queryVec != null)
            .put("contextText", result.contextText)
            .put("hits", hitsArr)
            .toString()
    }

    fun cacheWebPage(
        sessionId: String,
        url: String,
        title: String,
        content: String,
        ttlMs: Long,
        isIncognito: Boolean,
    ): Boolean {
        val cleanUrl = url.trim()
        val cleanContent = content.trim()
        if (cleanUrl.isEmpty() || cleanContent.isEmpty()) return false
        val now = System.currentTimeMillis()
        val expiresAt = now + ttlMs.coerceIn(60_000L, 24 * 60 * 60 * 1000L)
        val urlHash = sha256Hex(cleanUrl)

        if (isIncognito) {
            incognitoWebByUrl[cleanUrl] = IncognitoWebEntry(
                url = cleanUrl,
                title = title.trim(),
                textContent = cleanContent,
                fetchedAt = now,
                expiresAt = expiresAt,
            )
            if (sessionId.isNotBlank()) {
                indexSessionDocumentJson(
                    sessionId = sessionId,
                    docId = "web_$urlHash",
                    fileName = title.trim().ifEmpty { cleanUrl },
                    mimeType = "text/html",
                    sourceUri = cleanUrl,
                    text = cleanContent,
                    pageCount = 1,
                    isIncognito = true,
                )
            }
            return true
        }

        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("web_page_cache", "expires_at < ?", arrayOf(now.toString()))
            db.insertWithOnConflict(
                "web_page_cache",
                null,
                ContentValues().apply {
                    put("url_hash", urlHash)
                    put("session_id", sessionId.trim().ifEmpty { null })
                    put("url", cleanUrl)
                    put("title", title.trim())
                    put("text_content", cleanContent)
                    put("fetched_at", now)
                    put("expires_at", expiresAt)
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        if (sessionId.isNotBlank()) {
            indexSessionDocumentJson(
                sessionId = sessionId,
                docId = "web_$urlHash",
                fileName = title.trim().ifEmpty { cleanUrl },
                mimeType = "text/html",
                sourceUri = cleanUrl,
                text = cleanContent,
                pageCount = 1,
                isIncognito = false,
            )
        }
        return true
    }

    fun getCachedWebPageJson(url: String): String {
        val cleanUrl = url.trim()
        if (cleanUrl.isEmpty()) return ""
        val now = System.currentTimeMillis()
        incognitoWebByUrl[cleanUrl]?.let { entry ->
            if (entry.expiresAt >= now) {
                return JSONObject()
                    .put("url", entry.url)
                    .put("title", entry.title)
                    .put("textContent", entry.textContent)
                    .put("fetchedAt", entry.fetchedAt)
                    .put("expiresAt", entry.expiresAt)
                    .toString()
            } else {
                incognitoWebByUrl.remove(cleanUrl)
            }
        }

        val urlHash = sha256Hex(cleanUrl)
        val db = readableDatabase
        return db.rawQuery(
            "SELECT url, title, text_content, fetched_at, expires_at FROM web_page_cache WHERE url_hash = ? AND expires_at >= ?",
            arrayOf(urlHash, now.toString()),
        ).use { c ->
            if (c.moveToFirst()) {
                JSONObject()
                    .put("url", c.getString(0))
                    .put("title", c.getString(1))
                    .put("textContent", c.getString(2))
                    .put("fetchedAt", c.getLong(3))
                    .put("expiresAt", c.getLong(4))
                    .toString()
            } else ""
        }
    }

    private fun ensurePlaceholderSessionInternal(db: SQLiteDatabase, sessionId: String, now: Long) {
        val exists = db.rawQuery("SELECT 1 FROM chat_sessions WHERE id = ? LIMIT 1", arrayOf(sessionId)).use {
            it.moveToFirst()
        }
        if (!exists) {
            db.insertWithOnConflict(
                "chat_sessions",
                null,
                ContentValues().apply {
                    put("id", sessionId)
                    put("title", "New Chat")
                    put("title_locked", 0)
                    put("created_at", now)
                    put("updated_at", now)
                    put("pinned", 0)
                    put("archived", 0)
                    put("message_count", 0)
                    put("last_preview", "")
                    put("rolling_summary", "")
                },
                SQLiteDatabase.CONFLICT_IGNORE,
            )
        }
    }

    private fun sha256Hex(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }
}
