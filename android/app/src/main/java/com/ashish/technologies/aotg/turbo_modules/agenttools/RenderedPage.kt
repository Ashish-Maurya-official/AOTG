package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.app.Activity
import android.app.Dialog
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup
import android.view.Window
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.common.LifecycleState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Visible foreground Chromium scraper with strict public-HTTPS URL + DNS IP validation
 * on every navigation and subresource request.
 */
internal object RenderedPage {
    private val SKIP_MEDIA_EXTENSIONS = listOf(
        ".mp4", ".m3u8", ".webm", ".mov", ".avi", ".mp3", ".wav", ".flac", ".aac", ".ogg"
    )

    private fun blockedResponse(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    suspend fun read(
        context: ReactApplicationContext,
        activity: Activity,
        url: String,
        @Suppress("UNUSED_PARAMETER") web: PublicWebClient,
        @Suppress("UNUSED_PARAMETER") id: String
    ): String {
        val initialUrl = withContext(Dispatchers.IO) {
            val validated = PublicWebClient.validateUrl(url)
            check(PublicWebClient.verifyPublicHost(validated.host)) { "Private destination blocked" }
            validated
        }
        val verifiedHosts = ConcurrentHashMap<String, Boolean>().apply {
            put(initialUrl.host, true)
        }
        fun isSafeRemoteUrl(rawUrl: String): Boolean {
            val parsed = runCatching { PublicWebClient.validateUrl(rawUrl) }.getOrNull() ?: return false
            return verifiedHosts.computeIfAbsent(parsed.host) { PublicWebClient.verifyPublicHost(parsed.host) }
        }

        return withContext(Dispatchers.Main.immediate) {
            fun foreground() = context.lifecycleState == LifecycleState.RESUMED && !activity.isFinishing && !activity.isDestroyed
            check(foreground()) { "Open the app to render this source" }

            val density = activity.resources.displayMetrics.density
            val isDark = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
            val bgColor = if (isDark) Color.parseColor("#181A20") else Color.parseColor("#FFFFFF")
            val textColor = if (isDark) Color.parseColor("#E5E7EB") else Color.parseColor("#111827")
            val accentColor = Color.parseColor("#10A37F")

            val view = WebView(activity)
            val dialog = Dialog(activity)
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
            dialog.setCanceledOnTouchOutside(false)
            dialog.setCancelable(true)

            val rootLayout = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = GradientDrawable().apply {
                    setColor(bgColor)
                    cornerRadius = 16 * density
                }
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            }
            val headerRow = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                val padH = (16 * density).toInt()
                val padV = (10 * density).toInt()
                setPadding(padH, padV, padH, padV)
            }
            val progress = ProgressBar(activity, null, android.R.attr.progressBarStyleSmall).apply {
                layoutParams = LinearLayout.LayoutParams(
                    (18 * density).toInt(),
                    (18 * density).toInt()
                ).apply {
                    marginEnd = (10 * density).toInt()
                }
            }
            val titleView = TextView(activity).apply {
                text = "Live reader · ${initialUrl.host}"
                textSize = 14f
                setTextColor(textColor)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            val cancelButton = Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
                text = "Cancel"
                setTextColor(accentColor)
                setOnClickListener { dialog.dismiss() }
            }
            headerRow.addView(progress)
            headerRow.addView(titleView)
            headerRow.addView(cancelButton)

            val webHeight = (activity.resources.displayMetrics.heightPixels * 0.55).toInt().coerceAtLeast(320)
            view.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, webHeight)
            rootLayout.addView(headerRow)
            rootLayout.addView(view)

            val cookieManager = runCatching { CookieManager.getInstance() }.getOrNull()
            runCatching {
                cookieManager?.removeAllCookies(null)
                cookieManager?.setAcceptCookie(true)
                cookieManager?.setAcceptThirdPartyCookies(view, false)
            }
            runCatching { WebStorage.getInstance().deleteAllData() }

            try {
                view.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    databaseEnabled = false
                    blockNetworkLoads = false
                    blockNetworkImage = true
                    loadsImagesAutomatically = false
                    allowFileAccess = false
                    allowContentAccess = false
                    setSupportMultipleWindows(false)
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    userAgentString =
                        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
                }
                view.setDownloadListener { _, _, _, _, _ -> }
                view.webChromeClient = object : WebChromeClient() {
                    override fun onPermissionRequest(request: PermissionRequest?) {
                        request?.deny()
                    }
                }

                val loaded = CompletableDeferred<Unit>()
                var currentFinalUrl = initialUrl.toString()

                view.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        val nextUrl = request.url?.toString().orEmpty()
                        return runCatching { PublicWebClient.validateUrl(nextUrl) }.isFailure
                    }

                    override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse? {
                        val reqUrl = request.url?.toString().orEmpty()
                        if (reqUrl == "about:blank" || reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
                            return null
                        }
                        if (!isSafeRemoteUrl(reqUrl)) {
                            return blockedResponse()
                        }
                        val cleanPath = reqUrl.substringBefore('?').substringBefore('#').lowercase()
                        if (SKIP_MEDIA_EXTENSIONS.any { cleanPath.endsWith(it) }) {
                            return blockedResponse()
                        }
                        return null
                    }

                    override fun onPageFinished(v: WebView, address: String) {
                        if (address != "about:blank") {
                            runCatching { PublicWebClient.validateUrl(address).toString() }.getOrNull()?.let {
                                currentFinalUrl = it
                            }
                            loaded.complete(Unit)
                        }
                    }

                    override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                        loaded.cancel()
                        dialog.dismiss()
                        return true
                    }
                }

                dialog.setContentView(rootLayout)
                dialog.show()
                dialog.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                view.loadUrl(initialUrl.toString())

                var latestTitle = ""
                var latestBody = ""
                var latestLinks = JSONArray()

                val extractScript = """
                    (function() {
                      var metaLines = [];
                      var desc = document.querySelector('meta[name="description"],meta[property="og:description"]');
                      if (desc && desc.content) metaLines.push('Summary: ' + desc.content.trim().slice(0, 400));
                      var pub = document.querySelector('meta[property="article:published_time"],meta[name="pubdate"],meta[name="date"]');
                      if (pub && pub.content) metaLines.push('Published: ' + pub.content.trim().slice(0, 80));

                      var mainRoot = document.querySelector('main,[role="main"]');
                      var allArticles = document.querySelectorAll('article');
                      var article = allArticles.length === 1 ? allArticles[0] : null;
                      var bodyText = (document.body ? document.body.innerText || '' : '').trim();
                      var root = document.body;
                      var artLen = article && article.innerText ? article.innerText.trim().length : 0;
                      var mainLen = mainRoot && mainRoot.innerText ? mainRoot.innerText.trim().length : 0;
                      if (article && artLen >= 300 && artLen * 10 >= bodyText.length * 7 && (!mainRoot || artLen * 10 >= mainLen * 8)) {
                        root = article;
                      } else if (mainRoot && mainLen >= 200 && mainLen * 10 >= bodyText.length * 5) {
                        root = mainRoot;
                      }
                      var visibleText = (root ? root.innerText || '' : bodyText).replace(/\n{3,}/g, '\n\n').trim();
                      var combined = metaLines.length ? metaLines.join('\n') + '\n\n' + visibleText : visibleText;

                      var seen = Object.create(null);
                      var links = [];
                      var host = (location.hostname || '').toLowerCase();
                      var path = (location.pathname || '').toLowerCase();
                      var isBingSearch = (host === 'bing.com' || host.endsWith('.bing.com')) && path.indexOf('/search') !== -1;
                      var isDdgSearch = host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com');
                      var searchSelector = isBingSearch
                        ? 'li.b_algo h2 a[href], li.b_algo h3 a[href], .b_algo h2 a[href], .b_algo h3 a[href], .b_algo a[href]'
                        : (isDdgSearch ? 'a.result__a[href], a.result-link[href]' : '');
                      var organic = searchSelector ? Array.prototype.slice.call(document.querySelectorAll(searchSelector)) : [];
                      var candidates = (root || document).querySelectorAll('a[href]');
                      var fallback = document.querySelectorAll('a[href]');
                      var list = organic.concat(Array.prototype.slice.call(candidates), Array.prototype.slice.call(fallback));
                      var skip = {'privacy':1,'privacy policy':1,'terms':1,'cookies':1,'sign in':1,'log in':1,'login':1};
                      var organicCount = 0;
                      for (var i = 0; i < list.length && links.length < 80; i++) {
                        var a = list[i];
                        var href = a.href || '';
                        if (!/^https:\/\//i.test(href) || seen[href]) continue;
                        if (a.closest('.b_ad,.result--ad,.result--ad-domain,.ad')) continue;
                        if (!searchSelector || i >= organic.length) {
                          if (a.closest('nav,footer,[role="navigation"],[role="banner"]')) continue;
                        }
                        var label = (a.innerText || a.getAttribute('aria-label') || a.title || '').replace(/\s+/g, ' ').trim();
                        if (!label || skip[label.toLowerCase()]) continue;
                        seen[href] = 1;
                        if (searchSelector && i < organic.length) organicCount++;
                        var card = a.closest('tr') && a.closest('tr').nextElementSibling
                          ? a.closest('tr').nextElementSibling.querySelector('.result-snippet')
                          : null;
                        if (!card) {
                          var parent = a.closest('.result,.b_algo,.web-result,article,li');
                          if (parent) card = parent.querySelector('.result__snippet,.b_caption p,.snippet,p');
                        }
                        var snippet = card ? (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
                        var item = { url: href, title: label.slice(0, 160) };
                        if (snippet && snippet !== label) item.snippet = snippet;
                        links.push(item);
                      }
                      return JSON.stringify({
                        ready: document.readyState === 'complete',
                        isSearch: isBingSearch || isDdgSearch,
                        organicCount: organicCount,
                        title: (document.title || '').slice(0, 200),
                        text: combined.slice(0, 64001),
                        links: links
                      });
                    })()
                """.trimIndent()

                val timedOut = withTimeoutOrNull(15000) {
                    while (!loaded.isCompleted) {
                        check(dialog.isShowing && foreground()) { "Rendering cancelled" }
                        delay(100)
                    }
                    loaded.await()
                    var previous = ""
                    var stable = 0
                    val loadedAt = System.currentTimeMillis()
                    while (true) {
                        check(dialog.isShowing && foreground()) { "Rendering cancelled" }
                        val snapshot = CompletableDeferred<String>()
                        view.evaluateJavascript(extractScript) { snapshot.complete(it ?: "null") }
                        val rawJson = JSONTokener(snapshot.await()).nextValue() as? String
                        if (rawJson != null) {
                            val data = JSONObject(rawJson)
                            val body = data.optString("text", "")
                            latestBody = body
                            latestTitle = data.optString("title", "")
                            latestLinks = data.optJSONArray("links") ?: JSONArray()
                            val ready = data.optBoolean("ready", false)
                            val isSearch = data.optBoolean("isSearch", false)
                            val organicCount = data.optInt("organicCount", 0)
                            val waitedMs = System.currentTimeMillis() - loadedAt
                            val hasContent = body.trim().length >= 80 && (!isSearch || organicCount > 0 || waitedMs >= 3000)
                            stable = if (ready && body == previous && hasContent) stable + 1 else 0
                            if (stable >= 2) break
                            previous = body
                        }
                        delay(250)
                    }
                    false
                } ?: true

                if (timedOut && latestBody.trim().length < 80) {
                    error("Rendered page produced no extractable text")
                }

                val filteredLinks = JSONArray()
                val seenUrls = HashSet<String>()
                for (i in 0 until latestLinks.length()) {
                    val item = latestLinks.optJSONObject(i) ?: continue
                    val target = runCatching { PublicWebClient.validateUrl(item.optString("url")).toString() }.getOrNull() ?: continue
                    if (seenUrls.add(target)) {
                        val outItem = JSONObject()
                            .put("url", target)
                            .put("title", item.optString("title").take(160))
                        val snippet = item.optString("snippet").trim()
                        if (snippet.isNotEmpty()) outItem.put("snippet", snippet.take(200))
                        filteredLinks.put(outItem)
                    }
                }

                val validatedFinal = runCatching { PublicWebClient.validateUrl(currentFinalUrl).toString() }
                    .getOrElse { initialUrl.toString() }
                JSONObject()
                    .put("url", validatedFinal)
                    .put("mimeType", "text/html")
                    .put("canStore", false)
                    .put("fetchedAt", Instant.now().toString())
                    .put("title", latestTitle.ifEmpty { initialUrl.host })
                    .put("text", latestBody.take(PublicWebClient.MAX_TEXT_CHARS))
                    .put("truncated", latestBody.length > PublicWebClient.MAX_TEXT_CHARS)
                    .put("links", filteredLinks)
                    .toString()
            } finally {
                view.stopLoading()
                dialog.dismiss()
                (rootLayout.parent as? ViewGroup)?.removeView(rootLayout)
                runCatching { view.clearCache(true) }
                runCatching { WebStorage.getInstance().deleteAllData() }
                runCatching {
                    cookieManager?.removeAllCookies(null)
                    cookieManager?.flush()
                }
                view.destroy()
            }
        }
    }
}
