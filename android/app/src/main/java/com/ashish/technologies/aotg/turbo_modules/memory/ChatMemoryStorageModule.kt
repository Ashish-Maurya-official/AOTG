package com.ashish.technologies.aotg.turbo_modules.memory

import com.ashish.technologies.aotg.NativeChatMemoryStorageSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.util.concurrent.Executors

class ChatMemoryStorageModule(context: ReactApplicationContext) :
    NativeChatMemoryStorageSpec(context) {

    companion object {
        const val NAME = "ChatMemoryStorage"
    }

    private val executor = Executors.newSingleThreadExecutor()

    override fun getName(): String = NAME

    private fun runDb(promise: Promise, action: () -> Any) {
        executor.execute {
            try {
                promise.resolve(action())
            } catch (error: Exception) {
                promise.reject("ERR_CHAT_MEMORY_DB", error.message ?: "SQLite storage error", error)
            }
        }
    }

    override fun migrateLegacyJson(
        sessionsJson: String,
        activeSessionId: String,
        personalizationJson: String,
        promise: Promise,
    ) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext)
            .migrateLegacyJson(sessionsJson, activeSessionId, personalizationJson)
    }

    override fun listSessionIndexJson(promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).listSessionIndexJson()
    }

    override fun getSessionJson(sessionId: String, promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).getSessionJson(sessionId)
    }

    override fun upsertSessionJson(sessionJson: String, promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).upsertSessionJson(sessionJson)
    }

    override fun updateSessionFieldsJson(sessionId: String, patchJson: String, promise: Promise) =
        runDb(promise) {
            ChatMemoryDatabase.get(reactApplicationContext)
                .updateSessionFieldsJson(sessionId, patchJson)
        }

    override fun deleteSession(sessionId: String, promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).deleteSession(sessionId)
    }

    override fun clearAllSessions(promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).clearAllSessions()
    }

    override fun searchSessionsJson(query: String, includeArchived: Boolean, promise: Promise) =
        runDb(promise) {
            ChatMemoryDatabase.get(reactApplicationContext).searchSessionsJson(query, includeArchived)
        }

    override fun getActiveSessionId(promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).getActiveSessionId()
    }

    override fun setActiveSessionId(sessionId: String, promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).setActiveSessionId(sessionId)
    }

    override fun getPersonalizationJson(promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).getPersonalizationJson()
    }

    override fun savePersonalizationJson(stateJson: String, promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).savePersonalizationJson(stateJson)
    }

    override fun exportAllSessionsJson(promise: Promise) = runDb(promise) {
        ChatMemoryDatabase.get(reactApplicationContext).exportAllSessionsJson()
    }

    override fun invalidate() {
        executor.shutdown()
        super.invalidate()
    }
}
