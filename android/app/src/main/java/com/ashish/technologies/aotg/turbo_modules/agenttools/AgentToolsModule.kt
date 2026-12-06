package com.ashish.technologies.aotg.turbo_modules.agenttools

import com.ashish.technologies.aotg.NativeAgentToolsSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext

class AgentToolsModule(context: ReactApplicationContext) : NativeAgentToolsSpec(context) {
    companion object {
        const val NAME = "AgentTools"
    }

    init {
        AgentToolsRuntime.attachContext(context)
    }

    override fun getName() = NAME

    override fun configure(definitionsJson: String, instructions: String, promise: Promise) {
        try {
            AgentToolsRuntime.configure(definitionsJson, instructions)
            promise.resolve(true)
        } catch (error: Exception) {
            promise.reject("ERR_TOOL_CONFIG", "Invalid tool catalog", error)
        }
    }

    override fun resolveTool(requestId: String, resultJson: String, promise: Promise) {
        try {
            promise.resolve(AgentToolsRuntime.resolveTool(requestId, resultJson))
        } catch (error: Exception) {
            promise.reject("ERR_TOOL_RESULT", "Invalid tool result", error)
        }
    }

    override fun fetchPage(requestId: String, url: String, promise: Promise) =
        AgentToolsRuntime.fetchPage(requestId, url, promise)

    override fun fetchBatch(batchId: String, requestsJson: String, promise: Promise) =
        AgentToolsRuntime.fetchBatch(reactApplicationContext, batchId, requestsJson, promise)

    override fun cancelFetch(requestId: String, promise: Promise) =
        AgentToolsRuntime.cancelFetch(requestId, promise)

    override fun renderPage(requestId: String, url: String, promise: Promise) =
        AgentToolsRuntime.renderPage(reactApplicationContext, requestId, url, promise)

    override fun saveSource(url: String, promise: Promise) =
        AgentToolsRuntime.storage(promise) { SaveSourceJob.enqueue(reactApplicationContext, url) }

    override fun searchSources(query: String, promise: Promise) =
        AgentToolsRuntime.storage(promise) { SavedSources(reactApplicationContext).use { it.search(query) } }

    override fun listSources(promise: Promise) =
        AgentToolsRuntime.storage(promise) { SavedSources(reactApplicationContext).use { it.list() } }

    override fun deleteSource(url: String, promise: Promise) =
        AgentToolsRuntime.storage(promise) { SavedSources(reactApplicationContext).use { it.delete(url) } }

    override fun sourceStatus(promise: Promise) =
        AgentToolsRuntime.storage(promise) { SaveSourceJob.status(reactApplicationContext) }

    override fun clearSources(promise: Promise) =
        AgentToolsRuntime.storage(promise) { SaveSourceJob.clear(reactApplicationContext); true }

    override fun addListener(eventName: String) = Unit
    override fun removeListeners(count: Double) = Unit

    override fun invalidate() {
        AgentToolsRuntime.detachContext(reactApplicationContext)
        super.invalidate()
    }
}
