package com.ashish.technologies.aotg.turbo_modules.llm

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.os.Process
import com.ashish.technologies.aotg.MemoryModule
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.File

internal object DeviceCapabilityScanner {

    const val LITERTLM_RUNTIME_VERSION = "0.20.0"
    private const val CACHE_TTL_MS = 60_000L

    private val OPENCL_CANDIDATE_PATHS = listOf(
        "/vendor/lib64/libOpenCL.so",
        "/vendor/lib64/libOpenCL-pixel.so",
        "/system/vendor/lib64/libOpenCL.so",
        "/system/lib64/libOpenCL.so",
        "/vendor/lib/libOpenCL.so",
        "/vendor/lib64/egl/libGLES_mali.so",
        "/vendor/lib64/libGLES_mali.so",
    )

    private val CPU_FEATURE_TOKENS = setOf(
        "neon", "asimd", "fp16", "asimdhp", "dotprod", "asimddp", "i8mm", "sve", "sve2"
    )

    data class DeviceSnapshot(
        val platform: String,
        val runtimeVersion: String,
        val sdkInt: Int,
        val is64Bit: Boolean,
        val supportedAbis: List<String>,
        val cpuCores: Int,
        val cpuFeatures: List<String>,
        val isEmulator: Boolean,
        val socModel: String,
        val hardware: String,
        val board: String,
        val socVendor: String,
        val glEsVersion: String,
        val vulkanSupported: Boolean,
        val vulkanHardwareVersion: Int,
        val vulkanHardwareLevel: Int,
        val openClAvailable: Boolean,
        val openClLibraries: List<String>,
        val hasAnyNpuRuntime: Boolean,
        val npuDispatchLibraries: List<String>,
        val npuRuntimeVendors: List<String>,
        val totalRamBytes: Long,
        val availableRamBytes: Long,
        val memoryClassMb: Int,
        val largeMemoryClassMb: Int,
        val isLowRamDevice: Boolean,
        val freeDiskBytes: Long,
        val thermalStatus: Int,
        val thermalLabel: String,
        val thermalHeadroom: Float,
        val thermalIsSevere: Boolean,
        val scannedAtMs: Long,
    )

    @Volatile
    private var cachedSnapshot: DeviceSnapshot? = null

    fun scan(context: Context, forceRefresh: Boolean = false): DeviceSnapshot {
        val now = System.currentTimeMillis()
        val prev = cachedSnapshot
        if (!forceRefresh && prev != null && now - prev.scannedAtMs < CACHE_TTL_MS) {
            return refreshDynamicFields(context, prev)
        }
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)

        val pm = appCtx.packageManager
        val hasVulkan = pm.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)
        val vulkanVersion = if (hasVulkan) {
            runCatching {
                pm.systemAvailableFeatures
                    .firstOrNull { it.name == PackageManager.FEATURE_VULKAN_HARDWARE_VERSION }
                    ?.version ?: 0
            }.getOrDefault(0)
        } else {
            0
        }
        val vulkanLevel = runCatching {
            pm.systemAvailableFeatures
                .firstOrNull { it.name == PackageManager.FEATURE_VULKAN_HARDWARE_LEVEL }
                ?.version ?: 0
        }.getOrDefault(0)

        val glEsVersion = runCatching {
            am?.deviceConfigurationInfo?.glEsVersion.orEmpty()
        }.getOrDefault("")

        val socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Build.SOC_MODEL.orEmpty()
        } else {
            ""
        }
        val hardware = Build.HARDWARE.orEmpty()
        val board = Build.BOARD.orEmpty()
        val manufacturer = Build.MANUFACTURER.orEmpty()
        val fingerprint = Build.FINGERPRINT.orEmpty()
        val model = Build.MODEL.orEmpty()

        val cpuFeatures = readCpuFeatures()
        val openClLibs = detectOpenClLibraries()
        val nativeLibDir = appCtx.applicationInfo.nativeLibraryDir?.let { File(it) }
        val npuLibs = detectNpuLibraries(nativeLibDir)
        val npuVendors = detectNpuVendors(npuLibs)
        val thermal = readThermalSnapshot(appCtx)
        val freeDisk = MemoryModule.readAvailableDiskBytes(appCtx.filesDir).coerceAtLeast(0L)

        return DeviceSnapshot(
            platform = "android",
            runtimeVersion = LITERTLM_RUNTIME_VERSION,
            sdkInt = Build.VERSION.SDK_INT,
            is64Bit = Process.is64Bit(),
            supportedAbis = Build.SUPPORTED_ABIS.toList(),
            cpuCores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1),
            cpuFeatures = cpuFeatures,
            isEmulator = isLikelyEmulator(hardware, fingerprint, model),
            socModel = socModel,
            hardware = hardware,
            board = board,
            socVendor = detectSocVendor(socModel, hardware, board, manufacturer),
            glEsVersion = glEsVersion,
            vulkanSupported = hasVulkan,
            vulkanHardwareVersion = vulkanVersion,
            vulkanHardwareLevel = vulkanLevel,
            openClAvailable = openClLibs.isNotEmpty(),
            openClLibraries = openClLibs,
            hasAnyNpuRuntime = npuLibs.isNotEmpty(),
            npuDispatchLibraries = npuLibs,
            npuRuntimeVendors = npuVendors,
            totalRamBytes = memInfo.totalMem.coerceAtLeast(0L),
            availableRamBytes = memInfo.availMem.coerceAtLeast(0L),
            memoryClassMb = am?.memoryClass ?: 0,
            largeMemoryClassMb = am?.largeMemoryClass ?: 0,
            isLowRamDevice = am?.isLowRamDevice == true,
            freeDiskBytes = freeDisk,
            thermalStatus = thermal.first,
            thermalLabel = LLMEngineRuntime.thermalStatusLabel(thermal.first),
            thermalHeadroom = thermal.second,
            thermalIsSevere = thermal.first >= 3,
            scannedAtMs = now,
        ).also { cachedSnapshot = it }
    }

    private fun refreshDynamicFields(context: Context, base: DeviceSnapshot): DeviceSnapshot {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)
        val thermal = readThermalSnapshot(appCtx)
        val freeDisk = MemoryModule.readAvailableDiskBytes(appCtx.filesDir).coerceAtLeast(0L)
        return base.copy(
            availableRamBytes = memInfo.availMem.coerceAtLeast(0L),
            freeDiskBytes = freeDisk,
            thermalStatus = thermal.first,
            thermalLabel = LLMEngineRuntime.thermalStatusLabel(thermal.first),
            thermalHeadroom = thermal.second,
            thermalIsSevere = thermal.first >= 3,
        )
    }

    private fun readThermalSnapshot(context: Context): Pair<Int, Float> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return Pair(0, Float.NaN)
        val pm = context.getSystemService(PowerManager::class.java) ?: return Pair(0, Float.NaN)
        val status = runCatching { pm.currentThermalStatus }.getOrDefault(0)
        val headroom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching { pm.getThermalHeadroom(10) }.getOrDefault(Float.NaN)
        } else {
            Float.NaN
        }
        return Pair(status, headroom)
    }

    private fun readCpuFeatures(): List<String> = runCatching {
        val file = File("/proc/cpuinfo")
        if (!file.exists() || !file.canRead()) return@runCatching emptyList()
        val line = file.useLines { lines ->
            lines.firstOrNull { it.startsWith("Features", ignoreCase = true) }
        } ?: return@runCatching emptyList()
        parseCpuFeaturesLine(line)
    }.getOrDefault(emptyList())

    internal fun parseCpuFeaturesLine(line: String): List<String> {
        val idx = line.indexOf(':')
        val raw = if (idx >= 0) line.substring(idx + 1) else line
        return raw.split(Regex("\\s+"))
            .map { it.trim().lowercase() }
            .filter { it in CPU_FEATURE_TOKENS }
            .distinct()
    }

    private fun detectOpenClLibraries(): List<String> =
        OPENCL_CANDIDATE_PATHS.filter { path ->
            runCatching {
                val f = File(path)
                f.exists() && f.isFile && f.canRead()
            }.getOrDefault(false)
        }.map { File(it).name }.distinct()

    internal fun detectNpuLibraries(nativeLibDir: File?): List<String> {
        if (nativeLibDir == null || !nativeLibDir.exists() || !nativeLibDir.isDirectory) {
            return emptyList()
        }
        return runCatching {
            nativeLibDir.listFiles()
                ?.asSequence()
                ?.map { it.name }
                ?.filter { name ->
                    val lower = name.lowercase()
                    lower.endsWith(".so") && (
                        lower.contains("litertdispatch") ||
                            lower.contains("libqnnhtp") ||
                            lower.contains("libneuron") ||
                            lower.contains("libedgetpu") ||
                            lower.contains("litertnpu")
                        )
                }
                ?.sorted()
                ?.toList()
                ?: emptyList()
        }.getOrDefault(emptyList())
    }

    internal fun detectNpuVendors(libraries: List<String>): List<String> {
        val vendors = linkedSetOf<String>()
        for (lib in libraries) {
            val lower = lib.lowercase()
            when {
                lower.contains("qualcomm") || lower.contains("qnn") -> vendors.add("qualcomm")
                lower.contains("mediatek") || lower.contains("neuron") -> vendors.add("mediatek")
                lower.contains("googletensor") || lower.contains("google_tensor") ||
                    lower.contains("edgetpu") || lower.contains("tensor") -> vendors.add("google_tensor")
                lower.contains("samsung") || lower.contains("exynos") -> vendors.add("samsung")
            }
        }
        return vendors.toList()
    }

    internal fun detectSocVendor(
        socModel: String,
        hardware: String,
        board: String,
        manufacturer: String,
    ): String {
        val combined = "$socModel $hardware $board $manufacturer".lowercase()
        return when {
            combined.contains("tensor") || combined.contains("gs101") ||
                combined.contains("gs201") || combined.contains("zuma") ||
                combined.contains("zumapro") || combined.contains("laguna") -> "google_tensor"
            combined.contains("qcom") || combined.contains("qualcomm") ||
                combined.contains("snapdragon") || Regex("\\bsm\\d{4}").containsMatchIn(combined) -> "qualcomm"
            combined.contains("mediatek") || combined.contains("dimensity") ||
                Regex("\\bmt\\d{4}").containsMatchIn(combined) -> "mediatek"
            combined.contains("exynos") || Regex("\\bs5e\\d{4}").containsMatchIn(combined) -> "samsung"
            else -> "unknown"
        }
    }

    internal fun isLikelyEmulator(hardware: String, fingerprint: String, model: String): Boolean {
        val combined = "$hardware $fingerprint $model".lowercase()
        return combined.contains("goldfish") ||
            combined.contains("ranchu") ||
            combined.contains("sdk_gphone") ||
            combined.contains("generic") ||
            combined.contains("emulator") ||
            combined.contains("vbox") ||
            combined.contains("cutf_cvm")
    }

    fun toWritableMap(snapshot: DeviceSnapshot): WritableMap = Arguments.createMap().apply {
        putString("platform", snapshot.platform)
        putString("runtimeVersion", snapshot.runtimeVersion)
        putInt("sdkInt", snapshot.sdkInt)
        putBoolean("is64Bit", snapshot.is64Bit)
        putArray("supportedAbis", Arguments.createArray().apply { snapshot.supportedAbis.forEach { pushString(it) } })
        putInt("cpuCores", snapshot.cpuCores)
        putArray("cpuFeatures", Arguments.createArray().apply { snapshot.cpuFeatures.forEach { pushString(it) } })
        putBoolean("isEmulator", snapshot.isEmulator)
        putString("socModel", snapshot.socModel)
        putString("hardware", snapshot.hardware)
        putString("board", snapshot.board)
        putString("socVendor", snapshot.socVendor)
        putString("glEsVersion", snapshot.glEsVersion)
        putBoolean("vulkanSupported", snapshot.vulkanSupported)
        putInt("vulkanHardwareVersion", snapshot.vulkanHardwareVersion)
        putInt("vulkanHardwareLevel", snapshot.vulkanHardwareLevel)
        putBoolean("openClAvailable", snapshot.openClAvailable)
        putArray("openClLibraries", Arguments.createArray().apply { snapshot.openClLibraries.forEach { pushString(it) } })
        putBoolean("hasAnyNpuRuntime", snapshot.hasAnyNpuRuntime)
        putArray("npuDispatchLibraries", Arguments.createArray().apply { snapshot.npuDispatchLibraries.forEach { pushString(it) } })
        putArray("npuRuntimeVendors", Arguments.createArray().apply { snapshot.npuRuntimeVendors.forEach { pushString(it) } })
        putDouble("totalRamBytes", snapshot.totalRamBytes.toDouble())
        putDouble("availableRamBytes", snapshot.availableRamBytes.toDouble())
        putInt("memoryClassMb", snapshot.memoryClassMb)
        putInt("largeMemoryClassMb", snapshot.largeMemoryClassMb)
        putBoolean("isLowRamDevice", snapshot.isLowRamDevice)
        putDouble("freeDiskBytes", snapshot.freeDiskBytes.toDouble())
        putInt("thermalStatus", snapshot.thermalStatus)
        putString("thermalLabel", snapshot.thermalLabel)
        putDouble("thermalHeadroom", if (snapshot.thermalHeadroom.isNaN()) -1.0 else snapshot.thermalHeadroom.toDouble())
        putBoolean("thermalIsSevere", snapshot.thermalIsSevere)
    }
}
