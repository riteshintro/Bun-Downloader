package io.github.riteshintro.bundownloader.ui.convert

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.data.model.ConvertOptions
import io.github.riteshintro.bundownloader.data.model.ConvertTarget
import io.github.riteshintro.bundownloader.data.model.Download
import io.github.riteshintro.bundownloader.data.model.DownloadStatus
import io.github.riteshintro.bundownloader.data.model.SoundQuality
import io.github.riteshintro.bundownloader.data.model.VideoSize
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.Choice
import io.github.riteshintro.bundownloader.ui.components.EmptyNote
import io.github.riteshintro.bundownloader.ui.components.IconAction
import io.github.riteshintro.bundownloader.ui.components.Title
import io.github.riteshintro.bundownloader.ui.components.Toggle
import io.github.riteshintro.bundownloader.ui.components.rememberStarter
import io.github.riteshintro.bundownloader.ui.home.Details
import io.github.riteshintro.bundownloader.ui.home.DownloadRow
import io.github.riteshintro.bundownloader.util.formatDuration
import io.github.riteshintro.bundownloader.util.parseClock

@Composable
fun ConvertScreen(app: AppContainer, model: ConvertViewModel, padding: PaddingValues, onPlay: (Download) -> Unit) {
    val all by app.downloadList.flow.collectAsStateWithLifecycle()
    val library by app.library.flow.collectAsStateWithLifecycle()
    val picked by model.picked.collectAsStateWithLifecycle()
    val jobs = all.filter { it.convert != null }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments(), model::pick)

    LazyColumn(
        Modifier.fillMaxSize().imePadding(),
        contentPadding = PaddingValues(16.dp, padding.calculateTopPadding() + 16.dp, 16.dp, padding.calculateBottomPadding() + 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "title") { Text("Convert", style = MaterialTheme.typography.headlineSmall) }
        item(key = "setup") {
            if (picked.isEmpty()) {
                BunCard {
                    Title("Videos and songs into another format", "On this phone, without the internet. The original stays as it is.")
                    BunButton("Choose files", { choose.launch(arrayOf("video/*", "audio/*")) }, Modifier.fillMaxWidth(), R.drawable.ic_film)
                }
            } else {
                SetupCard(model, picked)
            }
        }
        if (jobs.isNotEmpty()) {
            item(key = "jobs") {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Files", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                    if (jobs.any { it.status == DownloadStatus.DONE }) {
                        TextButton({ app.downloads.clearFinished(conversions = true) }) { Text("Clear finished") }
                    }
                }
            }
            items(jobs, key = { it.id }) { job ->
                val plays = job.status == DownloadStatus.DONE && library.any(job::made)
                DownloadRow(job, app.downloads, if (plays) { { onPlay(job) } } else null, Modifier.animateItem())
            }
        } else if (picked.isEmpty()) {
            item(key = "empty") { EmptyNote("Nothing converted yet", "Finished files appear here and in your library.") }
        }
    }
}

@Composable
private fun SetupCard(model: ConvertViewModel, picked: List<ConvertViewModel.Picked>) = BunCard {
    val o by model.options.collectAsStateWithLifecycle()
    val started = rememberStarter()
    val set = { how: (ConvertOptions) -> ConvertOptions -> model.options.value = how(model.options.value) }
    val one = picked.singleOrNull()
    val video = picked.any { it.info?.hasVideo != false }
    var from by remember(picked) { mutableStateOf("") }
    var to by remember(picked) { mutableStateOf("") }
    val start = parseClock(from)
    val end = parseClock(to)
    val length = one?.info?.duration
    val problem = when {
        from.isNotBlank() && start == null || to.isNotBlank() && end == null -> "Write times like 1:30 or 90."
        end != null && end <= (start ?: 0.0) -> "The end has to come after the start."
        length != null && start != null && start >= length -> "The start is after the file's end."
        o.target == ConvertTarget.CUT && one == null -> "Choose one file at a time to cut it."
        o.target == ConvertTarget.CUT && start == null && end == null -> "Write from where to where to cut."
        else -> null
    }

    Row {
        Column(Modifier.weight(1f)) {
            Text(one?.name ?: "${picked.size} files", style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Details(if (one == null) picked.joinToString { it.name } else formatDuration(length))
        }
        IconAction(R.drawable.ic_x, "Close", model::close)
    }

    Title("Into")
    Choice(ConvertTarget.entries.filter { video || it != ConvertTarget.MP4 }, o.target, ConvertTarget::label, { t -> set { it.copy(target = t) } })
    Text(o.target.help, Modifier.padding(bottom = 12.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

    if (o.target == ConvertTarget.MP4) {
        Title("Picture")
        Choice(listOf(null, 1080, 720, 480), o.maxHeight, { if (it == null) "As it is" else "${it}p" }, { h -> set { it.copy(maxHeight = h) } })
        Title("File size")
        Choice(VideoSize.entries, o.size, VideoSize::label, { s -> set { it.copy(size = s) } })
        if (o.size == VideoSize.FIT) {
            Choice(listOf(8, 16, 25, 50, 100), o.fitMb, { "$it MB" }, { mb -> set { it.copy(fitMb = mb) } })
        }
    }
    if (o.target == ConvertTarget.MP3 || o.target == ConvertTarget.M4A) {
        Title("Sound quality")
        Choice(SoundQuality.entries, o.sound, SoundQuality::label, { q -> set { it.copy(sound = q) } })
        Toggle("Even loudness", "Quiet and loud files end up equally loud.", o.loud) { on -> set { it.copy(loud = on) } }
    }
    if (one != null) {
        Title("Only a part", "Leave empty to keep all of it.")
        Row(Modifier.padding(bottom = 10.dp), Arrangement.spacedBy(10.dp)) {
            Clock("From", from, Modifier.weight(1f)) { from = it }
            Clock("To", to, Modifier.weight(1f)) { to = it }
        }
    }
    if (problem != null) Text(problem, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
    else BunButton(
        if (o.target == ConvertTarget.CUT) "Cut" else "Convert",
        onClick = {
            set { it.copy(start = start, end = end) }
            started(model::start)
        },
        Modifier.fillMaxWidth(), R.drawable.ic_arrow_right_left,
    )
}

@Composable
private fun Clock(label: String, text: String, modifier: Modifier, onChange: (String) -> Unit) = OutlinedTextField(
    text, onChange, modifier, label = { Text(label) }, placeholder = { Text("0:00") }, singleLine = true,
    // The number keyboard has no ":" on many phones.
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text),
)
