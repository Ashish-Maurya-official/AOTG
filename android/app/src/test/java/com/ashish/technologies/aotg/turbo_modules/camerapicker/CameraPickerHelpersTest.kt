package com.ashish.technologies.aotg.turbo_modules.camerapicker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraPickerHelpersTest {

    @Test
    fun resolveEnabledModes_defaultsToAllWithPhotoInitial() {
        val modes = CameraPickerHelpers.resolveEnabledModes(
            lockedMode = null,
            enablePhoto = true,
            enableVideo = true,
            enableVideoNote = true
        )
        assertTrue(modes.showVideo)
        assertTrue(modes.showPhoto)
        assertTrue(modes.showVideoNote)
        assertEquals(CameraPickerHelpers.MODE_PHOTO, modes.initialMode)
    }

    @Test
    fun resolveEnabledModes_respectsPhotoAndVideoLocksAndEmptyFallback() {
        val photoOnly = CameraPickerHelpers.resolveEnabledModes(
            lockedMode = "photo",
            enablePhoto = true,
            enableVideo = true,
            enableVideoNote = true
        )
        assertTrue(photoOnly.showPhoto)
        assertFalse(photoOnly.showVideo)
        assertFalse(photoOnly.showVideoNote)
        assertEquals(CameraPickerHelpers.MODE_PHOTO, photoOnly.initialMode)

        val videoLocked = CameraPickerHelpers.resolveEnabledModes(
            lockedMode = "video",
            enablePhoto = true,
            enableVideo = true,
            enableVideoNote = true
        )
        assertFalse(videoLocked.showPhoto)
        assertTrue(videoLocked.showVideo)
        assertTrue(videoLocked.showVideoNote)
        assertEquals(CameraPickerHelpers.MODE_VIDEO, videoLocked.initialMode)

        val allDisabledFallback = CameraPickerHelpers.resolveEnabledModes(
            lockedMode = null,
            enablePhoto = false,
            enableVideo = false,
            enableVideoNote = false
        )
        assertTrue(allDisabledFallback.showPhoto)
        assertEquals(CameraPickerHelpers.MODE_PHOTO, allDisabledFallback.initialMode)
    }

    @Test
    fun computePreviewGeometry_matches16By9AndVideoNoteCircle() {
        val normal = CameraPickerHelpers.computePreviewGeometry(
            mode = CameraPickerHelpers.MODE_PHOTO,
            screenWidth = 1080,
            screenHeight = 2400,
            density = 3f
        )
        assertEquals(1080, normal.width)
        assertEquals(1920, normal.height)
        assertEquals(0f, normal.cornerRadius)
        assertEquals(0f, normal.translationY)

        val note = CameraPickerHelpers.computePreviewGeometry(
            mode = CameraPickerHelpers.MODE_VIDEO_NOTE,
            screenWidth = 1080,
            screenHeight = 2400,
            density = 3f
        )
        assertEquals(918, note.width)
        assertEquals(918, note.height)
        assertEquals(459f, note.cornerRadius)
        assertEquals(-30f, note.translationY)
    }

    @Test
    fun computeAdaptiveDp_clampsWithinRange() {
        assertEquals(36f, CameraPickerHelpers.computeAdaptiveDp(40f, 36f, 48f, 240f))
        assertEquals(48f, CameraPickerHelpers.computeAdaptiveDp(40f, 36f, 48f, 600f))
        assertEquals(40f, CameraPickerHelpers.computeAdaptiveDp(40f, 36f, 48f, 360f))
    }

    @Test
    fun resolveHighSpeedFpsRange_onlySelects30To60WhenExplicitlySupported() {
        val thirtyFpsDeviceRanges = listOf(
            10 to 10,
            15 to 15,
            15 to 20,
            20 to 20,
            10 to 22,
            15 to 28,
            28 to 28,
            10 to 30,
            30 to 30
        )
        assertEquals(null, CameraPickerHelpers.resolveHighSpeedFpsRange(thirtyFpsDeviceRanges))

        val sixtyFpsDeviceRanges = thirtyFpsDeviceRanges + (30 to 60)
        assertEquals(30 to 60, CameraPickerHelpers.resolveHighSpeedFpsRange(sixtyFpsDeviceRanges))
    }

    @Test
    fun isExpiredTempMedia_filtersManagedOlderThanOneHour() {
        val now = 10_000_000L
        assertTrue(CameraPickerHelpers.isExpiredTempMedia("photo_1.jpg", now - 3_600_001L, now))
        assertTrue(CameraPickerHelpers.isExpiredTempMedia("video_2.mp4", now - 4_000_000L, now))
        assertTrue(CameraPickerHelpers.isExpiredTempMedia("gallery_3.jpg", now - 4_000_000L, now))
        assertTrue(CameraPickerHelpers.isExpiredTempMedia("lvframe_4.jpg", now - 4_000_000L, now))
        assertFalse(CameraPickerHelpers.isExpiredTempMedia("photo_recent.jpg", now - 60_000L, now))
        assertFalse(CameraPickerHelpers.isExpiredTempMedia("model.litertlm", 0L, now))
    }

    @Test
    fun computeScaledDimensions_preservesAspectAndClampsLongEdge() {
        assertEquals(640 to 360, CameraPickerHelpers.computeScaledDimensions(1920, 1080, 640))
        assertEquals(360 to 640, CameraPickerHelpers.computeScaledDimensions(1080, 1920, 640))
        assertEquals(320 to 240, CameraPickerHelpers.computeScaledDimensions(320, 240, 640))
    }
}
