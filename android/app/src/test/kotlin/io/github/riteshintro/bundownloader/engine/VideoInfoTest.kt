package io.github.riteshintro.bundownloader.engine

import io.github.riteshintro.bundownloader.data.model.Quality
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoInfoTest {
    private val video = YtDlpOutput.info(
        """{"title":"T","duration":100,"formats":[
            {"vcodec":"none","acodec":"none"},
            {"vcodec":"none","acodec":"mp4a.40.2","filesize":1000,"tbr":128},
            {"vcodec":"none","acodec":"opus","filesize":9000,"tbr":160},
            {"vcodec":"avc1.64","acodec":"none","width":1280,"height":720,"fps":30,"filesize":50000,"tbr":900},
            {"vcodec":"vp9","acodec":"none","width":1280,"height":720,"fps":30,"filesize":40000,"tbr":950},
            {"vcodec":"avc1.64","acodec":"none","width":640,"height":360,"fps":30,"filesize":20000,"tbr":300}]}""",
    )

    @Test fun `only qualities below the best are offered besides it`() {
        assertEquals(listOf(Quality.BEST, Quality.P480, Quality.M4A, Quality.MP3), video.qualities())
    }

    @Test fun `sizes add the picture and the sound`() {
        assertEquals(51000.0, video.estimate(Quality.BEST))
        assertEquals(21000.0, video.estimate(Quality.P480))
        assertEquals(1000.0, video.estimate(Quality.M4A))
    }

    @Test fun `an upright video counts by its short side`() {
        val upright = YtDlpOutput.info("""{"formats":[{"vcodec":"avc1","acodec":"mp4a","width":1080,"height":1920}]}""")
        assertEquals(listOf(Quality.BEST, Quality.P720, Quality.P480), upright.qualities().filter { !it.audio })
    }

    @Test fun `sound only offers sound only`() {
        val song = YtDlpOutput.info("""{"formats":[{"vcodec":"none","acodec":"mp3"}]}""")
        assertTrue(song.qualities().all { it.audio })
    }

    @Test fun `a list with a missing video is still read`() {
        val list = YtDlpOutput.info("""{"_type":"playlist","entries":[null,{"url":"u","thumbnails":[{"url":"s"},{"url":"l"}]}]}""")
        assertTrue(list.isList)
        assertEquals("l", list.entries!!.filterNotNull().single().picture)
    }
}
