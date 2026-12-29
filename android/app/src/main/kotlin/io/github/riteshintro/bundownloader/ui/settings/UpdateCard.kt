package io.github.riteshintro.bundownloader.ui.settings

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.riteshintro.bundownloader.AppContainer
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.ui.components.BunButton
import io.github.riteshintro.bundownloader.ui.components.BunCard
import io.github.riteshintro.bundownloader.ui.components.Title
import kotlinx.coroutines.launch

/** Shows only when there is a newer version of the app. */
@Composable
fun UpdateCard(app: AppContainer) {
    val state by app.updater.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val release = state.found ?: return
    BunCard {
        Title("Version ${release.version} is here", "Your downloads and your library stay. Android asks once before it installs.")
        state.error?.let { Text(it, Modifier.padding(bottom = 10.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error) }
        val percent = state.percent
        if (percent == null) BunButton("Update", { scope.launch { app.updater.install() } }, Modifier.fillMaxWidth(), R.drawable.ic_download)
        else {
            Text("Getting it… $percent%", style = MaterialTheme.typography.bodyMedium)
            LinearProgressIndicator({ percent / 100f }, Modifier.fillMaxWidth().padding(top = 8.dp))
        }
    }
}
