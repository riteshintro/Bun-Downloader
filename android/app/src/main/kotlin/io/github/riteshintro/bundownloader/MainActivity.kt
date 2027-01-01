package io.github.riteshintro.bundownloader

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import io.github.riteshintro.bundownloader.ui.BunApp
import io.github.riteshintro.bundownloader.ui.convert.ConvertViewModel
import io.github.riteshintro.bundownloader.ui.home.HomeViewModel
import io.github.riteshintro.bundownloader.ui.theme.BunTheme

class MainActivity : ComponentActivity() {
    private val home: HomeViewModel by viewModels { viewModelFactory { initializer { HomeViewModel(container) } } }
    private val convert: ConvertViewModel by viewModels { viewModelFactory { initializer { ConvertViewModel(container, application) } } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) take(intent)
        setContent { BunTheme { BunApp(container, home, convert) } }
    }

    override fun onStart() {
        super.onStart()
        container.notifications.appVisible = true
        container.player.connect()
        container.start
    }

    override fun onStop() {
        container.notifications.appVisible = false
        container.player.disconnect() // what plays goes on in PlaybackService
        super.onStop()
    }

    /** Closing the floating window pauses its video. Android stops the app before this then, but not when it opens in full. */
    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (!isInPictureInPictureMode && !lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) container.player.pauseInBackground()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    /** A link shared by another app, or a magnet link or torrent file opened with this one. */
    private fun take(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let(home::share)
            Intent.ACTION_VIEW -> intent.data?.let { if (it.scheme == "magnet") home.share(it.toString()) else home.openTorrent(it) }
        }
    }
}
