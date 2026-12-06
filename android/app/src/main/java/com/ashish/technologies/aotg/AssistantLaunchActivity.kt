package com.ashish.technologies.aotg

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.ashish.technologies.aotg.services.LiveTalkForegroundService
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

/**
 * Translucent Activity launched from the Quick Settings Tile, Digital Assistant ASSIST intent,
 * or Notification action so Android 14+ grants WHILE_IN_USE microphone FGS eligibility without
 * forcing the full React UI onto the screen.
 */
class AssistantLaunchActivity : Activity() {

    companion object {
        const val ACTION_ACTIVATE = "com.ashish.technologies.aotg.ACTION_ACTIVATE_ASSISTANT"
        const val EXTRA_TRIGGER = "trigger"
    }

    private val handler = Handler(Looper.getMainLooper())
    private var launched = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        LiveTalkCoordinator.init(applicationContext)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        launched = false
    }

    override fun onResume() {
        super.onResume()
        if (launched) return
        launched = true

        val trigger = intent?.getStringExtra(EXTRA_TRIGGER).orEmpty().ifBlank {
            if (intent?.action == Intent.ACTION_ASSIST) "default_assistant" else "quick_tile"
        }

        if (!LiveTalkCoordinator.hasRecordAudioPermission()) {
            startActivity(Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(MainActivity.EXTRA_OPEN_LIVE_TALK, true)
                putExtra(MainActivity.EXTRA_REQUEST_MIC_PERMISSION, true)
            })
            finishNoAnim()
            return
        }

        val accepted = LiveTalkCoordinator.activateFromExternalTrigger(trigger)
        if (!accepted) {
            finishNoAnim()
            return
        }
        waitForServicePromotionAndFinish(attempts = 0)
    }

    private fun waitForServicePromotionAndFinish(attempts: Int) {
        if (isFinishing || isDestroyed) return
        if (LiveTalkForegroundService.isServiceRunning || attempts >= 10) {
            finishNoAnim()
            return
        }
        handler.postDelayed({ waitForServicePromotionAndFinish(attempts + 1) }, 45L)
    }

    @Suppress("DEPRECATION")
    private fun finishNoAnim() {
        finish()
        overridePendingTransition(0, 0)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
