package com.ashish.technologies.aotg.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.MainActivity
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator
import com.ashish.technologies.aotg.R
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * HeadlessJsTaskService that executes online assistant tools (web_search / web_read / web_recall)
 * via React Native's registered `AOTGLiveToolsTask` when the app UI / Activity is closed.
 */
class AOTGLiveToolsHeadlessService : HeadlessJsTaskService() {

    companion object {
        private const val TAG = "AOTGLiveToolsService"
        private const val CHANNEL_ID = "aotg_live_tools_channel"
        private const val NOTIFICATION_ID = 9013
        private const val TASK_NAME = "AOTGLiveToolsTask"
        private const val TASK_TIMEOUT_MS = 125_000L
        private const val ACTION_CANCEL = "com.ashish.technologies.aotg.CANCEL_LIVE_SEARCH"

        const val EXTRA_REQUEST_ID = "requestId"
        const val EXTRA_GENERATION_ID = "generationId"
        const val EXTRA_TOOL_NAME = "name"
        const val EXTRA_ARGUMENTS_JSON = "argumentsJson"
        const val EXTRA_MAX_RESULT_BYTES = "maxResultBytes"
        const val EXTRA_MODE = "mode"

        fun dispatchToolRequest(
            context: Context,
            requestId: String,
            generationId: String,
            name: String,
            argumentsJson: String,
            maxResultBytes: Int,
            mode: String
        ): Boolean {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, AOTGLiveToolsHeadlessService::class.java).apply {
                putExtra(EXTRA_REQUEST_ID, requestId)
                putExtra(EXTRA_GENERATION_ID, generationId)
                putExtra(EXTRA_TOOL_NAME, name)
                putExtra(EXTRA_ARGUMENTS_JSON, argumentsJson)
                putExtra(EXTRA_MAX_RESULT_BYTES, maxResultBytes)
                putExtra(EXTRA_MODE, mode)
            }
            return try {
                ContextCompat.startForegroundService(appCtx, intent)
                true
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start headless tools service for $name: ${t.message}", t)
                false
            }
        }

        fun stopAll(context: Context) {
            runCatching {
                context.applicationContext.stopService(
                    Intent(context.applicationContext, AOTGLiveToolsHeadlessService::class.java)
                )
            }
        }
    }

    private val taskLock = Any()
    private val activeTaskIds = mutableSetOf<Int>()
    private var pendingStartCount = 0

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_CANCEL) {
            LiveTalkCoordinator.interrupt()
            return START_NOT_STICKY
        }
        promoteForeground()
        val taskConfig = getTaskConfig(intent)
        if (taskConfig == null) {
            val shouldStop = synchronized(taskLock) {
                activeTaskIds.isEmpty() && pendingStartCount <= 0
            }
            if (shouldStop) {
                stopSelf(startId)
            }
            return START_NOT_STICKY
        }
        synchronized(taskLock) {
            pendingStartCount++
        }
        return try {
            startTask(taskConfig)
            START_NOT_STICKY
        } catch (t: Throwable) {
            Log.e(TAG, "startTask failed: ${t.message}", t)
            val shouldStop = synchronized(taskLock) {
                if (pendingStartCount > 0) pendingStartCount--
                activeTaskIds.isEmpty() && pendingStartCount <= 0
            }
            if (shouldStop) {
                stopSelf(startId)
            }
            START_NOT_STICKY
        }
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        if (intent == null) return null
        val requestId = intent.getStringExtra(EXTRA_REQUEST_ID)?.takeIf { it.isNotBlank() } ?: return null
        val generationId = intent.getStringExtra(EXTRA_GENERATION_ID).orEmpty()
        val name = intent.getStringExtra(EXTRA_TOOL_NAME)?.takeIf { it.isNotBlank() } ?: return null
        val argumentsJson = intent.getStringExtra(EXTRA_ARGUMENTS_JSON).orEmpty()
        val maxResultBytes = intent.getIntExtra(EXTRA_MAX_RESULT_BYTES, 4096)
        val mode = intent.getStringExtra(EXTRA_MODE).orEmpty().ifBlank { "live" }

        val data = Arguments.createMap().apply {
            putString(EXTRA_REQUEST_ID, requestId)
            putString(EXTRA_GENERATION_ID, generationId)
            putString(EXTRA_TOOL_NAME, name)
            putString(EXTRA_ARGUMENTS_JSON, argumentsJson)
            putInt(EXTRA_MAX_RESULT_BYTES, maxResultBytes)
            putString(EXTRA_MODE, mode)
        }
        return HeadlessJsTaskConfig(TASK_NAME, data, TASK_TIMEOUT_MS, true)
    }

    override fun onHeadlessJsTaskStart(taskId: Int) {
        synchronized(taskLock) {
            if (pendingStartCount > 0) pendingStartCount--
            activeTaskIds.add(taskId)
        }
        super.onHeadlessJsTaskStart(taskId)
    }

    override fun onHeadlessJsTaskFinish(taskId: Int) {
        try {
            super.onHeadlessJsTaskFinish(taskId)
        } finally {
            val noTasksLeft = synchronized(taskLock) {
                activeTaskIds.remove(taskId)
                activeTaskIds.isEmpty() && pendingStartCount <= 0
            }
            if (noTasksLeft) {
                stopSelf()
            }
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(TAG, "Foreground service timeout reached for fgsType=$fgsType startId=$startId")
        synchronized(taskLock) {
            pendingStartCount = 0
            activeTaskIds.clear()
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }

    override fun onDestroy() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.notif_channel_web_tools),
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = getString(R.string.notif_channel_web_tools_desc)
                    setShowBadge(false)
                }
            )
        }
    }

    private fun promoteForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val tapPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = getString(R.string.notif_web_search_title)
        val subtitle = getString(R.string.notif_web_search_subtitle)
        val cancelLabel = getString(R.string.notif_web_search_cancel)
        val cancel = PendingIntent.getService(
            this, 31, Intent(this, AOTGLiveToolsHeadlessService::class.java).setAction(ACTION_CANCEL),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = Notification.Builder(this, CHANNEL_ID)
            .addAction(Notification.Action.Builder(null, cancelLabel, cancel).build())
            .setContentTitle(title)
            .setContentText(subtitle)
            .setSmallIcon(R.drawable.ic_assistant_notif)
            .setColor(getColor(R.color.aotg_notif_brand))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(tapPending)

        val collapsed = RemoteViews(packageName, R.layout.notification_status_collapsed).apply {
            setTextViewText(R.id.notif_status_title, title)
            setTextViewText(R.id.notif_status_subtitle, subtitle)
            setTextViewText(R.id.notif_status_badge, "WEB TOOLS")
            setViewVisibility(R.id.notif_status_badge, View.VISIBLE)
            setViewVisibility(R.id.notif_status_progress, View.VISIBLE)
        }
        val expanded = RemoteViews(packageName, R.layout.notification_status_expanded).apply {
            setTextViewText(R.id.notif_status_title, title)
            setTextViewText(R.id.notif_status_subtitle, subtitle)
            setTextViewText(R.id.notif_status_badge, "WEB TOOLS")
            setViewVisibility(R.id.notif_status_badge, View.VISIBLE)
            setViewVisibility(R.id.notif_status_progress, View.VISIBLE)
            setViewVisibility(R.id.notif_status_actions_row, View.VISIBLE)
            setViewVisibility(R.id.notif_status_btn_stop, View.VISIBLE)
            setTextViewText(R.id.notif_status_btn_stop, cancelLabel)
            setOnClickPendingIntent(R.id.notif_status_btn_stop, cancel)
        }

        return try {
            builder
                .setStyle(Notification.DecoratedCustomViewStyle())
                .setCustomContentView(collapsed)
                .setCustomBigContentView(expanded)
                .build()
        } catch (e: Exception) {
            Log.w(TAG, "Falling back to standard tools notification style: ${e.message}")
            builder.build()
        }
    }
}
