// Thin wrapper around the yt-dlp CLI. Pure helpers (args + line parsing) are unit-tested.
import { Command } from "@tauri-apps/plugin-shell";
import { NO_CONFIG, toolsDir, ytDlp } from "./deps";
import { formatBytes, formatDuration } from "./format";

export type Preset = "best" | "1080p" | "720p" | "compat" | "audio" | "mp3" | "m4a" | "opus" | "flac";
export type Cookies = "none" | "chrome" | "edge" | "firefox" | "brave";
// MP3's quality: "0" is LAME's best variable bitrate (about 245 kbps), the others a fixed bitrate.
export type Mp3Quality = "0" | "320K" | "256K" | "192K" | "128K";
export const MP3_QUALITIES: { value: Mp3Quality; label: string; kbps: number }[] = [
  { value: "0", label: "Best (VBR)", kbps: 245 },
  { value: "320K", label: "320 kbps", kbps: 320 },
  { value: "256K", label: "256 kbps", kbps: 256 },
  { value: "192K", label: "192 kbps", kbps: 192 },
  { value: "128K", label: "128 kbps", kbps: 128 },
];

// Quality first: yt-dlp's default sort (resolution, fps, HDR, codec, bitrate) with no container preference.
// Streams are copied, never re-encoded; MP4 holds VP9/AV1/Opus fine. Caps only limit resolution.
const VIDEO = ["-f", "bv*+ba/b", "--merge-output-format", "mp4"];
export const PRESETS: Record<Preset, { label: string; args: string[] }> = {
  best: { label: "Best quality (MP4)", args: VIDEO },
  "1080p": { label: "Up to 1080p (MP4)", args: [...VIDEO, "-S", "res:1080"] },
  "720p": { label: "Up to 720p (MP4)", args: [...VIDEO, "-S", "res:720"] },
  // H.264 video with AAC sound, picked as the site has them (nothing converted): what video editors, older TVs and
  // most phones open as it is. Falls back to the best there is when the site has no such pair.
  compat: {
    label: "Most compatible (H.264 + AAC)",
    args: [
      "-f",
      "bv*[vcodec~='^(avc|h264)']+ba[acodec~='^(mp4a|aac)']/b[vcodec~='^(avc|h264)'][acodec~='^(mp4a|aac)']/bv*[vcodec~='^(avc|h264)']+ba/bv*+ba/b",
      "--merge-output-format", "mp4",
    ],
  },
  audio: { label: "Best audio (original, no conversion)", args: ["-f", "ba/b", "-x"] },
  mp3: { label: "Audio only (MP3)", args: ["-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", "0"] },
  m4a: { label: "Audio only (M4A)", args: ["-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a"] },
  // Opus sound is only moved into the .opus file, not converted (YouTube's usually is Opus already).
  opus: { label: "Audio only (Opus)", args: ["-f", "ba/b", "-x", "--audio-format", "opus"] },
  flac: { label: "Audio only (FLAC)", args: ["-f", "ba/b", "-x", "--audio-format", "flac"] },
};

export const isAudioPreset = (p: Preset) => p === "audio" || p === "mp3" || p === "m4a" || p === "opus" || p === "flac";

// Output names never collide across preset families. With one shared name, yt-dlp treated an existing file as
// "already downloaded": a 720p re-download reported the old Best file as done, and an audio job (-x) took a video
// of the same link as its input and deleted it after extracting. Video names carry their real height, so Best and
// "Up to 1080p" share a name only when they pick the same streams; the H.264 pick has its own (an AV1 1080p file
// would otherwise pass for it); audio names can never match a video.
export const OUTPUT = {
  video: "%(title).170B [%(id)s]%(height& {}p|)s.%(ext)s",
  compat: "%(title).170B [%(id)s]%(height& {}p|)s H.264.%(ext)s",
  audio: "%(title).170B [%(id)s] audio.%(ext)s",
};

export const COOKIE_BROWSERS: Cookies[] = ["none", "chrome", "edge", "firefox", "brave"];

// Markers let us tell our progress/file lines apart from anything else yt-dlp prints.
const PROGRESS = "[bdl:progress]";
const POST = "[bdl:post]";
const FILE = "[bdl:file]";
const TITLE = "[bdl:title]";
const THUMB = "[bdl:thumb]";
const PATH = "[bdl:path]";

const ENV = { env: { PYTHONUTF8: "1" } };
// A download: kill() takes down the tool plus any ffmpeg/Node it spawned (Windows job object).
export const RUN = { ...ENV, processGroup: true };

// YouTube sends each stream as one file, which yt-dlp fetches in 10 MiB requests one after another. "dashy" lists
// those requests as pieces, so --concurrent-fragments fetches several at once (what Mister Download Manager does
// with its own engine). Only with more than one connection; the lookup needs it too, as a download reuses its info.
export const YOUTUBE_PIECES = ["--extractor-args", "youtube:formats=dashy"];

export function baseArgs(bin: string, cookies: Cookies, connections = 1, proxy = "") {
  return [
    NO_CONFIG,
    "--ffmpeg-location", bin,
    // Deno is yt-dlp's default but its development ends in 2027; clear it and use the bundled Node LTS.
    "--no-js-runtimes",
    "--js-runtimes", `node:${bin}\\node.exe`,
    "--encoding", "utf-8",
    "--no-playlist",
    ...(connections > 1 ? YOUTUBE_PIECES : []),
    ...(cookies === "none" ? [] : ["--cookies-from-browser", cookies]),
    ...(proxy ? ["--proxy", proxy] : []),
  ];
}

// Cut from the file when SponsorBlock is on: paid spots, self-promotion, "subscribe" reminders, non-music parts of music videos.
export const SPONSOR_CATEGORIES = "sponsor,selfpromo,interaction,music_offtopic";

export function downloadArgs(o: {
  url: string;
  preset: Preset;
  dir: string;
  cookies: Cookies;
  bin: string;
  connections?: number; // pieces fetched at once: YouTube's, and HLS/DASH sites'
  infoFile?: string;
  subs?: string; // language code ("en"): embed its subtitles, auto-generated ones too
  sponsorblock?: boolean;
  archive?: string; // --download-archive file: skip videos it lists, add the ones downloaded
  limit?: number; // bytes a second for this download (0 or missing: none)
  mp3Quality?: Mp3Quality;
  proxy?: string;
}) {
  const audio = isAudioPreset(o.preset);
  const connections = o.connections ?? 4;
  return [
    ...baseArgs(o.bin, o.cookies, connections, o.proxy),
    ...PRESETS[o.preset].args,
    ...(o.preset === "mp3" && o.mp3Quality ? ["--audio-quality", o.mp3Quality] : []), // the later one counts
    // yt-dlp holds each piece it fetches at once under --limit-rate (measured: 4 pieces at 200K ran at ~430 KB/s),
    // so the download's limit is shared out among them.
    ...(o.limit ? ["--limit-rate", String(Math.max(1024, Math.floor(o.limit / Math.max(1, connections))))] : []),
    // Title, artist, date, chapters... into the file. Cover art only for audio: some sites serve video as webm/flv,
    // which can't hold one, and yt-dlp then fails the whole download.
    "--embed-metadata",
    ...(audio ? ["--embed-thumbnail"] : []),
    // The exact code: a pattern like "en.*" also takes machine translations ("en-de" = English from German subs),
    // one request each, and YouTube answers with 429 Too Many Requests.
    ...(o.subs && !audio ? ["--write-subs", "--write-auto-subs", "--sub-langs", o.subs, "--embed-subs"] : []),
    ...(o.sponsorblock ? ["--sponsorblock-remove", SPONSOR_CATEGORIES] : []),
    ...(o.archive ? ["--download-archive", o.archive] : []),
    "-P", o.dir,
    "-o", audio ? OUTPUT.audio : o.preset === "compat" ? OUTPUT.compat : OUTPUT.video,
    "--concurrent-fragments", String(connections),
    "--newline",
    "--progress", // --print implies --quiet; keep progress lines anyway
    "--progress-delta", "0.5",
    // Plus the stream's exact size: with pieces arriving at once, yt-dlp's own estimate jumps (28 MB read as 88 MB).
    "--progress-template", `download:${PROGRESS}%(progress)j\t%(info.filesize,info.filesize_approx|)s`,
    "--progress-template", `postprocess:${POST}%(progress.postprocessor)s`,
    "--print", `after_move:${FILE}%(filepath)s`,
    // The title and picture as the download starts: links added many at once have only their address until then.
    "--print", `before_dl:${TITLE}%(title)s`,
    "--print", `before_dl:${THUMB}%(thumbnail|)s`,
    // Where it writes: a live recording grows in "<this>.part" until Stop and save turns it into an MP4.
    "--print", `before_dl:${PATH}%(filename)s`,
    // Reuse the preview's lookup (skips a second page fetch + JS challenge solve), else look the URL up.
    // "--" so a URL starting with "-" can never be read as an option.
    ...(o.infoFile ? ["--load-info-json", o.infoFile] : ["--", o.url]),
  ];
}

export type YtEvent =
  | { kind: "progress"; percent: number; speed?: string; bps?: number; eta?: string; size?: string }
  | { kind: "post"; step: string }
  | { kind: "file"; path: string }
  | { kind: "title"; title: string }
  | { kind: "thumb"; url: string }
  | { kind: "path"; path: string };

const clean = (s?: string | null) => s?.replace(/\x1b\[[0-9;]*m/g, "").trim() || undefined;

export function parseLine(raw: string): YtEvent | null {
  const line = raw.trim();
  if (line.startsWith(FILE)) return { kind: "file", path: line.slice(FILE.length) };
  if (line.startsWith(POST)) return { kind: "post", step: line.slice(POST.length) };
  if (line.startsWith(TITLE)) return line.length > TITLE.length ? { kind: "title", title: line.slice(TITLE.length) } : null;
  if (line.startsWith(THUMB)) return /^https?:\/\//.test(line.slice(THUMB.length)) ? { kind: "thumb", url: line.slice(THUMB.length) } : null;
  if (line.startsWith(PATH)) return line.length > PATH.length ? { kind: "path", path: line.slice(PATH.length) } : null;
  if (!line.startsWith(PROGRESS)) return null;
  const [json, exact] = line.slice(PROGRESS.length).split("\t");
  try {
    const p = JSON.parse(json);
    const size = Number(exact) || undefined; // the stream's own size, when the site gave it
    const total = p.total_bytes || size || p.total_bytes_estimate;
    const percent =
      p.status === "finished" ? 100 : total ? (p.downloaded_bytes / total) * 100 : parseFloat(clean(p._percent_str) ?? "") || 0;
    const ours = !p.total_bytes && size; // yt-dlp's own time left and size come from its estimate
    return {
      kind: "progress",
      percent: Math.min(100, percent),
      speed: clean(p._speed_str),
      bps: typeof p.speed === "number" ? p.speed : undefined,
      eta: ours ? (p.speed ? formatDuration(Math.max(1, (size - p.downloaded_bytes) / p.speed)) : undefined) : clean(p._eta_str),
      size: clean(p._total_bytes_str) ?? (ours ? formatBytes(size) : clean(p._total_bytes_estimate_str)),
    };
  } catch {
    return null;
  }
}

// yt-dlp prints "ERROR: ..." on stderr; fall back to the last line it printed.
export function lastError(stderr: string) {
  const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  const error = (lines.findLast((l) => l.startsWith("ERROR:")) ?? lines.at(-1) ?? "Download failed").replace(/^ERROR:\s*/, "");
  // A rate limit only shows up as an earlier WARNING; keep it so the cause isn't lost behind the final error.
  return /HTTP Error 429|Too Many Requests/i.test(stderr) && !/429/.test(error) ? `HTTP Error 429 (Too Many Requests). ${error}` : error;
}

export type Info = {
  _type?: "video" | "playlist";
  id: string;
  title: string;
  webpage_url?: string;
  webpage_url_domain?: string;
  thumbnail?: string;
  thumbnails?: { url: string }[];
  uploader?: string;
  channel?: string;
  duration?: number;
  view_count?: number;
  upload_date?: string;
  is_live?: boolean; // broadcasting now: it records until Stop and save, or until the stream ends
  formats?: {
    ext?: string;
    height?: number | null;
    width?: number | null;
    vcodec?: string | null;
    acodec?: string | null;
    fps?: number | null;
    filesize?: number | null;
    filesize_approx?: number | null;
    tbr?: number | null; // kbit/s
  }[];
  playlist_count?: number;
  entries?: Entry[];
};

// A playlist or search result entry (yt-dlp --flat-playlist).
export type Entry = {
  url: string;
  id?: string;
  ie_key?: string; // extractor, e.g. "Youtube"
  title?: string;
  thumbnails?: { url: string }[];
  duration?: number;
  channel?: string;
  uploader?: string;
  view_count?: number;
};

// How yt-dlp's --download-archive names a video: "<extractor> <id>", e.g. "youtube dQw4w9WgXcQ".
export const archiveKey = (e: Pick<Entry, "id" | "ie_key">) => (e.id && e.ie_key ? `${e.ie_key.toLowerCase()} ${e.id}` : undefined);

// A magnet link, or a .torrent file by link or on this PC.
export const isTorrent = (s: string) => /^magnet:\?\S*xt=urn:bt[im]h:/i.test(s.trim()) || /\.torrent([?#]\S*)?$/i.test(s.trim());

export const YOUTUBE = /^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be)\//i;

// Every link in a block of text (one a line, or among other words), each once, in order.
export const linksIn = (text: string) =>
  [...new Set((text.match(/\b(?:https?:\/\/|magnet:\?)\S+/gi) ?? []).map((l) => l.replace(/[)\]>"',.;]+$/, "")))];

// What the link box fetches: a link as-is (adding https:// when it was left off), anything else as a YouTube search.
export function linkOrSearch(text: string) {
  const t = text.trim();
  if (/^https?:\/\/\S+$/i.test(t) || isTorrent(t)) return t;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*$/i.test(t)) return `https://${t}`;
  return `ytsearch20:${t}`;
}
export const searchQuery = (target: string) => (target.startsWith("ytsearch20:") ? target.slice("ytsearch20:".length) : undefined);

export const qualityLabel = (res: number) => (res >= 4320 ? "8K" : res >= 2160 ? "4K" : `${res}p`);

// Which presets make sense for this video. "res" is the short side, like yt-dlp's -S res (so Shorts are 1080p, not 1920p).
export function presetsFor(info: Pick<Info, "formats" | "is_live">) {
  const fmts = info.formats ?? [];
  const res = fmts
    .filter((f) => f.height && f.vcodec !== "none")
    .map((f) => Math.min(f.width ?? f.height!, f.height!));
  const maxRes = res.length ? Math.max(...res) : undefined;
  const audioOnly = fmts.length > 0 && maxRes === undefined && fmts.every((f) => f.vcodec === "none");
  const video: Preset[] = audioOnly
    ? []
    : (["best", "1080p", "720p"] as const).filter((p) => p === "best" || maxRes === undefined || maxRes > parseInt(p));
  if (video.length && (!fmts.length || fmts.some((f) => h264(f.vcodec)))) video.push("compat"); // playlists: no format info
  // A live recording is saved as video (Stop and save makes an MP4 of what it has), never as sound only.
  return { video, audio: info.is_live ? [] : (["audio", "mp3", "m4a", "opus", "flac"] as Preset[]), maxRes };
}

type Format = NonNullable<Info["formats"]>[number];
const resOf = (f: Format) => Math.min(f.width ?? f.height!, f.height!);
const h264 = (c?: string | null) => /^(avc|h264)/.test(c ?? "");
const aac = (c?: string | null) => /^(mp4a|aac)/.test(c ?? "");
// yt-dlp's default codec preference (higher = preferred).
const vcodecRank = (c = "") => (/^av01/.test(c) ? 4 : /^vp0?9/.test(c) ? 3 : /^(hev|hvc|h265)/.test(c) ? 2 : /^(avc|h264)/.test(c) ? 1 : 0);
const acodecRank = (c = "") => (/^(flac|alac)/.test(c) ? 4 : /^opus/.test(c) ? 3 : /^vorbis/.test(c) ? 2 : /^(mp4a|aac)/.test(c) ? 1 : 0);

// Approximate download size for a preset, mirroring yt-dlp's default quality sort (res, fps, codec, bitrate).
// ponytail: approximation of yt-dlp's sorter (ignores HDR/language); shown as "~" in the UI.
export function estimateSize(info: Pick<Info, "formats" | "duration">, preset: Preset, mp3Quality: Mp3Quality = "0"): number | undefined {
  const fmts = info.formats ?? [];
  const dur = info.duration;
  const bytes = (f?: Format) => f && (f.filesize || f.filesize_approx || (f.tbr && dur ? (f.tbr * 1000 * dur) / 8 : undefined));
  const atKbps = (kbps: number) => (dur ? (kbps * 1000 * dur) / 8 : undefined);
  if (preset === "mp3") return atKbps(MP3_QUALITIES.find((q) => q.value === mp3Quality)?.kbps ?? 245); // re-encoded
  if (preset === "flac") return atKbps(900); // ponytail: typical stereo music; FLAC's real size depends on the sound

  const byAudio = (a: Format, b: Format) => acodecRank(b.acodec ?? "") - acodecRank(a.acodec ?? "") || (b.tbr ?? 0) - (a.tbr ?? 0);
  const audio = fmts.filter((f) => f.vcodec === "none" && f.acodec && f.acodec !== "none").sort(byAudio);
  if (preset === "audio") return bytes(audio[0]);
  if (preset === "m4a") return bytes(audio.find((f) => f.ext === "m4a") ?? audio[0]);
  if (preset === "opus") return bytes(audio.find((f) => /^opus/.test(f.acodec ?? "")) ?? audio[0]);

  // "compat" picks like "best" among H.264 videos (and AAC sound), as its -f does; like "best" when there are none.
  const only264 = preset === "compat" && fmts.some((f) => h264(f.vcodec) && f.height);
  const cap = preset === "best" || preset === "compat" ? Infinity : parseInt(preset);
  const fits = (f: Format) => !!f.height && f.vcodec !== "none" && resOf(f) <= cap && (!only264 || h264(f.vcodec));
  const byVideo = (a: Format, b: Format) =>
    resOf(b) - resOf(a) || (b.fps ?? 0) - (a.fps ?? 0) || vcodecRank(b.vcodec ?? "") - vcodecRank(a.vcodec ?? "") || (b.tbr ?? 0) - (a.tbr ?? 0);
  const video = fmts.filter((f) => fits(f) && f.acodec === "none").sort(byVideo)[0];
  const sound = (only264 && audio.find((f) => aac(f.acodec))) || audio[0];
  if (video && sound) {
    const v = bytes(video), a = bytes(sound);
    return v && a ? v + a : undefined;
  }
  return bytes(fmts.filter((f) => fits(f) && f.acodec !== "none").sort(byVideo)[0]); // sites with combined streams only
}

// Turn yt-dlp's error text into something a person can act on.
// `cookies`: whether the user turned on sign-in cookies; cookie-read failures can't happen otherwise.
export function friendlyError(raw: string, { cookies = false } = {}): { message: string; needsCookies?: boolean } {
  if (/HTTP Error 429|Too Many Requests/i.test(raw))
    return {
      message: "YouTube is limiting requests from your internet connection right now. Wait 30 to 60 minutes and try again, or turn on sign-in cookies in Settings (Firefox works best).",
      needsCookies: true,
    };
  if (cookies && /could not copy .*cookie database|failed to decrypt with dpapi|could not find .*cookies database|failed to load cookies/i.test(raw))
    return {
      message: "Couldn't read sign-in cookies from your browser. Chrome and Edge often block this on Windows; pick Firefox in Settings, or close the browser and try again.",
      needsCookies: true,
    };
  if (/sign in to confirm|not a bot|age.?restrict|confirm your age|members.?only|login required|requires authentication/i.test(raw))
    return {
      message: cookies
        ? "YouTube still wants a sign-in. Make sure you're signed in to YouTube in the browser picked in Settings, then try again."
        : "YouTube wants to confirm you're not a bot. Turn on sign-in cookies in Settings (Firefox works best), or wait a while and try again.",
      needsCookies: true,
    };
  if (/unsupported url/i.test(raw)) return { message: "This website isn't supported, or the link isn't a video page." };
  if (/drm/i.test(raw)) return { message: "This video is copy-protected (DRM) and can't be downloaded." };
  if (/private video/i.test(raw)) return { message: "This video is private." };
  if (/video unavailable|has been removed|not available in your country|geo.?restrict/i.test(raw))
    return { message: "This video isn't available. It may have been removed or blocked in your country." };
  if (/getaddrinfo|unable to download webpage|timed out|connection (reset|refused|aborted)|network is unreachable/i.test(raw))
    return { message: "Couldn't reach the website. Check your internet connection and try again." };
  return { message: raw };
}

export async function fetchInfo(url: string, cookies: Cookies, connections = 1, proxy = ""): Promise<Info> {
  const bin = await toolsDir(); // bundled ffmpeg + Node
  const res = await Command.create(await ytDlp(), [...baseArgs(bin, cookies, connections, proxy), "-J", "--flat-playlist", "--", url], ENV).execute();
  if (res.code !== 0) throw new Error(lastError(res.stderr));
  return JSON.parse(res.stdout);
}

export async function runDownload(o: {
  url: string;
  preset: Preset;
  dir: string;
  cookies: Cookies;
  connections?: number;
  infoFile?: string;
  subs?: string;
  sponsorblock?: boolean;
  archive?: string;
  limit?: number;
  mp3Quality?: Mp3Quality;
  proxy?: string;
  signal: AbortSignal;
  onEvent: (e: YtEvent) => void;
}): Promise<string | undefined> {
  const bin = await toolsDir(); // bundled ffmpeg + Node
  let file: string | undefined;
  const { code, stderr } = await runTool(Command.create(await ytDlp(), downloadArgs({ ...o, bin }), RUN), o.signal, (line) => {
    const e = parseLine(line);
    if (e?.kind === "file") file = e.path;
    if (e) o.onEvent(e);
  });
  if (code !== 0) throw new Error(lastError(stderr));
  return file;
}

// Run a downloader (yt-dlp, gallery-dl) to its end, each line it prints to `onLine`. Stopping `signal` kills it with
// whatever it started (ffmpeg, Node: one Windows job object), and rejects with an AbortError.
export async function runTool(cmd: Command<string>, signal: AbortSignal, onLine: (line: string) => void) {
  let stderr = "";
  cmd.stdout.on("data", onLine);
  cmd.stderr.on("data", (line) => (stderr += line + "\n"));
  const closed = new Promise<number | null>((resolve, reject) => {
    cmd.on("close", ({ code }) => resolve(code));
    cmd.on("error", reject);
  });
  const child = await cmd.spawn();
  const kill = () => void child.kill();
  if (signal.aborted) kill();
  signal.addEventListener("abort", kill, { once: true });
  try {
    const code = await closed;
    if (signal.aborted) throw new DOMException("Canceled", "AbortError");
    return { code, stderr };
  } finally {
    signal.removeEventListener("abort", kill);
  }
}
