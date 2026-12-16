package com.ashish.technologies.aotg.turbo_modules.camerapicker

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.CameraPickerViewManagerDelegate
import com.facebook.react.viewmanagers.CameraPickerViewManagerInterface

@ReactModule(name = CameraPickerViewManager.REACT_CLASS)
class CameraPickerViewManager :
    SimpleViewManager<CameraPickerFabricView>(),
    CameraPickerViewManagerInterface<CameraPickerFabricView> {

    private val delegate = CameraPickerViewManagerDelegate(this)

    override fun getDelegate(): ViewManagerDelegate<CameraPickerFabricView> = delegate

    override fun getName(): String = REACT_CLASS

    override fun createViewInstance(context: ThemedReactContext): CameraPickerFabricView {
        return CameraPickerFabricView(context)
    }

    @ReactProp(name = "lockedMode")
    override fun setLockedMode(view: CameraPickerFabricView, value: String?) {
        view.setLockedMode(value)
    }

    @ReactProp(name = "enablePhoto", defaultBoolean = true)
    override fun setEnablePhoto(view: CameraPickerFabricView, value: Boolean) {
        view.setEnablePhoto(value)
    }

    @ReactProp(name = "enableVideo", defaultBoolean = true)
    override fun setEnableVideo(view: CameraPickerFabricView, value: Boolean) {
        view.setEnableVideo(value)
    }

    @ReactProp(name = "enableVideoNote", defaultBoolean = true)
    override fun setEnableVideoNote(view: CameraPickerFabricView, value: Boolean) {
        view.setEnableVideoNote(value)
    }

    @ReactProp(name = "previewOnly", defaultBoolean = false)
    override fun setPreviewOnly(view: CameraPickerFabricView, value: Boolean) {
        view.setPreviewOnly(value)
    }

    @ReactProp(name = "active", defaultBoolean = true)
    override fun setActive(view: CameraPickerFabricView, value: Boolean) {
        view.setActive(value)
    }

    override fun onDropViewInstance(view: CameraPickerFabricView) {
        view.cleanup()
        super.onDropViewInstance(view)
    }

    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> {
        return mutableMapOf(
            EVENT_MEDIA_CAPTURED to mutableMapOf("registrationName" to "onMediaCaptured"),
            EVENT_GALLERY_PICKER_REQUESTED to
                mutableMapOf("registrationName" to "onGalleryPickerRequested"),
            EVENT_CLOSE_REQUESTED to mutableMapOf("registrationName" to "onCloseRequested"),
            EVENT_CAMERA_ERROR to mutableMapOf("registrationName" to "onCameraError")
        )
    }

    companion object {
        const val REACT_CLASS = "CameraPickerView"
        const val EVENT_MEDIA_CAPTURED = "topMediaCaptured"
        const val EVENT_GALLERY_PICKER_REQUESTED = "topGalleryPickerRequested"
        const val EVENT_CLOSE_REQUESTED = "topCloseRequested"
        const val EVENT_CAMERA_ERROR = "topCameraError"
    }
}
