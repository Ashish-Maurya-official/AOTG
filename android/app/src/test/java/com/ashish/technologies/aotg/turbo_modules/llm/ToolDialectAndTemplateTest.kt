package com.ashish.technologies.aotg.turbo_modules.llm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ToolDialectAndTemplateTest {

    @Test
    fun mayStartToolMarkup_detectsFullAndPartialMarkers() {
        assertTrue(ToolDialect.mayStartToolMarkup("Let me check <tool_call>"))
        assertTrue(ToolDialect.mayStartToolMarkup("Let me call <tool"))
        assertTrue(ToolDialect.mayStartToolMarkup("<start_function_call>call:calculate"))
        assertTrue(ToolDialect.mayStartToolMarkup("<start_function"))
        assertTrue(ToolDialect.mayStartToolMarkup("```tool_code\ncalculate()"))
        assertFalse(ToolDialect.mayStartToolMarkup("Normal assistant reply without tags."))
    }

    @Test
    fun stripToolMarkup_removesToolCodeAndTagBlocks() {
        val sample = "Before answer <tool_call>{\"name\":\"web_search\"}</tool_call> After answer"
        val stripped = ToolDialect.stripToolMarkup(sample)
        assertFalse(stripped.contains("web_search"))
        assertTrue(stripped.contains("Before answer"))
        assertTrue(stripped.contains("After answer"))

        val gemma = "<start_function_call>call:calculate{expression:<escape>2+2<escape>}<end_function_call>4"
        assertEquals("4", ToolDialect.stripToolMarkup(gemma))

        val truncatedHermes = "Answer prefix <tool_call>{\"name\":\"calculate\",\"arguments\":{\"expression\":\"2+2\"}}"
        assertEquals("Answer prefix", ToolDialect.stripToolMarkup(truncatedHermes))

        val nestedClosedHermes = "Before <tool_call>{\"name\":\"calculate\",\"arguments\":{\"expression\":\"2+2\"}}</tool_call> After"
        assertEquals("Before  After", ToolDialect.stripToolMarkup(nestedClosedHermes))
    }

    @Test
    fun extractFallbackToolCalls_handlesClosedAndStopTokenTruncatedBlocks() {
        val allowed = setOf("calculate", "search_files", "web_search")

        // Closed Hermes JSON call
        val hermesClosed = "<tool_call>{\"name\":\"calculate\",\"arguments\":{\"expression\":\"(10+5)*2\"}}</tool_call>"
        val parsedHermes = ToolDialect.extractFallbackToolCalls(hermesClosed, allowed)
        assertEquals(1, parsedHermes.size)
        assertEquals("calculate", parsedHermes[0].name)
        assertEquals("(10+5)*2", parsedHermes[0].arguments["expression"])

        // Stop-token truncated Hermes call (EOF without closing </tool_call>)
        val hermesTruncated = "Checking...\n<tool_call>{\"name\":\"web_search\",\"arguments\":{\"query\":\"litert-lm 0.20\"}}"
        val parsedTruncated = ToolDialect.extractFallbackToolCalls(hermesTruncated, allowed)
        assertEquals(1, parsedTruncated.size)
        assertEquals("web_search", parsedTruncated[0].name)

        // Gemma call without <end_function_call> using <escape> delimiter
        val gemmaTruncated = "<start_function_call>call:search_files{query:<escape>budget Q4<escape>,maxChars:2500}"
        val parsedGemma = ToolDialect.extractFallbackToolCalls(gemmaTruncated, allowed)
        assertEquals(1, parsedGemma.size)
        assertEquals("search_files", parsedGemma[0].name)
        assertEquals("budget Q4", parsedGemma[0].arguments["query"])
        assertEquals(2500L, parsedGemma[0].arguments["maxChars"])
    }

    @Test
    fun detectDialectFromTemplateString_classifiesGemmaHermesAndNative() {
        assertEquals(
            ToolDialect.Syntax.GEMMA_CALL,
            ModelTemplateProbe.detectDialectFromTemplateString("<start_of_turn>user\nhi<end_of_turn>"),
        )
        assertEquals(
            ToolDialect.Syntax.GEMMA_CALL,
            ModelTemplateProbe.detectDialectFromTemplateString("<start_function_declaration>web_search"),
        )
        assertEquals(
            ToolDialect.Syntax.HERMES_XML,
            ModelTemplateProbe.detectDialectFromTemplateString("<|im_start|>system\nYou are helpful<|im_end|>"),
        )
        assertEquals(
            ToolDialect.Syntax.NATIVE_OPENAPI,
            ModelTemplateProbe.detectDialectFromTemplateString("Plain generic template"),
        )
        assertEquals(
            ToolDialect.Syntax.NATIVE_OPENAPI,
            ModelTemplateProbe.detectDialectFromTemplateString(null),
        )
    }
}
