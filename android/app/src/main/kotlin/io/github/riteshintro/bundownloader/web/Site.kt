package io.github.riteshintro.bundownloader.web

/** The two sites, with shortcuts to their own pages. YouTube has these lists in place of its old Trending page. */
enum class Site(val label: String, val home: String, val pages: List<Page>) {
    YOUTUBE(
        "YouTube", "https://m.youtube.com/",
        listOf(
            Page("Home", "https://m.youtube.com/"),
            Page("Subscriptions", "https://m.youtube.com/feed/subscriptions"),
            Page("History", "https://m.youtube.com/feed/history"),
            Page("Trending music", "https://m.youtube.com/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"),
            Page("Gaming", "https://m.youtube.com/gaming/trending"),
            Page("Sports", "https://m.youtube.com/channel/UCEgdi0XIXXZ-qJOFPf4JSKw"),
        ),
    ),
    MUSIC(
        "Music", "https://music.youtube.com/",
        listOf(
            Page("Home", "https://music.youtube.com/"),
            Page("Explore", "https://music.youtube.com/explore"),
            Page("Charts", "https://music.youtube.com/charts"),
            Page("Library", "https://music.youtube.com/library"),
        ),
    ),
    ;

    class Page(val label: String, val url: String)

    /** Google's own sign-in page, which comes back to this site. One sign-in counts for both. */
    val signIn get() = "https://accounts.google.com/ServiceLogin?service=youtube&continue=" + when (this) {
        YOUTUBE -> "https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Dm%26next%3D%252F"
        MUSIC -> "https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Dm%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F"
    }
}
