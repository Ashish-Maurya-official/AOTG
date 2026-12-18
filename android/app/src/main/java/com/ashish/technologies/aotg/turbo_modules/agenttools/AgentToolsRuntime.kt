package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.content.Context
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAssistantConfigStore
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Process-lifetime owner of web fetch/render clients and tool execution state so
 * background Assistant Mode can run online tools even after Activity teardown.
 */
internal object AgentToolsRuntime {

    @Volatile private var appContext: Context? = null
    @Volatile private var activeContext: ReactApplicationContext? = null

    private var scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var web = PublicWebClient()
    private val fetching = ConcurrentHashMap<String, Job>()
    private val rendering = ConcurrentHashMap<String, Job>()

    fun init(context: Context) {
        val ctx = context.applicationContext
        appContext = ctx
        if (!AgentToolBridge.isAssistantEnabled()) {
            val (defsJson, instructions) = LiveAssistantConfigStore.loadToolCatalog(ctx)
            runCatching {
                AgentToolBridge.configureAssistantCatalog(defsJson, instructions)
            }
        }
    }

    fun attachContext(context: ReactApplicationContext) {
        init(context)
        activeContext = context
        SaveSourceJob.onStatusChanged = { nextStatus ->
            val current = activeContext
            if (current != null && current.hasActiveReactInstance()) {
                current.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onSavedSourceStatus", Arguments.createMap().apply { putString("status", nextStatus) })
            }
        }
    }

    fun detachContext(context: ReactApplicationContext) {
        if (activeContext === context) {
            activeContext = null
            SaveSourceJob.onStatusChanged = null
        }
        val keepAlive = LiveTalkCoordinator.isSessionOrStandbyActive()
        if (!keepAlive) {
            AgentToolBridge.configure("[]")
            fetching.values.forEach { it.cancel() }
            rendering.values.forEach { it.cancel() }
            SilentWebRenderer.releaseAll()
            web.close()
            web = PublicWebClient()
        }
    }

    fun configure(definitionsJson: String, instructions: String) {
        AgentToolBridge.configure(definitionsJson, instructions)
    }

    fun configureAssistantCatalog(definitionsJson: String, instructions: String) {
        AgentToolBridge.configureAssistantCatalog(definitionsJson, instructions)
        appContext?.let { ctx ->
            LiveAssistantConfigStore.saveToolCatalog(ctx, definitionsJson, instructions)
        }
    }

    fun beginTurn(generationId: String, mode: String) {
        AgentToolBridge.beginTurn(activeContext, generationId, mode)
    }

    suspend fun requestTool(
        generationId: String,
        name: String,
        arguments: String,
        maxResultBytes: Int,
        mode: String,
        isActive: () -> Boolean
    ): String {
        val ctx = checkNotNull(appContext) { "AgentToolsRuntime has not been initialized" }
        return AgentToolBridge.request(
            appContext = ctx,
            context = activeContext,
            generationId = generationId,
            name = name,
            arguments = arguments,
            maxResultBytes = maxResultBytes,
            mode = mode,
            isActive = isActive
        )
    }

    fun resolveTool(requestId: String, resultJson: String): Boolean =
        AgentToolBridge.resolve(requestId, resultJson)

    private fun safeWebMessage(error: Throwable, fallback: String): String {
        val msg = error.message?.trim().orEmpty()
        if (msg.isEmpty()) return fallback
        return if (msg.contains("://")) fallback else msg.take(140)
    }

    fun fetchPage(requestId: String, url: String, promise: Promise) {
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

    fun fetchBatch(
        context: ReactApplicationContext,
        batchId: String,
        requestsJson: String,
        promise: Promise
    ) {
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

                fun emitSiteProgress(activeUrl: String? = null, activeIconUrl: String? = null) {
                    val done = completed.get()
                    val ok = succeeded.get()
                    if (context.hasActiveReactInstance()) {
                        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            .emit("onWebSearchProgress", Arguments.createMap().apply {
                                putString("batchId", batchId)
                                putInt("completed", done)
                                putInt("total", total)
                                putInt("succeeded", ok)
                                if (!activeUrl.isNullOrBlank()) {
                                    putString("activeUrl", activeUrl)
                                }
                                if (!activeIconUrl.isNullOrBlank()) {
                                    putString("activeIconUrl", activeIconUrl)
                                }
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
                            buildMap {
                                val keys = formJson.keys()
                                while (keys.hasNext()) {
                                    val k = keys.next()
                                    put(k, formJson.optString(k, ""))
                                }
                            }
                        } else {
                            null
                        }

                        var visitedUrl = rawUrl
                        var visitedIconUrl: String? = null
                        var wasCancelled = false
                        try {
                            web.prepare(reqId)
                            val jsonStr = web.fetch(reqId, rawUrl, formParams = formMap)
                            succeeded.incrementAndGet()
                            JSONObject(jsonStr).also { parsed ->
                                parsed.optString("url").takeIf { it.isNotBlank() }?.let { visitedUrl = it }
                                parsed.optString("iconUrl").takeIf { it.isNotBlank() }?.let { visitedIconUrl = it }
                            }
                        } catch (cancelErr: CancellationException) {
                            wasCancelled = true
                            throw cancelErr
                        } catch (err: Exception) {
                            val msg = safeWebMessage(err, "ERR_FETCH_FAILED")
                            val httpCode = Regex("""Source unavailable \((\d{3})\)""")
                                .find(msg)?.groupValues?.get(1)?.toIntOrNull()
                            val errorCode = when {
                                msg.contains("ERR_CAPTCHA_BLOCKED") -> "ERR_CAPTCHA_BLOCKED"
                                msg.contains("Rendering cancelled") -> "ERR_RENDER_CANCELLED"
                                httpCode != null -> "ERR_HTTP_$httpCode"
                                else -> "ERR_FETCH_FAILED"
                            }
                            JSONObject()
                                .put("url", rawUrl)
                                .put("error", msg)
                                .put("errorCode", errorCode)
                                .apply { if (httpCode != null) put("httpStatus", httpCode) }
                        } finally {
                            withContext(NonCancellable) {
                                web.release(reqId)
                            }
                            completed.incrementAndGet()
                            if (!wasCancelled && isActive && visitedUrl.isNotBlank()) {
                                emitSiteProgress(activeUrl = visitedUrl, activeIconUrl = visitedIconUrl)
                            }
                        }
                    }
                }

                val resolved = deferredResults.awaitAll()
                emitSiteProgress()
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

    fun cancelFetch(requestId: String, promise: Promise) {
        val prefix = "$requestId:"
        rendering.entries.filter { it.key == requestId || it.key.startsWith(prefix) }.forEach { it.value.cancel() }
        fetching.entries.filter { it.key == requestId || it.key.startsWith(prefix) }.forEach { it.value.cancel() }
        web.cancel(requestId)
        promise.resolve(true)
    }

    fun renderPage(context: ReactApplicationContext, requestId: String, url: String, promise: Promise) {
        val activity = context.currentActivity
        if (activity == null) {
            promise.reject("ERR_FOREGROUND", "Open the app to render this source")
            return
        }
        val settled = AtomicBoolean(false)
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val rendered = SilentWebRenderer.read(context, activity, url, web, requestId)
                if (settled.compareAndSet(false, true)) promise.resolve(rendered)
            } catch (error: CancellationException) {
                if (settled.compareAndSet(false, true)) promise.reject("ERR_CANCELLED", "Page rendering was cancelled")
                throw error
            } catch (error: Throwable) {
                if (settled.compareAndSet(false, true)) {
                    promise.reject("ERR_RENDER", safeWebMessage(error, "Could not render this public page"))
                }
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

    fun storage(promise: Promise, action: () -> Any) {
        scope.launch {
            try {
                promise.resolve(action())
            } catch (error: Exception) {
                promise.reject("ERR_SOURCES", "Saved source operation failed", error)
            }
        }
    }
}
