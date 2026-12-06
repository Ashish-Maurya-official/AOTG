package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.content.Context
import com.ashish.technologies.aotg.services.AOTGLiveToolsHeadlessService
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.ai.edge.litertlm.OpenApiTool
import com.google.ai.edge.litertlm.ToolProvider
import com.google.ai.edge.litertlm.tool
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** The inference actor suspends here; network work never runs on it or the audio thread. */
internal object AgentToolBridge {
    private data class Pending(
        val generationId: String,
        val result: CompletableDeferred<String>,
        val context: ReactApplicationContext?,
        val maxBytes: Int
    )

    @Volatile private var configured = Catalog(emptyList(), "")
    @Volatile private var assistantConfigured = Catalog(emptyList(), "")
    private val pending = ConcurrentHashMap<String, Pending>()

    fun configure(json: String, instructions: String = "") {
        val catalog = parseCatalog(json, instructions)
        configured = catalog
        if (catalog.definitions.isEmpty() && assistantConfigured.definitions.isEmpty()) {
            pending.values.map { it.generationId }.distinct().forEach(::cancel)
        }
    }

    fun configureAssistantCatalog(json: String, instructions: String = "") {
        assistantConfigured = parseCatalog(json, instructions)
    }

    private fun parseCatalog(json: String, instructions: String): Catalog {
        require(json.length <= 16000 && instructions.length <= 16000) { "Tool catalog too large" }
        val array = JSONArray(json)
        require(array.length() <= 12) { "Too many tools" }
        val definitions = (0 until array.length()).map { array.getJSONObject(it).toString() }
        return Catalog(definitions, instructions)
    }

    data class Catalog internal constructor(val definitions: List<String>, val instructions: String) {
        fun toolNames(): Set<String> = definitions.mapNotNull {
            runCatching { JSONObject(it).optString("name") }.getOrNull()?.takeIf { n -> n.isNotBlank() }
        }.toSet()

        fun providers(): List<ToolProvider> = definitions.map { description ->
            tool(object : OpenApiTool {
                override fun getToolDescriptionJsonString() = description
                override fun execute(paramsJsonString: String) = unavailable("ERR_UNAVAILABLE")
            })
        }
    }

    fun catalog() = configured

    fun catalogForAssistant(): Catalog =
        if (assistantConfigured.definitions.isNotEmpty()) assistantConfigured else configured

    fun isEnabled() = configured.definitions.isNotEmpty()
    fun isAssistantEnabled() = catalogForAssistant().definitions.isNotEmpty()

    fun beginTurn(context: ReactApplicationContext?, generationId: String, mode: String) {
        if (context != null && context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onAgentToolTurnStarted", Arguments.createMap().apply {
                    putString("generationId", generationId)
                    putString("mode", mode)
                })
        }
    }

    fun unavailable(message: String): String =
        JSONObject().put("status", "unavailable").put("content", message).toString()

    fun responseValue(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().associateWith { responseValue(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { responseValue(value.get(it)) }
        JSONObject.NULL -> null
        else -> value
    }

    suspend fun request(
        appContext: Context,
        context: ReactApplicationContext?,
        generationId: String,
        name: String,
        arguments: String,
        maxResultBytes: Int,
        mode: String,
        isActive: () -> Boolean
    ): String {
        val known = configured.definitions.any { JSONObject(it).optString("name") == name } ||
            assistantConfigured.definitions.any { JSONObject(it).optString("name") == name }
        if (!isActive() || arguments.length > 6000 || !known) {
            return unavailable("ERR_UNAVAILABLE")
        }

        val requestId = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<String>()
        pending[requestId] = Pending(generationId, deferred, context, maxResultBytes)
        try {
            if (!isActive()) return unavailable("ERR_CANCELLED")

            val hasReactInstance = context != null && context.hasActiveReactInstance()
            val hasActiveUi = hasReactInstance && context?.currentActivity != null
            if (hasActiveUi) {
                context!!.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onAgentToolRequest", Arguments.createMap().apply {
                        putString("requestId", requestId)
                        putString("generationId", generationId)
                        putString("name", name)
                        putString("argumentsJson", arguments)
                        putInt("maxResultBytes", maxResultBytes)
                        putString("mode", mode)
                    })
            } else {
                val dispatched = AOTGLiveToolsHeadlessService.dispatchToolRequest(
                    context = appContext,
                    requestId = requestId,
                    generationId = generationId,
                    name = name,
                    argumentsJson = arguments,
                    maxResultBytes = maxResultBytes,
                    mode = mode
                )
                if (!dispatched) {
                    if (hasReactInstance) {
                        context!!.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            .emit("onAgentToolRequest", Arguments.createMap().apply {
                                putString("requestId", requestId)
                                putString("generationId", generationId)
                                putString("name", name)
                                putString("argumentsJson", arguments)
                                putInt("maxResultBytes", maxResultBytes)
                                putString("mode", mode)
                            })
                    } else {
                        return unavailable("ERR_TOOLS_BG_BLOCKED")
                    }
                }
            }

            val result = withTimeoutOrNull(120000) { deferred.await() }
            if (result != null) return result
            deferred.complete(unavailable("ERR_TIMEOUT"))
            emitCancellation(context, requestId, "timeout")
            return deferred.getCompleted()
        } finally {
            pending.remove(requestId)
            if (!deferred.isCompleted) emitCancellation(context, requestId, "cancelled")
        }
    }

    fun resolve(requestId: String, json: String): Boolean {
        val request = pending[requestId] ?: return false
        if (json.toByteArray(Charsets.UTF_8).size > request.maxBytes) {
            return request.result.complete(unavailable("ERR_BUDGET_EXCEEDED"))
        }
        JSONObject(json) // Reject malformed bridge output.
        return request.result.complete(json)
    }

    fun cancel(generationId: String) {
        pending.entries.filter { it.value.generationId == generationId }.forEach { (id, request) ->
            request.result.complete(unavailable("ERR_CANCELLED"))
            emitCancellation(request.context, id, "cancelled")
        }
    }

    private fun emitCancellation(context: ReactApplicationContext?, id: String, reason: String = "cancelled") {
        if (context != null && context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onAgentToolCancelled", Arguments.createMap().apply {
                    putString("requestId", id)
                    putString("reason", reason)
                })
        }
    }
}
