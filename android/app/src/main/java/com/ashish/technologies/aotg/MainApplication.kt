package com.ashish.technologies.aotg

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.ashish.technologies.aotg.turbo_modules.llm.LLMPackage
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import com.ashish.technologies.aotg.turbo_modules.llm.LLMEngineRuntime
import com.ashish.technologies.aotg.turbo_modules.agenttools.SilentWebRenderer
import com.ashish.technologies.aotg.turbo_modules.document.DocumentProcessorPackage
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(LLMPackage())
          add(com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAudioPackage())
          add(DocumentProcessorPackage())
          add(com.ashish.technologies.aotg.turbo_modules.agenttools.AgentToolsPackage())
          add(com.ashish.technologies.aotg.turbo_modules.camerapicker.CameraPickerPackage())
          add(com.ashish.technologies.aotg.turbo_modules.memory.ChatMemoryStoragePackage())
          add(MemoryPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    LiveTalkCoordinator.init(this)
    AppCacheManager.scheduleDeferredCleanup(this)
    loadReactNative(this)
  }

  @Suppress("DEPRECATION")
  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      SilentWebRenderer.pauseAllIfIdle()
    }
    LLMEngineRuntime.onSystemTrimMemory(level)
  }
}
