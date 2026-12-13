package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.common.LifecycleState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.lang.ref.WeakReference
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Silent attached Chromium renderer with a 2-instance pooled WebView container
 * mounted invisibly behind React Native's root view (zero visible modals, zero JS dialogs,
 * zero SERP snippet extraction, and immediate abort on CAPTCHAs).
 */
internal object SilentWebRenderer {
    private const val MAX_POOL_SIZE = 2
    private const val BROWSER_USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    private val SKIP_MEDIA_EXTENSIONS = listOf(
        ".mp4", ".m3u8", ".webm", ".mov", ".avi", ".mp3", ".wav", ".flac", ".aac", ".ogg"
    )
    private val BLOCKED_TITLE_RE = Regex(
        "^(just a moment|access denied|verify you are human|attention required|anomaly|captcha|bot verification|security check|one more step)",
        RegexOption.IGNORE_CASE
    )
    private val HARD_BLOCK_TITLE_RE = Regex(
        "^(access denied|verify you are human|attention required|anomaly|captcha|bot verification|security check|one more step)",
        RegexOption.IGNORE_CASE
    )

    private class PooledWebView(
        val webView: WebView,
        val contextWrapper: MutableContextWrapper
    )

    private class SilentHostLayout(context: Context) : FrameLayout(context) {
        init {
            alpha = 0.01f
            isClickable = false
            isFocusable = false
            isFocusableInTouchMode = false
            descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }

        override fun dispatchTouchEvent(ev: MotionEvent?): Boolean = false
        override fun onInterceptTouchEvent(ev: MotionEvent?): Boolean = false
    }

    private val poolSemaphore = Semaphore(MAX_POOL_SIZE)
    private val pool = ArrayDeque<PooledWebView>()
    private var activeRenders = 0
    private val mainHandler = Handler(Looper.getMainLooper())
    private val idleReleaseRunnable = Runnable { releaseAll() }
    private const val POOL_IDLE_RELEASE_MS = 30_000L

    private fun blockedResponse(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun clearBrowsingDataIfIdle() {
        if (activeRenders > 0) return
        runCatching { WebStorage.getInstance().deleteAllData() }
        runCatching {
            val cm = CookieManager.getInstance()
            cm.removeAllCookies(null)
            cm.flush()
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun configureWebView(view: WebView) {
        view.setBackgroundColor(Color.TRANSPARENT)
        view.isFocusable = false
        view.isFocusableInTouchMode = false
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        view.setOnTouchListener { _, _ -> true }
        view.setDownloadListener { _, _, _, _, _ -> }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            blockNetworkLoads = false
            blockNetworkImage = true
            loadsImagesAutomatically = false
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            userAgentString = BROWSER_USER_AGENT
        }
    }

    private fun acquireWebView(appContext: Context, activity: Activity): PooledWebView {
        mainHandler.removeCallbacks(idleReleaseRunnable)
        val pooled = if (pool.isNotEmpty()) {
            pool.removeFirst().also { it.contextWrapper.baseContext = activity }
        } else {
            val wrapper = MutableContextWrapper(activity)
            val webView = WebView(wrapper)
            PooledWebView(webView, wrapper)
        }
        runCatching {
            pooled.webView.onResume()
            pooled.webView.resumeTimers()
        }
        configureWebView(pooled.webView)
        runCatching {
            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(pooled.webView, false)
        }
        return pooled
    }

    private fun releaseWebView(
        pooled: PooledWebView,
        host: SilentHostLayout?,
        appContext: Context,
        renderProcessGone: Boolean
    ) {
        val view = pooled.webView
        runCatching { view.stopLoading() }
        runCatching { view.webChromeClient = null }
        runCatching { view.webViewClient = WebViewClient() }
        if (!renderProcessGone) {
            runCatching { view.loadUrl("about:blank") }
            runCatching { view.clearHistory() }
            runCatching { view.clearFormData() }
            runCatching { view.clearCache(true) }
        }
        (view.parent as? ViewGroup)?.removeView(view)
        (host?.parent as? ViewGroup)?.removeView(host)
        pooled.contextWrapper.baseContext = appContext.applicationContext
        if (renderProcessGone || pool.size >= MAX_POOL_SIZE) {
            runCatching { view.destroy() }
        } else {
            runCatching {
                view.onPause()
                view.pauseTimers()
            }
            pool.addLast(pooled)
        }
        activeRenders = (activeRenders - 1).coerceAtLeast(0)
        clearBrowsingDataIfIdle()
        if (activeRenders == 0 && pool.isNotEmpty()) {
            mainHandler.removeCallbacks(idleReleaseRunnable)
            mainHandler.postDelayed(idleReleaseRunnable, POOL_IDLE_RELEASE_MS)
        }
    }

    fun pauseAllIfIdle() {
        val pausePool = {
            if (activeRenders == 0) {
                for (item in pool) {
                    runCatching {
                        item.webView.onPause()
                        item.webView.pauseTimers()
                    }
                }
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            pausePool()
        } else {
            mainHandler.post(pausePool)
        }
    }

    fun releaseAll() {
        mainHandler.removeCallbacks(idleReleaseRunnable)
        val destroyPool = {
            while (pool.isNotEmpty()) {
                val item = pool.removeFirst()
                runCatching { item.webView.stopLoading() }
                runCatching { item.webView.onPause() }
                runCatching { (item.webView.parent as? ViewGroup)?.removeView(item.webView) }
                runCatching { item.webView.destroy() }
            }
            clearBrowsingDataIfIdle()
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            destroyPool()
        } else {
            mainHandler.post(destroyPool)
        }
    }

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

        val activityRef = WeakReference(activity)
        return poolSemaphore.withPermit {
            withContext(Dispatchers.Main.immediate) {
                fun foreground(): Boolean {
                    val act = activityRef.get() ?: return false
                    return context.lifecycleState == LifecycleState.RESUMED && !act.isFinishing && !act.isDestroyed
                }
                val currentActivity = activityRef.get()
                check(currentActivity != null && foreground()) { "ERR_FOREGROUND" }

                val appContext = context.applicationContext
                var host: SilentHostLayout? = null
                var renderProcessGone = false
                activeRenders += 1
                val pooled = acquireWebView(appContext, currentActivity)
                val view = pooled.webView

                try {
                    val contentView = currentActivity.findViewById<ViewGroup>(android.R.id.content)
                        ?: error("ERR_FOREGROUND")
                    host = SilentHostLayout(currentActivity).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    }
                    view.layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    host.addView(view)
                    contentView.addView(host, 0)

                    view.webChromeClient = object : WebChromeClient() {
                        override fun onPermissionRequest(request: PermissionRequest?) {
                            request?.deny()
                        }

                        override fun onGeolocationPermissionsShowPrompt(
                            origin: String?,
                            callback: GeolocationPermissions.Callback?
                        ) {
                            callback?.invoke(origin, false, false)
                        }

                        override fun onJsAlert(
                            v: WebView?,
                            u: String?,
                            message: String?,
                            result: JsResult?
                        ): Boolean {
                            result?.cancel()
                            return true
                        }

                        override fun onJsConfirm(
                            v: WebView?,
                            u: String?,
                            message: String?,
                            result: JsResult?
                        ): Boolean {
                            result?.cancel()
                            return true
                        }

                        override fun onJsPrompt(
                            v: WebView?,
                            u: String?,
                            message: String?,
                            defaultValue: String?,
                            result: JsPromptResult?
                        ): Boolean {
                            result?.cancel()
                            return true
                        }

                        override fun onJsBeforeUnload(
                            v: WebView?,
                            u: String?,
                            message: String?,
                            result: JsResult?
                        ): Boolean {
                            result?.cancel()
                            return true
                        }

                        override fun onCreateWindow(
                            v: WebView?,
                            isDialog: Boolean,
                            isUserGesture: Boolean,
                            resultMsg: android.os.Message?
                        ): Boolean = false

                        override fun onShowFileChooser(
                            webView: WebView?,
                            filePathCallback: ValueCallback<Array<Uri>>?,
                            fileChooserParams: FileChooserParams?
                        ): Boolean = false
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
                            renderProcessGone = true
                            loaded.cancel()
                            return true
                        }
                    }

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
                          var blocks = [];
                          var charCount = 0;
                          function pushBlock(val) {
                            var c = (val || '').replace(/\s+/g, ' ').trim();
                            if (!c || (blocks.length && blocks[blocks.length - 1] === c)) return;
                            blocks.push(c);
                            charCount += c.length + 2;
                          }
                          function walkDom(node) {
                            if (!node || charCount > 64000 || node.nodeType !== 1) return;
                            var tag = (node.tagName || '').toLowerCase();
                            if (/^(script|style|noscript|svg|canvas|template|nav|footer|menu)$/.test(tag)) return;
                            if (node.getAttribute && (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden'))) return;
                            if (/^h[1-6]$/.test(tag)) {
                              var lvl = Math.min(4, Math.max(1, parseInt(tag.charAt(1), 10) || 1));
                              pushBlock('####'.slice(0, lvl) + ' ' + (node.innerText || node.textContent || ''));
                              return;
                            }
                            if (tag === 'tr') {
                              var cells = Array.prototype.slice.call(node.children || []).filter(function(c) {
                                var t = (c.tagName || '').toLowerCase();
                                return t === 'th' || t === 'td';
                              });
                              var texts = cells.map(function(c) { return (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
                              if (texts.length) pushBlock(texts.join(' | '));
                              return;
                            }
                            if (tag === 'pre') {
                              var preTxt = (node.innerText || node.textContent || '').replace(/\r\n/g, '\n').trim();
                              if (preTxt && (!blocks.length || blocks[blocks.length - 1] !== preTxt)) {
                                blocks.push(preTxt);
                                charCount += preTxt.length + 2;
                              }
                              return;
                            }
                            if (/^(p|li|blockquote|dt|dd|figcaption|caption|summary)$/.test(tag)) {
                              pushBlock(node.innerText || node.textContent || '');
                              return;
                            }
                            var kids = node.children || [];
                            var hasBlockChild = false;
                            for (var k = 0; k < kids.length; k++) {
                              var kt = (kids[k].tagName || '').toLowerCase();
                              if (/^(h[1-6]|p|li|tr|table|div|section|ul|ol|article|blockquote|pre|dt|dd|main|dl|tbody|thead)$/.test(kt) ||
                                  (kids[k].querySelector && kids[k].querySelector('h1,h2,h3,h4,h5,h6,p,li,tr,table,div,section,ul,ol,article,blockquote,pre,dt,dd'))) {
                                hasBlockChild = true;
                                break;
                              }
                            }
                            if (!hasBlockChild) {
                              pushBlock(node.innerText || node.textContent || '');
                              return;
                            }
                            for (var j = 0; j < kids.length; j++) {
                              if (charCount > 64000) break;
                              walkDom(kids[j]);
                            }
                          }
                          walkDom(root || document.body);
                          var structuredText = blocks.join('\n\n').trim();
                          var visibleText = structuredText.length >= 80
                            ? structuredText
                            : ((root ? root.innerText || '' : bodyText).replace(/\n{3,}/g, '\n\n').trim());
                          var combined = metaLines.length ? metaLines.join('\n') + '\n\n' + visibleText : visibleText;

                          var seen = Object.create(null);
                          var links = [];
                          var host = (location.hostname || '').toLowerCase();
                          var path = (location.pathname || '').toLowerCase();
                          var isBingSearch = (host === 'bing.com' || host.endsWith('.bing.com')) && path.indexOf('/search') !== -1;
                          var isDdgSearch = host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com');
                          var isMojeekSearch = (host === 'mojeek.com' || host.endsWith('.mojeek.com')) && path.indexOf('/search') !== -1;
                          var isBraveSearch = (host === 'search.brave.com' || host.endsWith('.search.brave.com')) && path.indexOf('/search') !== -1;
                          var searchSelector = isBingSearch
                            ? 'li.b_algo h2 a[href], li.b_algo h3 a[href], .b_algo h2 a[href], .b_algo h3 a[href], .b_algo a[href]'
                            : (isDdgSearch ? 'a.result__a[href], a.result-link[href]'
                              : (isMojeekSearch ? 'a.ob[href], a.title[href], ul.results-standard li a[href]'
                                : (isBraveSearch ? 'a.result-header[href], #results .snippet > a[href], #results a[href]' : '')));
                          var organic = searchSelector ? Array.prototype.slice.call(document.querySelectorAll(searchSelector)) : [];
                          var candidates = (root || document).querySelectorAll('a[href]');
                          var fallback = document.querySelectorAll('a[href]');
                          var list = organic.concat(Array.prototype.slice.call(candidates), Array.prototype.slice.call(fallback));
                          var skip = {'privacy':1,'privacy policy':1,'terms':1,'cookies':1,'sign in':1,'log in':1,'login':1};
                          var organicCount = 0;
                          for (var i = 0; i < list.length && links.length < 100; i++) {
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
                            links.push({ url: href, title: label.slice(0, 160) });
                          }
                          var challengeDom = !!document.querySelector('iframe[src*="captcha"],iframe[src*="turnstile"],#cf-challenge-running,.cf-browser-verification,.g-recaptcha,.h-captcha');
                          var challengeBody = bodyText.length < 1200 && /(unfortunately, bots|anomaly-modal|complete the following challenge|one last step|unusual traffic|verify you are human)/i.test(bodyText);
                          return JSON.stringify({
                            ready: document.readyState === 'complete',
                            isSearch: isBingSearch || isDdgSearch || isMojeekSearch || isBraveSearch,
                            organicCount: organicCount,
                            hasCaptcha: challengeDom || challengeBody,
                            title: (document.title || '').slice(0, 200),
                            text: combined.slice(0, 64001),
                            links: links
                          });
                        })()
                    """.trimIndent()

                    val timedOut = withTimeoutOrNull(14000) {
                        while (!loaded.isCompleted) {
                            check(foreground() && !renderProcessGone) { "Rendering cancelled" }
                            delay(100)
                        }
                        loaded.await()
                        var previous = ""
                        var stable = 0
                        val loadedAt = System.currentTimeMillis()
                        while (true) {
                            check(foreground() && !renderProcessGone) { "Rendering cancelled" }
                            val snapshot = CompletableDeferred<String>()
                            view.evaluateJavascript(extractScript) { snapshot.complete(it ?: "null") }
                            val rawJson = JSONTokener(snapshot.await()).nextValue() as? String
                            if (rawJson != null) {
                                val data = JSONObject(rawJson)
                                val body = data.optString("text", "")
                                val title = data.optString("title", "")
                                latestBody = body
                                latestTitle = title
                                latestLinks = data.optJSONArray("links") ?: JSONArray()
                                val ready = data.optBoolean("ready", false)
                                val isSearch = data.optBoolean("isSearch", false)
                                val organicCount = data.optInt("organicCount", 0)
                                val hasCaptcha = data.optBoolean("hasCaptcha", false)
                                val waitedMs = System.currentTimeMillis() - loadedAt

                                val titleTrimmed = title.trim()
                                if (HARD_BLOCK_TITLE_RE.containsMatchIn(titleTrimmed) ||
                                    (ready && (BLOCKED_TITLE_RE.containsMatchIn(titleTrimmed) || hasCaptcha) && body.trim().length < 1200)
                                ) {
                                    error("ERR_CAPTCHA_BLOCKED")
                                }

                                val hasContent = body.trim().length >= 80 && (!isSearch || organicCount > 0 || waitedMs >= 2500)
                                stable = if (ready && body == previous && hasContent) stable + 1 else 0
                                if (stable >= 2) break
                                previous = body
                            }
                            delay(250)
                        }
                        false
                    } ?: true

                    if (BLOCKED_TITLE_RE.containsMatchIn(latestTitle.trim())) {
                        error("ERR_CAPTCHA_BLOCKED")
                    }
                    if (timedOut && latestBody.trim().length < 80) {
                        error("Rendered page produced no extractable text")
                    }

                    val filteredLinks = JSONArray()
                    val seenUrls = HashSet<String>()
                    for (i in 0 until latestLinks.length()) {
                        val item = latestLinks.optJSONObject(i) ?: continue
                        val target = runCatching { PublicWebClient.validateUrl(item.optString("url")).toString() }.getOrNull() ?: continue
                        if (seenUrls.add(target)) {
                            filteredLinks.put(
                                JSONObject()
                                    .put("url", target)
                                    .put("title", item.optString("title").take(160))
                            )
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
                    withContext(NonCancellable + Dispatchers.Main.immediate) {
                        releaseWebView(pooled, host, appContext, renderProcessGone)
                    }
                }
            }
        }
    }
}
