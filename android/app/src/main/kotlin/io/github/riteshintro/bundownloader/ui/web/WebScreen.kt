package io.github.riteshintro.bundownloader.ui.web

import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.EmptyNote
import io.github.riteshintro.bundownloader.ui.components.FullScreen
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.components.Title
import io.github.riteshintro.bundownloader.ui.components.rememberStarter
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel
import io.github.riteshintro.bundownloader.ui.home.QualityPicker
import io.github.riteshintro.bundownloader.web.Site
import io.github.riteshintro.bundownloader.web.WebAddress
import io.github.riteshintro.bundownloader.web.WebCookies
import io.github.riteshintro.bundownloader.web.WebTab
import kotlinx.coroutines.launch

/** YouTube or YouTube Music, with a bar above it and a download button on it. */
@Composable
fun WebScreen(app: AppContainer, home: HomeViewModel, tab: WebTab, padding: PaddingValues, onLibrary: () -> Unit) {
    val settings by app.settings.flow.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var choosing by remember(tab) { mutableStateOf<String?>(null) }

    LaunchedEffect(tab, settings.blockAds) { tab.block(settings.blockAds) }
    BackHandler(tab.canGoBack, tab::back)
    LifecycleStartEffect(tab.view) {
        tab.view.onResume()
        onStopOrDispose { tab.view.onPause() } // another tab or app: what plays there stops
    }

    Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
        Bar(app, tab)
        if (tab.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val problem = tab.error
            if (problem != null) {
                Column(Modifier.fillMaxSize().padding(24.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                    EmptyNote("No connection", problem)
                    BunButton("Try again", tab::reload, icon = R.drawable.ic_rotate_ccw)
                    BunButton("Open my library", onLibrary, icon = R.drawable.ic_library, quiet = true)
                }
            } else {
                key(tab.view) {
                    AndroidView(
                        // The same view each time, so the page is as you left it. It may still hang in its last place.
                        factory = { tab.view.apply { (parent as? ViewGroup)?.removeView(this) } },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                val list = WebAddress.isList(tab.url)
                if (tab.site == Site.MUSIC || list || WebAddress.video(tab.url) != null) {
                    BunButton(
                        if (list) "Download all" else "Download",
                        onClick = {
                            scope.launch {
                                val address = tab.toDownload()
                                when {
                                    address == null -> home.say("Play a song or open an album first")
                                    WebAddress.isList(address) -> home.share(address) // the Download tab shows what is in it
                                    else -> choosing = address
                                }
                            }
                        },
                        Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 72.dp), // above the site's own bar
                        R.drawable.ic_download,
                    )
                }
            }
        }
    }
    choosing?.let { address ->
        QualitySheet(
            settings.quality,
            onDownload = { home.downloadNow(address, it); choosing = null },
            onMore = { home.share(address); choosing = null },
            onClose = { choosing = null },
        )
    }
}

@Composable
private fun Bar(app: AppContainer, tab: WebTab) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (tab.canGoBack) IconAction(R.drawable.ic_arrow_left, "Back", tab::back)
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp), Arrangement.spacedBy(6.dp)) {
            tab.site.pages.forEach { page -> SuggestionChip({ tab.open(page.url) }, { Text(page.label) }) }
        }
        IconAction(R.drawable.ic_rotate_ccw, "Load again", tab::reload)
        Box {
            IconAction(R.drawable.ic_ellipsis_vertical, "More", { menu = true })
            DropdownMenu(menu, { menu = false }) {
                val blocks = app.settings.value.blockAds
                DropdownMenuItem(
                    { Text(if (blocks) "Ad blocker is on" else "Ad blocker is off") },
                    onClick = { app.settings.update { it.copy(blockAds = !blocks) }; menu = false },
                    trailingIcon = { if (blocks) Icon(painterResource(R.drawable.ic_check), null) },
                )
                if (WebCookies.isSignedIn()) {
                    DropdownMenuItem({ Text("Sign out") }, onClick = { WebCookies.clear(); tab.open(tab.site.home); menu = false })
                } else {
                    DropdownMenuItem({ Text("Sign in with Google") }, onClick = { tab.open(tab.site.signIn); menu = false })
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QualitySheet(usual: Quality, onDownload: (Quality) -> Unit, onMore: () -> Unit, onClose: () -> Unit) = ModalBottomSheet(onClose) {
    var quality by remember { mutableStateOf(usual) }
    val started = rememberStarter()
    Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 20.dp).navigationBarsPadding()) {
        Title("Download", quality.note)
        QualityPicker(Quality.entries, quality) { quality = it }
        BunButton("Download", { started { onDownload(quality) } }, Modifier.fillMaxWidth(), R.drawable.ic_download)
        BunButton("Show sizes first", onMore, Modifier.fillMaxWidth().padding(top = 10.dp), quiet = true)
    }
}

/** A video the site shows full screen, over everything. */
@Composable
fun WebFullScreen(tab: WebTab) {
    val video = tab.fullScreen ?: return
    BackHandler(onBack = tab::endFullScreen)
    FullScreen(turn = tab.wide)
    key(video) {
        AndroidView({ video.apply { (parent as? ViewGroup)?.removeView(this) } }, Modifier.fillMaxSize().background(Color.Black))
    }
}
