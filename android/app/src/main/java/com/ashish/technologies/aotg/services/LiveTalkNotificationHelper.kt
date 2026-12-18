package com.ashish.technologies.aotg.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import com.ashish.technologies.aotg.MainActivity
import com.ashish.technologies.aotg.R
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAssistantConfigStore
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

internal object LiveTalkNotificationHelper {

    private const val TAG = "LiveTalkNotifHelper"
    const val CHANNEL_ID = "aotg_live_assistant_channel"
    const val NOTIFICATION_ID = 9012

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.notif_channel_voice),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = context.getString(R.string.notif_channel_voice_desc)
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun applyStatusRemoteViews(
        views: RemoteViews,
        title: String,
        subtitle: String,
        badge: String,
        showActiveBar: Boolean,
        primaryLabel: String? = null,
        primaryIntent: PendingIntent? = null,
        secondaryLabel: String? = null,
        secondaryIntent: PendingIntent? = null,
        stopLabel: String? = null,
        stopIntent: PendingIntent? = null,
        isExpanded: Boolean = false
    ) {
        views.setTextViewText(R.id.notif_status_title, title)
        views.setTextViewText(R.id.notif_status_subtitle, subtitle)
        views.setTextViewText(R.id.notif_status_badge, badge)
        views.setViewVisibility(R.id.notif_status_badge, View.VISIBLE)
        views.setViewVisibility(R.id.notif_status_progress, if (showActiveBar) View.VISIBLE else View.GONE)

        if (isExpanded) {
            val hasPrimary = !primaryLabel.isNullOrBlank() && primaryIntent != null
            val hasSecondary = !secondaryLabel.isNullOrBlank() && secondaryIntent != null
            val hasStop = !stopLabel.isNullOrBlank() && stopIntent != null
            views.setViewVisibility(
                R.id.notif_status_actions_row,
                if (hasPrimary || hasSecondary || hasStop) View.VISIBLE else View.GONE
            )

            if (hasPrimary) {
                views.setTextViewText(R.id.notif_status_btn_primary, primaryLabel)
                views.setOnClickPendingIntent(R.id.notif_status_btn_primary, primaryIntent)
                views.setViewVisibility(R.id.notif_status_btn_primary, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.notif_status_btn_primary, View.GONE)
            }

            if (hasSecondary) {
                views.setTextViewText(R.id.notif_status_btn_secondary, secondaryLabel)
                views.setOnClickPendingIntent(R.id.notif_status_btn_secondary, secondaryIntent)
                views.setViewVisibility(R.id.notif_status_btn_secondary, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.notif_status_btn_secondary, View.GONE)
            }

            if (hasStop) {
                views.setTextViewText(R.id.notif_status_btn_stop, stopLabel)
                views.setOnClickPendingIntent(R.id.notif_status_btn_stop, stopIntent)
                views.setViewVisibility(R.id.notif_status_btn_stop, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.notif_status_btn_stop, View.GONE)
            }
        }
    }

    fun buildNotification(
        context: Context,
        mode: String,
        engineState: String,
        muted: Boolean,
        standbyPaused: Boolean
    ): Notification {
        ensureChannel(context)

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_OPEN_LIVE_TALK, mode == LiveTalkCoordinator.MODE_ACTIVE_CONVERSATION || mode == LiveTalkCoordinator.MODE_LOADING_MODEL)
        }
        val tapPending = PendingIntent.getActivity(
            context,
            0,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_assistant_notif)
            .setColor(context.getColor(R.color.aotg_notif_brand))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(tapPending)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }

        val title: String
        val subtitle: String
        val badge: String
        val showActiveBar: Boolean
        var primaryLabel: String? = null
        var primaryPending: PendingIntent? = null
        var secondaryLabel: String? = null
        var secondaryPending: PendingIntent? = null
        val stopLabel = context.getString(R.string.notif_action_stop)
        val stopPending: PendingIntent

        when (mode) {
            LiveTalkCoordinator.MODE_WAKE_LISTENING -> {
                val cfg = LiveAssistantConfigStore.loadConfig(context)
                title = context.getString(R.string.notif_title_voice)
                subtitle = when {
                    standbyPaused -> context.getString(R.string.notif_standby_paused)
                    cfg.wakeHeyAssistant && cfg.wakeHelloAssistant -> "Listening for \"Hey Assistant\" or \"Hello Assistant\""
                    cfg.wakeHeyAssistant -> "Listening for \"Hey Assistant\""
                    cfg.wakeHelloAssistant -> "Listening for \"Hello Assistant\""
                    else -> context.getString(R.string.notif_listening_wake_generic)
                }
                badge = if (standbyPaused) "PAUSED" else "STANDBY"
                showActiveBar = !standbyPaused
                primaryLabel = context.getString(R.string.notif_action_talk_now)
                primaryPending = PendingIntent.getService(
                    context,
                    11,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_TALK_NOW
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                stopPending = PendingIntent.getService(
                    context,
                    12,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_STOP_COMPLETELY
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            LiveTalkCoordinator.MODE_LOADING_MODEL -> {
                title = context.getString(R.string.notif_title_voice)
                subtitle = context.getString(R.string.notif_preparing_voice)
                badge = "LOADING"
                showActiveBar = true
                stopPending = PendingIntent.getService(
                    context,
                    13,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_STOP_COMPLETELY
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            else -> {
                title = context.getString(R.string.notif_title_live_talk)
                subtitle = when {
                    muted -> context.getString(R.string.notif_mic_muted)
                    engineState == "THINKING" -> context.getString(R.string.notif_state_thinking)
                    engineState == "SPEAKING" -> context.getString(R.string.notif_state_speaking)
                    else -> context.getString(R.string.notif_state_listening)
                }
                badge = when {
                    muted -> "MUTED"
                    engineState == "THINKING" -> "THINKING"
                    engineState == "SPEAKING" -> "SPEAKING"
                    else -> "LIVE TALK"
                }
                showActiveBar = !muted
                primaryLabel = if (muted) {
                    context.getString(R.string.notif_action_unmute)
                } else {
                    context.getString(R.string.notif_action_mute)
                }
                primaryPending = PendingIntent.getService(
                    context,
                    21,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_TOGGLE_MUTE
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                if (engineState == "THINKING" || engineState == "SPEAKING") {
                    secondaryLabel = context.getString(R.string.notif_action_interrupt)
                    secondaryPending = PendingIntent.getService(
                        context,
                        22,
                        Intent(context, LiveTalkForegroundService::class.java).apply {
                            action = LiveTalkForegroundService.ACTION_INTERRUPT
                        },
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                }
                stopPending = PendingIntent.getService(
                    context,
                    23,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_STOP_COMPLETELY
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }
        }

        builder.setContentTitle(title).setContentText(subtitle)

        val collapsed = RemoteViews(context.packageName, R.layout.notification_status_collapsed).also {
            applyStatusRemoteViews(
                views = it,
                title = title,
                subtitle = subtitle,
                badge = badge,
                showActiveBar = showActiveBar,
                isExpanded = false
            )
        }
        val expanded = RemoteViews(context.packageName, R.layout.notification_status_expanded).also {
            applyStatusRemoteViews(
                views = it,
                title = title,
                subtitle = subtitle,
                badge = badge,
                showActiveBar = showActiveBar,
                primaryLabel = primaryLabel,
                primaryIntent = primaryPending,
                secondaryLabel = secondaryLabel,
                secondaryIntent = secondaryPending,
                stopLabel = stopLabel,
                stopIntent = stopPending,
                isExpanded = true
            )
        }

        return try {
            builder
                .setStyle(Notification.DecoratedCustomViewStyle())
                .setCustomContentView(collapsed)
                .setCustomBigContentView(expanded)
                .build()
        } catch (e: Exception) {
            Log.w(TAG, "Falling back to standard live notification style: ${e.message}")
            if (!primaryLabel.isNullOrBlank() && primaryPending != null) {
                builder.addAction(Notification.Action.Builder(null, primaryLabel, primaryPending).build())
            }
            if (!secondaryLabel.isNullOrBlank() && secondaryPending != null) {
                builder.addAction(Notification.Action.Builder(null, secondaryLabel, secondaryPending).build())
            }
            builder.addAction(Notification.Action.Builder(null, stopLabel, stopPending).build())
            builder.build()
        }
    }
}
