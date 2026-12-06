package com.ashish.technologies.aotg.services

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAssistantConfigStore
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

/**
 * Foreground microphone Service keeping AOTG Live Talk and hands-free Wake-Word
 * Standby alive across navigation, minimization, and app UI closure.
 */
class LiveTalkForegroundService : Service() {

    companion object {
        private const val TAG = "LiveTalkFgService"

        const val ACTION_START_OR_UPDATE = "com.ashish.technologies.aotg.LIVE_TALK_START_OR_UPDATE"
        const val ACTION_TOGGLE_MUTE = "com.ashish.technologies.aotg.LIVE_TALK_TOGGLE_MUTE"
        const val ACTION_INTERRUPT = "com.ashish.technologies.aotg.LIVE_TALK_INTERRUPT"
        const val ACTION_END_ACTIVE = "com.ashish.technologies.aotg.LIVE_TALK_END_ACTIVE"
        const val ACTION_STOP_COMPLETELY = "com.ashish.technologies.aotg.LIVE_TALK_STOP_COMPLETELY"
        const val ACTION_TALK_NOW = "com.ashish.technologies.aotg.LIVE_TALK_TALK_NOW"

        private const val EXTRA_MODE = "mode"
        private const val EXTRA_ENGINE_STATE = "engineState"
        private const val EXTRA_MUTED = "muted"
        private const val EXTRA_STANDBY_PAUSED = "standbyPaused"

        @Volatile
        var isServiceRunning: Boolean = false
            private set

        fun startOrUpdate(
            context: Context,
            mode: String,
            engineState: String,
            muted: Boolean,
            standbyPaused: Boolean = false
        ) {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, LiveTalkForegroundService::class.java).apply {
                action = ACTION_START_OR_UPDATE
                putExtra(EXTRA_MODE, mode)
                putExtra(EXTRA_ENGINE_STATE, engineState)
                putExtra(EXTRA_MUTED, muted)
                putExtra(EXTRA_STANDBY_PAUSED, standbyPaused)
            }
            try {
                ContextCompat.startForegroundService(appCtx, intent)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start LiveTalkForegroundService ($mode): ${t.message}", t)
            }
        }

        fun updateNotificationIfRunning(
            context: Context,
            mode: String,
            engineState: String,
            muted: Boolean,
            standbyPaused: Boolean = false
        ) {
            if (!isServiceRunning) return
            val appCtx = context.applicationContext
            val notification = LiveTalkNotificationHelper.buildNotification(
                context = appCtx,
                mode = mode,
                engineState = engineState,
                muted = muted,
                standbyPaused = standbyPaused
            )
            runCatching {
                appCtx.getSystemService(NotificationManager::class.java)
                    .notify(LiveTalkNotificationHelper.NOTIFICATION_ID, notification)
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.applicationContext.stopService(
                    Intent(context.applicationContext, LiveTalkForegroundService::class.java)
                )
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        LiveTalkCoordinator.init(applicationContext)
        LiveTalkNotificationHelper.ensureChannel(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            val cfg = LiveAssistantConfigStore.loadConfig(applicationContext)
            val coordinatorMode = LiveTalkCoordinator.getAssistantMode()
            val shouldKeep = cfg.enabled ||
                coordinatorMode == LiveTalkCoordinator.MODE_ACTIVE_CONVERSATION ||
                coordinatorMode == LiveTalkCoordinator.MODE_LOADING_MODEL
            val recoveryMode = if (coordinatorMode == LiveTalkCoordinator.MODE_STOPPED) {
                LiveTalkCoordinator.MODE_WAKE_LISTENING
            } else {
                coordinatorMode
            }
            promoteForeground(recoveryMode, LiveTalkCoordinator.getCurrentEngineState(), muted = false, standbyPaused = false)
            if (!shouldKeep) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
                return START_NOT_STICKY
            }
            if (coordinatorMode == LiveTalkCoordinator.MODE_STOPPED && cfg.enabled) {
                LiveTalkCoordinator.startStandby()
            }
            return START_STICKY
        }

        val action = intent.action ?: ACTION_START_OR_UPDATE
        val mode = intent.getStringExtra(EXTRA_MODE) ?: LiveTalkCoordinator.getAssistantMode()
            .let { if (it == LiveTalkCoordinator.MODE_STOPPED) LiveTalkCoordinator.MODE_WAKE_LISTENING else it }
        val engineState = intent.getStringExtra(EXTRA_ENGINE_STATE) ?: LiveTalkCoordinator.getCurrentEngineState()
        val muted = intent.getBooleanExtra(EXTRA_MUTED, false)
        val standbyPaused = intent.getBooleanExtra(EXTRA_STANDBY_PAUSED, false)

        promoteForeground(mode, engineState, muted, standbyPaused)

        when (action) {
            ACTION_TOGGLE_MUTE -> {
                LiveTalkCoordinator.toggleMuteFromNotification()
            }
            ACTION_INTERRUPT -> {
                LiveTalkCoordinator.interrupt()
            }
            ACTION_END_ACTIVE -> {
                LiveTalkCoordinator.stopActiveSession(stopCompletely = false)
            }
            ACTION_STOP_COMPLETELY -> {
                LiveTalkCoordinator.stopStandby(disableConfig = true)
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
                return START_NOT_STICKY
            }
            ACTION_TALK_NOW -> {
                LiveTalkCoordinator.activateFromExternalTrigger("notification")
            }
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val cfg = LiveAssistantConfigStore.loadConfig(applicationContext)
        val mode = LiveTalkCoordinator.getAssistantMode()
        if (cfg.enabled || mode != LiveTalkCoordinator.MODE_STOPPED) {
            updateNotificationIfRunning(
                context = this,
                mode = if (mode == LiveTalkCoordinator.MODE_STOPPED) LiveTalkCoordinator.MODE_WAKE_LISTENING else mode,
                engineState = LiveTalkCoordinator.getCurrentEngineState(),
                muted = false,
                standbyPaused = false
            )
        }
    }

    private fun promoteForeground(
        mode: String,
        engineState: String,
        muted: Boolean,
        standbyPaused: Boolean
    ) {
        val notification = LiveTalkNotificationHelper.buildNotification(
            context = this,
            mode = mode,
            engineState = engineState,
            muted = muted,
            standbyPaused = standbyPaused
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            startForeground(
                LiveTalkNotificationHelper.NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            )
        } else {
            startForeground(LiveTalkNotificationHelper.NOTIFICATION_ID, notification)
        }
        isServiceRunning = true
    }

    override fun onDestroy() {
        isServiceRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
