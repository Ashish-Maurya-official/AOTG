package com.ashish.technologies.aotg.turbo_modules.camerapicker

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.ashish.technologies.aotg.NativeCameraPickerSpec
import com.ashish.technologies.aotg.turbo_modules.llm.AppCacheManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean

@ReactModule(name = CameraPickerModule.NAME)
class CameraPickerModule(context: ReactApplicationContext) : NativeCameraPickerSpec(context) {

    companion object {
        const val NAME = "CameraPicker"
        private const val PERMISSION_REQUEST_CODE = 467082
    }

    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile
    private var lastSnapshotFile: File? = null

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

    override fun captureSnapshotFrame(maxDimPx: Double, promise: Promise) {
        UiThreadUtil.runOnUiThread {
            val preview = CameraPickerFabricView.getActiveInstance()
            val rawBitmap = preview?.captureCurrentPreviewBitmap()
            if (rawBitmap == null) {
                promise.resolve(null)
                return@runOnUiThread
            }
            val targetMax = maxDimPx.toInt().coerceIn(128, 2048)
            ioScope.launch {
                var scaledBitmap: Bitmap? = null
                try {
                    val (targetW, targetH) = CameraPickerHelpers.computeScaledDimensions(
                        rawBitmap.width,
                        rawBitmap.height,
                        targetMax
                    )
                    val outBitmap = if (targetW != rawBitmap.width || targetH != rawBitmap.height) {
                        Bitmap.createScaledBitmap(rawBitmap, targetW, targetH, true).also {
                            scaledBitmap = it
                        }
                    } else {
                        rawBitmap
                    }
                    val dir = AppCacheManager.getMediaTempDir(reactApplicationContext).apply { mkdirs() }
                    val file = File(dir, "lvframe_${System.currentTimeMillis()}.jpg")
                    FileOutputStream(file).use { stream ->
                        outBitmap.compress(Bitmap.CompressFormat.JPEG, 82, stream)
                    }
                    val previous = lastSnapshotFile
                    lastSnapshotFile = file
                    if (previous != null && previous.absolutePath != file.absolutePath) {
                        runCatching { previous.delete() }
                    }
                    promise.resolve(Arguments.createMap().apply {
                        putString("path", file.absolutePath)
                        putInt("width", targetW)
                        putInt("height", targetH)
                    })
                } catch (_: Exception) {
                    promise.resolve(null)
                } finally {
                    scaledBitmap?.recycle()
                    if (!rawBitmap.isRecycled) {
                        rawBitmap.recycle()
                    }
                }
            }
        }
    }

    override fun flipPreviewCamera(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            val preview = CameraPickerFabricView.getActiveInstance()
            if (preview == null) {
                promise.resolve(false)
                return@runOnUiThread
            }
            preview.switchCameraFromExternal()
            promise.resolve(true)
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
