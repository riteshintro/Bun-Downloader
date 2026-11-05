import { expect, test } from "bun:test";
import { convertArgs, ffmpegError, isTarget, outPath, parseProbe, parseProgress, plan, TARGETS, type ConvertOptions, type Probe } from "./ffmpeg";
import { PRESETS } from "./ytdlp";

// A 10-minute 1080p VP9/Opus download at YouTube-like 2 Mbps.
const fhd: Probe = { duration: 600, bytes: 150e6, kbps: 2000, video: { width: 1920, height: 1080, codec: "vp9" }, audio: { codec: "opus", rate: 48000, channels: 2 } };
const opts: ConvertOptions = { target: "to-mp4", res: "orig", size: "balanced", fitMB: 25, quality: "high", loud: false };
const args = (o: Partial<ConvertOptions> = {}, probe: Probe = fhd) => convertArgs({ source: "D:\\in.mkv", out: "D:\\in.mp4", probe, opts: { ...opts, ...o } });
const s = (o: Partial<ConvertOptions> = {}, probe: Probe = fhd) => args(o, probe).join(" ");

test("target keys never collide with yt-dlp presets", () => {
  expect(Object.keys(PRESETS).some(isTarget)).toBe(false);
  expect(Object.keys(TARGETS).every(isTarget)).toBe(true);
  expect(isTarget("toString")).toBe(false);
});

test("convertArgs: never overwrites, input after -i, output last", () => {
  const a = args({ target: "to-mp3" });
  expect(a).toContain("-n");
  expect(a).not.toContain("-y");
  expect(a[a.indexOf("-i") + 1]).toBe("D:\\in.mkv");
  expect(a.at(-1)).toBe("D:\\in.mp4");
});

test("mp4: 8-bit H.264, album art skipped, bitrate capped near the source's so files don't balloon", () => {
  expect(s()).toContain("-map 0:V:0 -map 0:a:0? -c:v libopenh264 -b:v 4000k -slices 8 -pix_fmt yuv420p"); // 2x a 2 Mbps source
  expect(s()).toContain("-c:a aac -b:a 192k"); // opus can't be copied into H.264 MP4
  expect(s({}, { ...fhd, kbps: 40000 })).toContain("-b:v 5000k"); // a big source: the 1080p table rate
  expect(s({ size: "best" }, { ...fhd, kbps: 40000 })).toContain("-b:v 7500k");
  expect(s({ size: "small" }, { ...fhd, kbps: 40000 })).toContain("-b:v 3000k");
  expect(s({}, { ...fhd, audio: { codec: "aac" } })).toContain("-c:a copy");
  expect(args({}, { ...fhd, audio: undefined })).not.toContain("-c:a");
});

test("mp4 resolution: scales the short side down, never up; portrait too; odd sizes made even", () => {
  expect(s({ res: "720" })).toContain("-vf scale=-2:720");
  expect(s({ res: "720" }, { ...fhd, video: { width: 1080, height: 1920 } })).toContain("-vf scale=720:-2");
  expect(s({ res: "1080" }, { ...fhd, video: { width: 1280, height: 720 } })).not.toContain("-vf");
  expect(s({}, { ...fhd, video: { width: 1279, height: 719 } })).toContain("-vf scale=trunc(iw/2)*2:trunc(ih/2)*2");
  expect(plan(fhd, { ...opts, res: "720" }).vkbps).toBe(1778); // the source cap shrinks with the picture: 2 x 2000 x (720/1080)^2
});

test("mp4 fit under: bitrate from the size budget, smaller picture when it gets tight", () => {
  const p = plan(fhd, { ...opts, size: "fit", fitMB: 25 }); // 25 MB over 10 min: ~317k video
  expect(p.vkbps).toBe(189);
  expect(p.vf).toBe("scale=-2:360");
  expect(p.mb).toBeLessThan(25);
  expect(s({ size: "fit" })).toContain("-c:a aac -b:a 128k");
  expect(plan({ ...fhd, duration: 30 }, { ...opts, size: "fit", fitMB: 50 }).vf).toBeUndefined(); // plenty of room
});

test("trim: -ss/-to before -i, and only the kept part counts", () => {
  const a = args({ trim: { start: 15, end: 150.5 } });
  expect(a.slice(a.indexOf("-ss"), a.indexOf("-i"))).toEqual(["-ss", "15", "-to", "150.5"]);
  expect(plan(fhd, { ...opts, trim: { start: 15, end: 150.5 } }).dur).toBe(135.5);
  expect(args({ trim: { start: 0, end: 600 } })).not.toContain("-ss"); // the whole file
  expect(args({ trim: { start: 50, end: 10 } })).not.toContain("-ss"); // nonsense: ignored
});

test("audio targets: quality, AAC kept as-is only when nothing would change, loudness at a playable rate", () => {
  expect(s({ target: "to-mp3" })).toContain("-map 0:a:0 -c:a libmp3lame -q:a 0");
  expect(s({ target: "to-mp3", quality: "small" })).toContain("-c:a libmp3lame -b:a 128k");
  expect(s({ target: "to-m4a" }, { ...fhd, audio: { codec: "aac" } })).toContain("-c:a copy");
  expect(s({ target: "to-m4a", quality: "standard" }, { ...fhd, audio: { codec: "aac" } })).toContain("-c:a aac -b:a 192k");
  expect(s({ target: "to-mp3", loud: true })).toContain("-af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -c:a libmp3lame");
  expect(s({ target: "to-mp3", loud: true }, { ...fhd, audio: { rate: 96000 } })).toContain("-ar 48000");
  expect(s({ target: "to-flac", loud: true })).not.toContain("loudnorm"); // lossless stays untouched
  expect(s({ target: "to-wav" })).toContain("-c:a pcm_s16le");
  for (const target of ["to-mp3", "to-m4a", "to-wav", "to-flac"] as const) expect(args({ target })).not.toContain("0:V:0");
});

test("plan: size estimates", () => {
  expect(Math.round(plan(fhd, { ...opts, target: "to-mp3", quality: "standard" }).mb)).toBe(14); // 192k x 600 s
  expect(Math.round(plan(fhd, { ...opts, target: "to-wav" }).mb)).toBe(115); // 48 kHz stereo 16-bit
  expect(Math.round(plan(fhd, opts).mb)).toBe(314); // (4000 + 192) x 600 s
});

test("outPath: swaps the last extension, numbers duplicates, or puts it in another folder", () => {
  expect(outPath("D:\\Videos\\clip.final.mkv", "mp3")).toBe("D:\\Videos\\clip.final.mp3");
  expect(outPath("D:\\Videos\\clip.mkv", "mp4", 2)).toBe("D:\\Videos\\clip (2).mp4");
  expect(outPath("D:\\dir.v2\\noext", "wav")).toBe("D:\\dir.v2\\noext.wav");
  expect(outPath("D:\\Videos\\clip.mkv", "mp4", 1, "E:\\Out\\")).toBe("E:\\Out\\clip (1).mp4");
});

test("parseProbe: sizes, bitrates, real video (not album art), first audio stream", () => {
  const p = parseProbe(JSON.stringify({
    format: { duration: "727.120000", size: "2560274", bit_rate: "2046581" },
    streams: [
      { codec_type: "video", codec_name: "mjpeg", width: 500, height: 500, disposition: { attached_pic: 1 } },
      { codec_type: "audio", codec_name: "mp3", sample_rate: "44100", channels: 2, bit_rate: "320000" },
    ],
  }));
  expect(p).toEqual({ duration: 727.12, bytes: 2560274, kbps: 2046.581, video: undefined, audio: { codec: "mp3", rate: 44100, channels: 2, kbps: 320 } });
  expect(parseProbe(JSON.stringify({ format: { duration: "N/A" }, streams: [{ codec_type: "video", codec_name: "vp9", width: 1280, height: 720 }] })))
    .toEqual({ duration: undefined, bytes: undefined, kbps: undefined, video: { width: 1280, height: 720, codec: "vp9" }, audio: undefined });
});

test("parseProgress: percent, eta and size so far; N/A safe; end = 100", () => {
  expect(parseProgress({ out_time_us: "25000000", speed: "2.5x", total_size: "1048576", progress: "continue" }, 100)).toEqual({ percent: 25, speed: "2.5× speed", eta: "0:30", bytes: 1048576 });
  expect(parseProgress({ out_time_us: "N/A", speed: "N/A", total_size: "N/A", progress: "continue" }, 100)).toEqual({ percent: 0, speed: undefined, eta: undefined, bytes: undefined });
  expect(parseProgress({ out_time_us: "120000000", speed: "3x", progress: "continue" }, 100).percent).toBe(100);
  expect(parseProgress({ out_time_us: "50000000", speed: "2x", progress: "end" }, 100)).toMatchObject({ percent: 100, eta: undefined });
});

test("ffmpegError: the cause, in words a person can act on", () => {
  expect(ffmpegError("[vost#0:0/libopenh264 @ 000001] Error while opening encoder\nConversion failed!\n")).toBe("Error while opening encoder");
  expect(ffmpegError("Conversion failed!")).toBe("Conversion failed");
  expect(ffmpegError("File 'D:\\a (1).wav' already exists. Exiting.\nError opening output file D:\\a (1).wav.\n")).toContain("appeared while converting");
  expect(ffmpegError("[out#0/mp4 @ 0] Error writing trailer: No space left on device")).toContain("Not enough free space");
});
