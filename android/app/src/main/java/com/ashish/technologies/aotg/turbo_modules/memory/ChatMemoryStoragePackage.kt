package com.ashish.technologies.aotg.turbo_modules.memory

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class ChatMemoryStoragePackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == ChatMemoryStorageModule.NAME) ChatMemoryStorageModule(reactContext) else null

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(
            ChatMemoryStorageModule.NAME to ReactModuleInfo(
                ChatMemoryStorageModule.NAME,
                ChatMemoryStorageModule::class.java.name,
                false,
                false,
                false,
                true,
            ),
        )
    }
}
