package com.ashish.technologies.aotg.turbo_modules.agenttools

import com.ashish.technologies.aotg.NativeAgentToolsSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*

class AgentToolsModule(context: ReactApplicationContext) : NativeAgentToolsSpec(context) {
    companion object { const val NAME = "AgentTools" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val web = PublicWebClient { token, bytes -> ResearchJob.reserve(context, token, bytes) }

    init {
        ResearchJob.cancelRequests = web::cancel
        SaveSourceJob.onStatusChanged = { nextStatus ->
            if (reactApplicationContext.hasActiveReactInstance()) {
                reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onSavedSourceStatus", Arguments.createMap().apply { putString("status", nextStatus) })
            }
        }
    }

    override fun getName() = NAME

    private fun safeWebMessage(error: Throwable, fallback: String): String {
        val msg = error.message?.trim().orEmpty()
        if (msg.isEmpty()) return fallback
        return if (msg.contains("://")) fallback else msg.take(140)
    }

    override fun configure(definitionsJson: String, instructions: String, promise: Promise) {
        try { AgentToolBridge.configure(definitionsJson, instructions); promise.resolve(true) }
        catch (error: Exception) { promise.reject("ERR_TOOL_CONFIG", "Invalid tool catalog", error) }
    }

    override fun resolveTool(requestId: String, resultJson: String, promise: Promise) {
        try { promise.resolve(AgentToolBridge.resolve(requestId, resultJson)) }
        catch (error: Exception) { promise.reject("ERR_TOOL_RESULT", "Invalid tool result", error) }
    }

    override fun resolveRoute(requestId: String, routeJson: String, promise: Promise) {
        promise.resolve(AgentToolBridge.resolveRoute(requestId, routeJson))
    }

    private fun read(requestId: String, promise: Promise, fetch: () -> String) {
        try { web.prepare(requestId) }
        catch (error: Exception) { promise.reject("ERR_WEB_BUSY", "Web reader is busy"); return }
        scope.launch {
            try { promise.resolve(fetch()) }
            catch (error: Exception) { promise.reject("ERR_WEB_UNAVAILABLE", safeWebMessage(error, "The public page could not be retrieved")) }
        }
    }

    override fun fetchPage(requestId: String, url: String, promise: Promise) =
        read(requestId, promise) { web.fetch(requestId, url, htmlOnly = true) }

    override fun discoverLinks(requestId: String, url: String, selector: String, nextSelector: String, postQuery: Boolean, promise: Promise) =
        read(requestId, promise) { web.fetch(requestId, url, discovery = PublicWebClient.Discovery(selector, nextSelector, postQuery), htmlOnly = true) }

    override fun cancelFetch(requestId: String, promise: Promise) {
        web.cancel(requestId)
        promise.resolve(true)
    }

    // Older installed bundles can still call this method.
    override fun renderPage(requestId: String, url: String, promise: Promise) = fetchPage(requestId, url, promise)

    private fun storage(promise: Promise, action: () -> Any) {
        scope.launch {
            try { promise.resolve(action()) }
            catch (error: Exception) { promise.reject("ERR_SOURCES", "Saved source operation failed", error) }
        }
    }
    override fun saveSource(url: String, promise: Promise) = storage(promise) { SaveSourceJob.enqueue(reactApplicationContext, url) }
    override fun searchSources(query: String, promise: Promise) = storage(promise) { SavedSources(reactApplicationContext).use { it.search(query) } }
    override fun listSources(promise: Promise) = storage(promise) { SavedSources(reactApplicationContext).use { it.list() } }
    override fun deleteSource(url: String, promise: Promise) = storage(promise) { SavedSources(reactApplicationContext).use { it.delete(url) } }
    override fun sourceStatus(promise: Promise) = storage(promise) { SaveSourceJob.status(reactApplicationContext) }
    override fun clearSources(promise: Promise) = storage(promise) { SaveSourceJob.clear(reactApplicationContext); true }

    override fun scheduleResearch(id: String, initial: String, expires: Double, promise: Promise) =
        storage(promise) { ResearchJob.schedule(reactApplicationContext, id, initial, expires.toLong()) }
    override fun currentResearch(promise: Promise) =
        storage(promise) { ResearchJob.current(reactApplicationContext) }
    override fun researchCheckpoint(id: String, lease: String, value: String, promise: Promise) =
        storage(promise) { ResearchJob.checkpoint(reactApplicationContext, id, lease, value) }
    override fun finishResearch(id: String, lease: String, retry: Boolean, promise: Promise) =
        storage(promise) { ResearchJob.finish(reactApplicationContext, id, lease, retry) }
    override fun cancelResearch(id: String, promise: Promise) =
        storage(promise) { ResearchJob.cancel(reactApplicationContext, id) }

    override fun publisherDomains(urlsJson: String, promise: Promise) = storage(promise) {
        val urls = org.json.JSONArray(urlsJson)
        require(urls.length() <= 40)
        val domains = org.json.JSONArray()
        for (index in 0 until urls.length()) {
            val url = runCatching { PublicWebClient.validateUrl(urls.getString(index)) }.getOrNull()
            domains.put(url?.topPrivateDomain() ?: url?.host.orEmpty())
        }
        domains.toString()
    }

    override fun addListener(eventName: String) = Unit
    override fun removeListeners(count: Double) = Unit
    override fun invalidate() {
        ResearchJob.cancelRequests = null
        SaveSourceJob.onStatusChanged = null
        AgentToolBridge.configure("[]")
        web.close()
        scope.cancel()
        super.invalidate()
    }
}
