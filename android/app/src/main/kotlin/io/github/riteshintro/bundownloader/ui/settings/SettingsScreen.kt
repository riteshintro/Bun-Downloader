package io.github.riteshintro.bundownloader.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.BuildConfig
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.download.MediaSaver
import io.github.riteshintro.bundownloader.engine.YtDlpOutput
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.Choice
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.components.Title
import io.github.riteshintro.bundownloader.ui.components.Toggle
import io.github.riteshintro.bundownloader.ui.home.QualityPicker
import io.github.riteshintro.bundownloader.web.WebCookies
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun SettingsScreen(app: AppContainer, padding: PaddingValues, onClose: () -> Unit) {
    val settings by app.settings.flow.collectAsStateWithLifecycle()
    BackHandler(onBack = onClose)
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(padding).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconAction(R.drawable.ic_arrow_left, "Back", onClose)
            Text("Settings", style = MaterialTheme.typography.headlineSmall)
        }
        UpdateCard(app)
        BunCard {
            Title("Usual quality", "Picked first for every new video.")
            QualityPicker(Quality.entries, settings.quality) { q -> app.settings.update { it.copy(quality = q) } }
            Toggle("Subtitles", "In ${Locale.getDefault().displayLanguage}, inside the video, when it has them.", settings.subtitles) { on ->
                app.settings.update { it.copy(subtitles = on) }
            }
            Toggle("Cut out paid spots", "Removes what SponsorBlock's volunteers marked on YouTube: sponsors, self-promotion and the like.", settings.sponsorBlock) { on ->
                app.settings.update { it.copy(sponsorBlock = on) }
            }
        }
        BunCard {
            Title("Downloads at once", "More at once isn't always faster.")
            Choice(listOf(1, 2, 3, 4), settings.parallel, Int::toString, { n ->
                app.settings.update { it.copy(parallel = n) }
                app.downloads.startWaiting()
            })
            Title("Connections for each download", "Use 1 if a website stops your downloads.")
            Choice(listOf(1, 2, 4, 8), settings.connections, Int::toString, { n -> app.settings.update { it.copy(connections = n) } })
        }
        YouTubeCard(app)
        BunCard {
            Title(
                "Where files go",
                "Videos: Movies/${MediaSaver.FOLDER}\nSongs: Music/${MediaSaver.FOLDER}\nTorrents: Download/${MediaSaver.FOLDER}\n" +
                    "Your gallery and music apps see them too.",
            )
        }
        EngineCard(app)
        BunCard {
            Title(
                "About",
                "Bun Downloader ${BuildConfig.VERSION_NAME} for Android. Free, no ads, no account, no tracking of its own.\n\n" +
                    "It works with yt-dlp, FFmpeg, Python, QuickJS and libtorrent, which keep their own licenses. Not affiliated with " +
                    "YouTube or any website it supports. Download only what you have the right to save.",
            )
        }
    }
}

@Composable
private fun YouTubeCard(app: AppContainer) = BunCard {
    val settings by app.settings.flow.collectAsStateWithLifecycle()
    var signedIn by remember { mutableStateOf(WebCookies.isSignedIn()) }
    Toggle("Ad blocker", "On the YouTube and Music tabs.", settings.blockAds) { on -> app.settings.update { it.copy(blockAds = on) } }
    Toggle(
        "Use my YouTube sign-in for downloads",
        "For videos that need one, such as age-restricted ones. YouTube may limit or block an account that downloads a lot, so leave it off " +
            "unless you need it." + if (signedIn) "" else " You aren't signed in on the YouTube tab.",
        settings.useSignIn,
    ) { on -> app.settings.update { it.copy(useSignIn = on) } }
    if (signedIn) {
        BunButton(
            "Sign out of YouTube",
            onClick = {
                WebCookies.clear()
                signedIn = false
            },
            Modifier.padding(top = 8.dp), quiet = true,
        )
    }
}

@Composable
private fun EngineCard(app: AppContainer) = BunCard {
    val scope = rememberCoroutineScope()
    var version by remember { mutableStateOf(app.engine.version) }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    Title("Video engine", "yt-dlp ${version ?: "is being set up"}. It updates itself; look by hand when a website stops working.")
    message?.let { Text(it, Modifier.padding(bottom = 10.dp), style = MaterialTheme.typography.bodyMedium) }
    BunButton(
        if (busy) "Looking…" else "Check for update",
        onClick = {
            if (!busy) scope.launch {
                busy = true
                message = try {
                    app.updateEngine()?.let { "Updated to $it." } ?: "You have the newest version."
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    "Couldn't update: ${YtDlpOutput.friendly(e.message ?: e.toString())}"
                }
                version = app.engine.version
                busy = false
            }
        },
        icon = R.drawable.ic_rotate_ccw,
        quiet = true,
    )
}
