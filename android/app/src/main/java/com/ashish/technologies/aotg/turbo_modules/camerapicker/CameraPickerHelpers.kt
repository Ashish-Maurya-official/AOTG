package com.ashish.technologies.aotg.turbo_modules.camerapicker

data class EnabledCameraModes(
    val showVideo: Boolean,
    val showPhoto: Boolean,
    val showVideoNote: Boolean,
    val initialMode: Int
)

data class PreviewGeometry(
    val width: Int,
    val height: Int,
    val cornerRadius: Float,
    val translationY: Float
)

object CameraPickerHelpers {

    const val MODE_VIDEO = 0
    const val MODE_PHOTO = 1
    const val MODE_VIDEO_NOTE = 2

    private const val REFERENCE_WIDTH_DP = 360f
    private const val VIDEO_NOTE_SIZE_RATIO = 0.85
    private const val VIDEO_NOTE_TOP_MARGIN_DP = -10f
    private const val TEMP_MEDIA_MAX_AGE_MS = 3_600_000L

    fun resolveEnabledModes(
        lockedMode: String?,
        enablePhoto: Boolean,
        enableVideo: Boolean,
        enableVideoNote: Boolean
    ): EnabledCameraModes {
        val normalizedLock = lockedMode?.trim()?.lowercase()
        var showPhoto: Boolean
        var showVideo: Boolean
        var showVideoNote: Boolean

        when (normalizedLock) {
            "photo" -> {
                showPhoto = true
                showVideo = false
                showVideoNote = false
            }
            "video" -> {
                showPhoto = false
                showVideo = true
                showVideoNote = enableVideoNote
            }
            else -> {
                showPhoto = enablePhoto
                showVideo = enableVideo
                showVideoNote = enableVideoNote
            }
        }

        if (!showPhoto && !showVideo && !showVideoNote) {
            showPhoto = true
        }

        val initialMode = when {
            normalizedLock == "video" && showVideo -> MODE_VIDEO
            showPhoto -> MODE_PHOTO
            showVideo -> MODE_VIDEO
            else -> MODE_VIDEO_NOTE
        }

        return EnabledCameraModes(
            showVideo = showVideo,
            showPhoto = showPhoto,
            showVideoNote = showVideoNote,
            initialMode = initialMode
        )
    }

    fun computeAdaptiveDp(base: Float, min: Float, max: Float, screenWidthDp: Float): Float {
        if (screenWidthDp <= 0f) return base.coerceIn(min, max)
        val factor = screenWidthDp / REFERENCE_WIDTH_DP
        return (base * factor).coerceIn(min, max)
    }

    fun computePreviewGeometry(
        mode: Int,
        screenWidth: Int,
        screenHeight: Int,
        density: Float
    ): PreviewGeometry {
        val safeWidth = screenWidth.coerceAtLeast(1)
        val safeHeight = screenHeight.coerceAtLeast(1)
        return if (mode == MODE_VIDEO_NOTE) {
            val circleSize = (minOf(safeWidth, safeHeight) * VIDEO_NOTE_SIZE_RATIO).toInt().coerceAtLeast(1)
            PreviewGeometry(
                width = circleSize,
                height = circleSize,
                cornerRadius = circleSize / 2f,
                translationY = VIDEO_NOTE_TOP_MARGIN_DP * density
            )
        } else {
            var targetW = safeWidth
            var targetH = (safeWidth * 16) / 9
            if (targetH > safeHeight) {
                targetH = safeHeight
                targetW = (safeHeight * 9) / 16
            }
            PreviewGeometry(
                width = targetW.coerceAtLeast(1),
                height = targetH.coerceAtLeast(1),
                cornerRadius = 0f,
                translationY = 0f
            )
        }
    }

    fun resolveHighSpeedFpsRange(availableRanges: Iterable<Pair<Int, Int>>): Pair<Int, Int>? {
        return availableRanges.firstOrNull { it.first == 30 && it.second == 60 }
    }

    fun isExpiredTempMedia(fileName: String, lastModifiedMs: Long, nowMs: Long): Boolean {
        val isManagedMedia =
            fileName.startsWith("photo_") ||
                fileName.startsWith("video_") ||
                fileName.startsWith("gallery_") ||
                fileName.startsWith("lvframe_")
        return isManagedMedia && (nowMs - lastModifiedMs > TEMP_MEDIA_MAX_AGE_MS)
    }

    fun computeScaledDimensions(srcW: Int, srcH: Int, maxDim: Int): Pair<Int, Int> {
        val safeW = srcW.coerceAtLeast(1)
        val safeH = srcH.coerceAtLeast(1)
        val safeMax = maxDim.coerceIn(128, 2048)
        val longest = maxOf(safeW, safeH)
        if (longest <= safeMax) return safeW to safeH
        val scale = safeMax.toDouble() / longest.toDouble()
        return maxOf(1, (safeW * scale).toInt()) to maxOf(1, (safeH * scale).toInt())
    }
}
