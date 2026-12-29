// Dev-only fake Tauri backend so `bun run dev` renders in a normal browser. Never bundled in the app
// (main.tsx only imports it when running in dev outside Tauri).
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { DEFAULT_SETTINGS, useStore, type Item, type Job, type Track } from "@/lib/store";

const thumb = (bg: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="${bg}"/><path d="M6.5 2.75v3.5L9.5 4.5z" fill="#fff" opacity=".85"/></svg>`)}`;

const INFO = {
  id: "abc123",
  title: "How rockets land themselves: the physics of propulsive landing explained",
  webpage_url: "https://www.youtube.com/watch?v=abc123",
  webpage_url_domain: "youtube.com",
  thumbnail: thumb("#3b5b8c"),
  channel: "Science Channel",
  duration: 727,
  view_count: 1_234_567,
  upload_date: "20260412",
  formats: [
    { ext: "mp4", height: 360, width: 640, vcodec: "avc1", acodec: "none", filesize: 9_800_000 },
    { ext: "mp4", height: 720, width: 1280, vcodec: "avc1", acodec: "none", filesize: 38_000_000 },
    { ext: "mp4", height: 1080, width: 1920, vcodec: "avc1", acodec: "none", filesize: 92_000_000 },
    { ext: "webm", height: 2160, width: 3840, vcodec: "vp9", acodec: "none", filesize: 512_000_000 },
    { ext: "m4a", vcodec: "none", acodec: "mp4a.40.2", tbr: 129, filesize: 11_700_000 },
    { ext: "webm", vcodec: "none", acodec: "opus", tbr: 135, filesize: 12_100_000 },
  ],
};

const ITEMS: Item[] = [
  { id: "1", url: "https://youtu.be/1", title: "Lo-fi beats to study and relax to", thumbnail: thumb("#7a4b8c"), site: "youtube.com", preset: "best", status: "downloading", percent: 48.2, speed: "4.21MiB/s", eta: "00:12", size: "182.4MiB", addedAt: 5 },
  { id: "2", url: "https://vimeo.com/2", title: "Short film: The last lighthouse keeper", thumbnail: thumb("#2f6f5e"), site: "vimeo.com", preset: "1080p", status: "processing", percent: 100, size: "96.1MiB", addedAt: 4 },
  { id: "3", url: "https://soundcloud.com/3", title: "Morning jazz session", site: "soundcloud.com", preset: "mp3", status: "queued", percent: 0, addedAt: 3 },
  { id: "4", url: "https://youtu.be/4", title: "Cooking pasta in 10 minutes", thumbnail: thumb("#a0522d"), site: "youtube.com", preset: "best", status: "done", percent: 100, size: "54.0MiB", file: "C:\\Users\\you\\Downloads\\Cooking pasta in 10 minutes [4].mp4", addedAt: 2 },
  { id: "5", url: "https://youtu.be/5", title: "Members-only behind the scenes", thumbnail: thumb("#555"), site: "youtube.com", preset: "720p", status: "error", percent: 0, error: "ERROR: [youtube] 5: Sign in to confirm you're not a bot", addedAt: 1 },
  { id: "6", kind: "file", url: "https://mirror.example.org/linux/distro-24.04-desktop-amd64.iso", title: "distro-24.04-desktop-amd64.iso", site: "mirror.example.org", status: "downloading", percent: 37.4, speed: "11.8 MB/s", eta: "2:41", size: "5.7 GB", conns: 8, addedAt: 6 },
  { id: "7", kind: "torrent", url: "magnet:?xt=urn:btih:6a9759bffd5c0af65319979fb7832189f4f3c35d&dn=Elephants+Dream", title: "Elephants Dream", hash: "6a9759bffd5c0af65319979fb7832189f4f3c35d", status: "downloading", percent: 64.2, speed: "3.4 MB/s", bps: 3_565_158, eta: "0:38", size: "129 MB", peers: 12, started: true, addedAt: 7,
    files: [{ i: 0, path: "Elephants Dream.mp4", size: 129_000_000 }, { i: 1, path: "Elephants Dream.en.srt", size: 9_412 }, { i: 2, path: "Extras/making-of.txt", size: 21_300 }], fileDone: [82_000_000, 9_412, 0] },
  { id: "9", kind: "torrent", url: "magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=Big+Buck+Bunny", title: "Big Buck Bunny", hash: "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c", only: [1, 2], status: "downloading", percent: 12, size: "263 MB", peers: 0, note: "Checking the files already here…", started: true, addedAt: 9,
    files: [{ i: 1, path: "Big Buck Bunny.en.srt", size: 140_000 }, { i: 2, path: "Big Buck Bunny.mp4", size: 276_134_947 }] },
  { id: "10", kind: "torrent", url: "magnet:?xt=urn:btih:c9e15763f722f23e98a29decdfae341b98d53056&dn=Cosmos+Laundromat", title: "Cosmos Laundromat", hash: "c9e15763f722f23e98a29decdfae341b98d53056", status: "paused", percent: 41.7, size: "220 MB", started: true, addedAt: -1 },
  { id: "11", kind: "torrent", url: "magnet:?xt=urn:btih:209c8226b299b308beaf2b9cd3fb49212dbd13ec&dn=Tears+of+Steel", title: "Tears of Steel", hash: "209c8226b299b308beaf2b9cd3fb49212dbd13ec", status: "done", percent: 100, size: "571 MB", file: "C:\\Users\\you\\Downloads\\Tears of Steel", started: true, addedAt: -2,
    files: [{ i: 0, path: "tears_of_steel_1080p.webm", size: 598_000_000 }, { i: 1, path: "tears_of_steel.en.srt", size: 12_400 }] },
  { id: "8", kind: "file", url: "https://downloads.example.com/tools/setup-3.2.1.exe", title: "setup-3.2.1.exe", site: "downloads.example.com", status: "paused", percent: 58, size: "212 MB", addedAt: 0 },
  { id: "13", url: "https://www.youtube.com/watch?v=live1", title: "Al Jazeera English | Live", thumbnail: thumb("#b23a3a"), site: "youtube.com", preset: "best", live: true, liveSince: Date.now() - 754_000, status: "downloading", percent: 0, size: "214 MB", addedAt: 8 },
  { id: "14", kind: "gallery", url: "https://imgur.com/a/holiday", title: "Holiday in Lisbon", thumbnail: thumb("#2f6f8e"), site: "imgur.com", status: "downloading", percent: 46, images: 23, total: 50, addedAt: 7.5 },
  { id: "15", kind: "gallery", url: "https://www.reddit.com/r/EarthPorn/comments/x", title: "Morning in the Dolomites", thumbnail: thumb("#4b6b3a"), site: "reddit.com", status: "done", percent: 100, images: 12, file: "C:\\Users\\you\\Downloads\\Pictures\\reddit\\Morning in the Dolomites", addedAt: -4 },
  { id: "12", kind: "file", url: "https://mirror.example.org/fonts/fonts-2.0.zip", title: "fonts-2.0.zip", site: "mirror.example.org", status: "done", percent: 100, size: "18 MB", file: "C:\\Users\\you\\Downloads\\Archives\\fonts-2.0.zip", verified: true, unpacked: "C:\\Users\\you\\Downloads\\Archives\\fonts-2.0", addedAt: -3 },
];

const TORRENT = {
  hash: "08ada5a7a6183aae1e09d831df6748d566095a10",
  name: "Sintel",
  total: 129_302_391,
  files: [
    { index: 0, path: "Sintel.de.srt", size: 1_652 },
    { index: 1, path: "Sintel.en.srt", size: 1_514 },
    { index: 2, path: "Sintel.mp4", size: 129_241_752 },
    { index: 3, path: "poster.jpg", size: 46_115 },
    { index: 4, path: "subtitles/Sintel.fr.srt", size: 1_746 },
  ],
};

const SEARCH = [
  ["Lo-fi hip hop radio: beats to relax/study to", "Lofi Girl", 0, 0, "#7a4b8c"],
  ["Rain sounds for sleeping (10 hours)", "Calm Nature", 36000, 48_000_000, "#2f6f5e"],
  ["How rockets land themselves", "Science Channel", 727, 1_234_567, "#3b5b8c"],
  ["Jazz piano for work and study", "Cafe Music BGM", 10801, 9_800_000, "#a0522d"],
].map(([title, channel, duration, views, bg], i) => ({
  _type: "url",
  ie_key: "Youtube",
  id: `res${i}`,
  url: `https://www.youtube.com/watch?v=res${i}`,
  title,
  channel,
  duration: duration || undefined,
  view_count: views || undefined,
  thumbnails: [{ url: thumb(bg as string) }],
}));

// ffprobe output for the files the mock file picker returns.
function probeOf(path: string) {
  if (/\.(opus|mp3|m4a|flac|wav)$/i.test(path))
    return {
      format: { duration: "3130", size: "48200000", bit_rate: "123000" },
      streams: [{ index: 0, codec_type: "audio", codec_name: "opus", sample_rate: "48000", channels: 2, sample_fmt: "fltp" }],
    };
  const k4 = /4K/.test(path); // an H.264 camera file: copied as it is; the other one is VP9 and gets encoded
  return {
    format: { duration: k4 ? "512" : "727", size: k4 ? "2100000000" : "182000000", bit_rate: k4 ? "32800000" : "2000000" },
    streams: [
      { index: 0, codec_type: "video", codec_name: k4 ? "h264" : "vp9", width: k4 ? 3840 : 1920, height: k4 ? 2160 : 1080, pix_fmt: "yuv420p", bit_rate: k4 ? "32500000" : undefined },
      { index: 1, codec_type: "audio", codec_name: k4 ? "aac" : "opus", sample_rate: "48000", channels: 2, sample_fmt: "fltp", bit_rate: k4 ? "256000" : undefined },
      ...(k4 ? [] : [{ index: 2, codec_type: "audio", codec_name: "opus", sample_rate: "48000", channels: 6, sample_fmt: "fltp" }, { index: 3, codec_type: "subtitle", codec_name: "subrip" }]),
    ],
  };
}

const opts = { target: DEFAULT_SETTINGS.target, res: DEFAULT_SETTINGS.res, size: DEFAULT_SETTINGS.size, fitMB: 25, quality: "high" as const, loud: false };
const DAY = 86_400_000;
const HISTORY: Job[] = [
  { id: "h1", source: "C:\\Users\\you\\Downloads\\Rain sounds.webm", title: "Rain sounds", opts: { ...opts, target: "to-mp3" }, status: "done", percent: 100, file: "C:\\Users\\you\\Downloads\\Rain sounds for sleeping (10 hours) [mPZkdNFkNps].mp3", outBytes: 576_000_000, archived: true, addedAt: Date.now() - DAY, doneAt: Date.now() - DAY },
  { id: "h2", source: "C:\\Users\\you\\Downloads\\Cooking pasta.webm", title: "Cooking pasta", opts: { ...opts, res: "720" }, status: "done", percent: 100, file: "C:\\Users\\you\\Downloads\\Cooking pasta in 10 minutes [Q4e9vL1zT0s].mp4", outBytes: 38_000_000, archived: true, addedAt: Date.now() - 3 * DAY, doneAt: Date.now() - 3 * DAY },
];

const stops = new Map<string, (reason: string) => void>(); // file and torrent downloads "running" now

mockWindows("main");
mockConvertFileSrc("windows");
// The library's files: silence as long as each one says it is. Its covers aren't "saved", so the drawn ones show.
const art = (a: string, b: string, c: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/><circle cx="96" cy="38" r="19" fill="${c}"/><path d="M0 68l34-26 26 18 30-22 38 30 32-14v36H0z" fill="${b}" opacity=".85"/><path d="M0 80l50-18 40 14 70-20v34H0z" fill="#0006"/></svg>`)}`;
const LIBRARY: Track[] = [
  ["v1", "How rockets land themselves: the physics of propulsive landing explained", "Science Channel", 727, false, art("#243b6b", "#101a33", "#ffd9a0"), 311],
  ["v2", "Cooking pasta in 10 minutes", "Kitchen Stories", 612, false, art("#d2743a", "#7a3216", "#ffe3b0")],
  ["v3", "A quiet walk through Lisbon", "Slow Travel", 1804, false, art("#f3a469", "#3c5a7a", "#fff2d0"), 1500],
  ["v4", "Building a cabin alone in the woods, from the first tree to the first night", "Northern Hands", 2551, false, art("#4e7a58", "#1d3324", "#f6e7b5")],
  ["v5", "Why the sea glows at night", "Deep Blue", 498, false, art("#1c6a86", "#0b2438", "#a7f0e4")],
  ["s1", "Morning jazz session", "Cafe Quartet", 214, true, art("#c9562f", "#4a1c14", "#ffc46b")],
  ["s2", "Paper lanterns", "Mina Sol", 187, true, art("#7a4b8c", "#2a1a44", "#ffb3c7")],
  ["s3", "Night train to nowhere", "The Low Tides", 243, true, art("#22446b", "#0d1626", "#ff8a5c")],
  ["s4", "Lo-fi beats to study and relax to", "Lofi Kitchen", 201, true, art("#5b7f6a", "#22352c", "#ffe7a8")],
  ["s5", "Golden hour", "Mina Sol", 226, true, art("#f0a63c", "#a3421f", "#fff0c4")],
  ["s6", "Rooftop rain", "Lofi Kitchen", 158, true, art("#4a5f8a", "#1b2338", "#cfe0ff")],
].map(([id, title, artist, duration, audio, thumbnail, at], i) => ({
  id, title, artist, duration, audio, thumbnail, at, looked: true, addedAt: Date.now() - i * 60_000, url: `https://www.youtube.com/watch?v=${id}`,
  file: `C:\\Users\\you\\Downloads\\${title}.${audio ? "opus" : "mp4"}`,
  ...(id === "v1" && { captions: true, chapters: [{ at: 0, title: "Why land at all" }, { at: 140, title: "Falling with style" }, { at: 390, title: "The last ten seconds" }, { at: 610, title: "What comes next" }] }),
})) as Track[];
const silence = (seconds: number) => {
  const wav = new Uint8Array(44 + seconds * 8000).fill(128);
  const v = new DataView(wav.buffer);
  "RIFF    WAVEfmt ".split("").forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  "data".split("").forEach((c, i) => v.setUint8(36 + i, c.charCodeAt(0)));
  for (const [at, n] of [[4, wav.length - 8], [16, 16], [24, 8000], [28, 8000], [40, seconds * 8000]]) v.setUint32(at, n, true);
  for (const [at, n] of [[20, 1], [22, 1], [32, 1], [34, 8]]) v.setUint16(at, n, true);
  return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
};
const media = new Map<string, string>();
(window as any).__TAURI_INTERNALS__.convertFileSrc = (path: string) => {
  const t = LIBRARY.find((l) => path === `file/${l.file}`);
  if (!t) return "/nothing";
  if (!media.has(t.id)) media.set(t.id, silence(t.duration!));
  return media.get(t.id);
};
mockIPC((cmd, payload) => {
  const args = payload as Record<string, any>;
  switch (cmd) {
    case "plugin:path|resolve_directory":
      return "C:\\Users\\you\\Downloads";
    case "plugin:path|join":
      return (args.paths as string[]).join("\\");
    case "plugin:fs|read_text_file": // download archive: two of the playlist's videos were downloaded before
      if (!String(args.path).includes("archive-")) throw new Error("not found");
      return [...new TextEncoder().encode("youtube res0\r\nyoutube res2\r\n")];
    case "plugin:app|version":
      return "1.2.1";
    case "plugin:dialog|open":
      if (args.options?.directory) return "C:\\Users\\you\\Videos\\Converted";
      if (JSON.stringify(args.options?.filters ?? "").includes("torrent")) return "C:\\Users\\you\\Downloads\\Sintel.torrent";
      if (JSON.stringify(args.options?.filters ?? "").includes("txt")) return "C:\\Users\\you\\Documents\\links.txt";
      return ["C:\\Users\\you\\Videos\\Holiday trip 2026.mkv", "C:\\Users\\you\\Videos\\Interview 4K.mov", "C:\\Users\\you\\Music\\Morning jazz session.opus"];
    case "plugin:shell|spawn":
      if (args.program === "yt-dlp-update") setTimeout(() => args.onEvent.onmessage({ event: "Terminated", payload: { code: 0, signal: null } }), 800);
      return 4242; // ffmpeg "runs" but never reports back: jobs stay at "Starting…"
    case "ytdlp_copy":
    case "ytdlp_swap":
      return true;
    case "tools_missing":
      return []; // every tool there
    case "file_size":
      return 48_000_000;
    case "web_playing":
      return false;
    case "library_captions":
      return "WEBVTT\n\n00:00.000 --> 12:00.000\nThe engine lights up again,\nand the whole ship slows down.\n";
    case "is_store":
      return false;
    case "is_installed":
      return true;
    case "plugin:updater|check": // open the page with ?update to see the button
      return location.search.includes("update") ? { rid: 1, currentVersion: "1.2.1", version: "1.3.0", rawJson: {} } : null;
    case "finish_conversion":
      return String(args.temp).replace(/\.converting-[0-9a-f]{8}(\.\w+)$/, "$1");
    case "discard_conversion":
      return null;
    case "file_probe": // links ending in a file name are files; anything else is a page for yt-dlp
      return /\.(zip|iso|exe|msi|7z|pdf)([?#]|$)/i.test(args.url)
        ? { name: decodeURIComponent(String(args.url).split(/[?#]/)[0].split("/").pop()!), size: 734_003_200, resumable: !/nores/.test(args.url), page: false }
        : { name: "index.html", resumable: false, page: true };
    case "torrent_inspect":
      return new Promise((resolve) => setTimeout(() => resolve(TORRENT), 1200));
    case "torrent_sharing": // the finished Tears of Steel shares until it has sent its size once
      return [{ id: "11", ratio: 0.42, target: 1, speed: 184_320 }];
    case "set_proxy":
      if (args.url && !/^(https?|socks4a?|socks5h?):\/\//i.test(args.url)) throw "Write it like http://host:port or socks5://host:port";
      return false;
    case "opened_links":
      return [];
    case "file_checksum":
      return "0".repeat(args.digits);
    case "unpack":
      return String(args.path).replace(/\.(zip|7z|rar|tar(\.\w+)?|tgz)$/i, "");
    case "read_link_list":
      return "# my list\nhttps://www.youtube.com/watch?v=res1\nhttps://vimeo.com/76979871\nhttps://mirror.example.org/tools/app-2.1.zip\nmagnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel\n";
    case "file_start":
    case "torrent_start": // "runs" without reporting back (items stay at "Starting…") until stopped, as the real one ends
      return new Promise((_, reject) => stops.set(args.id, reject));
    case "file_stop":
    case "torrent_stop":
      stops.get(args.id)?.(args.discard ? "Canceled" : "Paused");
      stops.delete(args.id);
      return null;
    case "plugin:clipboard-manager|read_text":
      return "https://www.youtube.com/watch?v=abc123";
    case "plugin:shell|execute": {
      const a = args.args as string[];
      if (args.program === "ffprobe") return { code: 0, signal: null, stderr: "", stdout: JSON.stringify(probeOf(String(a.at(-1)))) };
      // Picture albums: yt-dlp finds no video there, gallery-dl finds the pictures.
      const pictures = /imgur\.com\/a\//.test(String(a.at(-1)));
      if (args.program === "gallery-dl")
        return pictures
          ? { code: 0, signal: null, stderr: "", stdout: JSON.stringify([[2, { category: "imgur", album: { title: "Holiday in Lisbon" } }], ...["#2f6f8e", "#8e6f2f", "#6f2f8e"].map((c) => [3, `https://i.imgur.com/${c.slice(1)}.jpg`, {}])]) }
          : { code: 64, signal: null, stderr: "[gallery-dl][error] Unsupported URL\n", stdout: "[]" };
      if (pictures) return { code: 1, signal: null, stdout: "", stderr: "ERROR: Unsupported URL: " + a.at(-1) + "\n" };
      if (a.includes("-J") && a.some((x) => x.includes("429")))
        return {
          code: 1,
          signal: null,
          stdout: "",
          stderr:
            "WARNING: [youtube] x: Unable to download webpage: HTTP Error 429: Too Many Requests\nERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.\n",
        };
      const search = a.find((x) => x.startsWith("ytsearch20:"));
      if (search)
        return { code: 0, signal: null, stderr: "", stdout: JSON.stringify({ _type: "playlist", id: search, title: search.slice(11), entries: SEARCH }) };
      // A link with "/live" in it is a stream broadcasting now.
      if (a.includes("-J") && a.some((x) => /\/live\b/.test(x)))
        return { code: 0, signal: null, stderr: "", stdout: JSON.stringify({ ...INFO, id: "live1", title: "Al Jazeera English | Live", duration: undefined, is_live: true, thumbnail: thumb("#b23a3a") }) };
      if (a.includes("-J") && a.some((x) => x.includes("list=")))
        return { code: 0, signal: null, stderr: "", stdout: JSON.stringify({ _type: "playlist", id: "PL1", title: "Study mix", webpage_url_domain: "youtube.com", playlist_count: SEARCH.length, entries: SEARCH }) };
      const stdout = a.includes("-J") ? JSON.stringify(INFO) : a.includes("--version") ? "2026.10.29" : "yt-dlp is up to date (stable@2026.10.29)";
      return { code: 0, signal: null, stdout, stderr: "" };
    }
    default:
      return null;
  }
});

if (!useStore.getState().items.length) useStore.setState({ items: ITEMS });
if (!useStore.getState().library.some((t) => t.id === "v1")) useStore.setState({ library: LIBRARY });
if (!useStore.getState().conversions.length) useStore.setState({ conversions: HISTORY });
