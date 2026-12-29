package io.github.riteshintro.bundownloader.ui.home

import android.content.ClipboardManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.DownloadStatus
import io.github.riteshintro.bundownloader.data.model.Quality
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.EmptyNote
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.components.rememberStarter
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel.Found
import io.github.riteshintro.bundownloader.ui.settings.UpdateCard

@Composable
fun HomeScreen(app: AppContainer, model: HomeViewModel, padding: PaddingValues, onPlay: (Download) -> Unit, onSettings: () -> Unit) {
    val all by app.downloadList.flow.collectAsStateWithLifecycle()
    val library by app.library.flow.collectAsStateWithLifecycle()
    val settings by app.settings.flow.collectAsStateWithLifecycle()
    val found by model.found.collectAsStateWithLifecycle()
    val downloads = all.filter { it.convert == null }
    val started = rememberStarter()

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp, padding.calculateTopPadding() + 12.dp, 16.dp, padding.calculateBottomPadding() + 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "name") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.mipmap.ic_launcher_foreground), null, Modifier.size(56.dp))
                Text("Bun Downloader", Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall)
                IconAction(R.drawable.ic_settings, "Settings", onSettings)
            }
        }
        item(key = "update") { UpdateCard(app) }
        item(key = "link") { LinkBox(model) }
        when (val f = found) {
            Found.Nothing -> Unit
            is Found.Looking -> item(key = "found") { LookingCard(f.target, model::close) }
            is Found.Failed -> item(key = "found") { FailedCard(f.message, model::again, model::close) }
            is Found.Video -> item(key = "found") {
                VideoCard(f, settings.quality, onDownload = { q -> started { model.download(f, q) } }, onClose = model::close)
            }
            is Found.Listing -> {
                item(key = "found") {
                    ListingCard(f, settings.quality, onDownloadAll = { q: Quality -> started { model.downloadAll(f, q) } }, onClose = model::close)
                }
                items(f.entries) { entry -> EntryRow(entry) { model.look(entry.url!!) } }
            }
            is Found.Torrent -> {
                item(key = "found") { TorrentCard(f, model::pickAll, onDownload = { started { model.download(f) } }, onClose = model::close) }
                if (f.listing.files.size > 1) {
                    items(f.listing.files, key = { it.index }) { file -> TorrentFileRow(file, file.index in f.picked) { model.pick(file.index, it) } }
                }
            }
        }
        if (downloads.isNotEmpty()) {
            item(key = "downloads") {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Downloads", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                    if (downloads.any { it.status == DownloadStatus.DONE }) {
                        TextButton({ app.downloads.clearFinished(conversions = false) }) { Text("Clear finished") }
                    }
                }
            }
            items(downloads, key = { it.id }) { d ->
                val plays = d.status == DownloadStatus.DONE && library.any(d::made)
                DownloadRow(d, app.downloads, if (plays) { { onPlay(d) } } else null, Modifier.animateItem())
            }
        } else if (found == Found.Nothing) {
            item(key = "empty") {
                EmptyNote("Nothing here yet", "Paste a link or a magnet link above, or press Share in YouTube and choose Bun Downloader.")
            }
        }
    }
}

@Composable
private fun LinkBox(model: HomeViewModel) {
    val text by model.text.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val chooseTorrent = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { it?.let(model::openTorrent) }
    fun look() {
        focus.clearFocus()
        model.look()
    }
    BunCard {
        OutlinedTextField(
            text, { model.text.value = it }, Modifier.fillMaxWidth(),
            label = { Text("Link, magnet link, or words to search") },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { look() }),
            trailingIcon = if (text.isEmpty()) null else { { IconAction(R.drawable.ic_x, "Clear", { model.text.value = "" }) } },
        )
        Spacer(Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            BunButton(
                "Paste",
                onClick = {
                    val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                    clip?.getItemAt(0)?.coerceToText(context)?.toString()?.takeIf { it.isNotBlank() }?.let(model::share)
                },
                icon = R.drawable.ic_clipboard_paste,
                quiet = true,
            )
            Spacer(Modifier.width(8.dp))
            BunButton("Find", ::look, Modifier.weight(1f), R.drawable.ic_search)
            // Any file: many phones don't know the torrent kind. What isn't one is refused.
            IconAction(R.drawable.ic_magnet, "Open a torrent file", { chooseTorrent.launch(arrayOf("*/*")) })
        }
    }
}
