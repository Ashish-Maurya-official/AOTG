package com.ashish.technologies.aotg.turbo_modules.agenttools

import com.ashish.technologies.aotg.NativeAgentToolsSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class AgentToolsModule(context: ReactApplicationContext) : NativeAgentToolsSpec(context) {
    companion object { const val NAME = "AgentTools" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val web = PublicWebClient()
    private val rendering = ConcurrentHashMap<String, Job>()

    init {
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

    override fun fetchPage(requestId: String, url: String, promise: Promise) {
        try { web.prepare(requestId) }
        catch (error: Exception) { promise.reject("ERR_WEB_BUSY", "Web reader is busy"); return }
        scope.launch {
            try { promise.resolve(web.fetch(requestId, url)) }
            catch (error: Exception) { promise.reject("ERR_WEB_UNAVAILABLE", safeWebMessage(error, "The public page could not be retrieved")) }
        }
    }

    override fun cancelFetch(requestId: String, promise: Promise) {
        rendering[requestId]?.cancel()
        web.cancel(requestId)
        promise.resolve(true)
    }

    override fun renderPage(requestId: String, url: String, promise: Promise) {
        val activity = reactApplicationContext.currentActivity
        if (activity == null) { promise.reject("ERR_FOREGROUND", "Open the app to render this source"); return }
        val settled = AtomicBoolean(false)
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val rendered = RenderedPage.read(reactApplicationContext, activity, url, web, requestId)
                if (settled.compareAndSet(false, true)) promise.resolve(rendered)
            } catch (error: CancellationException) {
                if (settled.compareAndSet(false, true)) promise.reject("ERR_CANCELLED", "Page rendering was cancelled")
                throw error
            } catch (error: Throwable) {
                if (settled.compareAndSet(false, true)) promise.reject("ERR_RENDER", safeWebMessage(error, "Could not render this public page"))
            }
        }
        rendering[requestId] = task
        task.invokeOnCompletion { error ->
            rendering.remove(requestId, task)
            if (error != null && settled.compareAndSet(false, true)) {
                promise.reject("ERR_RENDER", safeWebMessage(error, "Could not render this public page"))
            }
        }
        task.start()
    }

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

    override fun addListener(eventName: String) = Unit
    override fun removeListeners(count: Double) = Unit
    override fun invalidate() {
        SaveSourceJob.onStatusChanged = null
        AgentToolBridge.configure("[]")
        rendering.values.forEach { it.cancel() }
        web.close()
        scope.cancel()
        super.invalidate()
    }
}
