package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Process-wide SharedPreferences persistence for Background Voice Assistant configuration,
 * cached online tool definitions, and turns completed while React UI was closed.
 */
internal object LiveAssistantConfigStore {

    private const val PREFS_NAME = "aotg_assistant_config"

    private const val KEY_ENABLED = "assistant_enabled"
    private const val KEY_MODEL_ID = "default_model_id"
    private const val KEY_MODEL_NAME = "default_model_name"
    private const val KEY_MODEL_PATH = "default_model_path"
    private const val KEY_BACKEND = "default_backend"
    private const val KEY_SUPPORTED_BACKENDS = "default_supported_backends"
    private const val KEY_MAX_CONTEXT_LENGTH = "default_max_context_length"
    private const val KEY_CONTEXT_CAP = "default_context_cap"
    private const val KEY_SUPPORTS_TOOLS = "default_supports_function_calling"
    private const val KEY_TTS_ENGINE = "default_tts_engine"
    private const val KEY_VOICE_ID = "default_voice_id"
    private const val KEY_LANGUAGE = "language"
    private const val KEY_WAKE_HEY = "wake_hey_assistant"
    private const val KEY_WAKE_HELLO = "wake_hello_assistant"
    private const val KEY_WAKE_CHIME = "wake_chime_enabled"
    private const val KEY_KEEP_MODEL_WARM = "keep_model_warm"
    private const val KEY_STANDBY_TIMEOUT_SEC = "standby_timeout_sec"
    private const val KEY_SPEAKER_ROUTE = "speaker_route"
    private const val KEY_TOOLS_ENABLED_BG = "tools_enabled_in_bg"
    private const val KEY_SPOKEN_INSTRUCTIONS = "spoken_instructions_json"
    private const val KEY_TOOL_DEFINITIONS = "tool_definitions_json"
    private const val KEY_TOOL_INSTRUCTIONS = "tool_instructions"
    private const val KEY_TOOL_RUNTIME_ENABLED = "tool_runtime_enabled"
    private const val KEY_PENDING_TURNS = "pending_turns_json"

    private const val MAX_PENDING_TURNS = 50

    data class AssistantConfig(
        val enabled: Boolean = false,
        val defaultModelId: String = "",
        val defaultModelName: String = "",
        val defaultModelPath: String = "",
        val defaultBackend: String = "AUTO",
        val defaultSupportedBackends: List<String> = listOf("GPU", "CPU"),
        val defaultMaxContextLength: Int = 4096,
        val defaultContextCap: Int = 4096,
        val defaultSupportsFunctionCalling: Boolean = false,
        val ttsEngine: String = "auto",
        val voiceId: String = "easton",
        val language: String = "auto",
        val wakeHeyAssistant: Boolean = true,
        val wakeHelloAssistant: Boolean = true,
        val wakeChimeEnabled: Boolean = true,
        val keepModelWarm: Boolean = false,
        val standbyTimeoutSec: Int = 30,
        val speakerRoute: String = "auto",
        val toolsEnabledInBackground: Boolean = false,
        val spokenInstructions: Map<String, String> = defaultSpokenInstructions()
    ) {
        val effectiveMaxTokens: Int
            get() {
                val base = if (defaultMaxContextLength > 0) defaultMaxContextLength else 4096
                val cap = if (defaultContextCap > 0) defaultContextCap else 4096
                return minOf(base, cap).coerceIn(512, 16384)
            }
    }

    data class PendingBackgroundTurn(
        val turnId: String,
        val userText: String,
        val assistantText: String,
        val sourcesJson: String,
        val wasInterrupted: Boolean,
        val modelName: String,
        val backend: String,
        val timestampMs: Long
    )

    private val lock = Any()

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun defaultSpokenInstructions(toolsEnabled: Boolean = false): Map<String, String> {
        val toolsLine = if (toolsEnabled) "Tools: web_search, web_read, web_recall" else "Tools: off"
        return mapOf(
            "auto" to "Role: Voice assistant. $toolsLine. Prefs: tone=concise\nRules: Reply in the user's exact language and script in 1-3 natural spoken sentences (longer only if asked). Plain text only: no markdown, lists, code, emojis, or URLs aloud. Never invent live facts.",
            "en" to "Role: Voice assistant. $toolsLine. Prefs: tone=concise\nRules: Reply in English in 1-3 natural spoken sentences (longer only if asked). Plain text only: no markdown, lists, code, emojis, or URLs aloud. Never invent live facts.",
            "hi" to "Role: Voice assistant. $toolsLine. Prefs: tone=concise\nRules: Reply in Hindi (Devanagari script) in 1-3 natural spoken sentences (longer only if asked). Plain text only: no markdown, lists, code, emojis, or URLs aloud. Never invent live facts."
        )
    }

    fun loadConfig(context: Context): AssistantConfig {
        synchronized(lock) {
            val p = prefs(context)
            val supportedRaw = p.getString(KEY_SUPPORTED_BACKENDS, "GPU,CPU").orEmpty()
            val supportedList = supportedRaw
                .split(",")
                .map { it.trim().uppercase() }
                .filter { it.isNotEmpty() }
                .ifEmpty { listOf("GPU", "CPU") }
            val toolsBg = p.getBoolean(KEY_TOOLS_ENABLED_BG, false)
            val spoken = decodeSpokenInstructions(p.getString(KEY_SPOKEN_INSTRUCTIONS, null), toolsBg)

            return AssistantConfig(
                enabled = p.getBoolean(KEY_ENABLED, false),
                defaultModelId = p.getString(KEY_MODEL_ID, "").orEmpty(),
                defaultModelName = p.getString(KEY_MODEL_NAME, "").orEmpty(),
                defaultModelPath = p.getString(KEY_MODEL_PATH, "").orEmpty(),
                defaultBackend = p.getString(KEY_BACKEND, "AUTO").orEmpty().ifBlank { "AUTO" },
                defaultSupportedBackends = supportedList,
                defaultMaxContextLength = p.getInt(KEY_MAX_CONTEXT_LENGTH, 4096),
                defaultContextCap = p.getInt(KEY_CONTEXT_CAP, 4096),
                defaultSupportsFunctionCalling = p.getBoolean(KEY_SUPPORTS_TOOLS, false),
                ttsEngine = p.getString(KEY_TTS_ENGINE, "auto").orEmpty().ifBlank { "auto" },
                voiceId = p.getString(KEY_VOICE_ID, "easton").orEmpty().ifBlank { "easton" },
                language = p.getString(KEY_LANGUAGE, "auto").orEmpty().ifBlank { "auto" },
                wakeHeyAssistant = p.getBoolean(KEY_WAKE_HEY, true),
                wakeHelloAssistant = p.getBoolean(KEY_WAKE_HELLO, true),
                wakeChimeEnabled = p.getBoolean(KEY_WAKE_CHIME, true),
                keepModelWarm = p.getBoolean(KEY_KEEP_MODEL_WARM, false),
                standbyTimeoutSec = p.getInt(KEY_STANDBY_TIMEOUT_SEC, 30),
                speakerRoute = p.getString(KEY_SPEAKER_ROUTE, "auto").orEmpty().ifBlank { "auto" },
                toolsEnabledInBackground = toolsBg,
                spokenInstructions = spoken
            )
        }
    }

    fun saveConfig(context: Context, config: AssistantConfig) {
        synchronized(lock) {
            prefs(context).edit()
                .putBoolean(KEY_ENABLED, config.enabled)
                .putString(KEY_MODEL_ID, config.defaultModelId)
                .putString(KEY_MODEL_NAME, config.defaultModelName)
                .putString(KEY_MODEL_PATH, config.defaultModelPath)
                .putString(KEY_BACKEND, config.defaultBackend)
                .putString(KEY_SUPPORTED_BACKENDS, config.defaultSupportedBackends.joinToString(","))
                .putInt(KEY_MAX_CONTEXT_LENGTH, config.defaultMaxContextLength)
                .putInt(KEY_CONTEXT_CAP, config.defaultContextCap)
                .putBoolean(KEY_SUPPORTS_TOOLS, config.defaultSupportsFunctionCalling)
                .putString(KEY_TTS_ENGINE, config.ttsEngine)
                .putString(KEY_VOICE_ID, config.voiceId)
                .putString(KEY_LANGUAGE, config.language)
                .putBoolean(KEY_WAKE_HEY, config.wakeHeyAssistant)
                .putBoolean(KEY_WAKE_HELLO, config.wakeHelloAssistant)
                .putBoolean(KEY_WAKE_CHIME, config.wakeChimeEnabled)
                .putBoolean(KEY_KEEP_MODEL_WARM, config.keepModelWarm)
                .putInt(KEY_STANDBY_TIMEOUT_SEC, config.standbyTimeoutSec)
                .putString(KEY_SPEAKER_ROUTE, config.speakerRoute)
                .putBoolean(KEY_TOOLS_ENABLED_BG, config.toolsEnabledInBackground)
                .putString(KEY_SPOKEN_INSTRUCTIONS, encodeSpokenInstructions(config.spokenInstructions))
                .apply()
        }
    }

    fun setEnabled(context: Context, enabled: Boolean) {
        synchronized(lock) {
            prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply()
        }
    }

    fun isEnabled(context: Context): Boolean {
        synchronized(lock) {
            return prefs(context).getBoolean(KEY_ENABLED, false)
        }
    }

    fun saveToolCatalog(context: Context, definitionsJson: String, instructions: String) {
        synchronized(lock) {
            val hasTools = runCatching { JSONArray(definitionsJson).length() > 0 }.getOrDefault(false)
            prefs(context).edit()
                .putString(KEY_TOOL_DEFINITIONS, definitionsJson)
                .putString(KEY_TOOL_INSTRUCTIONS, instructions)
                .putBoolean(KEY_TOOL_RUNTIME_ENABLED, hasTools)
                .apply()
        }
    }

    fun loadToolCatalog(context: Context): Pair<String, String> {
        synchronized(lock) {
            val p = prefs(context)
            val defs = p.getString(KEY_TOOL_DEFINITIONS, "[]").orEmpty().ifBlank { "[]" }
            val instr = p.getString(KEY_TOOL_INSTRUCTIONS, "").orEmpty()
            return defs to instr
        }
    }

    fun appendPendingTurn(context: Context, turn: PendingBackgroundTurn) {
        synchronized(lock) {
            val current = loadPendingTurnsLocked(context).toMutableList()
            if (current.any { it.turnId == turn.turnId }) return
            current.add(turn)
            val trimmed = if (current.size > MAX_PENDING_TURNS) {
                current.takeLast(MAX_PENDING_TURNS)
            } else {
                current
            }
            savePendingTurnsLocked(context, trimmed)
        }
    }

    fun getPendingTurns(context: Context): List<PendingBackgroundTurn> {
        synchronized(lock) {
            return loadPendingTurnsLocked(context)
        }
    }

    fun ackPendingTurns(context: Context, turnIds: Collection<String>) {
        if (turnIds.isEmpty()) return
        val idSet = turnIds.toSet()
        synchronized(lock) {
            val remaining = loadPendingTurnsLocked(context).filterNot { it.turnId in idSet }
            savePendingTurnsLocked(context, remaining)
        }
    }

    private fun loadPendingTurnsLocked(context: Context): List<PendingBackgroundTurn> {
        val raw = prefs(context).getString(KEY_PENDING_TURNS, "[]").orEmpty()
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        val result = ArrayList<PendingBackgroundTurn>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val turnId = obj.optString("turnId").takeIf { it.isNotBlank() } ?: continue
            result.add(
                PendingBackgroundTurn(
                    turnId = turnId,
                    userText = obj.optString("userText", ""),
                    assistantText = obj.optString("assistantText", ""),
                    sourcesJson = obj.optString("sourcesJson", ""),
                    wasInterrupted = obj.optBoolean("wasInterrupted", false),
                    modelName = obj.optString("modelName", ""),
                    backend = obj.optString("backend", ""),
                    timestampMs = obj.optLong("timestampMs", 0L)
                )
            )
        }
        return result
    }

    private fun savePendingTurnsLocked(context: Context, turns: List<PendingBackgroundTurn>) {
        val arr = JSONArray()
        for (t in turns) {
            arr.put(
                JSONObject().apply {
                    put("turnId", t.turnId)
                    put("userText", t.userText)
                    put("assistantText", t.assistantText)
                    put("sourcesJson", t.sourcesJson)
                    put("wasInterrupted", t.wasInterrupted)
                    put("modelName", t.modelName)
                    put("backend", t.backend)
                    put("timestampMs", t.timestampMs)
                }
            )
        }
        prefs(context).edit().putString(KEY_PENDING_TURNS, arr.toString()).apply()
    }

    private fun encodeSpokenInstructions(map: Map<String, String>): String {
        val obj = JSONObject()
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    private fun decodeSpokenInstructions(raw: String?, toolsEnabled: Boolean): Map<String, String> {
        val defaults = defaultSpokenInstructions(toolsEnabled)
        if (raw.isNullOrBlank()) return defaults
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return defaults
        return mapOf(
            "auto" to obj.optString("auto", "").ifBlank { defaults.getValue("auto") },
            "en" to obj.optString("en", "").ifBlank { defaults.getValue("en") },
            "hi" to obj.optString("hi", "").ifBlank { defaults.getValue("hi") }
        )
    }
}
