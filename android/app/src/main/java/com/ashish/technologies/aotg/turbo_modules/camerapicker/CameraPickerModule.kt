package com.ashish.technologies.aotg.turbo_modules.camerapicker

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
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
        val missing = collectMissingPermissions(includeAudio, includeGallery)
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
        includeAudio: Boolean,
        includeGallery: Boolean
    ): List<String> {
        val permissions = mutableListOf<String>()
        if (!isGranted(Manifest.permission.CAMERA)) {
            permissions.add(Manifest.permission.CAMERA)
        }
        if (includeAudio && !isGranted(Manifest.permission.RECORD_AUDIO)) {
            permissions.add(Manifest.permission.RECORD_AUDIO)
        }
        if (includeGallery) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val hasLimited = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                    isGranted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                if (!hasLimited) {
                    if (!isGranted(Manifest.permission.READ_MEDIA_IMAGES)) {
                        permissions.add(Manifest.permission.READ_MEDIA_IMAGES)
                    }
                    if (!isGranted(Manifest.permission.READ_MEDIA_VIDEO)) {
                        permissions.add(Manifest.permission.READ_MEDIA_VIDEO)
                    }
                }
            } else if (!isGranted(Manifest.permission.READ_EXTERNAL_STORAGE)) {
                permissions.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }
        return permissions
    }

    private fun buildPermissionStatusMap(): WritableMap {
        val hasCamera = isGranted(Manifest.permission.CAMERA)
        val hasAudio = isGranted(Manifest.permission.RECORD_AUDIO)

        val hasFullGallery = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            isGranted(Manifest.permission.READ_MEDIA_IMAGES) ||
                isGranted(Manifest.permission.READ_MEDIA_VIDEO)
        } else {
            isGranted(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        val hasLimitedGallery = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            isGranted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)

        val photoStatus = when {
            hasFullGallery -> "granted"
            hasLimitedGallery -> "limited"
            else -> "denied"
        }

        return Arguments.createMap().apply {
            putBoolean("camera", hasCamera)
            putBoolean("microphone", hasAudio)
            putString("photoLibrary", photoStatus)
        }
    }

    private fun isGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(
            reactApplicationContext,
            permission
        ) == PackageManager.PERMISSION_GRANTED
    }
}
