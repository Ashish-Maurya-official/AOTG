package com.ashish.technologies.aotg.turbo_modules.agenttools

import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.Call
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element
import org.jsoup.parser.Parser
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.Proxy
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** Public HTTPS transport. DNS is checked by the same resolver used to connect. */
internal class PublicWebClient {
    companion object {
        const val MAX_BYTES = 2 * 1024 * 1024
        const val MAX_TEXT_CHARS = 64000
        const val MAX_TAG_COUNT = 120000
        const val MAX_RENDER_HTML_CHARS = 1_500_000
        private const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        private val CONTAINER_TAGS = setOf(
            "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "pre", "blockquote",
            "dt", "dd", "figcaption", "caption", "summary", "tr", "table",
            "div", "section", "article", "main", "ul", "ol", "dl", "tbody", "thead", "tfoot"
        )
        private val SKIP_CHROME_LINK_TEXT = setOf(
            "privacy", "privacy policy", "terms", "terms of service", "terms of use",
            "cookie policy", "cookies", "sign in", "log in", "login", "sign up", "register",
            "skip to content", "skip to main content", "advertise", "about us", "contact us"
        )

        // Stop consuming nested/overlapping DOM blocks once evidence is full.
        // Joining everything first can amplify a small nested page into a huge string.
        fun boundedJoin(parts: Sequence<String>, separator: String): String = buildString {
            for (part in parts) {
                if (isNotEmpty()) append(separator.take(MAX_TEXT_CHARS + 1 - length))
                append(part.take(MAX_TEXT_CHARS + 1 - length))
                if (length > MAX_TEXT_CHARS) break
            }
        }
        fun isPublicAddress(address: InetAddress): Boolean {
            if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
                address.isSiteLocalAddress || address.isMulticastAddress) return false
            val bytes = address.address.map { it.toInt() and 255 }
            if (bytes.size == 4) {
                return !(bytes[0] == 0 || bytes[0] == 10 || bytes[0] == 127 || bytes[0] >= 224 ||
                    (bytes[0] == 100 && bytes[1] in 64..127) ||
                    (bytes[0] == 169 && bytes[1] == 254) ||
                    (bytes[0] == 172 && bytes[1] in 16..31) ||
                    (bytes[0] == 192 && (bytes[1] == 168 || bytes[1] == 0 || bytes[1] == 2)) ||
                    (bytes[0] == 198 && (bytes[1] in 18..19 || bytes[1] == 51)) ||
                    (bytes[0] == 203 && bytes[1] == 0 && bytes[2] == 113))
            }
            // Only globally routed IPv6 unicast; reject ULA, mapped, translation and special ranges.
            return bytes.size == 16 && bytes[0] in 0x20..0x3f &&
                !(bytes[0] == 0x20 && bytes[1] == 0x01 && (bytes[2] < 2 || (bytes[2] == 0x0d && bytes[3] == 0xb8))) &&
                !(bytes[0] == 0x20 && bytes[1] == 0x02)
        }

        fun validateUrl(raw: String): HttpUrl {
            require(raw.length <= 2048) { "URL too long" }
            val url = raw.toHttpUrl()
            require(url.isHttps && url.port == 443 && url.username.isEmpty() && url.password.isEmpty()) { "Only public HTTPS URLs are supported" }
            require(url.host.contains('.') || url.host.contains(':')) { "Public host required" }
            require(!url.host.endsWith(".local") && !url.host.endsWith(".localhost") && !url.host.endsWith(".internal")) { "Private host blocked" }
            if (url.host.contains(':') || url.host.matches(Regex("[0-9.]+"))) {
                require(isPublicAddress(InetAddress.getByName(url.host))) { "Private destination blocked" }
            }
            return url
        }

        internal fun verifyPublicHost(host: String): Boolean = runCatching {
            val addresses = InetAddress.getAllByName(host)
            addresses.isNotEmpty() && addresses.all(::isPublicAddress)
        }.getOrDefault(false)

        internal data class ExtractedLink(val url: String, val title: String)
        internal data class ExtractedPage(
            val title: String,
            val text: String,
            val truncated: Boolean,
            val links: List<ExtractedLink>,
            val nextForms: List<Map<String, String>> = emptyList(),
            val iconUrl: String? = null
        )

        internal fun truncateHtmlAtTagBoundary(
            rawHtml: String,
            maxTags: Int = MAX_TAG_COUNT,
            maxChars: Int = MAX_RENDER_HTML_CHARS
        ): Pair<String, Boolean> {
            var tags = 0
            var lastCloseIndex = -1
            val limit = minOf(rawHtml.length, maxChars)
            for (i in 0 until limit) {
                val ch = rawHtml[i]
                if (ch == '<') {
                    tags++
                    if (tags > maxTags) {
                        val cut = if (lastCloseIndex >= 0) lastCloseIndex + 1 else i
                        return rawHtml.substring(0, cut) to true
                    }
                } else if (ch == '>') {
                    lastCloseIndex = i
                }
            }
            if (rawHtml.length > maxChars) {
                val cut = if (lastCloseIndex >= 0) lastCloseIndex + 1 else maxChars
                return rawHtml.substring(0, cut) to true
            }
            return rawHtml to false
        }

        internal fun extractSearchForms(document: Document, urlHost: String): List<Map<String, String>> {
            if (urlHost != "html.duckduckgo.com" && urlHost != "lite.duckduckgo.com") return emptyList()
            val forms = ArrayList<Map<String, String>>()
            val seen = HashSet<Map<String, String>>()
            for (form in document.select("form")) {
                if (forms.size >= 4) break
                val action = form.attr("action").trim().lowercase()
                val validAction = action.isEmpty() ||
                    action == "/html/" || action == "/html" ||
                    action == "/lite/" || action == "/lite" ||
                    action.endsWith("duckduckgo.com/html/") || action.endsWith("duckduckgo.com/html") ||
                    action.endsWith("duckduckgo.com/lite/") || action.endsWith("duckduckgo.com/lite")
                if (!validAction) continue

                val submitLabels = form.select("input[type=submit], button[type=submit], button")
                    .map { (it.attr("value").ifBlank { it.text() }).trim().lowercase() }
                if (submitLabels.any { it.contains("prev") || it.contains("back") }) continue
                val hasNextLabel = submitLabels.any { it.contains("next") }

                val params = LinkedHashMap<String, String>()
                for (input in form.select("input[name]")) {
                    val name = input.attr("name").trim()
                    val type = input.attr("type").trim().lowercase()
                    if (name.isEmpty() || type in setOf("submit", "button", "reset", "image")) continue
                    params[name] = input.attr("value")
                }
                val hasPaginationField = params.containsKey("s") || params.containsKey("dc") ||
                    params.containsKey("vqd") || params.containsKey("nextParams")
                if (!hasPaginationField) continue
                if (!hasNextLabel && params["s"]?.toIntOrNull()?.let { it <= 0 } == true) continue
                if (seen.add(params)) forms.add(params)
            }
            return forms
        }

        private class BoundedJsonParser(private val src: String) {
            private var pos = 0

            fun parse(depth: Int = 0): Any? {
                if (depth > 8) error("JSON nesting too deep")
                skipWs()
                if (pos >= src.length) error("Unexpected EOF")
                return when (src[pos]) {
                    '{' -> parseObject(depth)
                    '[' -> parseArray(depth)
                    '"' -> parseString()
                    't' -> consume("true", true)
                    'f' -> consume("false", false)
                    'n' -> consume("null", null)
                    else -> parseNumber()
                }
            }

            private fun skipWs() {
                while (pos < src.length && src[pos].isWhitespace()) pos++
            }

            private fun consume(literal: String, value: Any?): Any? {
                check(src.startsWith(literal, pos)) { "Invalid token" }
                pos += literal.length
                return value
            }

            private fun parseObject(depth: Int): Map<String, Any?> {
                pos++ // '{'
                val map = LinkedHashMap<String, Any?>()
                skipWs()
                if (pos < src.length && src[pos] == '}') { pos++; return map }
                while (pos < src.length) {
                    skipWs()
                    val key = parseString()
                    skipWs()
                    check(pos < src.length && src[pos] == ':') { "Expected ':'" }
                    pos++
                    map[key] = parse(depth + 1)
                    skipWs()
                    if (pos < src.length && src[pos] == ',') { pos++; continue }
                    if (pos < src.length && src[pos] == '}') { pos++; break }
                    error("Expected ',' or '}'")
                }
                return map
            }

            private fun parseArray(depth: Int): List<Any?> {
                pos++ // '['
                val list = ArrayList<Any?>()
                skipWs()
                if (pos < src.length && src[pos] == ']') { pos++; return list }
                while (pos < src.length) {
                    list.add(parse(depth + 1))
                    skipWs()
                    if (pos < src.length && src[pos] == ',') { pos++; continue }
                    if (pos < src.length && src[pos] == ']') { pos++; break }
                    error("Expected ',' or ']'")
                }
                return list
            }

            private fun parseString(): String {
                check(pos < src.length && src[pos] == '"') { "Expected '\"'" }
                pos++
                val sb = StringBuilder()
                while (pos < src.length) {
                    val ch = src[pos++]
                    when (ch) {
                        '"' -> return sb.toString()
                        '\\' -> {
                            check(pos < src.length) { "Unterminated escape" }
                            when (val esc = src[pos++]) {
                                '"', '\\', '/' -> sb.append(esc)
                                'b' -> sb.append('\b')
                                'f' -> sb.append('\u000C')
                                'n' -> sb.append('\n')
                                'r' -> sb.append('\r')
                                't' -> sb.append('\t')
                                'u' -> {
                                    check(pos + 4 <= src.length) { "Invalid unicode escape" }
                                    sb.append(src.substring(pos, pos + 4).toInt(16).toChar())
                                    pos += 4
                                }
                                else -> sb.append(esc)
                            }
                        }
                        else -> sb.append(ch)
                    }
                }
                error("Unterminated string")
            }

            private fun parseNumber(): String {
                val start = pos
                while (pos < src.length && (src[pos] in '0'..'9' || src[pos] in listOf('-', '+', '.', 'e', 'E'))) {
                    pos++
                }
                check(pos > start) { "Invalid number" }
                return src.substring(start, pos)
            }
        }

        private val SKIP_JSONLD_KEYS = setOf(
            "@context", "@type", "@id", "url", "sameAs", "image", "logo",
            "potentialAction", "target", "mainEntityOfPage", "thumbnailUrl"
        )

        private fun collectJsonLdFields(node: Any?, out: MutableList<String>, depth: Int = 0, prefix: String = "") {
            if (depth > 3 || out.size >= 36 || node == null) return
            when (node) {
                is List<*> -> {
                    node.take(8).forEach { collectJsonLdFields(it, out, depth + 1, prefix) }
                }
                is Map<*, *> -> {
                    node["@graph"]?.let { collectJsonLdFields(it, out, depth + 1, prefix) }
                    for ((rawKey, value) in node) {
                        if (out.size >= 36) break
                        val key = rawKey?.toString()?.trim().orEmpty()
                        if (key.isEmpty() || key == "@graph" || key in SKIP_JSONLD_KEYS || value == null) continue
                        val label = if (prefix.isEmpty()) key else "$prefix.$key"
                        when (value) {
                            is Map<*, *>, is List<*> -> collectJsonLdFields(value, out, depth + 1, label)
                            else -> {
                                val cleaned = value.toString().trim().replace(Regex("\\s+"), " ")
                                if (cleaned.isNotEmpty() && cleaned != "null" &&
                                    !cleaned.startsWith("http://", ignoreCase = true) &&
                                    !cleaned.startsWith("https://", ignoreCase = true)
                                ) {
                                    out.add("$label: ${cleaned.take(800)}")
                                }
                            }
                        }
                    }
                }
            }
        }

        private fun extractStructuredMetadata(document: Document): List<String> {
            val meta = LinkedHashSet<String>()
            val ogTitle = document.selectFirst("meta[property=og:title]")?.attr("content")?.trim().orEmpty()
            val description = document.selectFirst("meta[name=description],meta[property=og:description]")
                ?.attr("content")?.trim().orEmpty()
            val published = document.selectFirst(
                "meta[property=article:published_time],meta[name=pubdate],meta[name=date],meta[name=publish-date],meta[property=og:updated_time]"
            )?.attr("content")?.trim().orEmpty()
            if (ogTitle.isNotEmpty() && ogTitle != document.title().trim()) meta.add("Title: ${ogTitle.take(200)}")
            if (published.isNotEmpty()) meta.add("Published: ${published.take(80)}")
            if (description.isNotEmpty()) meta.add("Summary: ${description.take(400)}")
            val ldItems = mutableListOf<String>()
            document.select("script[type=application/ld+json]").take(5).forEach { tag ->
                val raw = tag.data().trim()
                if (raw.isNotEmpty() && raw.length <= 65536) {
                    runCatching { BoundedJsonParser(raw).parse() }.getOrNull()?.let { parsed ->
                        collectJsonLdFields(parsed, ldItems)
                    }
                }
            }
            ldItems.forEach { meta.add(it) }
            return meta.take(16)
        }

        private fun collectReadableBlocks(element: Element, blocks: MutableList<String>, charBudget: IntArray) {
            if (charBudget[0] > MAX_TEXT_CHARS) return
            val tag = element.tagName().lowercase()
            fun appendBlock(raw: String) {
                val clean = raw.trim().replace(Regex("\\s+"), " ")
                if (clean.isEmpty() || blocks.lastOrNull() == clean) return
                blocks.add(clean)
                charBudget[0] += clean.length + 2
            }
            when (tag) {
                "h1", "h2", "h3", "h4", "h5", "h6" -> {
                    val level = tag[1].digitToInt().coerceIn(1, 4)
                    val heading = element.text().trim()
                    if (heading.isNotEmpty()) appendBlock("${"#".repeat(level)} $heading")
                    return
                }
                "tr" -> {
                    val rowCells = element.children()
                        .filter { it.tagName().equals("th", true) || it.tagName().equals("td", true) }
                    val cleanCells = rowCells
                        .map { it.text().trim().replace(Regex("\\s+"), " ") }
                        .filter { it.isNotEmpty() }
                    if (cleanCells.isEmpty()) return
                    val isDataRow = rowCells.all { it.tagName().equals("td", true) }
                    val headerLabels = if (isDataRow && cleanCells.size in 2..6) {
                        element.closest("table")
                            ?.selectFirst("thead tr, tr:has(th)")
                            ?.children()
                            ?.filter { it.tagName().equals("th", true) || it.tagName().equals("td", true) }
                            ?.map { it.text().trim().replace(Regex("\\s+"), " ") }
                            ?.takeIf { it.size == cleanCells.size && it.any { h -> h.isNotEmpty() } }
                    } else {
                        null
                    }
                    if (headerLabels != null) {
                        val labeled = cleanCells.mapIndexed { idx, cell ->
                            val hdr = headerLabels[idx]
                            if (hdr.isNotEmpty()) "$hdr: $cell" else cell
                        }
                        appendBlock(labeled.joinToString(" | "))
                    } else {
                        appendBlock(cleanCells.joinToString(" | "))
                    }
                    return
                }
                "pre" -> {
                    val lines = element.wholeText()
                        .replace("\r\n", "\n")
                        .split("\n")
                        .map { it.trimEnd() }
                    val preserved = lines.joinToString("\n").trim()
                    if (preserved.isNotEmpty() && blocks.lastOrNull() != preserved) {
                        blocks.add(preserved)
                        charBudget[0] += preserved.length + 2
                    }
                    return
                }
                "p", "li", "blockquote", "dt", "dd", "figcaption", "caption", "summary", "entry", "item" -> {
                    appendBlock(element.text())
                    return
                }
            }
            val hasNestedBlocks = element.children().any { child ->
                val childTag = child.tagName().lowercase()
                childTag in CONTAINER_TAGS ||
                    child.selectFirst("h1,h2,h3,h4,h5,h6,p,li,tr,table,div,section,ul,ol,article,blockquote,pre,dt,dd") != null
            }
            if (!hasNestedBlocks) {
                appendBlock(element.text())
                return
            }
            val own = element.ownText().trim()
            if (own.length >= 2) appendBlock(own)
            for (child in element.children()) {
                if (charBudget[0] > MAX_TEXT_CHARS) break
                collectReadableBlocks(child, blocks, charBudget)
            }
        }

        private fun extractIconUrl(document: Document): String? {
            val candidates = document.select("link[rel~=apple-touch-icon][href],link[rel=\"shortcut icon\"][href],link[rel~=icon][href]")
            for (el in candidates) {
                val href = el.absUrl("href").trim()
                if (href.isEmpty() || href.length > 512) continue
                val validated = runCatching { validateUrl(href) }.getOrNull() ?: continue
                if (validated.encodedPath.endsWith(".svg", ignoreCase = true)) continue
                return validated.toString()
            }
            return null
        }

        internal fun extractHtmlData(document: Document, urlHost: String): ExtractedPage {
            val nextForms = extractSearchForms(document, urlHost)
            val iconUrl = extractIconUrl(document)
            val metadataLines = extractStructuredMetadata(document)
            // Keep content inside form wrappers if present, removing site chrome, CSS-hidden text, consent banners, and rating widgets.
            document.select(
                "script,style,noscript,iframe,svg,canvas,template,input,button,textarea,select,option," +
                    "[hidden],[aria-hidden=true],[aria-modal=true]," +
                    ".sr-only,.visually-hidden,.screen-reader-text," +
                    "[style*=\"display:none\"],[style*=\"display: none\"],[style*=\"visibility:hidden\"]," +
                    "#onetrust-banner-sdk,.cookie-banner,[class*=cookie-consent],[id*=cookie-banner]," +
                    "[class*=star-rating],[class*=rating-distribution]," +
                    "[role=navigation],[role=menubar],[role=menu],[role=banner],menu,nav,footer,header:not(article header):not(main header)"
            ).remove()
            val bodyNode = document.body()
            val bodyLen = bodyNode?.text()?.trim()?.length ?: 0
            val articles = document.select("article")
            val singleMainArticle = if (articles.size == 1) articles.firstOrNull() else null
            val singleLen = singleMainArticle?.text()?.trim()?.length ?: 0
            val largestArticle = articles.maxByOrNull { it.text().trim().length }
            val main = document.selectFirst("main,[role=main]")
            val mainLen = main?.text()?.trim()?.length ?: 0
            val root = when {
                singleMainArticle != null && singleLen >= 300 &&
                    (bodyLen == 0 || singleLen * 10 >= bodyLen * 7) &&
                    (main == null || singleLen * 10 >= mainLen * 8) -> singleMainArticle
                main != null && (bodyLen == 0 || mainLen * 10 >= bodyLen * 5) -> main
                else -> bodyNode ?: main ?: largestArticle ?: document
            }
            val blocks = ArrayList<String>()
            val budget = intArrayOf(0)
            collectReadableBlocks(root, blocks, budget)
            if (blocks.isEmpty()) {
                val fallback = root.text().trim()
                if (fallback.isNotEmpty()) blocks.add(fallback)
            }
            val combinedBlocks = if (metadataLines.isEmpty()) {
                blocks
            } else {
                metadataLines + blocks
            }
            val text = boundedJoin(combinedBlocks.asSequence(), "\n\n")
            val links = ArrayList<ExtractedLink>()
            val seenUrls = HashSet<String>()
            val primarySelector = when {
                urlHost == "html.duckduckgo.com" -> "a.result__a[href]"
                urlHost == "lite.duckduckgo.com" -> "a.result-link[href]"
                urlHost == "bing.com" || urlHost.endsWith(".bing.com") ->
                    if (document.location().substringBefore('?').contains("/search")) {
                        "li.b_algo h2 a[href], li.b_algo h3 a[href], .b_algo h2 a[href], .b_algo h3 a[href], .b_algo a[href]"
                    } else {
                        "a[href]"
                    }
                urlHost == "mojeek.com" || urlHost.endsWith(".mojeek.com") ->
                    if (document.location().substringBefore('?').contains("/search")) {
                        "a.ob[href], a.title[href], ul.results-standard li h2 a[href], ul.results-standard li a[href]"
                    } else {
                        "a[href]"
                    }
                urlHost == "search.brave.com" || urlHost.endsWith(".search.brave.com") ->
                    if (document.location().substringBefore('?').contains("/search")) {
                        "a.result-header[href], #results .snippet > a[href], #results a[href]"
                    } else {
                        "a[href]"
                    }
                else -> "a[href]"
            }
            fun collectLinksFrom(container: Element, selector: String) {
                for (element in container.select(selector)) {
                    if (links.size >= 120) break
                    if (selector != "a[href]" && element.closest(".result--ad,.result--ad-domain,.ad,.b_ad") != null) continue
                    val anchorText = element.text().trim()
                        .ifEmpty { element.attr("aria-label").trim() }
                        .ifEmpty { element.attr("title").trim() }
                        .replace(Regex("\\s+"), " ")
                    val rawHref = element.absUrl("href").ifBlank { continue }
                    val target = runCatching { validateUrl(rawHref).toString() }.getOrNull() ?: continue
                    val normalizedLabel = anchorText.lowercase()
                    if (anchorText.isEmpty() || normalizedLabel in SKIP_CHROME_LINK_TEXT) continue
                    if (!seenUrls.add(target)) continue
                    links.add(ExtractedLink(target, anchorText.take(160)))
                }
            }
            collectLinksFrom(root, primarySelector)
            if (links.size < 120 && bodyNode !== root) {
                collectLinksFrom(bodyNode, primarySelector)
            }
            if (primarySelector != "a[href]" && links.isEmpty()) {
                collectLinksFrom(root, "a[href]")
                if (links.size < 120 && bodyNode !== root) {
                    collectLinksFrom(bodyNode, "a[href]")
                }
            }
            return ExtractedPage(
                title = document.title().trim().ifEmpty { urlHost }.take(200),
                text = text.take(MAX_TEXT_CHARS),
                truncated = text.length > MAX_TEXT_CHARS,
                links = links,
                nextForms = nextForms,
                iconUrl = iconUrl
            )
        }
    }

    private class EphemeralCookieJar : CookieJar {
        private val store = ConcurrentHashMap<String, MutableList<Cookie>>()
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            if (cookies.isEmpty()) return
            val list = store.computeIfAbsent(url.host) { mutableListOf() }
            val now = System.currentTimeMillis()
            synchronized(list) {
                cookies.forEach { cookie ->
                    list.removeAll { it.name == cookie.name && it.path == cookie.path }
                    if (cookie.expiresAt > now) list.add(cookie)
                }
            }
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val list = store[url.host] ?: return emptyList()
            val now = System.currentTimeMillis()
            synchronized(list) {
                return list.filter { it.expiresAt > now && (!it.secure || url.isHttps) }
            }
        }
    }

    private val dispatcher = Dispatcher().apply {
        maxRequests = 48
        maxRequestsPerHost = 4
    }
    private val client = OkHttpClient.Builder()
        .dispatcher(dispatcher)
        .proxy(Proxy.NO_PROXY)
        .dns(object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                val addresses = Dns.SYSTEM.lookup(hostname)
                require(addresses.isNotEmpty() && addresses.all(::isPublicAddress)) { "Private destination blocked" }
                return addresses
            }
        })
        .followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(6, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(10, TimeUnit.SECONDS).build()
    private val active = ConcurrentHashMap<String, Call>()
    private val registered = ConcurrentHashMap.newKeySet<String>()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()
    private val slots = Semaphore(16)
    private val hostSlots = ConcurrentHashMap<String, Semaphore>()

    fun cancel(id: String) {
        val prefix = "$id:"
        registered.filter { it == id || it.startsWith(prefix) }.forEach { target ->
            cancelled.add(target)
            active[target]?.cancel()
        }
    }

    fun close() {
        registered.forEach(::cancel)
        client.connectionPool.evictAll()
    }

    fun prepare(id: String) {
        require(id.length <= 120 && registered.size < 512 && registered.add(id)) { "Duplicate or excessive request" }
    }

    fun release(id: String) {
        active.remove(id)
        cancelled.remove(id)
        registered.remove(id)
    }

    internal fun activeRegisteredCount(): Int = registered.size

    suspend fun fetch(
        id: String,
        raw: String,
        forRendering: Boolean = false,
        script: Boolean = false,
        formParams: Map<String, String>? = null
    ): String {
        try {
            currentCoroutineContext().ensureActive()
            check(!cancelled.contains(id)) { "Request cancelled or timed out" }
            var url = validateUrl(raw)
            val hostSem = hostSlots.computeIfAbsent(url.host) { Semaphore(2) }
            return slots.withPermit {
                hostSem.withPermit {
                    currentCoroutineContext().ensureActive()
                    check(!cancelled.contains(id)) { "Request cancelled or timed out" }
                    // Submit the public no-JavaScript search form (initial or extracted pagination) when applicable.
                    var searchForm: FormBody? = if (!formParams.isNullOrEmpty()) {
                        FormBody.Builder().apply {
                            formParams.forEach { (key, value) -> if (key.isNotEmpty()) add(key, value) }
                        }.build()
                    } else if ((url.host == "html.duckduckgo.com" && (url.encodedPath == "/html/" || url.encodedPath == "/html")) ||
                        (url.host == "lite.duckduckgo.com" && (url.encodedPath == "/lite/" || url.encodedPath == "/lite"))) {
                        url.queryParameter("q")?.let { FormBody.Builder().add("q", it).build() }
                    } else null
                    if (searchForm != null) url = url.newBuilder().removeAllQueryParameters("q").build()
                    var referer: String? = null
                    val requestClient = client.newBuilder().cookieJar(EphemeralCookieJar()).build()
                    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12)
                    val isDdgEndpoint = url.host == "html.duckduckgo.com" || url.host == "lite.duckduckgo.com"
                    var transientDdgRetried = false
                    repeat(6) { redirect ->
                        currentCoroutineContext().ensureActive()
                        check(!cancelled.contains(id) && System.nanoTime() < deadline) { "Request cancelled or timed out" }
                        val requestBuilder = Request.Builder().url(url)
                            .header("User-Agent", BROWSER_USER_AGENT)
                            .header("Accept", if (script) "*/*" else "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,application/rss+xml,application/atom+xml,*/*;q=0.7")
                            .header("Accept-Language", "en-US,en;q=0.9")
                            .header("Upgrade-Insecure-Requests", "1")
                            .header("Sec-Fetch-Dest", if (script) "script" else "document")
                            .header("Sec-Fetch-Mode", if (script) "no-cors" else "navigate")
                            .header("Cache-Control", "no-cache")
                        if (referer != null) requestBuilder.header("Referer", referer!!)
                        searchForm?.let { requestBuilder.post(it) }
                        val call = requestClient.newCall(requestBuilder.build())
                        active[id] = call
                        if (cancelled.contains(id)) call.cancel()
                        val cancelHandle = currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
                            if (cause != null) call.cancel()
                        }
                        try {
                            call.timeout().timeout(maxOf(1, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)
                            call.execute().use { response ->
                                if (response.code in listOf(301, 302, 303, 307, 308)) {
                                    require(redirect < 5) { "Too many redirects" }
                                    val target = validateUrl(url.resolve(response.header("Location") ?: error("Invalid redirect"))?.toString() ?: error("Invalid redirect"))
                                    if (response.code != 307 && response.code != 308) searchForm = null
                                    require(searchForm == null || target.host == url.host) { "Unexpected search form redirect" }
                                    referer = if (target.host == url.host) url.toString() else null
                                    url = target
                                    return@repeat
                                }
                                if (isDdgEndpoint && !transientDdgRetried && response.code in listOf(202, 429, 503)) {
                                    transientDdgRetried = true
                                    val backoffMs = 220L + (Math.random() * 180.0).toLong()
                                    if (System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(backoffMs + 500L) < deadline) {
                                        if (url.host == "html.duckduckgo.com") {
                                            url = url.newBuilder().host("lite.duckduckgo.com").encodedPath("/lite/").build()
                                        }
                                        delay(backoffMs)
                                        return@repeat
                                    }
                                }
                                require(response.isSuccessful) { "Source unavailable (${response.code})" }
                                val body = response.body ?: error("Empty response")
                                val mime = body.contentType()?.let { "${it.type}/${it.subtype}" }?.lowercase() ?: ""
                                if (script) require(mime in setOf("text/javascript", "application/javascript", "application/x-javascript", "text/ecmascript")) { "Unsupported script type" }
                                else require(mime in setOf("text/html", "application/xhtml+xml", "application/json", "text/plain", "application/rss+xml", "application/atom+xml", "text/xml", "application/xml")) { "Unsupported content type ($mime)" }
                                require(body.contentLength() <= MAX_BYTES) { "Response too large" }
                                val bytes = ByteArrayOutputStream()
                                body.byteStream().use { stream ->
                                    val buffer = ByteArray(8192)
                                    while (true) {
                                        currentCoroutineContext().ensureActive()
                                        check(!cancelled.contains(id) && System.nanoTime() < deadline) { "Request cancelled or timed out" }
                                        val count = stream.read(buffer)
                                        if (count < 0) break
                                        require(bytes.size() + count <= MAX_BYTES) { "Response too large" }
                                        bytes.write(buffer, 0, count)
                                    }
                                }
                                val html = bytes.toString(body.contentType()?.charset(Charsets.UTF_8)?.name() ?: "UTF-8")
                                if (script) {
                                    require(url.host == validateUrl(raw).host && html.length <= 256000)
                                    return@withPermit html
                                }
                                val result = JSONObject().put("url", url.toString()).put("mimeType", mime)
                                    .put("httpStatus", response.code)
                                    .put("canStore", !response.cacheControl.noStore && !response.cacheControl.isPrivate)
                                    .put("fetchedAt", java.time.Instant.now().toString())
                                if (forRendering) {
                                    require(mime == "text/html" || mime == "application/xhtml+xml") { "Rendering requires HTML content" }
                                    val (safeHtml, htmlTruncated) = truncateHtmlAtTagBoundary(html, MAX_TAG_COUNT, MAX_RENDER_HTML_CHARS)
                                    return@withPermit result.put("html", safeHtml).put("truncated", htmlTruncated).toString()
                                }
                                if (mime == "application/json" || mime == "text/plain") {
                                    return@withPermit result.put("title", url.host).put("text", html.take(MAX_TEXT_CHARS)).put("links", JSONArray())
                                        .put("truncated", html.length > MAX_TEXT_CHARS).toString()
                                }
                                val (safeHtml, htmlTruncated) = truncateHtmlAtTagBoundary(html, MAX_TAG_COUNT, MAX_RENDER_HTML_CHARS)
                                val isXmlFeed = mime in setOf("application/rss+xml", "application/atom+xml", "text/xml", "application/xml")
                                val document = if (isXmlFeed) {
                                    Jsoup.parse(safeHtml, url.toString(), Parser.xmlParser())
                                } else {
                                    Jsoup.parse(safeHtml, url.toString())
                                }
                                if (isXmlFeed) {
                                    val feedTitle = document.selectFirst("channel > title, feed > title")?.text()?.take(200) ?: url.host
                                    val entries = document.select("item, entry")
                                    val feedText = if (entries.isEmpty()) document.text() else boundedJoin(entries.asSequence().map { entry ->
                                        listOf(
                                            entry.selectFirst("title")?.text().orEmpty(),
                                            entry.selectFirst("pubDate, updated, published")?.text().orEmpty(),
                                            entry.selectFirst("description, summary, content")?.text().orEmpty()
                                        ).filter { it.isNotBlank() }.joinToString(" — ")
                                    }, "\n\n")
                                    val feedLinks = JSONArray()
                                    entries.asSequence().mapNotNull { entry ->
                                        val rawLink = entry.selectFirst("link[href]")?.absUrl("href")?.ifBlank { null }
                                            ?: entry.selectFirst("link")?.text()?.trim()
                                            ?: return@mapNotNull null
                                        runCatching { validateUrl(rawLink) }.getOrNull()?.let { target ->
                                            JSONObject().put("url", target.toString())
                                                .put("title", entry.selectFirst("title")?.text().orEmpty().take(160))
                                        }
                                    }.distinctBy { it.getString("url") }.take(40).forEach { feedLinks.put(it) }
                                    check(!cancelled.contains(id) && System.nanoTime() < deadline) { "Request cancelled or timed out" }
                                    return@withPermit result.put("title", feedTitle).put("text", feedText.take(MAX_TEXT_CHARS))
                                        .put("links", feedLinks).put("truncated", feedText.length > MAX_TEXT_CHARS || htmlTruncated).toString()
                                }
                                val extracted = extractHtmlData(document, url.host)
                                check(!cancelled.contains(id) && System.nanoTime() < deadline) { "Request cancelled or timed out" }
                                val jsonLinks = JSONArray()
                                extracted.links.forEach { link ->
                                    jsonLinks.put(JSONObject().put("url", link.url).put("title", link.title))
                                }
                                result
                                    .put("title", extracted.title)
                                    .put("text", extracted.text)
                                    .put("links", jsonLinks)
                                    .put("truncated", extracted.truncated || htmlTruncated)
                                extracted.iconUrl?.let { result.put("iconUrl", it) }
                                if (extracted.nextForms.isNotEmpty()) {
                                    val formsArray = JSONArray()
                                    extracted.nextForms.forEach { formMap ->
                                        val obj = JSONObject()
                                        formMap.forEach { (k, v) -> obj.put(k, v) }
                                        formsArray.put(obj)
                                    }
                                    result.put("nextForms", formsArray)
                                }
                                return@withPermit result.toString()
                            }
                        } finally {
                            cancelHandle?.dispose()
                        }
                    }
                    error("Too many redirects")
                }
            }
        } finally {
            release(id)
        }
    }
}
