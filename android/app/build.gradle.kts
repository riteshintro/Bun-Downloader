import java.net.URI
import java.security.MessageDigest
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** Puts a pinned, checked yt-dlp into the app, in place of the older one the library carries under the same name. */
abstract class FetchYtDlp : DefaultTask() {
    @get:Input abstract val version: Property<String>
    @get:Input abstract val sha256: Property<String>
    @get:OutputDirectory abstract val out: DirectoryProperty

    @TaskAction
    fun fetch() {
        val url = URI("https://github.com/yt-dlp/yt-dlp/releases/download/${version.get()}/yt-dlp").toURL()
        val bytes = url.openStream().use { it.readBytes() }
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        check(hash == sha256.get()) { "yt-dlp ${version.get()} has SHA-256 $hash, expected ${sha256.get()}" }
        out.file("raw/ytdlp").get().asFile.apply { parentFile.mkdirs() }.writeBytes(bytes)
    }
}

val fetchYtDlp = tasks.register<FetchYtDlp>("fetchYtDlp") {
    version = libs.versions.ytDlp
    sha256 = libs.versions.ytDlpSha256
}

androidComponents {
    onVariants { it.sources.res?.addGeneratedSourceDirectory(fetchYtDlp, FetchYtDlp::out) }
}

// The published app's key. It stays out of the repository; without it a release build comes out unsigned.
val signing = rootProject.file("keystore.properties").takeIf { it.exists() }
    ?.let { file -> Properties().apply { file.inputStream().use(::load) } }

android {
    namespace = "io.github.riteshintro.bundownloader"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.riteshintro.bundownloader"
        minSdk = 29 // Android 10: saving to Movies and Music needs no permission from here on
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "YT_DLP_VERSION", "\"${libs.versions.ytDlp.get()}\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    signingConfigs {
        if (signing != null) create("release") {
            storeFile = rootProject.file(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug" // a test copy never replaces the real app, which has another key
        }
        release {
            signingConfig = signingConfigs.findByName("release")
        }
    }

    // One APK for each kind of phone: Python and FFmpeg make up nearly all of its size.
    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    // Android only runs programs that were installed with the app, so Python and FFmpeg have to be unpacked at install.
    packaging {
        jniLibs {
            useLegacyPackaging = true
            keepDebugSymbols += "**/*.zip.so"
        }
    }
}

dependencies {
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.session)
    implementation(libs.androidx.media3.ui)
    implementation(libs.coil.compose)
    implementation(libs.coil.network)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.androidx.webkit)
    implementation(libs.libtorrent4j)
    implementation(libs.libtorrent4j.arm64)
    implementation(libs.libtorrent4j.arm)
    implementation(libs.libtorrent4j.x64)
    implementation(libs.youtubedl.android.library)
    implementation(libs.youtubedl.android.ffmpeg)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.junit)
}
