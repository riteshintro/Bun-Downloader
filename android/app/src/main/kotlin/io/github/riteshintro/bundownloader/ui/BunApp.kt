package io.github.riteshintro.bundownloader.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.painterResource
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.Track
import io.github.riteshintro.bundownloader.ui.convert.ConvertScreen
import io.github.riteshintro.bundownloader.ui.convert.ConvertViewModel
import io.github.riteshintro.bundownloader.ui.home.HomeScreen
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel.Found
import io.github.riteshintro.bundownloader.ui.library.LibraryScreen
import io.github.riteshintro.bundownloader.ui.player.MiniPlayer
import io.github.riteshintro.bundownloader.ui.player.PlayerScreen
import io.github.riteshintro.bundownloader.ui.player.VideoPlayerScreen
import io.github.riteshintro.bundownloader.ui.settings.SettingsScreen
import io.github.riteshintro.bundownloader.ui.web.WebFullScreen
import io.github.riteshintro.bundownloader.ui.web.WebScreen
import io.github.riteshintro.bundownloader.web.Site
import io.github.riteshintro.bundownloader.web.WebTab

private enum class Tab(val label: String, @param:DrawableRes val icon: Int, val site: Site? = null) {
    HOME("Download", R.drawable.ic_download),
    YOUTUBE("YouTube", R.drawable.ic_square_play, Site.YOUTUBE),
    MUSIC("Music", R.drawable.ic_music, Site.MUSIC),
    LIBRARY("Library", R.drawable.ic_library),
    CONVERT("Convert", R.drawable.ic_arrow_right_left),
}

/** The app's frame: the tabs, the small player above them, and the whole player over everything. */
@Composable
fun BunApp(app: AppContainer, home: HomeViewModel, convert: ConvertViewModel) {
    var tab by rememberSaveable { mutableStateOf(Tab.HOME) }
    var settings by rememberSaveable { mutableStateOf(false) }
    var open by rememberSaveable { mutableStateOf(false) }
    val player by app.player.state.collectAsStateWithLifecycle()
    val library by app.library.flow.collectAsStateWithLifecycle()
    val found by home.found.collectAsStateWithLifecycle()
    val track = library.find { it.id == player.trackId }
    val messages = remember { SnackbarHostState() }

    // Made when first opened, and kept: going to another tab and back leaves the page as it was.
    val activity = checkNotNull(LocalActivity.current)
    val sites = remember { mutableMapOf<Site, WebTab>() }
    DisposableEffect(Unit) { onDispose { sites.values.forEach(WebTab::destroy) } }
    val web = tab.site?.let { site -> sites.getOrPut(site) { WebTab(activity, site, app.settings.value.blockAds) } }

    // A link from another app or a YouTube tab shows on the first tab, whatever was open.
    LaunchedEffect(found is Found.Looking) {
        if (found is Found.Looking) {
            tab = Tab.HOME
            settings = false
            open = false
        }
    }
    LaunchedEffect(Unit) { home.messages.collect { messages.showSnackbar(it) } }

    fun play(tracks: List<Track>, start: Track) {
        app.player.play(tracks, start)
        if (!start.audio) open = true
    }
    fun play(d: Download) {
        val start = library.findLast(d::made) ?: return
        play(library.filter { it.audio == start.audio }, start)
    }

    // Comes before the screens below: theirs (a page back, closing the player) go first.
    BackHandler(tab != Tab.HOME) { tab = Tab.HOME }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        snackbarHost = { SnackbarHost(messages) },
        bottomBar = {
            Column {
                if (track != null) MiniPlayer(track, player, onOpen = { open = true }, onStop = app.player::stop)
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                    Tab.entries.forEach {
                        NavigationBarItem(
                            tab == it, { tab = it; settings = false }, { Icon(painterResource(it.icon), null) },
                            label = { Text(it.label, maxLines = 1) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        when {
            settings -> SettingsScreen(app, padding, onClose = { settings = false })
            web != null -> WebScreen(app, home, web, padding, onLibrary = { tab = Tab.LIBRARY })
            tab == Tab.LIBRARY -> LibraryScreen(app, player.trackId, padding, ::play, onConvert = {
                convert.pick(listOf(it.uri.toUri()))
                tab = Tab.CONVERT
            })
            tab == Tab.CONVERT -> ConvertScreen(app, convert, padding, onPlay = ::play)
            else -> HomeScreen(app, home, padding, onPlay = ::play, onSettings = { settings = true })
        }
    }
    AnimatedVisibility(open && track != null, enter = slideInVertically { it }, exit = slideOutVertically { it }) {
        if (track != null) {
            val close = { open = false }
            if (track.audio) PlayerScreen(track, player, library, app.player, close)
            else VideoPlayerScreen(track, player, library, app.player, close)
        }
    }
    if (web != null) WebFullScreen(web)
}
