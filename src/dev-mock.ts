// Dev-only fake Tauri backend so `bun run dev` renders in a normal browser. Never bundled in the app
// (main.tsx only imports it when running in dev outside Tauri).
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { DEFAULT_SETTINGS, useStore, type Item, type Job } from "@/lib/store";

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
];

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

mockWindows("main");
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
      return "0.1.0";
    case "plugin:dialog|open":
      if (args.options?.directory) return "C:\\Users\\you\\Videos\\Converted";
      return ["C:\\Users\\you\\Videos\\Holiday trip 2026.mkv", "C:\\Users\\you\\Videos\\Interview 4K.mov", "C:\\Users\\you\\Music\\Morning jazz session.opus"];
    case "plugin:shell|spawn":
      return 4242; // ffmpeg "runs" but never reports back: jobs stay at "Starting…"
    case "prepare_tools":
      return true;
    case "is_store":
      return false;
    case "finish_conversion":
      return String(args.temp).replace(/\.converting-[0-9a-f]{8}(\.\w+)$/, "$1");
    case "discard_conversion":
      return null;
    case "plugin:clipboard-manager|read_text":
      return "https://www.youtube.com/watch?v=abc123";
    case "plugin:shell|execute": {
      const a = args.args as string[];
      if (args.program === "ffprobe") return { code: 0, signal: null, stderr: "", stdout: JSON.stringify(probeOf(String(a.at(-1)))) };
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
if (!useStore.getState().conversions.length) useStore.setState({ conversions: HISTORY });
