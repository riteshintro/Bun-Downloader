// Converts files on this PC with the bundled ffmpeg (the same LGPL build yt-dlp uses). Pure helpers are unit-tested.
// Quality rule: never re-encode what can be kept as it is, never drop tracks, never lower bit depth.
import { invoke } from "@tauri-apps/api/core";
import { Command } from "@tauri-apps/plugin-shell";
import { formatDuration } from "./format";

export type Target = "to-mp4" | "to-mp3" | "to-m4a" | "to-wav" | "to-flac" | "keep";
export const TARGETS: Record<Target, { label: string; short: string; ext: string; audio: boolean; lossless?: boolean; copy?: boolean; help: string }> = {
  "to-mp4": { label: "MP4 (H.264)", short: "MP4", ext: "mp4", audio: false, help: "H.264 video with AAC sound. Plays on phones, TVs and in any video editor." },
  "to-mp3": { label: "MP3", short: "MP3", ext: "mp3", audio: true, help: "Small, and plays on everything." },
  "to-m4a": { label: "M4A", short: "M4A", ext: "m4a", audio: true, help: "AAC audio. Sounds a bit better than MP3 at the same size." },
  "to-wav": { label: "WAV", short: "WAV", ext: "wav", audio: true, lossless: true, help: "Uncompressed, at the source's own bit depth. Best for editing, but files get big." },
  "to-flac": { label: "FLAC", short: "FLAC", ext: "flac", audio: true, lossless: true, help: "Lossless, at about half the size of WAV." },
  // Nothing converted: the part cut out keeps the file's own format, tracks and quality. Its extension is the file's.
  keep: {
    label: "Same format (just cut)",
    short: "Same format",
    ext: "",
    audio: false,
    copy: true,
    help: "No conversion: each file keeps its format and full quality, cut to the part you chose. Takes seconds. A video's cut may start up to a few seconds before Start, at the nearest keyframe.",
  },
};
export const isTarget = (p: string): p is Target => Object.hasOwn(TARGETS, p);

// Video and audio files the converter takes, which are also the formats "Same format" writes.
export const MEDIA_EXTS = ["mp4", "mkv", "webm", "mov", "avi", "m4v", "flv", "wmv", "ts", "3gp", "mp3", "m4a", "aac", "opus", "ogg", "wav", "flac", "wma"];
const AUDIO_EXTS = new Set(["mp3", "m4a", "aac", "opus", "ogg", "wav", "flac", "wma"]);
export const extOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
export const isAudioFile = (path: string) => AUDIO_EXTS.has(extOf(path));
// What a conversion writes: the target's format, or for "Same format" the file's own.
export const outExt = (target: Target, source: string) => TARGETS[target].ext || extOf(source);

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

export type AudioStream = { index: number; codec?: string; rate?: number; channels?: number; kbps?: number; sampleFmt?: string; bits?: number };
export type Probe = {
  duration?: number;
  bytes?: number;
  kbps?: number; // whole file
  video?: { index: number; width: number; height: number; codec?: string; pixFmt?: string; kbps?: number };
  audio: AudioStream[]; // every audio track
  cover?: { index: number; codec?: string }; // album art
  subs: { index: number; codec?: string }[];
};

type ProbeStream = {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  sample_rate?: string;
  channels?: number;
  sample_fmt?: string;
  bits_per_raw_sample?: string;
  bits_per_sample?: number;
  bit_rate?: string;
  disposition?: { attached_pic?: number };
};
type ProbeJson = { format?: { duration?: string; size?: string; bit_rate?: string }; streams?: ProbeStream[] };

const num = (s?: string | number) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const k = (bps?: string) => {
  const n = num(bps);
  return n && n / 1000;
};

export function parseProbe(json: string): Probe {
  const j: ProbeJson = JSON.parse(json);
  const streams = j.streams ?? [];
  // Album art in MP3/M4A shows up as a one-frame video stream; it isn't video to convert.
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic && s.width && s.height);
  const art = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic);
  return {
    duration: num(j.format?.duration),
    bytes: num(j.format?.size),
    kbps: k(j.format?.bit_rate),
    video: v && { index: v.index, width: v.width!, height: v.height!, codec: v.codec_name, pixFmt: v.pix_fmt, kbps: k(v.bit_rate) },
    audio: streams
      .filter((s) => s.codec_type === "audio")
      .map((a) => ({
        index: a.index,
        codec: a.codec_name,
        rate: num(a.sample_rate),
        channels: num(a.channels),
        kbps: k(a.bit_rate),
        sampleFmt: a.sample_fmt,
        bits: num(a.bits_per_raw_sample) ?? num(a.bits_per_sample),
      })),
    cover: art && { index: art.index, codec: art.codec_name },
    subs: streams.filter((s) => s.codec_type === "subtitle").map((s) => ({ index: s.index, codec: s.codec_name })),
  };
}

// H.264 bitrate by the output's short side. libopenh264 (this build has no x264) aims at it even in quality mode.
const tableKbps = (short: number) => (short >= 2160 ? 20000 : short >= 1440 ? 10000 : short >= 1080 ? 5000 : short >= 720 ? 2800 : short >= 480 ? 1400 : 900);
const SIZE_FACTOR: Record<SizeMode, number> = { best: 1.5, balanced: 1, small: 0.6, fit: 1 };
const MP3_KBPS = { high: 245, standard: 192, small: 128 }; // high = LAME V0, like the MP3 download preset
const M4A_PER_CH = { high: 128, standard: 96, small: 64 }; // stereo: 256 / 192 / 128
const AAC_PER_CH = 96; // MP4 sound that has to be re-encoded: 192k stereo, 576k for 5.1
const TEXT_SUBS = new Set(["subrip", "srt", "ass", "ssa", "webvtt", "mov_text", "text"]); // MP4 can't hold picture subtitles
const COVER_TARGETS = new Set<Target>(["to-mp3", "to-m4a", "to-flac"]);
const ch = (a: AudioStream) => a.channels ?? 2;

// WAV at the source's own depth: float stays float (no clipping above 0 dBFS), 24-bit stays 24-bit.
export function pcmFor(a: AudioStream) {
  if (/^(flt|dbl)/.test(a.sampleFmt ?? "")) return { codec: "pcm_f32le", bits: 32 };
  const bits = a.bits ?? (a.sampleFmt?.startsWith("s32") ? 32 : 16);
  return bits > 24 ? { codec: "pcm_s32le", bits: 32 } : bits > 16 ? { codec: "pcm_s24le", bits: 24 } : { codec: "pcm_s16le", bits: 16 };
}

export type Plan = {
  dur: number; // seconds that will be converted
  trim?: { start: number; end: number };
  copyVideo?: boolean; // the picture is kept exactly as it is (a trim then starts at a keyframe)
  vkbps?: number;
  args: string[]; // everything between the input and the output file
  mb: number; // estimated output size
};

// Formats that can hold album art. Opus, OGG, WAV… can't: copying the cover there stops the cut.
const ART_EXTS = new Set(["mp3", "m4a", "flac", "mp4", "m4v", "mov", "mkv"]);

// Everything about one conversion that depends on the file: used for the estimate shown before converting AND for
// the real ffmpeg arguments, so the two always agree. `ext`: the output's format, which "Same format" copies into.
export function plan(p: Probe, o: ConvertOptions, ext = ""): Plan {
  const full = p.duration ?? 0;
  const t = o.trim;
  const trim = t && t.start >= 0 && t.end > t.start && (!full || t.end <= full + 0.5) && (t.start > 0 || t.end < full) ? t : undefined;
  const dur = trim ? trim.end - trim.start : full;

  if (o.target === "keep") {
    // Every track as it is: video, each audio track, subtitles, attachments (an MKV's fonts). Data tracks (timecodes,
    // camera telemetry) stay out: some containers refuse them. Copied video starts at the keyframe before Start.
    const noArt = !p.video && !ART_EXTS.has(ext) ? ["-vn"] : [];
    const args = ["-map", "0", "-dn", ...noArt, "-c", "copy", "-avoid_negative_ts", "make_zero"];
    return { dur, trim, copyVideo: !!p.video, args, mb: ((p.bytes ?? 0) / 1e6) * (full ? dur / full : 1) };
  }

  if (o.target === "to-mp4") {
    const v = p.video ?? { index: 0, width: 0, height: 0 };
    const short = Math.min(v.width, v.height);
    const fit = o.size === "fit";
    let cap = o.res === "orig" ? short : Math.min(short, Number(o.res));

    // Every audio track; AAC is kept as it is. A size limit keeps just the first track.
    const tracks = fit ? p.audio.slice(0, 1) : p.audio;
    let akbps = 0;
    const audioArgs = tracks.flatMap((a, i) => {
      if (!fit && a.codec === "aac") {
        akbps += a.kbps ?? AAC_PER_CH * ch(a);
        return [`-c:a:${i}`, "copy"];
      }
      const kb = fit ? 128 : Math.min(640, AAC_PER_CH * ch(a));
      akbps += kb;
      return [`-c:a:${i}`, "aac", `-b:a:${i}`, `${kb}k`];
    });

    // 8-bit 4:2:0 H.264 already plays everywhere: copy it unless the picture has to get smaller.
    const h264 = v.codec === "h264" && (v.pixFmt === "yuv420p" || v.pixFmt === "yuvj420p");
    const copyVideo = h264 && cap >= short && (o.size === "best" || o.size === "balanced");
    let vkbps: number;
    if (copyVideo) {
      vkbps = v.kbps ?? Math.max(0, (p.kbps ?? 0) - p.audio.reduce((n, a) => n + (a.kbps ?? 0), 0));
    } else if (fit) {
      // 5% under the limit leaves room for the container.
      vkbps = Math.max(100, (o.fitMB * 8000 * 0.95) / Math.max(1, dur) - akbps);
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
    const vf = copyVideo ? undefined : cap < short ? (v.width >= v.height ? `scale=-2:${cap}` : `scale=${cap}:-2`) : odd ? "scale=trunc(iw/2)*2:trunc(ih/2)*2" : undefined;
    const subs = p.subs.filter((s) => TEXT_SUBS.has(s.codec ?? ""));
    const args = [
      "-map", `0:${v.index}`,
      ...tracks.flatMap((a) => ["-map", `0:${a.index}`]),
      ...subs.flatMap((s) => ["-map", `0:${s.index}`]),
      ...(copyVideo
        ? ["-c:v", "copy", ...(trim ? ["-avoid_negative_ts", "make_zero"] : [])]
        : // yuv420p turns 10-bit sources into the 8-bit H.264 every player handles; openh264 only uses more than one
          // core with slices (8 slices: ~2x faster at 1080p on 8 cores).
          [...(vf ? ["-vf", vf] : []), "-c:v", "libopenh264", "-b:v", `${vkbps}k`, "-slices", "8", "-pix_fmt", "yuv420p"]),
      ...audioArgs,
      ...(subs.length ? ["-c:s", "mov_text"] : []),
      "-movflags", "+faststart",
    ];
    return { dur, trim, copyVideo, vkbps, args, mb: ((vkbps + akbps) * dur) / 8000 };
  }

  const a = p.audio[0] ?? { index: 0 };
  const loud = o.loud && (o.target === "to-mp3" || o.target === "to-m4a");
  // loudnorm works at 192 kHz inside; bring the result back to the source rate (MP3 tops out at 48 kHz).
  const af = loud ? ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", String(a.rate && a.rate <= 48000 ? a.rate : 48000)] : [];
  let kbps: number;
  let codec: string[];
  switch (o.target) {
    case "to-mp3": {
      const copy = a.codec === "mp3" && o.quality === "high" && !loud; // already MP3: keep it untouched
      kbps = copy ? (a.kbps ?? MP3_KBPS.high) : MP3_KBPS[o.quality];
      codec = copy ? ["-c:a", "copy"] : [...af, "-c:a", "libmp3lame", ...(o.quality === "high" ? ["-q:a", "0"] : ["-b:a", `${kbps}k`])];
      break;
    }
    case "to-m4a": {
      const copy = a.codec === "aac" && o.quality === "high" && !loud; // already AAC: keep it untouched
      kbps = copy ? (a.kbps ?? M4A_PER_CH.high * ch(a)) : M4A_PER_CH[o.quality] * ch(a);
      codec = copy ? ["-c:a", "copy"] : [...af, "-c:a", "aac", "-b:a", `${kbps}k`];
      break;
    }
    case "to-wav": {
      const pcm = pcmFor(a);
      kbps = ((a.rate ?? 44100) * ch(a) * pcm.bits) / 1000;
      codec = ["-c:a", pcm.codec];
      break;
    }
    default:
      // FLAC keeps 24-bit (and float sources) at 24-bit on its own; about 60% of 24-bit PCM.
      kbps = ((a.rate ?? 44100) * ch(a) * Math.min(24, pcmFor(a).bits) * 0.6) / 1000;
      codec = ["-c:a", "flac"];
  }
  // Album art comes along where the format can hold it.
  const art = p.cover && COVER_TARGETS.has(o.target) ? p.cover : undefined;
  const args = [
    "-map", `0:${a.index}`,
    ...(art ? ["-map", `0:${art.index}`] : []),
    ...codec,
    ...(art ? ["-c:v", art.codec === "mjpeg" || art.codec === "png" ? "copy" : "mjpeg", "-disposition:v:0", "attached_pic"] : []),
  ];
  return { dur, trim, args, mb: (kbps * dur) / 8000 };
}

const secs = (n: number) => String(Math.round(n * 1000) / 1000);

export function convertArgs(o: { source: string; out: string; probe: Probe; opts: ConvertOptions }) {
  const pl = plan(o.probe, o.opts, extOf(o.out));
  return [
    "-hide_banner", "-nostdin",
    "-loglevel", "error", // stderr then holds only the reason it failed
    "-progress", "pipe:1", "-nostats",
    "-n", // never overwrite
    // Before -i: fast, and exact when encoding; a copied video starts at the keyframe before `start`.
    ...(pl.trim ? ["-ss", secs(pl.trim.start), "-to", secs(pl.trim.end)] : []),
    "-i", o.source,
    ...pl.args,
    o.out,
  ];
}

// A cut file is named after the part it keeps, "cut 0.15–2.30" (Windows names can't hold ":").
const clock = (sec: number) => (formatDuration(sec) ?? "0:00").replaceAll(":", ".");
export const cutLabel = (trim?: { start: number; end: number }) => trim && `cut ${clock(trim.start)}–${clock(trim.end)}`;

// "D:\a\clip.final.mkv" -> "D:\a\clip.final.mp3", or the same name in `dir`; with a label, "clip.final (label).mp3".
// Free names ("clip (1).mp3") are picked by finish_conversion in Rust, at the moment the file is ready.
export function outPath(source: string, ext: string, dir?: string, label?: string) {
  const stem = source.replace(/\.[^.\\/]*$/, "") + (label ? ` (${label})` : "");
  return `${dir ? `${dir.replace(/[\\/]+$/, "")}\\${stem.split(/[\\/]/).pop()}` : stem}.${ext}`;
}

// ffmpeg writes here and Rust renames it when done, so a conversion cut short (app closed, crash) never leaves a
// broken file under the real name. Keep the shape in sync with split_temp in src-tauri/src/lib.rs.
export const tempPath = (source: string, ext: string, dir: string | undefined, tag: string, label?: string) =>
  outPath(source, ext, dir, label).replace(/\.([^.]+)$/, `.converting-${tag}.$1`);

const randomTag = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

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

// Lines that only say "something above went wrong".
const GENERIC = /^(Conversion failed!?|Error opening output files?\b.*|Error while (filtering|processing the decoded data)\b.*|Error closing\b.*|Terminating thread\b.*|Nothing was written\b.*)$/i;

// With -loglevel error the first line is the cause; later ones mostly repeat it in general terms.
export function ffmpegError(stderr: string) {
  if (/No space left on device/i.test(stderr)) return "Not enough free space on the drive. Free up some space, then try again.";
  if (/Permission denied/i.test(stderr)) return "Can't save in that folder. Pick another one under Save to.";
  const lines = stderr.split(/\r?\n/).map((l) => l.trim().replace(/^\[[^\]]+\]\s*/, "")).filter(Boolean);
  return lines.find((l) => !GENERIC.test(l)) ?? lines[0] ?? "Conversion failed";
}

export function probeError(stderr: string) {
  if (/No such file or directory/i.test(stderr)) return "This file isn't there anymore. It may have been moved, renamed or deleted.";
  if (/Permission denied/i.test(stderr)) return "Windows won't let the app open this file.";
  return "Couldn't read this file. Is it a video or audio file?";
}

// What ffprobe is asked about a file (parseProbe reads its answer).
export const probeArgs = (file: string) => [
  "-v", "error",
  "-show_entries",
  "format=duration,size,bit_rate:stream=index,codec_type,codec_name,width,height,pix_fmt,sample_rate,channels,sample_fmt,bits_per_raw_sample,bits_per_sample,bit_rate:stream_disposition=attached_pic",
  "-of", "json",
  "-i", file,
];

export async function probe(file: string): Promise<Probe> {
  const res = await Command.create("ffprobe", probeArgs(file)).execute();
  if (res.code !== 0) throw new Error(probeError(res.stderr));
  return parseProbe(res.stdout);
}

type ConvertJob = {
  source: string;
  opts: ConvertOptions;
  signal: AbortSignal;
  onEvent: (e: ConvertEvent) => void;
  onTemp?: (temp: string) => void; // where it is being written, so a crash can be cleaned up next launch
};

export async function runConvert(o: ConvertJob): Promise<{ file: string; bytes?: number }> {
  const t = TARGETS[o.opts.target];
  const p = await probe(o.source);
  if (!t.audio && !t.copy && !p.video) throw new Error("This file has no video to convert.");
  if (t.audio && !p.audio.length) throw new Error("This file has no audio to convert.");
  const temp = tempPath(o.source, outExt(o.opts.target, o.source), o.opts.dir, randomTag(), cutLabel(plan(p, o.opts).trim));
  o.onTemp?.(temp);
  try {
    const bytes = await spawnFfmpeg(o, temp, p);
    const file = await invoke<string>("finish_conversion", { temp });
    return { file, bytes };
  } catch (err) {
    await invoke("discard_conversion", { temp }).catch(() => {});
    throw err;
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
    if (code !== 0) throw new Error(ffmpegError(stderr));
    return bytes;
  } finally {
    o.signal.removeEventListener("abort", kill);
  }
}
