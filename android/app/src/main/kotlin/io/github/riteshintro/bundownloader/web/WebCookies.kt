package io.github.riteshintro.bundownloader.web

import android.webkit.CookieManager

/** The YouTube tabs' sign-in. Android keeps it in this app's private storage, and it goes to no one but YouTube. */
object WebCookies {
    /** For yt-dlp, in the text format it reads. Null when nobody is signed in. */
    fun forYtDlp(): String? {
        val cookies = CookieManager.getInstance().getCookie("https://www.youtube.com") ?: return null
        return if (isSignedIn(cookies)) netscape(cookies) else null
    }

    fun isSignedIn(): Boolean = isSignedIn(CookieManager.getInstance().getCookie("https://www.youtube.com").orEmpty())

    /** Signs out here, in both tabs. The Google account itself stays as it is. */
    fun clear() = CookieManager.getInstance().run {
        removeAllCookies(null)
        flush()
    }

    fun isSignedIn(cookies: String) = pairs(cookies).any { (name, _) -> name == "SID" || name == "__Secure-3PSID" }

    /** "a=1; b=2" as lines of: domain, with subdomains, path, only encrypted, expiry (0: with the session), name, value. */
    fun netscape(cookies: String): String = pairs(cookies).joinToString("", "# Netscape HTTP Cookie File\n") { (name, value) ->
        listOf(".youtube.com", "TRUE", "/", "TRUE", "0", name, value).joinToString("\t", postfix = "\n")
    }

    private fun pairs(cookies: String) = cookies.split(';')
        .map { it.trim().substringBefore('=') to it.trim().substringAfter('=', "") }
        .filter { (name, value) -> name.isNotEmpty() && (name + value).none { it == '\t' || it == '\n' || it == '\r' } }
}
