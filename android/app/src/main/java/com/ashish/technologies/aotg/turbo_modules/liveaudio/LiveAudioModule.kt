package com.ashish.technologies.aotg.turbo_modules.liveaudio

import android.Manifest
import android.app.NotificationManager
import android.app.StatusBarManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.MainActivity
import com.ashish.technologies.aotg.NativeLiveAudioSpec
import com.ashish.technologies.aotg.R
import com.ashish.technologies.aotg.services.LiveTalkTileService
import com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolsRuntime
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * Thin React Native TurboModule facade delegating all audio/STT/LLM/TTS/standby
 * work to the process-lifetime [LiveTalkCoordinator].
 */
class LiveAudioModule(
    private val reactContext: ReactApplicationContext
) : NativeLiveAudioSpec(reactContext) {

    companion object {
        const val NAME = "LiveAudio"
        private const val TAG = "LiveAudioModule"

        private const val EVENT_AUDIO_LEVEL = "onAudioLevel"
        private const val EVENT_TRANSCRIPT_DELTA = "onTranscriptDelta"
        private const val EVENT_STATE_CHANGE = "onStateChange"
        private const val EVENT_TURN_COMMITTED = "onTurnCommitted"
        private const val EVENT_ROUTE_OR_FOCUS_CHANGE = "onRouteOrFocusChange"
        private const val EVENT_TTS_DOWNLOAD_PROGRESS = "onTtsDownloadProgress"
        private const val EVENT_TTS_CONFIG_CHANGED = "onTtsConfigChanged"
        private const val EVENT_ERROR = "onError"
        private const val EVENT_ASSISTANT_STATE_CHANGED = "onAssistantStateChanged"
        private const val EVENT_OPEN_LIVE_TALK_REQUESTED = "onOpenLiveTalkRequested"
        private const val EVENT_SPEAK_STATE_CHANGED = "onSpeakStateChanged"
        private const val EVENT_DICTATION_RESULT = "onDictationResult"
        private const val EVENT_DICTATION_STATE_CHANGED = "onDictationStateChanged"

        @Volatile
        private var activeModuleInstance: LiveAudioModule? = null

        fun notifyOpenLiveTalkRequested() {
            activeModuleInstance?.emitOpenLiveTalkRequested()
        }
    }

    private var listenerCount = 0

    private val coordinatorSink = object : LiveTalkCoordinator.EventSink {
        override fun onAudioLevel(micLevel: Double, speakerLevel: Double, vadProb: Double, speechActive: Boolean) {
            sendEvent(EVENT_AUDIO_LEVEL, Arguments.createMap().apply {
                putDouble("micLevel", micLevel)
                putDouble("speakerLevel", speakerLevel)
                putDouble("vadProb", vadProb)
                putBoolean("speechActive", speechActive)
            })
        }

        override fun onTranscriptDelta(
            turnId: String,
            role: String,
            textDelta: String,
            fullText: String,
            isFinal: Boolean
        ) {
            sendEvent(EVENT_TRANSCRIPT_DELTA, Arguments.createMap().apply {
                putString("turnId", turnId)
                putString("role", role)
                putString("textDelta", textDelta)
                putString("fullText", fullText)
                putBoolean("isFinal", isFinal)
            })
        }

        override fun onStateChange(state: String, previousState: String) {
            sendEvent(EVENT_STATE_CHANGE, Arguments.createMap().apply {
                putString("state", state)
                putString("previousState", previousState)
            })
        }

        override fun onTurnCommitted(
            turnId: String,
            userText: String,
            assistantText: String,
            sourcesJson: String,
            wasInterrupted: Boolean,
            inputMode: String
        ) {
            sendEvent(EVENT_TURN_COMMITTED, Arguments.createMap().apply {
                putString("turnId", turnId)
                putString("userText", userText)
                putString("assistantText", assistantText)
                if (sourcesJson.isNotBlank()) putString("sourcesJson", sourcesJson)
                putBoolean("wasInterrupted", wasInterrupted)
                putString("inputMode", inputMode)
            })
        }

        override fun onRouteOrFocusChange(route: String, focusState: String, aecEnabled: Boolean) {
            sendEvent(EVENT_ROUTE_OR_FOCUS_CHANGE, Arguments.createMap().apply {
                putString("route", route)
                putString("focusState", focusState)
                putBoolean("aecEnabled", aecEnabled)
            })
        }

        override fun onTtsDownloadProgress(
            modelId: String,
            status: String,
            percent: Int,
            downloadedBytes: Double,
            totalBytes: Double,
            currentFile: String?,
            error: String?
        ) {
            sendEvent(EVENT_TTS_DOWNLOAD_PROGRESS, Arguments.createMap().apply {
                putString("modelId", modelId)
                putString("status", status)
                putInt("percent", percent)
                putDouble("downloadedBytes", downloadedBytes)
                putDouble("totalBytes", totalBytes)
                if (currentFile != null) putString("currentFile", currentFile)
                if (error != null) putString("error", error)
            })
        }

        override fun onTtsConfigChanged() {
            sendEvent(EVENT_TTS_CONFIG_CHANGED, LiveTalkCoordinator.buildCapabilitiesMap())
        }

        override fun onError(code: String, message: String, recoverable: Boolean) {
            sendEvent(EVENT_ERROR, Arguments.createMap().apply {
                putString("code", code)
                putString("message", message)
                putBoolean("recoverable", recoverable)
            })
        }

        override fun onAssistantStateChanged(assistantMode: String, standbyPaused: Boolean, trigger: String) {
            sendEvent(EVENT_ASSISTANT_STATE_CHANGED, Arguments.createMap().apply {
                putString("assistantMode", assistantMode)
                putBoolean("standbyPaused", standbyPaused)
                putString("launchTrigger", trigger)
            })
        }

        override fun onSpeakStateChanged(messageId: String, state: String, error: String?) {
            sendEvent(EVENT_SPEAK_STATE_CHANGED, Arguments.createMap().apply {
                putString("messageId", messageId)
                putString("state", state)
                if (error != null) putString("error", error)
            })
        }

        override fun onDictationResult(text: String, isFinal: Boolean) {
            sendEvent(EVENT_DICTATION_RESULT, Arguments.createMap().apply {
                putString("text", text)
                putBoolean("isFinal", isFinal)
            })
        }

        override fun onDictationStateChanged(state: String, error: String?) {
            sendEvent(EVENT_DICTATION_STATE_CHANGED, Arguments.createMap().apply {
                putString("state", state)
                if (error != null) putString("error", error)
            })
        }
    }

    init {
        activeModuleInstance = this
        LiveTalkCoordinator.init(reactContext)
        LiveTalkCoordinator.attachEventSink(coordinatorSink)
    }

    override fun getName(): String = NAME

    override fun invalidate() {
        if (activeModuleInstance === this) {
            activeModuleInstance = null
        }
        LiveTalkCoordinator.detachEventSink(coordinatorSink)
        super.invalidate()
    }

    override fun startSession(config: ReadableMap, promise: Promise) =
        LiveTalkCoordinator.startForegroundSession(config, promise)

    override fun stopSession(promise: Promise) =
        LiveTalkCoordinator.stopActiveSession(stopCompletely = false, promise = promise)

    override fun interrupt(promise: Promise) =
        LiveTalkCoordinator.interrupt(promise)

    override fun muteMic(muted: Boolean, promise: Promise) =
        LiveTalkCoordinator.muteMic(muted, promise)

    override fun commitTurn(promise: Promise) =
        LiveTalkCoordinator.commitTurn(promise)

    override fun setOutputRoute(route: String, promise: Promise) =
        LiveTalkCoordinator.setOutputRoute(route, promise)

    override fun getCapabilities(promise: Promise) {
        try {
            promise.resolve(LiveTalkCoordinator.buildCapabilitiesMap())
        } catch (t: Throwable) {
            promise.reject("ERR_CAPABILITIES", t.message, t)
        }
    }

    override fun downloadPhononModel(variant: String, voiceId: String, promise: Promise) =
        LiveTalkCoordinator.downloadPhononModel(variant, voiceId, promise)

    override fun cancelPhononDownload(promise: Promise) =
        LiveTalkCoordinator.cancelPhononDownload(promise)

    override fun deletePhononModel(promise: Promise) =
        LiveTalkCoordinator.deletePhononModel(promise)

    override fun downloadTtsModel(modelId: String, voiceId: String, label: String, promise: Promise) =
        LiveTalkCoordinator.downloadTtsModel(modelId, voiceId, label, promise)

    override fun cancelTtsModelDownload(modelId: String, promise: Promise) =
        LiveTalkCoordinator.cancelTtsModelDownload(modelId, promise)

    override fun deleteTtsModel(modelId: String, label: String, promise: Promise) =
        LiveTalkCoordinator.deleteTtsModel(modelId, label, promise)

    override fun setTtsConfig(ttsEngine: String, voiceId: String, label: String, promise: Promise) =
        LiveTalkCoordinator.setTtsConfig(ttsEngine, voiceId, label, promise)

    override fun setLanguage(language: String, promise: Promise) =
        LiveTalkCoordinator.setLanguage(language, promise)

    override fun getSessionSnapshot(promise: Promise) {
        try {
            val map = LiveTalkCoordinator.buildSessionSnapshotMap()
            val openRequested = MainActivity.pendingOpenLiveTalkRequested
            MainActivity.pendingOpenLiveTalkRequested = false
            map.putBoolean("openRequested", openRequested)
            promise.resolve(map)
        } catch (t: Throwable) {
            promise.reject("ERR_SNAPSHOT", t.message, t)
        }
    }

    override fun ackCommittedTurn(turnId: String, promise: Promise) {
        try {
            if (turnId.isNotBlank()) {
                LiveAssistantConfigStore.ackPendingTurns(reactContext, listOf(turnId))
            }
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("ERR_ACK_TURN", t.message, t)
        }
    }

    override fun setUiModalVisible(visible: Boolean) {
        LiveTalkCoordinator.setUiModalVisible(visible)
    }

    override fun getAssistantConfig(promise: Promise) {
        try {
            val cfg = LiveAssistantConfigStore.loadConfig(reactContext)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("enabled", cfg.enabled)
                putString("defaultModelId", cfg.defaultModelId)
                putString("defaultModelName", cfg.defaultModelName)
                putString("defaultModelPath", cfg.defaultModelPath)
                putString("defaultBackend", cfg.defaultBackend)
                putArray("defaultSupportedBackends", Arguments.createArray().apply {
                    cfg.defaultSupportedBackends.forEach { pushString(it) }
                })
                putInt("defaultMaxContextLength", cfg.defaultMaxContextLength)
                putInt("defaultContextCap", cfg.defaultContextCap)
                putBoolean("defaultSupportsFunctionCalling", cfg.defaultSupportsFunctionCalling)
                putString("ttsEngine", cfg.ttsEngine)
                putString("voiceId", cfg.voiceId)
                putString("language", cfg.language)
                putBoolean("wakeHeyAssistant", cfg.wakeHeyAssistant)
                putBoolean("wakeHelloAssistant", cfg.wakeHelloAssistant)
                putBoolean("wakeChimeEnabled", cfg.wakeChimeEnabled)
                putBoolean("keepModelWarm", cfg.keepModelWarm)
                putInt("standbyTimeoutSec", cfg.standbyTimeoutSec)
                putString("speakerRoute", cfg.speakerRoute)
                putBoolean("toolsEnabledInBackground", cfg.toolsEnabledInBackground)
                putMap("spokenInstructions", Arguments.createMap().apply {
                    putString("auto", cfg.spokenInstructions["auto"].orEmpty())
                    putString("en", cfg.spokenInstructions["en"].orEmpty())
                    putString("hi", cfg.spokenInstructions["hi"].orEmpty())
                })
            })
        } catch (t: Throwable) {
            promise.reject("ERR_GET_ASSISTANT_CONFIG", t.message, t)
        }
    }

    override fun setAssistantConfig(config: ReadableMap, promise: Promise) {
        try {
            val prev = LiveAssistantConfigStore.loadConfig(reactContext)
            val defaults = LiveAssistantConfigStore.defaultSpokenInstructions(
                if (config.hasKey("toolsEnabledInBackground")) config.getBoolean("toolsEnabledInBackground")
                else prev.toolsEnabledInBackground
            )

            val supportedBackends = if (config.hasKey("defaultSupportedBackends")) {
                val arr = config.getArray("defaultSupportedBackends")
                val list = mutableListOf<String>()
                if (arr != null) {
                    for (i in 0 until arr.size()) {
                        arr.getString(i)?.trim()?.uppercase()?.takeIf { it.isNotEmpty() }?.let { list.add(it) }
                    }
                }
                list.ifEmpty { prev.defaultSupportedBackends }
            } else {
                prev.defaultSupportedBackends
            }

            val spokenMap = if (config.hasKey("spokenInstructions")) {
                val m = config.getMap("spokenInstructions")
                mapOf(
                    "auto" to (m?.getString("auto")?.takeIf { it.isNotBlank() } ?: defaults.getValue("auto")),
                    "en" to (m?.getString("en")?.takeIf { it.isNotBlank() } ?: defaults.getValue("en")),
                    "hi" to (m?.getString("hi")?.takeIf { it.isNotBlank() } ?: defaults.getValue("hi"))
                )
            } else {
                prev.spokenInstructions
            }

            val updated = LiveAssistantConfigStore.AssistantConfig(
                enabled = if (config.hasKey("enabled")) config.getBoolean("enabled") else prev.enabled,
                defaultModelId = if (config.hasKey("defaultModelId")) config.getString("defaultModelId").orEmpty() else prev.defaultModelId,
                defaultModelName = if (config.hasKey("defaultModelName")) config.getString("defaultModelName").orEmpty() else prev.defaultModelName,
                defaultModelPath = if (config.hasKey("defaultModelPath")) config.getString("defaultModelPath").orEmpty() else prev.defaultModelPath,
                defaultBackend = if (config.hasKey("defaultBackend")) config.getString("defaultBackend").orEmpty().ifBlank { "AUTO" } else prev.defaultBackend,
                defaultSupportedBackends = supportedBackends,
                defaultMaxContextLength = if (config.hasKey("defaultMaxContextLength")) config.getInt("defaultMaxContextLength") else prev.defaultMaxContextLength,
                defaultContextCap = if (config.hasKey("defaultContextCap")) config.getInt("defaultContextCap") else prev.defaultContextCap,
                defaultSupportsFunctionCalling = if (config.hasKey("defaultSupportsFunctionCalling")) config.getBoolean("defaultSupportsFunctionCalling") else prev.defaultSupportsFunctionCalling,
                ttsEngine = if (config.hasKey("ttsEngine")) config.getString("ttsEngine").orEmpty().ifBlank { "auto" } else prev.ttsEngine,
                voiceId = if (config.hasKey("voiceId")) config.getString("voiceId").orEmpty().ifBlank { PhononModelManager.DEFAULT_VOICE_ID } else prev.voiceId,
                language = if (config.hasKey("language")) config.getString("language").orEmpty().ifBlank { "auto" } else prev.language,
                wakeHeyAssistant = if (config.hasKey("wakeHeyAssistant")) config.getBoolean("wakeHeyAssistant") else prev.wakeHeyAssistant,
                wakeHelloAssistant = if (config.hasKey("wakeHelloAssistant")) config.getBoolean("wakeHelloAssistant") else prev.wakeHelloAssistant,
                wakeChimeEnabled = if (config.hasKey("wakeChimeEnabled")) config.getBoolean("wakeChimeEnabled") else prev.wakeChimeEnabled,
                keepModelWarm = if (config.hasKey("keepModelWarm")) config.getBoolean("keepModelWarm") else prev.keepModelWarm,
                standbyTimeoutSec = if (config.hasKey("standbyTimeoutSec")) config.getInt("standbyTimeoutSec") else prev.standbyTimeoutSec,
                speakerRoute = if (config.hasKey("speakerRoute")) config.getString("speakerRoute").orEmpty().ifBlank { "auto" } else prev.speakerRoute,
                toolsEnabledInBackground = if (config.hasKey("toolsEnabledInBackground")) config.getBoolean("toolsEnabledInBackground") else prev.toolsEnabledInBackground,
                spokenInstructions = spokenMap
            )

            LiveAssistantConfigStore.saveConfig(reactContext, updated)
            LiveTalkCoordinator.applyAssistantConfigUpdate(updated)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("ERR_SET_ASSISTANT_CONFIG", t.message, t)
        }
    }

    override fun setAssistantStandbyEnabled(enabled: Boolean, promise: Promise) {
        if (enabled) {
            LiveAssistantConfigStore.setEnabled(reactContext, true)
            LiveTalkCoordinator.startStandby(promise)
        } else {
            LiveTalkCoordinator.stopStandby(disableConfig = true, promise = promise)
        }
    }

    override fun getAssistantSystemStatus(promise: Promise) {
        try {
            val isDefaultAssistant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                reactContext.getSystemService(RoleManager::class.java)
                    ?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true
            } else {
                val activeVis = Settings.Secure.getString(
                    reactContext.contentResolver,
                    "voice_interaction_service"
                ).orEmpty()
                activeVis.startsWith("${reactContext.packageName}/")
            }

            val hasRecordAudio = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED

            val hasPostNotifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED ||
                    (reactContext.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true)
            } else {
                true
            }

            val ignoringBattery = reactContext.getSystemService(PowerManager::class.java)
                ?.isIgnoringBatteryOptimizations(reactContext.packageName) == true

            val snapshot = LiveTalkCoordinator.buildSessionSnapshotMap()
            promise.resolve(Arguments.createMap().apply {
                putBoolean("isDefaultAssistant", isDefaultAssistant)
                putBoolean("hasRecordAudio", hasRecordAudio)
                putBoolean("hasPostNotifications", hasPostNotifications)
                putBoolean("isIgnoringBatteryOptimizations", ignoringBattery)
                putBoolean("canRequestAddTile", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                putBoolean("canStreamPipeStt", LiveTalkCoordinator.canStreamPipeStt())
                putString("assistantMode", snapshot.getString("assistantMode") ?: "STOPPED")
                putBoolean("standbyPaused", snapshot.getBoolean("standbyPaused"))
            })
        } catch (t: Throwable) {
            promise.reject("ERR_ASSISTANT_STATUS", t.message, t)
        }
    }

    override fun openDefaultAssistantSettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_VOICE_INPUT_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val activity = reactContext.currentActivity
            if (activity != null && !activity.isFinishing) {
                activity.startActivity(intent)
            } else {
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (_: Throwable) {
            try {
                val fallback = Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(fallback)
                promise.resolve(true)
            } catch (err: Throwable) {
                promise.reject("ERR_OPEN_ASSISTANT_SETTINGS", err.message, err)
            }
        }
    }

    override fun requestAddQuickSettingsTile(promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            promise.resolve("unsupported")
            return
        }
        val activity = reactContext.currentActivity
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            promise.resolve("denied")
            return
        }
        val statusBarManager = reactContext.getSystemService(StatusBarManager::class.java)
        if (statusBarManager == null) {
            promise.resolve("unsupported")
            return
        }
        try {
            statusBarManager.requestAddTileService(
                ComponentName(reactContext, LiveTalkTileService::class.java),
                reactContext.getString(R.string.assistant_tile_label),
                Icon.createWithResource(reactContext, R.drawable.ic_assistant_tile),
                reactContext.mainExecutor
            ) { resultCode ->
                val result = when (resultCode) {
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED -> "added"
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> "already_added"
                    else -> "denied"
                }
                promise.resolve(result)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "requestAddTileService failed: ${t.message}")
            promise.resolve("denied")
        }
    }

    override fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            val pm = reactContext.getSystemService(PowerManager::class.java)
            if (pm?.isIgnoringBatteryOptimizations(reactContext.packageName) == true) {
                promise.resolve(true)
                return
            }
            val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val activity = reactContext.currentActivity
            if (activity != null && !activity.isFinishing) {
                activity.startActivity(intent)
            } else {
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("ERR_BATTERY_OPT", err.message, err)
        }
    }

    override fun syncAssistantToolCatalog(definitionsJson: String, instructions: String, promise: Promise) {
        try {
            AgentToolsRuntime.configureAssistantCatalog(definitionsJson, instructions)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("ERR_ASSISTANT_TOOL_CATALOG", "Invalid assistant tool catalog", t)
        }
    }

    override fun speakMessageText(messageId: String, text: String, promise: Promise) =
        LiveTalkCoordinator.speakMessageText(messageId, text, promise)

    override fun stopSpeakingMessage(promise: Promise) =
        LiveTalkCoordinator.stopSpeakingMessage(promise)

    override fun startDictation(language: String, allowExternal: Boolean, promise: Promise) =
        LiveTalkCoordinator.startDictation(language, allowExternal, promise)

    override fun stopDictation(promise: Promise) =
        LiveTalkCoordinator.stopDictation(promise)

    override fun addListener(eventName: String) {
        listenerCount++
    }

    override fun removeListeners(count: Double) {
        listenerCount = maxOf(0, listenerCount - count.toInt())
    }

    private fun emitOpenLiveTalkRequested() {
        sendEvent(EVENT_OPEN_LIVE_TALK_REQUESTED, Arguments.createMap().apply {
            putBoolean("requested", true)
        })
    }

    private fun sendEvent(eventName: String, params: WritableMap) {
        try {
            if (reactContext.hasActiveReactInstance()) {
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    ?.emit(eventName, params)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Error emitting $eventName: ${t.message}")
        }
    }
}
