package com.ashish.technologies.aotg.turbo_modules.memory

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local SQLite + FTS4 persistence for chat sessions, messages, and
 * cross-session user personalization/memory on Android.
 */
internal class ChatMemoryDatabase private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    private val appContext: Context = context.applicationContext

    companion object {
        private const val DB_NAME = "aotg_chat_memory.db"
        private const val DB_VERSION = 2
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
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS idx_chat_messages_attachments ON chat_messages(attachment_json) WHERE attachment_json IS NOT NULL",
            )
        }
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
        db.beginTransaction()
        try {
            candidateUris = collectSessionAttachmentUris(db, listOf(sessionId))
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
        val db = writableDatabase
        db.beginTransaction()
        try {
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
}
