package com.ashish.technologies.aotg.turbo_modules.camerapicker

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class CameraPickerPackage : BaseReactPackage() {

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
        return if (name == CameraPickerModule.NAME) CameraPickerModule(reactContext) else null
    }

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(
            CameraPickerModule.NAME to ReactModuleInfo(
                CameraPickerModule.NAME,
                CameraPickerModule::class.java.name,
                false,
                false,
                false,
                true
            )
        )
    }

    override fun createViewManagers(
        reactContext: ReactApplicationContext
    ): List<ViewManager<*, *>> {
        return listOf(CameraPickerViewManager())
    }
}
