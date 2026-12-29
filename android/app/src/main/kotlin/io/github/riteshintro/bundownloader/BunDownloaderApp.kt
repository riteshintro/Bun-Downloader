package io.github.riteshintro.bundownloader

import android.app.Application
import android.content.Context

class BunDownloaderApp : Application() {
    val container by lazy { AppContainer(this) }
}

val Context.container: AppContainer get() = (applicationContext as BunDownloaderApp).container
