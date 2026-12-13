package com.ashish.technologies.aotg.turbo_modules.agenttools

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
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
            val result = runCatching {
                runBlocking { client.fetch("cancel-before-fetch", "https://example.com") }
            }
            assertTrue(result.exceptionOrNull()?.message?.contains("cancelled") == true)
            assertEquals(0, client.activeRegisteredCount())
            assertTrue(runCatching { client.prepare("cancel-before-fetch") }.isSuccess)
        } finally {
            client.close()
        }
    }

    @Test fun handlesOver64ConcurrentBatchCancellationsWithoutRegisteredLeaks() = runBlocking {
        val client = PublicWebClient()
        try {
            val jobs = (0 until 85).map { idx ->
                val id = "batch-1:$idx"
                client.prepare(id)
                client.cancel(id)
                async {
                    runCatching { client.fetch(id, "https://example.com/item-$idx") }
                }
            }
            val outcomes = jobs.awaitAll()
            assertEquals(85, outcomes.size)
            assertTrue(outcomes.all { it.isFailure && it.exceptionOrNull()?.message?.contains("cancelled") == true })
            assertEquals(0, client.activeRegisteredCount())
        } finally {
            client.close()
        }
    }

    @Test fun truncatesOversizedHtmlAtTagBoundaryWithoutThrowing() {
        val repeated = "<p>item</p>".repeat(125_000)
        val raw = "<html><body>$repeated</body></html>"
        val (safeHtml, wasTruncated) = PublicWebClient.truncateHtmlAtTagBoundary(raw)
        assertTrue(wasTruncated)
        assertTrue(safeHtml.endsWith(">"))
        assertTrue(safeHtml.count { it == '<' } <= PublicWebClient.MAX_TAG_COUNT)
        val parsed = org.jsoup.Jsoup.parse(safeHtml, "https://example.org/huge")
        val extracted = PublicWebClient.extractHtmlData(parsed, "example.org")
        assertTrue(extracted.text.contains("item"))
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
        assertEquals("IMD Weather", payload.links[0].title)
        assertEquals(listOf("url", "title"), payload.links[0].javaClass.declaredFields.map { it.name })
    }

    @Test fun extractsDdgHiddenPaginationFormsWithoutPreviousLinks() {
        val ddgHtml = """
            <html>
              <body>
                <form id="search_form" action="/html/" method="post">
                  <input type="text" name="q" value="ai benchmarks 2026" />
                </form>
                <div class="nav-link">
                  <form action="/html/" method="post">
                    <input type="submit" value="Previous" />
                    <input type="hidden" name="q" value="ai benchmarks 2026" />
                    <input type="hidden" name="s" value="0" />
                    <input type="hidden" name="dc" value="-25" />
                  </form>
                  <form action="/html/" method="post">
                    <input type="submit" value="Next" />
                    <input type="hidden" name="q" value="ai benchmarks 2026" />
                    <input type="hidden" name="s" value="30" />
                    <input type="hidden" name="nextParams" value="" />
                    <input type="hidden" name="v" value="l" />
                    <input type="hidden" name="o" value="json" />
                    <input type="hidden" name="dc" value="26" />
                    <input type="hidden" name="api" value="d.js" />
                    <input type="hidden" name="vqd" value="4-987654321" />
                    <input type="hidden" name="kl" value="wt-wt" />
                  </form>
                </div>
                <main>
                  <a class="result__a" href="https://example.org/benchmarks">2026 AI Benchmarks</a>
                </main>
              </body>
            </html>
        """.trimIndent()
        val payload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(ddgHtml, "https://html.duckduckgo.com/html/"),
            "html.duckduckgo.com"
        )
        assertEquals(1, payload.nextForms.size)
        assertEquals("30", payload.nextForms[0]["s"])
        assertEquals("26", payload.nextForms[0]["dc"])
        assertEquals("4-987654321", payload.nextForms[0]["vqd"])
        assertEquals("d.js", payload.nextForms[0]["api"])
        assertEquals("ai benchmarks 2026", payload.nextForms[0]["q"])
        assertFalse(payload.nextForms[0].containsKey(""))
    }

    @Test fun extractsMobileBingMojeekAndBraveLinksWithoutSnippets() {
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
        assertEquals("Prime Minister of India - Wikipedia", mobilePayload.links[0].title)

        val mojeekHtml = """
            <html><body><main>
              <ul class="results-standard">
                <li><a class="ob" href="https://docs.example.org/guide">Official Guide</a><p class="s">Ignored snippet</p></li>
              </ul>
            </main></body></html>
        """.trimIndent()
        val mojeekPayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(mojeekHtml, "https://www.mojeek.com/search?q=guide"),
            "www.mojeek.com"
        )
        assertEquals(1, mojeekPayload.links.size)
        assertEquals("https://docs.example.org/guide", mojeekPayload.links[0].url)

        val braveHtml = """
            <html><body><main><div id="results">
              <div class="snippet"><a class="result-header" href="https://news.example.org/story">Brave Story</a></div>
            </div></main></body></html>
        """.trimIndent()
        val bravePayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(braveHtml, "https://search.brave.com/search?q=story"),
            "search.brave.com"
        )
        assertEquals(1, bravePayload.links.size)
        assertEquals("https://news.example.org/story", bravePayload.links[0].url)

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

    @Test fun extractsHttpsNonSvgFaviconAndRejectsUnsafeFavicons() {
        val htmlWithSvgFirstThenPng = """
            <html>
              <head>
                <link rel="icon" href="https://example.org/icon.svg" />
                <link rel="icon" href="/assets/favicon-32.png" />
              </head>
              <body><main><p>Article content that is long enough to extract cleanly from page body.</p></main></body>
            </html>
        """.trimIndent()
        val pngPayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(htmlWithSvgFirstThenPng, "https://example.org/article"),
            "example.org",
        )
        assertEquals("https://example.org/assets/favicon-32.png", pngPayload.iconUrl)

        val unsafeHtml = """
            <html>
              <head>
                <link rel="icon" href="http://insecure.example.org/favicon.ico" />
                <link rel="shortcut icon" href="file:///etc/passwd" />
              </head>
              <body><main><p>Article content that is long enough to extract cleanly from page body.</p></main></body>
            </html>
        """.trimIndent()
        val unsafePayload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(unsafeHtml, "https://example.org/unsafe"),
            "example.org",
        )
        assertEquals(null, unsafePayload.iconUrl)
    }

    @Test fun stripsHiddenAndStarWidgetsWhilePreservingPreNewlinesAndTableHeaders() {
        val html = """
            <html>
              <body>
                <main>
                  <div class="sr-only">Hidden duplicate temperature 14.3</div>
                  <div style="display:none">Secret modal banner</div>
                  <div class="star-rating">0★ 5★ 4★</div>
                  <p>Minimum temperature is 14.3°C today.</p>
                  <pre>line one&#10;  line two indented</pre>
                  <table>
                    <thead><tr><th>Slab</th><th>Rate</th></tr></thead>
                    <tbody><tr><td>Up to 4L</td><td>0%</td></tr></tbody>
                  </table>
                </main>
              </body>
            </html>
        """.trimIndent()
        val payload = PublicWebClient.extractHtmlData(
            org.jsoup.Jsoup.parse(html, "https://example.org/clean"),
            "example.org",
        )
        assertFalse(payload.text.contains("Hidden duplicate"))
        assertFalse(payload.text.contains("Secret modal banner"))
        assertFalse(payload.text.contains("5★"))
        assertTrue(payload.text.contains("14.3°C"))
        assertTrue(payload.text.contains("line one\n  line two indented"))
        assertTrue(payload.text.contains("Slab: Up to 4L | Rate: 0%"))
    }
}
