import { expect, test } from "bun:test";
import { NO_CONFIG } from "./deps";
import {
  archiveKey,
  baseArgs,
  downloadArgs,
  isTorrent,
  lastError,
  linkOrSearch,
  linksIn,
  OUTPUT,
  parseLine,
  PRESETS,
  searchQuery,
  SPONSOR_CATEGORIES,
  YOUTUBE_PIECES,
  type Preset,
} from "./ytdlp";

const base = { url: "https://youtu.be/x", preset: "best" as const, dir: "D:\\Videos", cookies: "none" as const, bin: "C:\\bin" };

test("downloadArgs: tags always; cover art only for audio (webm/flv video can't hold one)", () => {
  expect(downloadArgs(base)).toContain("--embed-metadata");
  expect(downloadArgs(base)).not.toContain("--embed-thumbnail");
  for (const preset of ["audio", "mp3", "m4a"] as const) expect(downloadArgs({ ...base, preset })).toContain("--embed-thumbnail");
});

test("downloadArgs: subtitles in the given language, video only", () => {
  const s = downloadArgs({ ...base, subs: "en" }).join(" ");
  expect(s).toContain("--write-subs --write-auto-subs --sub-langs en --embed-subs"); // exact: "en.*" pulls in translations
  expect(downloadArgs({ ...base, preset: "mp3", subs: "en" })).not.toContain("--write-subs");
  expect(downloadArgs(base)).not.toContain("--write-subs");
});

test("downloadArgs: SponsorBlock and download archive only when asked, URL still last", () => {
  const a = downloadArgs({ ...base, sponsorblock: true, archive: "C:\\data\\archive-best.txt" });
  expect(a[a.indexOf("--sponsorblock-remove") + 1]).toBe(SPONSOR_CATEGORIES);
  expect(a[a.indexOf("--download-archive") + 1]).toBe("C:\\data\\archive-best.txt");
  expect(a.slice(-2)).toEqual(["--", base.url]);
  expect(downloadArgs(base)).not.toContain("--sponsorblock-remove");
  expect(downloadArgs(base)).not.toContain("--download-archive");
});

test("archiveKey: matches yt-dlp's archive lines", () => {
  expect(archiveKey({ ie_key: "Youtube", id: "jNQXAC9IVRw" })).toBe("youtube jNQXAC9IVRw");
  expect(archiveKey({ id: "x" })).toBeUndefined();
});

test("linkOrSearch: links as-is (https:// added if missing), words search YouTube", () => {
  expect(linkOrSearch(" https://vimeo.com/1 ")).toBe("https://vimeo.com/1");
  expect(linkOrSearch("youtube.com/watch?v=abc")).toBe("https://youtube.com/watch?v=abc");
  expect(linkOrSearch("www.youtube.com/shorts/x")).toBe("https://www.youtube.com/shorts/x");
  expect(linkOrSearch("lofi beats")).toBe("ytsearch20:lofi beats");
  expect(linkOrSearch("node.js tutorial")).toBe("ytsearch20:node.js tutorial");
  expect(searchQuery("ytsearch20:lofi beats")).toBe("lofi beats");
  expect(searchQuery("https://youtu.be/x")).toBeUndefined();
});

test("every yt-dlp run ignores config files (a yt-dlp.conf saved into Downloads could add --exec)", () => {
  expect(NO_CONFIG).toBe("--ignore-config");
  expect(baseArgs("C:\\bin", "none")[0]).toBe(NO_CONFIG);
  for (const preset of Object.keys(PRESETS) as Preset[]) expect(downloadArgs({ ...base, preset })).toContain(NO_CONFIG);
});

test("output names: video carries its height, audio has its own suffix, so jobs never reuse or delete each other's files", () => {
  const name = (preset: Preset) => {
    const a = downloadArgs({ ...base, preset });
    return a[a.indexOf("-o") + 1];
  };
  for (const p of ["best", "1080p", "720p"] as const) expect(name(p)).toBe(OUTPUT.video);
  for (const p of ["audio", "mp3", "m4a"] as const) expect(name(p)).toBe(OUTPUT.audio);
  expect(OUTPUT.video).toContain("[%(id)s]%(height& {}p|)s."); // "Title [id] 1080p.mp4"
  expect(OUTPUT.audio).toContain("[%(id)s] audio."); // "Title [id] audio.mp3", never a video's name
});

test("new formats: H.264 has its own name, Opus and FLAC are audio; MP3 quality and the speed limit reach yt-dlp", () => {
  const name = (preset: Preset) => {
    const a = downloadArgs({ ...base, preset });
    return a[a.indexOf("-o") + 1];
  };
  expect(name("compat")).toBe(OUTPUT.compat);
  expect(OUTPUT.compat).not.toBe(OUTPUT.video); // an AV1 1080p file must never pass for the H.264 one
  for (const p of ["opus", "flac"] as const) expect(name(p)).toBe(OUTPUT.audio);
  expect(PRESETS.compat.args.join(" ")).toContain("bv*[vcodec~='^(avc|h264)']+ba[acodec~='^(mp4a|aac)']");
  expect(PRESETS.compat.args.join(" ")).toEndWith("/bv*+ba/b --merge-output-format mp4"); // never fails for want of H.264
  const mp3 = downloadArgs({ ...base, preset: "mp3", mp3Quality: "192K" });
  expect(mp3[mp3.lastIndexOf("--audio-quality") + 1]).toBe("192K"); // the later one counts
  expect(downloadArgs({ ...base, mp3Quality: "192K" })).not.toContain("--audio-quality");
  // The limit is shared out among the pieces fetched at once (yt-dlp holds each one to --limit-rate).
  const limit = (bps: number, connections: number) => {
    const a = downloadArgs({ ...base, limit: bps, connections });
    return a[a.indexOf("--limit-rate") + 1];
  };
  expect(limit(1_048_576, 4)).toBe("262144");
  expect(limit(1_048_576, 1)).toBe("1048576");
  expect(limit(2000, 8)).toBe("1024"); // never below 1 KB/s
  expect(downloadArgs(base)).not.toContain("--limit-rate");
  expect(downloadArgs({ ...base, limit: 0 })).not.toContain("--limit-rate");
});

test("parseLine: the title and picture as the download starts (links added many at once have only their address)", () => {
  expect(parseLine("[bdl:title]Rain sounds (10 hours)")).toEqual({ kind: "title", title: "Rain sounds (10 hours)" });
  expect(parseLine("[bdl:title]")).toBeNull();
  expect(parseLine("[bdl:thumb]https://i.ytimg.com/vi/x/maxresdefault.jpg")).toEqual({ kind: "thumb", url: "https://i.ytimg.com/vi/x/maxresdefault.jpg" });
  expect(parseLine("[bdl:thumb]")).toBeNull(); // no picture
  expect(parseLine("[bdl:thumb]NA")).toBeNull();
  const a = downloadArgs(base);
  expect(a).toContain("before_dl:[bdl:title]%(title)s");
  expect(a).toContain("before_dl:[bdl:thumb]%(thumbnail|)s");
});

test("linksIn: every link in pasted text, once each, without the punctuation around it", () => {
  expect(linksIn("https://youtu.be/a\r\nhttps://youtu.be/b\n\nhttps://youtu.be/a")).toEqual(["https://youtu.be/a", "https://youtu.be/b"]);
  expect(linksIn("see (https://example.com/f.zip), and magnet:?xt=urn:btih:abc&dn=x.")).toEqual(["https://example.com/f.zip", "magnet:?xt=urn:btih:abc&dn=x"]);
  expect(linksIn("# my list\nhttps://vimeo.com/1")).toEqual(["https://vimeo.com/1"]);
  expect(linksIn("lofi beats")).toEqual([]);
});

test("downloadArgs: url last, behind --, never parsed as an option", () => {
  const a = downloadArgs({ ...base, url: "--exec=calc" });
  expect(a.slice(-2)).toEqual(["--", "--exec=calc"]);
});

test("downloadArgs: wires ffmpeg, bundled Node (Deno cleared), output dir, parallel fragments, preset", () => {
  const a = downloadArgs({ ...base, preset: "mp3" });
  const s = a.join(" ");
  expect(s).toContain("--ffmpeg-location C:\\bin");
  expect(s).toContain("--no-js-runtimes --js-runtimes node:C:\\bin\\node.exe"); // order matters: clear, then enable
  expect(s).toContain("-P D:\\Videos");
  expect(s).toContain("--concurrent-fragments 4");
  expect(a).toContain("--audio-format");
  expect(a).not.toContain("--cookies-from-browser");
});

test("downloadArgs: a saved lookup replaces the URL", () => {
  const a = downloadArgs({ ...base, infoFile: "C:\\cache\\x.info.json" });
  expect(a.slice(-2)).toEqual(["--load-info-json", "C:\\cache\\x.info.json"]);
  expect(a).not.toContain(base.url);
  expect(downloadArgs(base).slice(-2)).toEqual(["--", base.url]);
});

test("presets never trade quality for container: no ext preference, caps only limit resolution", () => {
  const all = Object.values(PRESETS).flatMap((p) => p.args).join(" ");
  expect(all).not.toContain("ext:mp4");
  expect(PRESETS.best.args).not.toContain("-S");
  expect(PRESETS["1080p"].args.join(" ")).toContain("-S res:1080");
  expect(PRESETS.audio.args).not.toContain("--audio-format"); // original stream, no conversion
});

test("downloadArgs: cookies flag only when a browser is picked", () => {
  const a = downloadArgs({ ...base, cookies: "firefox" });
  expect(a[a.indexOf("--cookies-from-browser") + 1]).toBe("firefox");
});

test("parseLine: progress from bytes, ANSI stripped", () => {
  const p = { status: "downloading", downloaded_bytes: 50, total_bytes: 200, _speed_str: "\x1b[0;32m 1.00MiB/s\x1b[0m", _eta_str: " 00:03 ", _total_bytes_str: "200B" };
  expect(parseLine(`[bdl:progress]${JSON.stringify(p)}\r`)).toEqual({ kind: "progress", percent: 25, speed: "1.00MiB/s", eta: "00:03", size: "200B" });
});

test("parseLine: falls back to estimate, then percent string; finished = 100", () => {
  expect(parseLine(`[bdl:progress]${JSON.stringify({ downloaded_bytes: 10, total_bytes_estimate: 40 })}`)).toMatchObject({ percent: 25 });
  expect(parseLine(`[bdl:progress]${JSON.stringify({ _percent_str: " 42.5%" })}`)).toMatchObject({ percent: 42.5 });
  expect(parseLine(`[bdl:progress]${JSON.stringify({ status: "finished", downloaded_bytes: 1, total_bytes: 9 })}`)).toMatchObject({ percent: 100 });
});

test("parseLine: file + postprocess markers; everything else ignored", () => {
  expect(parseLine("[bdl:file]D:\\Videos\\a [x].mp4")).toEqual({ kind: "file", path: "D:\\Videos\\a [x].mp4" });
  expect(parseLine("[bdl:post]Merger")).toEqual({ kind: "post", step: "Merger" });
  expect(parseLine("[youtube] x: Downloading webpage")).toBeNull();
  expect(parseLine("[bdl:progress]{not json")).toBeNull();
});

test("connections: YouTube's streams come as pieces fetched at once only with more than one connection", () => {
  const s = (connections: number) => downloadArgs({ ...base, connections }).join(" ");
  expect(s(8)).toContain(YOUTUBE_PIECES.join(" "));
  expect(s(8)).toContain("--concurrent-fragments 8");
  expect(s(1)).not.toContain("formats=dashy"); // one connection: yt-dlp's usual way
  expect(s(1)).toContain("--concurrent-fragments 1");
  // The lookup a download reuses (--load-info-json) must list the pieces too.
  expect(baseArgs("C:\\bin", "none", 4).join(" ")).toContain("youtube:formats=dashy");
  expect(baseArgs("C:\\bin", "none").join(" ")).not.toContain("dashy");
});

test("parseLine: the stream's exact size beats yt-dlp's estimate (it jumps while pieces arrive at once)", () => {
  const p = { status: "downloading", downloaded_bytes: 50_000_000, total_bytes_estimate: 312_000_000, speed: 1_000_000, _speed_str: "953.67KiB/s", _eta_str: "04:22" };
  expect(parseLine(`[bdl:progress]${JSON.stringify(p)}\t200000000`)).toEqual({ kind: "progress", percent: 25, speed: "953.67KiB/s", bps: 1_000_000, eta: "2:30", size: "191 MB" });
  // No size from the site (HLS): yt-dlp's estimate, as before.
  expect(parseLine(`[bdl:progress]${JSON.stringify(p)}\t`)).toMatchObject({ eta: "04:22", percent: (50 / 312) * 100 });
  // A known total wins over both.
  expect(parseLine(`[bdl:progress]${JSON.stringify({ ...p, total_bytes: 100_000_000 })}\t200000000`)).toMatchObject({ percent: 50, eta: "04:22" });
});

test("isTorrent / linkOrSearch: magnet links and .torrent files are taken as they are", () => {
  const magnet = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel";
  expect(isTorrent(magnet)).toBe(true);
  expect(isTorrent("https://example.org/files/debian.iso.torrent")).toBe(true);
  expect(isTorrent("C:\\Users\\you\\Downloads\\ubuntu.torrent")).toBe(true);
  expect(isTorrent("https://example.org/watch?v=torrent")).toBe(false);
  expect(isTorrent("magnet:?dn=no-hash")).toBe(false);
  expect(linkOrSearch(magnet)).toBe(magnet);
  expect(linkOrSearch("C:\\Users\\you\\Downloads\\ubuntu.torrent")).toBe("C:\\Users\\you\\Downloads\\ubuntu.torrent");
});

test("lastError: last ERROR line wins, prefix removed", () => {
  expect(lastError("WARNING: a\nERROR: first\nERROR: Video unavailable\n")).toBe("Video unavailable");
  expect(lastError("something broke\n")).toBe("something broke");
  expect(lastError("")).toBe("Download failed");
});
