// Converts files on this PC with the bundled ffmpeg (the same LGPL build yt-dlp uses). Pure helpers are unit-tested.
import { exists, remove } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import { formatDuration } from "./format";

export type Target = "to-mp4" | "to-mp3" | "to-m4a" | "to-wav" | "to-flac";
export const TARGETS: Record<Target, { label: string; short: string; ext: string; audio: boolean }> = {
  "to-mp4": { label: "Convert to MP4 (H.264)", short: "MP4", ext: "mp4", audio: false },
  "to-mp3": { label: "Convert to MP3", short: "MP3", ext: "mp3", audio: true },
  "to-m4a": { label: "Convert to M4A", short: "M4A", ext: "m4a", audio: true },
  "to-wav": { label: "Convert to WAV", short: "WAV", ext: "wav", audio: true },
  "to-flac": { label: "Convert to FLAC", short: "FLAC", ext: "flac", audio: true },
};
// Target keys never collide with yt-dlp presets, so a queue item's preset says which kind of job it is.
export const isTarget = (p: string): p is Target => Object.hasOwn(TARGETS, p);

export type Probe = { duration?: number; video?: { width: number; height: number }; acodec?: string };

type ProbeJson = {
  format?: { duration?: string };
  streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; disposition?: { attached_pic?: number } }[];
};

export function parseProbe(json: string): Probe {
  const j: ProbeJson = JSON.parse(json);
  const streams = j.streams ?? [];
  // Album art in MP3/M4A shows up as a one-frame video stream; it isn't video to convert.
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic && s.width && s.height);
  const duration = parseFloat(j.format?.duration ?? "");
  return {
    duration: duration > 0 ? duration : undefined,
    video: v && { width: v.width!, height: v.height! },
    acodec: streams.find((s) => s.codec_type === "audio")?.codec_name,
  };
}

// libopenh264 (this build has no x264) still aims at a bitrate in quality mode; pick one by the frame's short side.
export function videoKbps(v?: { width: number; height: number }) {
  const r = v ? Math.min(v.width, v.height) : 0;
  return r >= 2160 ? 35000 : r >= 1440 ? 16000 : r >= 1080 ? 8000 : r >= 720 ? 5000 : 2500;
}

function codecArgs(target: Target, p: Probe): string[] {
  const aac = (fallback: string[]) => (p.acodec === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", ...fallback]);
  const audio = ["-map", "0:a:0"]; // the stream probe() looked at
  switch (target) {
    case "to-mp4":
      // 0:V skips album art; yuv420p turns 10-bit sources into the 8-bit H.264 every player handles.
      // openh264 only uses more than one core with slices (8 slices: ~2x faster at 1080p on 8 cores).
      return ["-map", "0:V:0", "-map", "0:a:0?", "-c:v", "libopenh264", "-b:v", `${videoKbps(p.video)}k`, "-slices", "8", "-pix_fmt", "yuv420p", ...aac(["-b:a", "192k"]), "-movflags", "+faststart"];
    case "to-mp3":
      return [...audio, "-c:a", "libmp3lame", "-q:a", "0"]; // LAME V0, like the MP3 download preset
    case "to-m4a":
      return [...audio, ...aac(["-b:a", "256k"])];
    case "to-wav":
      return [...audio, "-c:a", "pcm_s16le"];
    case "to-flac":
      return [...audio, "-c:a", "flac"];
  }
}

export function convertArgs(o: { source: string; out: string; target: Target; probe: Probe }) {
  return [
    "-hide_banner", "-nostdin",
    "-loglevel", "error", // stderr then holds only the reason it failed
    "-progress", "pipe:1", "-nostats",
    "-n", // never overwrite; outPath already picked a free name
    "-i", o.source,
    ...codecArgs(o.target, o.probe),
    o.out,
  ];
}

// "D:\a\clip.final.mkv" -> "D:\a\clip.final.mp3", then "D:\a\clip.final (1).mp3", ...
export function outPath(source: string, ext: string, n = 0) {
  return `${source.replace(/\.[^.\\/]*$/, "")}${n ? ` (${n})` : ""}.${ext}`;
}

export type ConvertEvent = { percent: number; speed?: string; eta?: string };

// One `-progress` block (key=value lines ending in progress=continue|end).
export function parseProgress(f: Record<string, string>, duration?: number): ConvertEvent {
  const t = Number(f.out_time_us) / 1e6; // "N/A" -> NaN
  const x = parseFloat(f.speed ?? ""); // "2.41x"
  const end = f.progress === "end";
  return {
    percent: end ? 100 : duration && t > 0 ? Math.min(100, (t / duration) * 100) : 0,
    speed: x > 0 ? `${x.toFixed(1)}× speed` : undefined,
    eta: !end && duration && t > 0 && x > 0 ? formatDuration(Math.max(0, duration - t) / x) : undefined,
  };
}

// ffmpeg 9 prints this for -n on an existing output and then exits 0.
const refused = (stderr: string) => /^File '.*' already exists\. Exiting\.$/m.test(stderr);

// The useful line is the one before ffmpeg's closing "Conversion failed!" / "Error opening output file".
export function ffmpegError(stderr: string) {
  if (refused(stderr)) return "A file with that name appeared while converting. Try again.";
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^Conversion failed!?$/i.test(l));
  return lines.at(-1)?.replace(/^\[[^\]]+\]\s*/, "") || "Conversion failed";
}

export async function probe(file: string): Promise<Probe> {
  const res = await Command.create("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,codec_name,width,height:stream_disposition=attached_pic",
    "-of", "json",
    "-i", file,
  ]).execute();
  if (res.code !== 0) throw new Error("Couldn't read this file. Is it a video or audio file?");
  return parseProbe(res.stdout);
}

// Output names taken by running conversions. ffmpeg creates its file a moment after starting, so without this
// two jobs in one batch (clip.mkv + clip.webm -> MP3) would both pick "clip.mp3" and the second would fail.
const claimed = new Set<string>(); // lowercased: Windows paths are case-insensitive

async function claimFreeName(source: string, ext: string) {
  for (let n = 0; ; n++) {
    const out = outPath(source, ext, n);
    const key = out.toLowerCase();
    if (claimed.has(key)) continue;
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

type ConvertJob = { source: string; target: Target; signal: AbortSignal; onEvent: (e: ConvertEvent) => void };

export async function runConvert(o: ConvertJob) {
  const t = TARGETS[o.target];
  const p = await probe(o.source);
  if (!t.audio && !p.video) throw new Error("This file has no video to convert.");
  if (!p.acodec && t.audio) throw new Error("This file has no audio to convert.");
  const out = await claimFreeName(o.source, t.ext);
  try {
    return await spawnFfmpeg(o, out, p);
  } finally {
    claimed.delete(out.toLowerCase());
  }
}

async function spawnFfmpeg(o: ConvertJob, out: string, p: Probe) {
  // processGroup: kill() takes down ffmpeg for sure (Windows job object), like downloads.
  const cmd = Command.create("ffmpeg", convertArgs({ ...o, out, probe: p }), { processGroup: true });
  let stderr = "";
  let block: Record<string, string> = {};
  cmd.stdout.on("data", (line) => {
    const i = line.indexOf("=");
    if (i < 0) return;
    block[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    if (!block.progress) return;
    if (!o.signal.aborted) o.onEvent(parseProgress(block, p.duration));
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
    return out;
  } catch (err) {
    // Drop the half-written file, unless ffmpeg refused because someone else's file appeared there meanwhile.
    if (!refused(stderr)) await remove(out).catch(() => {});
    throw err;
  } finally {
    o.signal.removeEventListener("abort", kill);
  }
}
