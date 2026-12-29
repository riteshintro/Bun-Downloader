package io.github.riteshintro.bundownloader.engine

import io.github.riteshintro.bundownloader.data.model.Quality

/** The options yt-dlp is started with. Plain functions, so tests can check them. */
object YtDlpArgs {
    data class Request(
        val url: String,
        val quality: Quality,
        val folder: String,
        val connections: Int = 1, // pieces of the video fetched at once
        val infoFile: String? = null, // a saved lookup, in place of the link
        val subtitles: String? = null, // a language, such as "en"
        val sponsorBlock: Boolean = false,
    )

    // Marks our own lines among whatever else yt-dlp prints (read by YtDlpOutput).
    const val PROGRESS = "[bdl:progress]"
    const val META = "[bdl:meta]"
    const val STEP = "[bdl:step]"
    const val FILE = "[bdl:file]"

    /** The cover's file name in the download's folder, without its ".jpg". */
    const val COVER = "cover"

    // At the same size and frame rate, H.264 with AAC: every phone plays it with its video chip, which saves battery.
    // Above 1080p sites have only VP9 and AV1, and those are taken.
    private const val SORT = "fps,vcodec:h264,acodec:aac"

    private const val SPONSORS = "sponsor,selfpromo,interaction,music_offtopic"

    private fun base(tools: EngineTools, connections: Int, cookies: String?) = buildList {
        add("--ignore-config")
        addAll(listOf("--ffmpeg-location", tools.ffmpegDir))
        addAll(listOf("--no-js-runtimes", "--js-runtimes", "quickjs:${tools.quickJs}"))
        addAll(listOf("--cache-dir", tools.cacheDir))
        addAll(listOf("--encoding", "utf-8", "--no-playlist"))
        // YouTube's streams as pieces, so several are fetched at once. The lookup needs it too: a download reuses it.
        if (connections > 1) addAll(listOf("--extractor-args", "youtube:formats=dashy"))
        if (cookies != null) addAll(listOf("--cookies", cookies))
    }

    // "--" before the link, so one that starts with "-" is never read as an option.
    fun lookup(tools: EngineTools, target: String, connections: Int, cookies: String? = null) =
        base(tools, connections, cookies) + listOf("-J", "--flat-playlist", "--", target)

    fun download(tools: EngineTools, r: Request, cookies: String? = null) = buildList {
        addAll(base(tools, r.connections, cookies))
        addAll(format(r.quality))
        add("--embed-metadata")
        if (r.quality.audio) add("--embed-thumbnail")
        // The exact language: a pattern also takes machine translations, one request each, and YouTube then says no.
        if (r.subtitles != null && !r.quality.audio) {
            addAll(listOf("--write-subs", "--write-auto-subs", "--sub-langs", r.subtitles, "--embed-subs"))
        }
        if (r.sponsorBlock) addAll(listOf("--sponsorblock-remove", SPONSORS))
        addAll(listOf("--write-thumbnail", "--convert-thumbnails", "jpg"))
        addAll(listOf("-P", r.folder, "--windows-filenames"))
        addAll(listOf("-o", if (r.quality.audio) "%(title).150B.%(ext)s" else "%(title).150B%(height& {}p|)s.%(ext)s"))
        addAll(listOf("-o", "thumbnail:$COVER.%(ext)s"))
        addAll(listOf("--concurrent-fragments", r.connections.toString()))
        addAll(listOf("--newline", "--progress", "--progress-delta", "0.5"))
        // Plus the stream's exact size: yt-dlp's own estimate jumps while pieces arrive at once.
        addAll(listOf("--progress-template", "download:$PROGRESS%(progress)j\t%(info.filesize,info.filesize_approx|)s"))
        addAll(listOf("--progress-template", "postprocess:$STEP%(progress.postprocessor)s"))
        addAll(listOf("--print", "before_dl:$META%(.{title,artist,channel,uploader,duration,thumbnail,is_live})j"))
        addAll(listOf("--print", "after_move:$FILE%(filepath)s"))
        if (r.infoFile != null) addAll(listOf("--load-info-json", r.infoFile)) else addAll(listOf("--", r.url))
    }

    private fun format(quality: Quality): List<String> = when (quality) {
        Quality.M4A -> listOf("-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a")
        Quality.MP3 -> listOf("-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", "0")
        else -> {
            val size = quality.maxHeight?.let { "res:$it" } ?: "res"
            listOf("-f", "bv*+ba/b", "--merge-output-format", "mp4", "-S", "$size,$SORT")
        }
    }
}
