package com.ashish.technologies.aotg.turbo_modules.agenttools

import com.ashish.technologies.aotg.NativeAgentToolsSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class AgentToolsModule(context: ReactApplicationContext) : NativeAgentToolsSpec(context) {
    companion object { const val NAME = "AgentTools" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val web = PublicWebClient()
    private val fetching = ConcurrentHashMap<String, Job>()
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
        val settled = AtomicBoolean(false)
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                web.prepare(requestId)
                val body = web.fetch(requestId, url)
                if (settled.compareAndSet(false, true)) promise.resolve(body)
            } catch (error: CancellationException) {
                if (settled.compareAndSet(false, true)) promise.reject("ERR_CANCELLED", "Request cancelled")
                throw error
            } catch (error: Exception) {
                if (settled.compareAndSet(false, true)) {
                    promise.reject("ERR_WEB_UNAVAILABLE", safeWebMessage(error, "The public page could not be retrieved"))
                }
            } finally {
                withContext(NonCancellable) {
                    web.release(requestId)
                }
            }
        }
        fetching[requestId] = task
        task.invokeOnCompletion { error ->
            fetching.remove(requestId, task)
            if (error != null && settled.compareAndSet(false, true)) {
                promise.reject("ERR_WEB_UNAVAILABLE", safeWebMessage(error, "The public page could not be retrieved"))
            }
        }
        task.start()
    }

    override fun fetchBatch(batchId: String, requestsJson: String, promise: Promise) {
        if (batchId.isBlank() || batchId.length > 100) {
            promise.reject("ERR_BATCH_INVALID", "Invalid batchId")
            return
        }
        val items = try {
            JSONArray(requestsJson)
        } catch (error: Exception) {
            promise.reject("ERR_BATCH_INVALID", "Invalid batch JSON", error)
            return
        }
        if (items.length() > 32) {
            promise.reject("ERR_BATCH_INVALID", "Batch size exceeds limit")
            return
        }
        val total = items.length()
        if (total == 0) {
            promise.resolve("[]")
            return
        }

        val settled = AtomicBoolean(false)
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val completed = AtomicInteger(0)
                val succeeded = AtomicInteger(0)
                val emitLock = Any()
                var lastEmitMs = 0L

                fun maybeEmitProgress(force: Boolean) {
                    val done = completed.get()
                    val ok = succeeded.get()
                    val now = android.os.SystemClock.elapsedRealtime()
                    val shouldEmit = synchronized(emitLock) {
                        if (force || done == total || done % 2 == 1 || now - lastEmitMs >= 120L) {
                            lastEmitMs = now
                            true
                        } else {
                            false
                        }
                    }
                    if (shouldEmit && reactApplicationContext.hasActiveReactInstance()) {
                        reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            .emit("onWebSearchProgress", Arguments.createMap().apply {
                                putString("batchId", batchId)
                                putInt("completed", done)
                                putInt("total", total)
                                putInt("succeeded", ok)
                            })
                    }
                }

                val deferredResults = (0 until total).map { idx ->
                    async {
                        val reqObj = items.optJSONObject(idx) ?: JSONObject()
                        val rawUrl = reqObj.optString("url", "")
                        val reqId = reqObj.optString("id").ifBlank { "$batchId:$idx" }.take(120)
                        val formJson = reqObj.optJSONObject("formParams")
                        val formMap: Map<String, String>? = if (formJson != null) {
                            buildMap<String, String> {
                                val keys = formJson.keys()
                                while (keys.hasNext()) {
                                    val k = keys.next()
                                    put(k, formJson.optString(k, ""))
                                }
                            }
                        } else {
                            null
                        }

                        try {
                            web.prepare(reqId)
                            val jsonStr = web.fetch(reqId, rawUrl, formParams = formMap)
                            succeeded.incrementAndGet()
                            JSONObject(jsonStr)
                        } catch (cancelErr: CancellationException) {
                            throw cancelErr
                        } catch (err: Exception) {
                            val msg = safeWebMessage(err, "ERR_FETCH_FAILED")
                            val httpCode = Regex("""Source unavailable \((\d{3})\)""")
                                .find(msg)?.groupValues?.get(1)?.toIntOrNull()
                            JSONObject()
                                .put("url", rawUrl)
                                .put("error", msg)
                                .apply { if (httpCode != null) put("httpStatus", httpCode) }
                        } finally {
                            withContext(NonCancellable) {
                                web.release(reqId)
                            }
                            completed.incrementAndGet()
                            maybeEmitProgress(force = false)
                        }
                    }
                }

                val resolved = deferredResults.awaitAll()
                maybeEmitProgress(force = true)
                val out = JSONArray()
                resolved.forEach { out.put(it) }
                if (settled.compareAndSet(false, true)) promise.resolve(out.toString())
            } catch (cancelErr: CancellationException) {
                if (settled.compareAndSet(false, true)) promise.reject("ERR_CANCELLED", "Batch cancelled")
                throw cancelErr
            } catch (err: Throwable) {
                if (settled.compareAndSet(false, true)) {
                    promise.reject("ERR_WEB_BATCH", safeWebMessage(err, "Batch fetch failed"))
                }
            }
        }
        fetching[batchId] = task
        task.invokeOnCompletion { error ->
            fetching.remove(batchId, task)
            if (error != null && settled.compareAndSet(false, true)) {
                promise.reject("ERR_WEB_BATCH", safeWebMessage(error, "Batch fetch failed"))
            }
        }
        task.start()
    }

    override fun cancelFetch(requestId: String, promise: Promise) {
        val prefix = "$requestId:"
        rendering.entries.filter { it.key == requestId || it.key.startsWith(prefix) }.forEach { it.value.cancel() }
        fetching.entries.filter { it.key == requestId || it.key.startsWith(prefix) }.forEach { it.value.cancel() }
        web.cancel(requestId)
        promise.resolve(true)
    }

    override fun renderPage(requestId: String, url: String, promise: Promise) {
        val activity = reactApplicationContext.currentActivity
        if (activity == null) { promise.reject("ERR_FOREGROUND", "Open the app to render this source"); return }
        val settled = AtomicBoolean(false)
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val rendered = SilentWebRenderer.read(reactApplicationContext, activity, url, web, requestId)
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
        fetching.values.forEach { it.cancel() }
        rendering.values.forEach { it.cancel() }
        SilentWebRenderer.releaseAll()
        web.close()
        scope.cancel()
        super.invalidate()
    }
}
