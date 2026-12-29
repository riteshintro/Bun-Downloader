package io.github.riteshintro.bundownloader.web

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * YouTube or YouTube Music: the real site. The page gets nothing of the app, not even a way to call it; the app only
 * reads the address, and asks the player which video it plays.
 */
class WebTab(private val activity: Activity, val site: Site, private var blockAds: Boolean) {
    var url by mutableStateOf(site.home)
        private set
    var canGoBack by mutableStateOf(false)
        private set
    var loading by mutableStateOf(true)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    /** A video the page shows full screen: Android hands over a view of its own for it. */
    var fullScreen by mutableStateOf<View?>(null)
        private set
    /** Whether that video lies across, unlike a Short. */
    var wide by mutableStateOf(true)
        private set
    private var leaveFullScreen: WebChromeClient.CustomViewCallback? = null
    private var adBlocker: ScriptHandler? = null
    private val script by lazy { activity.assets.open("ad-blocker.js").bufferedReader().use { it.readText() } }

    var view by mutableStateOf(create())
        private set

    fun open(address: String) {
        if (WebAddress.open(address) != WebAddress.Open.HERE) return
        error = null
        view.loadUrl(address)
    }

    fun back() = view.goBack()

    fun reload() {
        error = null
        view.reload()
    }

    fun block(on: Boolean) {
        if (on == blockAds) return
        blockAds = on
        placeAdBlocker(view)
        reload() // it has to be there before the page's own scripts
    }

    /** The address of the video or list on this page; in Music also of what plays while you look around. */
    suspend fun toDownload(): String? {
        WebAddress.video(url)?.let { return WebAddress.watch(it) }
        if (site == Site.MUSIC) ask(PLAYING)?.takeIf(WebAddress::isVideoId)?.let { return WebAddress.watch(it) }
        return url.takeIf(WebAddress::isList)
    }

    fun endFullScreen() {
        leaveFullScreen?.onCustomViewHidden()
        leaveFullScreen = null
        fullScreen = null
    }

    fun destroy() {
        endFullScreen()
        view.destroy()
    }

    private suspend fun ask(question: String): String? = suspendCancellableCoroutine { waiting ->
        view.evaluateJavascript(question) { waiting.resume(it?.trim('"')) }
    }

    private fun placeAdBlocker(view: WebView) {
        adBlocker?.remove()
        adBlocker = null
        if (blockAds && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            adBlocker = WebViewCompat.addDocumentStartJavaScript(view, script, setOf("https://*.youtube.com"))
        }
    }

    @SuppressLint("SetJavaScriptEnabled") // YouTube is nothing without it, and only YouTube and Google open here
    private fun create() = WebView(activity).apply {
        setBackgroundColor(Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        // Google's sign-in and YouTube's account menu are two websites that need each other's cookies.
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
        webViewClient = Client()
        webChromeClient = Chrome()
        placeAdBlocker(this)
        loadUrl(site.home)
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            return when (WebAddress.open(request.url.toString())) {
                WebAddress.Open.HERE -> false
                WebAddress.Open.NOWHERE -> true
                WebAddress.Open.BROWSER -> {
                    // Only after a tap: a page can't throw you out of the app by itself.
                    if (request.hasGesture() || request.isRedirect) openOutside(request.url)
                    true
                }
            }
        }

        // Also called when YouTube changes its page without loading a new one.
        override fun doUpdateVisitedHistory(view: WebView, address: String, isReload: Boolean) {
            url = address
            canGoBack = view.canGoBack()
        }

        override fun onPageStarted(view: WebView, address: String, favicon: Bitmap?) {
            loading = true
        }

        override fun onPageFinished(view: WebView, address: String) {
            loading = false
            CookieManager.getInstance().flush() // a sign-in stays, even when the app is ended right after
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, problem: WebResourceError) {
            if (!request.isForMainFrame) return
            loading = false
            error = "Couldn't open ${site.label}. Check your internet connection."
        }

        // Android took the page's memory. Without this the whole app would end.
        override fun onRenderProcessGone(gone: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (gone !== view) return true
            endFullScreen()
            view = create()
            gone.destroy()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowCustomView(video: View, callback: CustomViewCallback) {
            endFullScreen()
            leaveFullScreen = callback
            wide = true
            view.evaluateJavascript(UPRIGHT) { if (it == "true") wide = false }
            fullScreen = video
        }

        override fun onHideCustomView() {
            leaveFullScreen = null
            fullScreen = null
        }
    }

    private fun openOutside(address: Uri) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, address).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            // a phone without a browser
        }
    }

    private companion object {
        const val PLAYING = "document.querySelector('#movie_player')?.getVideoData?.()?.video_id ?? ''"
        const val UPRIGHT = "[...document.querySelectorAll('video')].some((v) => !v.paused && v.videoHeight > v.videoWidth)"
    }
}
