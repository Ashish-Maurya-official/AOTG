package com.ashish.technologies.aotg.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.ashish.technologies.aotg.MainActivity
import com.ashish.technologies.aotg.R
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

internal object LiveTalkNotificationHelper {

    const val CHANNEL_ID = "aotg_live_assistant_channel"
    const val NOTIFICATION_ID = 9012

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AOTG Voice Assistant",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps Live Voice Talk and hands-free wake listening active when AOTG is minimized or closed."
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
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
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(tapPending)

        when (mode) {
            LiveTalkCoordinator.MODE_WAKE_LISTENING -> {
                builder.setContentTitle("AOTG Voice Assistant")
                builder.setContentText(
                    if (standbyPaused) "Standby paused while another app uses the mic"
                    else "Listening for \"Hey Assistant\"..."
                )
                val talkPending = PendingIntent.getService(
                    context,
                    11,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_TALK_NOW
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val stopPending = PendingIntent.getService(
                    context,
                    12,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_STOP_COMPLETELY
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(Notification.Action.Builder(null, "Talk Now", talkPending).build())
                builder.addAction(Notification.Action.Builder(null, "Stop", stopPending).build())
            }
            LiveTalkCoordinator.MODE_LOADING_MODEL -> {
                builder.setContentTitle("AOTG Assistant")
                builder.setContentText("Preparing voice model...")
                val stopPending = PendingIntent.getService(
                    context,
                    13,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_END_ACTIVE
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(Notification.Action.Builder(null, "Stop", stopPending).build())
            }
            else -> {
                builder.setContentTitle("AOTG Live Voice")
                val statusText = when {
                    muted -> "Microphone muted — tap to open"
                    engineState == "THINKING" -> "Thinking..."
                    engineState == "SPEAKING" -> "Speaking..."
                    else -> "Listening..."
                }
                builder.setContentText(statusText)

                val mutePending = PendingIntent.getService(
                    context,
                    21,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_TOGGLE_MUTE
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(
                    Notification.Action.Builder(null, if (muted) "Unmute" else "Mute", mutePending).build()
                )

                if (engineState == "THINKING" || engineState == "SPEAKING") {
                    val interruptPending = PendingIntent.getService(
                        context,
                        22,
                        Intent(context, LiveTalkForegroundService::class.java).apply {
                            action = LiveTalkForegroundService.ACTION_INTERRUPT
                        },
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    builder.addAction(Notification.Action.Builder(null, "Interrupt", interruptPending).build())
                }

                val stopPending = PendingIntent.getService(
                    context,
                    23,
                    Intent(context, LiveTalkForegroundService::class.java).apply {
                        action = LiveTalkForegroundService.ACTION_END_ACTIVE
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(Notification.Action.Builder(null, "Stop", stopPending).build())
            }
        }

        return builder.build()
    }
}
