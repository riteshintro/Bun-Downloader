// Converts files on this PC with the bundled ffmpeg (the same LGPL build yt-dlp uses). Pure helpers are unit-tested.
import { exists, remove } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import { formatDuration } from "./format";

export type Target = "to-mp4" | "to-mp3" | "to-m4a" | "to-wav" | "to-flac";
export const TARGETS: Record<Target, { label: string; short: string; ext: string; audio: boolean; lossless?: boolean; help: string }> = {
  "to-mp4": { label: "MP4 (H.264)", short: "MP4", ext: "mp4", audio: false, help: "H.264 video with AAC sound. Plays on phones, TVs and in any video editor." },
  "to-mp3": { label: "MP3", short: "MP3", ext: "mp3", audio: true, help: "Small, and plays on everything." },
  "to-m4a": { label: "M4A", short: "M4A", ext: "m4a", audio: true, help: "AAC audio. Sounds a bit better than MP3 at the same size." },
  "to-wav": { label: "WAV", short: "WAV", ext: "wav", audio: true, lossless: true, help: "Uncompressed. Best for editing, but files get big." },
  "to-flac": { label: "FLAC", short: "FLAC", ext: "flac", audio: true, lossless: true, help: "Lossless, at about half the size of WAV." },
};
export const isTarget = (p: string): p is Target => Object.hasOwn(TARGETS, p);

export type Res = "orig" | "1080" | "720" | "480";
export type SizeMode = "best" | "balanced" | "small" | "fit";
export type Quality = "high" | "standard" | "small";
export type ConvertOptions = {
  target: Target;
  res: Res; // video: cap on the short side
  size: SizeMode; // video
  fitMB: number; // video, size "fit": each file at most this many MB
  quality: Quality; // MP3 / M4A
  loud: boolean; // MP3 / M4A: even out loudness
  dir?: string; // save here instead of next to the original
  trim?: { start: number; end: number }; // seconds
};

export type Probe = {
  duration?: number;
  bytes?: number;
  kbps?: number; // whole file
  video?: { width: number; height: number; codec?: string };
  audio?: { codec?: string; rate?: number; channels?: number; kbps?: number };
};

type ProbeJson = {
  format?: { duration?: string; size?: string; bit_rate?: string };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    sample_rate?: string;
    channels?: number;
    bit_rate?: string;
    disposition?: { attached_pic?: number };
  }[];
};

const num = (s?: string | number) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export function parseProbe(json: string): Probe {
  const j: ProbeJson = JSON.parse(json);
  const streams = j.streams ?? [];
  // Album art in MP3/M4A shows up as a one-frame video stream; it isn't video to convert.
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic && s.width && s.height);
  const a = streams.find((s) => s.codec_type === "audio");
  const bitRate = num(j.format?.bit_rate);
  const aRate = num(a?.bit_rate);
  return {
    duration: num(j.format?.duration),
    bytes: num(j.format?.size),
    kbps: bitRate && bitRate / 1000,
    video: v && { width: v.width!, height: v.height!, codec: v.codec_name },
    audio: a && { codec: a.codec_name, rate: num(a.sample_rate), channels: num(a.channels), kbps: aRate && aRate / 1000 },
  };
}

// H.264 bitrate by the output's short side. libopenh264 (this build has no x264) aims at it even in quality mode.
const tableKbps = (short: number) => (short >= 2160 ? 20000 : short >= 1440 ? 10000 : short >= 1080 ? 5000 : short >= 720 ? 2800 : short >= 480 ? 1400 : 900);
const SIZE_FACTOR = { best: 1.5, balanced: 1, small: 0.6 };
const MP3_KBPS = { high: 245, standard: 192, small: 128 }; // high = LAME V0, like the MP3 download preset
const M4A_KBPS = { high: 256, standard: 192, small: 128 };

export type Plan = {
  dur: number; // seconds that will be converted
  trim?: { start: number; end: number };
  vf?: string;
  vkbps?: number;
  audioArgs: string[];
  mb: number; // estimated output size
};

// Everything about one conversion that depends on the file: used for the estimate shown before converting AND for
// the real ffmpeg arguments, so the two always agree.
export function plan(p: Probe, o: ConvertOptions): Plan {
  const full = p.duration ?? 0;
  const t = o.trim;
  const trim = t && t.start >= 0 && t.end > t.start && (!full || t.end <= full + 0.5) && (t.start > 0 || t.end < full) ? t : undefined;
  const dur = trim ? trim.end - trim.start : full;

  if (o.target === "to-mp4") {
    const v = p.video ?? { width: 0, height: 0 };
    const short = Math.min(v.width, v.height);
    let cap = o.res === "orig" ? short : Math.min(short, Number(o.res));
    let vkbps: number;
    let akbps = 192;
    let audioArgs = p.audio?.codec === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"];
    if (o.size === "fit") {
      akbps = 128;
      audioArgs = ["-c:a", "aac", "-b:a", "128k"];
      // 5% under the limit leaves room for the container.
      vkbps = Math.max(100, (o.fitMB * 8000 * 0.95) / Math.max(1, dur) - (p.audio ? akbps : 0));
      // At low bitrates a smaller picture looks better than a blocky big one.
      cap = Math.min(cap, vkbps < 600 ? 360 : vkbps < 1200 ? 480 : vkbps < 2500 ? 720 : vkbps < 4500 ? 1080 : Infinity);
    } else {
      // Sources from YouTube & co. are VP9/AV1 at low bitrates; H.264 needs about twice that for the same look, and
      // more would only make the file bigger than the original for nothing.
      const pixels = short ? (cap / short) ** 2 : 1;
      const fromSource = p.kbps ? p.kbps * 2 * pixels : Infinity;
      vkbps = Math.max(300, Math.min(tableKbps(cap), fromSource) * SIZE_FACTOR[o.size]);
    }
    vkbps = Math.round(vkbps);
    const odd = v.width % 2 || v.height % 2;
    const vf = cap < short ? (v.width >= v.height ? `scale=-2:${cap}` : `scale=${cap}:-2`) : odd ? "scale=trunc(iw/2)*2:trunc(ih/2)*2" : undefined;
    const audioOut = !p.audio ? 0 : audioArgs[1] === "copy" ? (p.audio.kbps ?? akbps) : akbps;
    return { dur, trim, vf, vkbps, audioArgs: p.audio ? audioArgs : [], mb: ((vkbps + audioOut) * dur) / 8000 };
  }

  const a = p.audio ?? {};
  const loud = o.loud && (o.target === "to-mp3" || o.target === "to-m4a");
  // loudnorm works at 192 kHz inside; bring the result back to the source rate (MP3 tops out at 48 kHz).
  const af = loud ? ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", String(a.rate && a.rate <= 48000 ? a.rate : 48000)] : [];
  const pcm = ((a.rate ?? 44100) * (a.channels ?? 2) * 16) / 1000;
  let kbps: number;
  let audioArgs: string[];
  switch (o.target) {
    case "to-mp3":
      kbps = MP3_KBPS[o.quality];
      audioArgs = [...af, "-c:a", "libmp3lame", ...(o.quality === "high" ? ["-q:a", "0"] : ["-b:a", `${kbps}k`])];
      break;
    case "to-m4a": {
      const copy = a.codec === "aac" && o.quality === "high" && !loud; // already AAC: keep it untouched
      kbps = copy ? (a.kbps ?? M4A_KBPS.high) : M4A_KBPS[o.quality];
      audioArgs = copy ? ["-c:a", "copy"] : [...af, "-c:a", "aac", "-b:a", `${kbps}k`];
      break;
    }
    case "to-wav":
      kbps = pcm;
      audioArgs = ["-c:a", "pcm_s16le"];
      break;
    default:
      kbps = pcm * 0.6; // FLAC is usually 50-70% of WAV
      audioArgs = ["-c:a", "flac"];
  }
  return { dur, trim, audioArgs, mb: (kbps * dur) / 8000 };
}

const secs = (n: number) => String(Math.round(n * 1000) / 1000);

export function convertArgs(o: { source: string; out: string; probe: Probe; opts: ConvertOptions }) {
  const pl = plan(o.probe, o.opts);
  return [
    "-hide_banner", "-nostdin",
    "-loglevel", "error", // stderr then holds only the reason it failed
    "-progress", "pipe:1", "-nostats",
    "-n", // never overwrite; claimFreeName already picked a free name
    ...(pl.trim ? ["-ss", secs(pl.trim.start), "-to", secs(pl.trim.end)] : []), // before -i: fast and exact
    "-i", o.source,
    ...(o.opts.target === "to-mp4"
      ? [
          // 0:V skips album art; yuv420p turns 10-bit sources into the 8-bit H.264 every player handles.
          // openh264 only uses more than one core with slices (8 slices: ~2x faster at 1080p on 8 cores).
          "-map", "0:V:0", "-map", "0:a:0?",
          ...(pl.vf ? ["-vf", pl.vf] : []),
          "-c:v", "libopenh264", "-b:v", `${pl.vkbps}k`, "-slices", "8", "-pix_fmt", "yuv420p",
          ...pl.audioArgs,
          "-movflags", "+faststart",
        ]
      : ["-map", "0:a:0", ...pl.audioArgs]), // the stream probe() looked at
    o.out,
  ];
}

// "D:\a\clip.final.mkv" -> "D:\a\clip.final.mp3", then "D:\a\clip.final (1).mp3", ... or the same name in `dir`.
export function outPath(source: string, ext: string, n = 0, dir?: string) {
  const stem = source.replace(/\.[^.\\/]*$/, "");
  const base = dir ? `${dir.replace(/[\\/]+$/, "")}\\${stem.split(/[\\/]/).pop()}` : stem;
  return `${base}${n ? ` (${n})` : ""}.${ext}`;
}

export type ConvertEvent = { percent: number; speed?: string; eta?: string; bytes?: number };

// One `-progress` block (key=value lines ending in progress=continue|end).
export function parseProgress(f: Record<string, string>, duration?: number): ConvertEvent {
  const t = Number(f.out_time_us) / 1e6; // "N/A" -> NaN
  const x = parseFloat(f.speed ?? ""); // "2.41x"
  const end = f.progress === "end";
  return {
    percent: end ? 100 : duration && t > 0 ? Math.min(100, (t / duration) * 100) : 0,
    speed: x > 0 ? `${x.toFixed(1)}× speed` : undefined,
    eta: !end && duration && t > 0 && x > 0 ? formatDuration(Math.max(0, duration - t) / x) : undefined,
    bytes: num(f.total_size),
  };
}

// ffmpeg 9 prints this for -n on an existing output and then exits 0.
const refused = (stderr: string) => /^File '.*' already exists\. Exiting\.$/m.test(stderr);

// The useful line is the one before ffmpeg's closing "Conversion failed!" / "Error opening output file".
export function ffmpegError(stderr: string) {
  if (refused(stderr)) return "A file with that name appeared while converting. Try again.";
  if (/No space left on device/i.test(stderr)) return "Not enough free space on the drive. Free up some space, then try again.";
  if (/Permission denied/i.test(stderr)) return "Can't save in that folder. Pick another one under Save to.";
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^Conversion failed!?$/i.test(l));
  return lines.at(-1)?.replace(/^\[[^\]]+\]\s*/, "") || "Conversion failed";
}

export async function probe(file: string): Promise<Probe> {
  const res = await Command.create("ffprobe", [
    "-v", "error",
    "-show_entries",
    "format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,sample_rate,channels,bit_rate:stream_disposition=attached_pic",
    "-of", "json",
    "-i", file,
  ]).execute();
  if (res.code !== 0) throw new Error("Couldn't read this file. Is it a video or audio file?");
  return parseProbe(res.stdout);
}

// Output names taken by running conversions. ffmpeg creates its file a moment after starting, so without this
// two jobs in one batch (clip.mkv + clip.webm -> MP3) would both pick "clip.mp3" and the second would fail.
const claimed = new Set<string>(); // lowercased: Windows paths are case-insensitive

async function claimFreeName(source: string, ext: string, dir?: string) {
  for (let n = 0; ; n++) {
    const out = outPath(source, ext, n, dir);
    const key = out.toLowerCase();
    if (claimed.has(key) || key === source.toLowerCase()) continue;
    claimed.add(key); // claim before awaiting, so a job running alongside skips this name
    let taken: boolean;
    try {
      taken = await exists(out);
    } catch (err) {
      claimed.delete(key);
      throw err;
    }
    if (!taken) return out;
    claimed.delete(key);
  }
}

type ConvertJob = { source: string; opts: ConvertOptions; signal: AbortSignal; onEvent: (e: ConvertEvent) => void };

export async function runConvert(o: ConvertJob): Promise<{ file: string; bytes?: number }> {
  const t = TARGETS[o.opts.target];
  const p = await probe(o.source);
  if (!t.audio && !p.video) throw new Error("This file has no video to convert.");
  if (!p.audio && t.audio) throw new Error("This file has no audio to convert.");
  const out = await claimFreeName(o.source, t.ext, o.opts.dir);
  try {
    return await spawnFfmpeg(o, out, p);
  } finally {
    claimed.delete(out.toLowerCase());
  }
}

async function spawnFfmpeg(o: ConvertJob, out: string, p: Probe) {
  const { dur } = plan(p, o.opts);
  // processGroup: kill() takes down ffmpeg for sure (Windows job object), like downloads.
  const cmd = Command.create("ffmpeg", convertArgs({ source: o.source, out, probe: p, opts: o.opts }), { processGroup: true });
  let stderr = "";
  let bytes: number | undefined;
  let block: Record<string, string> = {};
  cmd.stdout.on("data", (line) => {
    const i = line.indexOf("=");
    if (i < 0) return;
    block[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    if (!block.progress) return;
    const e = parseProgress(block, dur);
    bytes = e.bytes ?? bytes;
    if (!o.signal.aborted) o.onEvent(e);
    block = {};
  });
  cmd.stderr.on("data", (line) => (stderr += line + "\n"));
  const closed = new Promise<number | null>((resolve, reject) => {
    cmd.on("close", ({ code }) => resolve(code));
    cmd.on("error", reject);
  });

  const child = await cmd.spawn();
  const kill = () => void child.kill();
  if (o.signal.aborted) kill();
  o.signal.addEventListener("abort", kill, { once: true });
  try {
    const code = await closed;
    if (o.signal.aborted) throw new DOMException("Canceled", "AbortError");
    // -n refusing an existing file exits 0, so check for it too.
    if (code !== 0 || refused(stderr)) throw new Error(ffmpegError(stderr));
    return { file: out, bytes };
  } catch (err) {
    // Drop the half-written file, unless ffmpeg refused because someone else's file appeared there meanwhile.
    if (!refused(stderr)) await remove(out).catch(() => {});
    throw err;
  } finally {
    o.signal.removeEventListener("abort", kill);
  }
}
