package io.github.riteshintro.bundownloader.web

import io.github.riteshintro.bundownloader.web.WebAddress.Open
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebAddressTest {
    @Test fun `YouTube and Google's sign-in open in the tab`() {
        for (site in Site.entries) {
            assertEquals(Open.HERE, WebAddress.open(site.signIn))
            site.pages.forEach { assertEquals(it.url, Open.HERE, WebAddress.open(it.url)) }
        }
        for (url in listOf("https://youtube.com/", "https://accounts.google.co.in/x", "https://accounts.google.de/", "https://consent.youtube.com/m")) {
            assertEquals(url, Open.HERE, WebAddress.open(url))
        }
    }

    @Test fun `other websites open in the browser`() {
        for (url in listOf(
            "https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com", "http://www.youtube.com/", "https://example.com/",
            "https://notyoutube.com/", "https://youtube.com.evil.com/", "https://accounts.google.evil.com/", "https://accounts.google.com.evil.io/",
            "https://youtube.com@evil.com/", "https://evil.com\\@youtube.com/", "https://www.google.com/",
        )) assertEquals(url, Open.BROWSER, WebAddress.open(url))
    }

    @Test fun `what is no website opens nowhere`() {
        for (url in listOf("javascript:alert(1)", "file:///data/x", "intent://x#Intent;end", "vnd.youtube:abc", "content://a/b", "about:blank", "")) {
            assertEquals(url, Open.NOWHERE, WebAddress.open(url))
        }
    }

    @Test fun `knows a video and a list`() {
        assertEquals("jNQXAC9IVRw", WebAddress.video("https://m.youtube.com/watch?v=jNQXAC9IVRw&list=RD1"))
        assertEquals("jNQXAC9IVRw", WebAddress.video("https://m.youtube.com/shorts/jNQXAC9IVRw"))
        assertNull(WebAddress.video("https://m.youtube.com/watch?v=--exec=evil1"))
        assertNull(WebAddress.video("https://m.youtube.com/"))
        assertNull(WebAddress.video("https://example.com/watch?v=jNQXAC9IVRw"))
        assertTrue(WebAddress.isList("https://music.youtube.com/playlist?list=OLAK5uy_x"))
        assertTrue(WebAddress.isList("https://m.youtube.com/@someone/videos"))
        assertFalse(WebAddress.isList("https://m.youtube.com/watch?v=jNQXAC9IVRw&list=RD1"))
        assertFalse(WebAddress.isList("https://m.youtube.com/feed/history"))
    }

    @Test fun `cookies become yt-dlp's file`() {
        val text = WebCookies.netscape("SID=a=b; PREF=x; empty=; bad\tname=1")
        assertEquals("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\ta=b\n", text.lines().take(2).joinToString("\n", postfix = "\n"))
        assertFalse("bad" in text)
        assertTrue(WebCookies.isSignedIn("PREF=x; SID=abc"))
        assertFalse(WebCookies.isSignedIn("PREF=x; VISITOR=1"))
        assertFalse(WebCookies.isSignedIn(""))
    }
}
