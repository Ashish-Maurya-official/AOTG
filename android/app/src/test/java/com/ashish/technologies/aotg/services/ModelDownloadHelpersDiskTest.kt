package com.ashish.technologies.aotg.services

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelDownloadHelpersDiskTest {

    @Test
    fun requiredDiskBytesWithBuffer_appliesTwentyPercentSafetyHeadroom() {
        assertEquals(0L, ModelDownloadHelpers.requiredDiskBytesWithBuffer(0L))
        assertEquals(0L, ModelDownloadHelpers.requiredDiskBytesWithBuffer(-500L))
        assertEquals(1200L, ModelDownloadHelpers.requiredDiskBytesWithBuffer(1000L))
    }

    @Test
    fun hasEnoughDiskSpace_enforcesStrictBoundary() {
        val remaining = 1_000_000_000L
        val needed = ModelDownloadHelpers.requiredDiskBytesWithBuffer(remaining)
        assertEquals(1_200_000_000L, needed)
        assertTrue(ModelDownloadHelpers.hasEnoughDiskSpace(needed, remaining))
        assertFalse(ModelDownloadHelpers.hasEnoughDiskSpace(needed - 1L, remaining))
        assertTrue(ModelDownloadHelpers.hasEnoughDiskSpace(-1L, remaining))
    }

    @Test
    fun formatInsufficientDiskMessage_mentionsRequiredAndAvailableSizes() {
        val msg = ModelDownloadHelpers.formatInsufficientDiskMessage(
            availableBytes = 512L * 1024L * 1024L,
            remainingBytes = 1024L * 1024L * 1024L,
        )
        assertTrue(msg.contains("Not enough storage space"))
        assertTrue(msg.contains("20%"))
    }
}
