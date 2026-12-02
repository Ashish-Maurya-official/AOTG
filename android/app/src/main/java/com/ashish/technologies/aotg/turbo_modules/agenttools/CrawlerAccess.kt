package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.os.SystemClock
import android.util.LruCache
import crawlercommons.robots.SimpleRobotRules
import crawlercommons.robots.SimpleRobotRulesParser
import okhttp3.HttpUrl
import okhttp3.Request
import okhttp3.Response
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

internal class CrawlerAccess(private val userAgent: String) {
    private data class Entry(val rules: SimpleRobotRules, val expires: Long)
    private val cache = LruCache<String, Entry>(24)
    private val nextAccess = LruCache<String, Long>(128)

    fun check(url: HttpUrl, execute: (Request) -> Response) {
        val now = SystemClock.elapsedRealtime()
        val wait = (nextAccess.get(url.host) ?: 0L) - now
        require(wait <= 250L) { "Publisher requested a delay" }
        if (wait > 0) Thread.sleep(wait)
        val entry = cache.get(url.host)?.takeIf { it.expires > now } ?: load(url, execute)
        require(entry.rules.isAllowed(url.toString())) { "Automated reading is disallowed" }
        synchronized(nextAccess) {
            val start = SystemClock.elapsedRealtime()
            require(start >= (nextAccess.get(url.host) ?: 0L)) { "Publisher requested a delay" }
            nextAccess.put(url.host, start + maxOf(250L, entry.rules.crawlDelay))
        }
    }

    fun observe(url: HttpUrl, response: Response) {
        if (response.code !in setOf(429, 503)) return
        val value = response.header("Retry-After").orEmpty()
        val millis = value.toLongOrNull()?.takeIf { it >= 0 }?.let(TimeUnit.SECONDS::toMillis)
            ?: runCatching {
                ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() - System.currentTimeMillis()
            }.getOrDefault(60_000L)
        synchronized(nextAccess) {
            val now = SystemClock.elapsedRealtime()
            nextAccess.put(url.host, maxOf(nextAccess.get(url.host) ?: 0L, now + millis.coerceIn(0L, Long.MAX_VALUE - now)))
        }
    }

    private fun load(original: HttpUrl, execute: (Request) -> Response): Entry {
        var url = original.newBuilder().encodedPath("/robots.txt").query(null).fragment(null).build()
        val parser = SimpleRobotRulesParser()
        repeat(6) { hop ->
            execute(Request.Builder().url(url).header("User-Agent", userAgent).build()).use { response ->
                observe(url, response)
                if (response.isRedirect) {
                    require(hop < 5) { "Robots redirect limit reached" }
                    val location = response.header("Location") ?: error("Missing robots redirect")
                    val target = url.resolve(location) ?: error("Invalid robots redirect")
                    url = PublicWebClient.validateUrl(target.toString())
                    require((url.topPrivateDomain() ?: url.host) == (original.topPrivateDomain() ?: original.host)) { "External robots redirect" }
                    return@repeat
                }
                val rules = when (response.code) {
                    404, 410 -> parser.failedFetch(404)
                    200 -> {
                        val body = response.body ?: error("Empty robots response")
                        require(body.contentType()?.subtype?.contains("html") != true) { "Invalid robots response" }
                        val source = body.source()
                        require(!source.request(512L * 1024L + 1)) { "Robots policy too large" }
                        parser.parseContent(url.toString(), source.readByteArray(), "text/plain", listOf(userAgent.substringBefore('/')))
                    }
                    else -> error("Robots policy unavailable")
                }
                val ttl = response.cacheControl.maxAgeSeconds.takeIf { it >= 0 }?.toLong() ?: 300L
                val entry = Entry(rules, SystemClock.elapsedRealtime() + ttl.coerceAtMost(86400L) * 1000L)
                if (!response.cacheControl.noStore && !response.cacheControl.noCache && !response.cacheControl.isPrivate) cache.put(original.host, entry)
                return entry
            }
        }
        error("Robots policy unavailable")
    }
}
