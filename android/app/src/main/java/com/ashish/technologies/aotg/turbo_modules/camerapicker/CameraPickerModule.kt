package com.ashish.technologies.aotg.turbo_modules.camerapicker

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.NativeCameraPickerSpec
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

@ReactModule(name = CameraPickerModule.NAME)
class CameraPickerModule(context: ReactApplicationContext) : NativeCameraPickerSpec(context) {

    companion object {
        const val NAME = "CameraPicker"
        private const val PERMISSION_REQUEST_CODE = 467082
    }

    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun getName(): String = NAME

    override fun checkPermissions(promise: Promise) {
        promise.resolve(buildPermissionStatusMap())
    }

    override fun requestPermissions(
        includeAudio: Boolean,
        includeGallery: Boolean,
        promise: Promise
    ) {
        val missing = collectMissingPermissions(includeAudio)
        if (missing.isEmpty()) {
            promise.resolve(buildPermissionStatusMap())
            return
        }

        val activity = reactApplicationContext.currentActivity as? PermissionAwareActivity
        if (activity == null) {
            promise.resolve(buildPermissionStatusMap())
            return
        }

        val settled = AtomicBoolean(false)
        activity.requestPermissions(
            missing.toTypedArray(),
            PERMISSION_REQUEST_CODE,
            PermissionListener { requestCode, _, _ ->
                if (requestCode == PERMISSION_REQUEST_CODE && settled.compareAndSet(false, true)) {
                    promise.resolve(buildPermissionStatusMap())
                    true
                } else {
                    false
                }
            }
        )
    }

    override fun cleanupTempMedia(promise: Promise) {
        ioScope.launch {
            try {
                val mediaTempFiles = AppCacheManager.getMediaTempDir(reactApplicationContext).listFiles()
                val now = System.currentTimeMillis()
                mediaTempFiles?.forEach { file ->
                    if (!AppCacheManager.isPathProtected(file) &&
                        CameraPickerHelpers.isExpiredTempMedia(file.name, file.lastModified(), now)
                    ) {
                        file.delete()
                    }
                }
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    override fun openAppSettings(promise: Promise) {
        try {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", reactApplicationContext.packageName, null)
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val targetActivity = reactApplicationContext.currentActivity
            if (targetActivity != null) {
                targetActivity.startActivity(intent)
            } else {
                reactApplicationContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    private fun collectMissingPermissions(
        includeAudio: Boolean
    ): List<String> {
        val permissions = mutableListOf<String>()
        if (!isGranted(Manifest.permission.CAMERA)) {
            permissions.add(Manifest.permission.CAMERA)
        }
        if (includeAudio && !isGranted(Manifest.permission.RECORD_AUDIO)) {
            permissions.add(Manifest.permission.RECORD_AUDIO)
        }
        return permissions
    }

    private fun buildPermissionStatusMap(): WritableMap {
        val hasCamera = isGranted(Manifest.permission.CAMERA)
        val hasAudio = isGranted(Manifest.permission.RECORD_AUDIO)

        return Arguments.createMap().apply {
            putBoolean("camera", hasCamera)
            putBoolean("microphone", hasAudio)
            putString("photoLibrary", "denied") // No library grant. Android grants individual items.
        }
    }

    private fun isGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(
            reactApplicationContext,
            permission
        ) == PackageManager.PERMISSION_GRANTED
    }
}
