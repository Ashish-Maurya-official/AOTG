package com.ashish.technologies.aotg.services

import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import com.ashish.technologies.aotg.AssistantLaunchActivity
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

class AOTGVoiceInteractionSessionService : VoiceInteractionSessionService() {

    override fun onNewSession(args: Bundle?): VoiceInteractionSession {
        return object : VoiceInteractionSession(this) {
            override fun onShow(args: Bundle?, showFlags: Int) {
                super.onShow(args, showFlags)
                LiveTalkCoordinator.init(applicationContext)
                startActivity(
                    Intent(this@AOTGVoiceInteractionSessionService, AssistantLaunchActivity::class.java).apply {
                        action = AssistantLaunchActivity.ACTION_ACTIVATE
                        putExtra(AssistantLaunchActivity.EXTRA_TRIGGER, "default_assistant")
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    }
                )
                finish()
            }
        }
    }
}
