package com.ashish.technologies.aotg

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.StatFs
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import java.io.File

class MemoryModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        @Volatile
        private var nativeLibLoaded: Boolean = false

        @JvmStatic
        private external fun nativePurgeAll(): Boolean

        @Synchronized
        private fun ensureNativeLoaded(): Boolean {
            if (nativeLibLoaded) return true
            nativeLibLoaded = try {
                System.loadLibrary("aotg_memory")
                true
            } catch (_: Throwable) {
                false
            }
            return nativeLibLoaded
        }

        internal fun purgeAllocatorSafely(): Boolean {
            return try {
                if (!ensureNativeLoaded()) return false
                nativePurgeAll()
            } catch (_: Throwable) {
                false
            }
        }

        internal fun readAvailableDiskBytes(targetPath: File): Long {
            var current: File? = targetPath
            while (current != null && !current.exists()) {
                current = current.parentFile
            }
            val resolved = current ?: return -1L
            return try {
                StatFs(resolved.absolutePath).availableBytes
            } catch (_: Throwable) {
                -1L
            }
        }
    }

    override fun getName(): String = "DeviceMemory"

    @ReactMethod
    fun getMemoryInfo(promise: Promise) {
        try {
            val actManager = reactContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val memInfo = ActivityManager.MemoryInfo()
            actManager?.getMemoryInfo(memInfo)

            val totalBytes = memInfo.totalMem.toDouble()
            val availBytes = memInfo.availMem.toDouble()
            val usedBytes = (memInfo.totalMem - memInfo.availMem).toDouble()
            val nativeHeapAllocated = Debug.getNativeHeapAllocatedSize().toDouble()

            val map = Arguments.createMap().apply {
                putDouble("totalBytes", totalBytes)
                putDouble("availableBytes", availBytes)
                putDouble("usedBytes", usedBytes)
                putDouble("nativeHeapBytes", nativeHeapAllocated)
                putBoolean("isLowMemory", memInfo.lowMemory)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("ERR_MEMORY", e.message, e)
        }
    }

    @ReactMethod
    fun purgeNativeAllocator(promise: Promise) {
        try {
            val before = Debug.getNativeHeapAllocatedSize().toDouble()
            val purged = purgeAllocatorSafely()
            val after = Debug.getNativeHeapAllocatedSize().toDouble()
            promise.resolve(
                Arguments.createMap().apply {
                    putBoolean("purged", purged)
                    putDouble("nativeHeapBeforeBytes", before)
                    putDouble("nativeHeapAfterBytes", after)
                }
            )
        } catch (e: Exception) {
            promise.reject("ERR_MEMORY_PURGE", e.message, e)
        }
    }

    @ReactMethod
    fun getFreeDiskBytes(path: String?, promise: Promise) {
        try {
            val dir = if (!path.isNullOrBlank()) File(path) else reactContext.filesDir
            val freeBytes = readAvailableDiskBytes(dir)
            if (freeBytes >= 0L) {
                promise.resolve(freeBytes.toDouble())
            } else {
                promise.reject("ERR_DISK_SPACE", "Unable to read available disk space.")
            }
        } catch (e: Exception) {
            promise.reject("ERR_DISK_SPACE", e.message, e)
        }
    }

    @ReactMethod
    fun setKeepScreenOn(enabled: Boolean, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            promise.resolve(false)
            return
        }
        UiThreadUtil.runOnUiThread {
            try {
                val window = activity.window
                if (enabled) {
                    window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun getDeviceDiagnostics(promise: Promise) {
        try {
            val actManager = reactContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val memInfo = ActivityManager.MemoryInfo()
            actManager.getMemoryInfo(memInfo)

            val freeDisk = readAvailableDiskBytes(reactContext.filesDir)
            val socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Build.SOC_MODEL.orEmpty()
            } else {
                ""
            }
            val map = Arguments.createMap().apply {
                putString("brand", Build.BRAND.orEmpty())
                putString("manufacturer", Build.MANUFACTURER.orEmpty())
                putString("model", Build.MODEL.orEmpty())
                putString("device", Build.DEVICE.orEmpty())
                putString("hardware", Build.HARDWARE.orEmpty())
                putString("socModel", socModel)
                putString("board", Build.BOARD.orEmpty())
                putString("abis", Build.SUPPORTED_ABIS.joinToString(", "))
                putInt("cpuCores", Runtime.getRuntime().availableProcessors())
                putString("androidVersion", Build.VERSION.RELEASE.orEmpty())
                putInt("sdkInt", Build.VERSION.SDK_INT)
                putDouble("totalRamBytes", memInfo.totalMem.toDouble())
                putDouble("availableRamBytes", memInfo.availMem.toDouble())
                putDouble("nativeHeapAllocatedBytes", Debug.getNativeHeapAllocatedSize().toDouble())
                putDouble("nativeHeapSizeBytes", Debug.getNativeHeapSize().toDouble())
                putDouble("freeDiskBytes", if (freeDisk >= 0L) freeDisk.toDouble() else 0.0)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("ERR_DIAGNOSTICS", e.message, e)
        }
    }
}

