package com.ashish.technologies.aotg.turbo_modules.agenttools

import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class PublicWebClientTest {
    @Test fun blocksPrivateAndSpecialAddresses() {
        listOf("127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254",
            "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1", "2001:db8::1",
            "::ffff:127.0.0.1", "64:ff9b::7f00:1").forEach {
            assertFalse(it, PublicWebClient.isPublicAddress(InetAddress.getByName(it)))
        }
        assertTrue(PublicWebClient.isPublicAddress(InetAddress.getByName("8.8.8.8")))
        assertTrue(PublicWebClient.isPublicAddress(InetAddress.getByName("2606:4700:4700::1111")))
    }

    @Test fun rejectsUnsafeUrlsBeforeConnecting() {
        listOf("http://example.com", "https://user:pass@example.com", "https://example.com:8443",
            "https://127.0.0.1", "https://[::1]", "file:///etc/passwd", "https://router.local").forEach {
            assertTrue(it, runCatching { PublicWebClient.validateUrl(it) }.isFailure)
        }
        assertEquals("example.com", PublicWebClient.validateUrl("https://example.com/page").host)
    }

    @Test fun cancellationBeforeDispatchPreventsNetworkAndReleasesRequestId() {
        val client = PublicWebClient()
        try {
            client.prepare("cancel-before-fetch")
            assertTrue(runCatching { client.prepare("cancel-before-fetch") }.isFailure)
            client.cancel("cancel-before-fetch")
            val result = runCatching { client.fetch("cancel-before-fetch", "https://example.com") }
            assertTrue(result.exceptionOrNull()?.message?.contains("cancelled") == true)
            assertTrue(runCatching { client.prepare("cancel-before-fetch") }.isSuccess)
        } finally {
            client.close()
        }
    }

    @Test fun overlappingDomTextCannotExpandWithoutBound() {
        val blocks = sequence {
            repeat(10) { yield("content ".repeat(10000)) }
            error("Extraction should stop before traversing the rest of the page")
        }
        assertEquals(PublicWebClient.MAX_TEXT_CHARS + 1, PublicWebClient.boundedJoin(blocks, "\n\n").length)
        assertEquals("Name | Price", PublicWebClient.boundedJoin(sequenceOf("Name", "Price"), " | "))
    }

    @Test fun extractsStructuredMetadataWeatherDivMetricsAndSearchSnippets() {
        val html = """
            <html>
              <head>
                <title>India Weather Today</title>
                <meta name="description" content="Current temperatures across major Indian cities.">
                <script type="application/ld+json">{"@type":"WebPage","headline":"India Forecast","datePublished":"2026-11-29"}</script>
              </head>
              <body>
                <nav><a href="https://example.org/login">Sign In</a><a href="https://example.org/privacy">Privacy</a></nav>
                <article><p>Quick promo card only.</p></article>
                <main>
                  <h1>Delhi Weather</h1>
                  <div class="metrics"><div><span>Temperature</span><span>28°C</span></div><div><span>Humidity</span><span>42%</span></div></div>
                  <div class="result"><a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fmausam.imd.gov.in%2F">IMD Weather</a><a class="result__snippet">Official forecast for India</a></div>
                </main>
              </body>
            </html>
        """.trimIndent()
        val payload = PublicWebClient.extractHtmlData(org.jsoup.Jsoup.parse(html, "https://example.org/weather"), "example.org")
        val text = payload.text
        assertTrue(text.contains("Summary: Current temperatures across major Indian cities."))
        assertTrue(text.contains("headline: India Forecast"))
        assertTrue(text.contains("datePublished: 2026-11-29"))
        assertTrue(text.contains("28°C"))
        assertTrue(text.contains("Humidity"))
        assertFalse(text.contains("Sign In"))
        assertEquals(1, payload.links.size)
        assertEquals("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fmausam.imd.gov.in%2F", payload.links[0].url)
        assertEquals("Official forecast for India", payload.links[0].snippet)
    }

    @Test fun extractsMobileBingH3AndFallbackSearchLinks() {
        val mobileHtml = """
            <html>
              <body>
                <main>
                  <div class="b_algo">
                    <h3><a href="https://en.wikipedia.org/wiki/Prime_Minister_of_India">Prime Minister of India - Wikipedia</a></h3>
                    <div class="b_caption"><p>Head of government of the Republic of India</p></div>
                  </div>
                </main>
              </body>
            </html>
        """.trimIndent()
        val mobilePayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(mobileHtml, "https://m.bing.com/search?q=prime+minister+india"),
            "m.bing.com",
        )
        assertEquals(1, mobilePayload.links.size)
        assertEquals("https://en.wikipedia.org/wiki/Prime_Minister_of_India", mobilePayload.links[0].url)
        assertEquals("Head of government of the Republic of India", mobilePayload.links[0].snippet)

        val fallbackHtml = """
            <html>
              <body>
                <main>
                  <section>
                    <a href="https://www.pmindia.gov.in/en/">Prime Minister of India | Official Portal</a>
                  </section>
                </main>
              </body>
            </html>
        """.trimIndent()
        val fallbackPayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(fallbackHtml, "https://www.bing.com/search?q=prime+minister+india"),
            "www.bing.com",
        )
        assertEquals(1, fallbackPayload.links.size)
        assertEquals("https://www.pmindia.gov.in/en/", fallbackPayload.links[0].url)
    }

    @Test fun keepsLargerMainWhenSingleArticleIsSmallWidget() {
        val widgetText = "Subscribe to alerts and editorial updates every morning and evening across all regions and categories on our portal today. Manage your preferences anytime."
        val mainBody = "Prime Minister of India: Narendra Damodardas Modi has served as the Prime Minister of India since May 2014. " +
            "Official duties include leading the Union Council of Ministers and advising the President of India on national policy and administration. ".repeat(6)
        val html = """
            <html>
              <body>
                <article><p>$widgetText</p></article>
                <main><h1>Prime Minister of India</h1><p>$mainBody</p></main>
              </body>
            </html>
        """.trimIndent()
        val payload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(html, "https://example.org/pm"),
            "example.org",
        )
        assertTrue(payload.text.contains("Narendra Damodardas Modi"))
    }

    @Test fun extractsAllCardsWhenMultipleArticlesExist() {
        val secondStory = "Second show: Panchayat Season 5 releases on Dec 18, 2026 on Prime Video with Jitendra Kumar returning. ".repeat(4)
        val html = """
            <html>
              <body>
                <main>
                  <article><h2>Mirzapur Film</h2><p>Mirzapur movie premieres November 10 in Hindi.</p></article>
                  <article><h2>Panchayat 5</h2><p>$secondStory</p></article>
                </main>
              </body>
            </html>
        """.trimIndent()
        val payload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(html, "https://example.org/ott"),
            "example.org",
        )
        assertTrue(payload.text.contains("Mirzapur movie premieres November 10"))
        assertTrue(payload.text.contains("Dec 18, 2026"))
    }
}
