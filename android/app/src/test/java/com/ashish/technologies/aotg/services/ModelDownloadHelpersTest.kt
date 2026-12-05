package com.ashish.technologies.aotg.services

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ModelDownloadHelpersTest {

    @Test
    fun parseContentRangeHeader_validPartialWithTotal() {
        val info = ModelDownloadHelpers.parseContentRangeHeader("bytes 1048576-2097151/5242880")
        assertNotNull(info)
        assertEquals(1048576L, info!!.start)
        assertEquals(2097151L, info.end)
        assertEquals(5242880L, info.total)
    }

    @Test
    fun parseContentRangeHeader_unknownTotalStar() {
        val info = ModelDownloadHelpers.parseContentRangeHeader("bytes 512-1023/*")
        assertNotNull(info)
        assertEquals(512L, info!!.start)
        assertEquals(1023L, info.end)
        assertEquals(-1L, info.total)
    }

    @Test
    fun parseContentRangeHeader_rejectsInvalidOrUnsatisfiable() {
        assertNull(ModelDownloadHelpers.parseContentRangeHeader(null))
        assertNull(ModelDownloadHelpers.parseContentRangeHeader(""))
        assertNull(ModelDownloadHelpers.parseContentRangeHeader("bytes */1024"))
        assertNull(ModelDownloadHelpers.parseContentRangeHeader("bytes 500-100/1024"))
    }

    @Test
    fun resolveHttpRangeDecision_206MatchingOffsetAppends() {
        val decision = ModelDownloadHelpers.resolveHttpRangeDecision(
            responseCode = 206,
            requestedOffset = 1024L,
            contentRangeHeader = "bytes 1024-4095/4096",
            contentLength = 3072L,
            previouslyKnownTotal = 4096L
        )
        assertEquals(RangeResponseAction.APPEND, decision.action)
        assertEquals(4096L, decision.totalBytes)
        assertEquals(1024L, decision.startingBytes)
    }

    @Test
    fun resolveHttpRangeDecision_200RestartsFromZero() {
        val decision = ModelDownloadHelpers.resolveHttpRangeDecision(
            responseCode = 200,
            requestedOffset = 1024L,
            contentRangeHeader = null,
            contentLength = 4096L,
            previouslyKnownTotal = 4096L
        )
        assertEquals(RangeResponseAction.RESTART_FROM_ZERO, decision.action)
        assertEquals(4096L, decision.totalBytes)
        assertEquals(0L, decision.startingBytes)
    }

    @Test
    fun resolveHttpRangeDecision_416ExactCompleteMarksAlreadyComplete() {
        val decision = ModelDownloadHelpers.resolveHttpRangeDecision(
            responseCode = 416,
            requestedOffset = 4096L,
            contentRangeHeader = "bytes */4096",
            contentLength = 0L,
            previouslyKnownTotal = 4096L
        )
        assertEquals(RangeResponseAction.ALREADY_COMPLETE, decision.action)
        assertEquals(4096L, decision.totalBytes)
    }

    @Test
    fun resolveHttpRangeDecision_416LargerOffsetRestarts() {
        val decision = ModelDownloadHelpers.resolveHttpRangeDecision(
            responseCode = 416,
            requestedOffset = 100L,
            contentRangeHeader = "bytes */4096",
            contentLength = 0L,
            previouslyKnownTotal = 4096L
        )
        assertEquals(RangeResponseAction.RESTART_FROM_ZERO, decision.action)
    }

    @Test
    fun encodeAndDecodeStatesJson_roundTripsCleanlyWithSpecialChars() {
        val records = listOf(
            DownloadStateRecord(
                modelId = "gemma-4-e2b",
                modelName = "Gemma \"4\" E2B\nit",
                url = "https://example.com/model.litertlm?download=true",
                fileName = "gemma-4-E2B-it.litertlm",
                status = ModelDownloadHelpers.STATUS_PAUSED,
                bytesDownloaded = 1_653_562_408L,
                totalBytes = 2_576_980_378L,
                progress = 64.17,
                speedBytesPerSec = 0L,
                etaSeconds = -1L,
                eTag = "\"abc-123\"",
                errorMessage = "Paused by user\\timeout",
                updatedAtMs = 1_700_000_000_000L
            ),
            DownloadStateRecord(
                modelId = "qwen-coder",
                modelName = "Qwen2.5-Coder",
                url = "https://example.com/qwen.litertlm",
                fileName = "Qwen2.5.litertlm",
                status = ModelDownloadHelpers.STATUS_DOWNLOADING,
                bytesDownloaded = 524_288L,
                totalBytes = -1L,
                progress = 0.0,
                speedBytesPerSec = 1048576L,
                etaSeconds = 30L,
                eTag = null,
                errorMessage = null,
                updatedAtMs = 1_700_000_000_500L
            )
        )

        val encoded = ModelDownloadHelpers.encodeStatesJson(records)
        val decoded = ModelDownloadHelpers.decodeStatesJson(encoded)

        assertEquals(2, decoded.size)
        assertEquals("gemma-4-e2b", decoded[0].modelId)
        assertEquals("Gemma \"4\" E2B\nit", decoded[0].modelName)
        assertEquals(ModelDownloadHelpers.STATUS_PAUSED, decoded[0].status)
        assertEquals(1_653_562_408L, decoded[0].bytesDownloaded)
        assertEquals(2_576_980_378L, decoded[0].totalBytes)
        assertEquals("\"abc-123\"", decoded[0].eTag)
        assertEquals("Paused by user\\timeout", decoded[0].errorMessage)

        assertEquals("qwen-coder", decoded[1].modelId)
        assertNull(decoded[1].eTag)
        assertNull(decoded[1].errorMessage)
        assertEquals(1048576L, decoded[1].speedBytesPerSec)
    }

    @Test
    fun formatters_renderReadableTelemetry() {
        val paused = DownloadStateRecord(
            modelId = "m1",
            modelName = "Gemma-4 E2B-it",
            url = "https://example.com/m.litertlm",
            fileName = "m.litertlm",
            status = ModelDownloadHelpers.STATUS_PAUSED,
            bytesDownloaded = 1_073_741_824L,
            totalBytes = 2_147_483_648L,
            progress = 50.0
        )
        assertEquals("Paused \u2022 1.00 GB / 2.00 GB saved", ModelDownloadHelpers.buildMetricsSummary(paused))

        val active = paused.copy(
            status = ModelDownloadHelpers.STATUS_DOWNLOADING,
            speedBytesPerSec = 10L * 1024L * 1024L,
            etaSeconds = 75L
        )
        assertEquals(
            "1.00 GB / 2.00 GB \u2022 10.0 MB/s \u2022 ~1m 15s left",
            ModelDownloadHelpers.buildMetricsSummary(active)
        )
    }
}
