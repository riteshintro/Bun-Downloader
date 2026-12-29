package io.github.riteshintro.bundownloader.ui.components

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable

/**
 * Wraps what starts work in the background: Android asks about notifications then, when it is clear what for. Without
 * them everything works, only unseen. Android itself asks no more than twice.
 */
@Composable
fun rememberStarter(): (start: () -> Unit) -> Unit {
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    return { start ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
        start()
    }
}
