package com.ashish.technologies.aotg.turbo_modules.llm

import android.content.ComponentCallbacks2
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LLMEngineRuntimeThermalIdleTest {

    @Test
    fun thermalStatusLabel_mapsAndroidThermalLevelsAccurately() {
        assertEquals("Cool", LLMEngineRuntime.thermalStatusLabel(0))
        assertEquals("Warm", LLMEngineRuntime.thermalStatusLabel(1))
        assertEquals("Moderate", LLMEngineRuntime.thermalStatusLabel(2))
        assertEquals("Hot", LLMEngineRuntime.thermalStatusLabel(3))
        assertEquals("Critical", LLMEngineRuntime.thermalStatusLabel(4))
        assertEquals("Critical", LLMEngineRuntime.thermalStatusLabel(6))
    }

    @Test
    fun computeEffectiveIdleDelayMs_capsCooldownUnderModerateHeatWhenGuarded() {
        assertEquals(
            120_000L,
            LLMEngineRuntime.computeEffectiveIdleDelayMs(
                configuredIdleMs = 120_000L,
                thermalStatus = 1,
                thermalGuardEnabled = true,
            ),
        )
        assertEquals(
            0L,
            LLMEngineRuntime.computeEffectiveIdleDelayMs(
                configuredIdleMs = 0L,
                thermalStatus = 1,
                thermalGuardEnabled = true,
            ),
        )
        assertEquals(
            20_000L,
            LLMEngineRuntime.computeEffectiveIdleDelayMs(
                configuredIdleMs = 300_000L,
                thermalStatus = 2,
                thermalGuardEnabled = true,
            ),
        )
        assertEquals(
            20_000L,
            LLMEngineRuntime.computeEffectiveIdleDelayMs(
                configuredIdleMs = 0L,
                thermalStatus = 2,
                thermalGuardEnabled = true,
            ),
        )
        assertEquals(
            300_000L,
            LLMEngineRuntime.computeEffectiveIdleDelayMs(
                configuredIdleMs = 300_000L,
                thermalStatus = 3,
                thermalGuardEnabled = false,
            ),
        )
    }

    @Test
    fun shouldReleaseOnTrimMemory_ignoresUiHiddenButReleasesOnMemoryPressure() {
        assertFalse(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE))
        assertFalse(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN))
        assertTrue(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW))
        assertTrue(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL))
        assertTrue(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND))
        assertTrue(LLMEngineRuntime.shouldReleaseOnTrimMemory(ComponentCallbacks2.TRIM_MEMORY_COMPLETE))
    }
}
