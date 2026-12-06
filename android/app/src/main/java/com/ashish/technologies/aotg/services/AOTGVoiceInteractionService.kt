package com.ashish.technologies.aotg.services

import android.service.voice.VoiceInteractionService
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

class AOTGVoiceInteractionService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        LiveTalkCoordinator.init(applicationContext)
    }
}
