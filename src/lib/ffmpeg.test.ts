import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { convertArgs, cutLabel, ffmpegError, isTarget, MEDIA_EXTS, outExt, outPath, parseProbe, parseProgress, pcmFor, plan, probeError, TARGETS, tempPath, type AudioStream, type ConvertOptions, type Probe } from "./ffmpeg";
import { PRESETS } from "./ytdlp";

const stereoOpus: AudioStream = { index: 1, codec: "opus", rate: 48000, channels: 2, sampleFmt: "fltp" };
// A 10-minute 1080p VP9/Opus download at YouTube-like 2 Mbps.
const fhd: Probe = { duration: 600, bytes: 150e6, kbps: 2000, video: { index: 0, width: 1920, height: 1080, codec: "vp9", pixFmt: "yuv420p" }, audio: [stereoOpus], subs: [] };
// An H.264 camera file: plays everywhere already.
const cam: Probe = { ...fhd, kbps: 16000, video: { index: 0, width: 1920, height: 1080, codec: "h264", pixFmt: "yuv420p", kbps: 15000 }, audio: [{ index: 1, codec: "aac", channels: 2, kbps: 256 }] };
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

test("mp4 from VP9: 8-bit H.264, bitrate capped near the source's so files don't balloon", () => {
  expect(s()).toContain("-map 0:0 -map 0:1 -c:v libopenh264 -b:v 4000k -slices 8 -pix_fmt yuv420p"); // 2x a 2 Mbps source
  expect(s()).toContain("-c:a:0 aac -b:a:0 192k"); // opus can't be copied into H.264 MP4
  expect(s({}, { ...fhd, kbps: 40000 })).toContain("-b:v 5000k"); // a big source: the 1080p table rate
  expect(s({ size: "best" }, { ...fhd, kbps: 40000 })).toContain("-b:v 7500k");
  expect(s({ size: "small" }, { ...fhd, kbps: 40000 })).toContain("-b:v 3000k");
});

test("mp4 from H.264: the picture is copied untouched unless it has to get smaller", () => {
  const a = args({}, cam);
  expect(a.join(" ")).toContain("-c:v copy");
  expect(a).not.toContain("libopenh264");
  expect(a).not.toContain("-vf");
  expect(a.join(" ")).toContain("-c:a:0 copy"); // AAC stays too
  expect(plan(cam, opts)).toMatchObject({ copyVideo: true, vkbps: 15000 });
  expect(s({ size: "best" }, cam)).toContain("-c:v copy");
  expect(s({ size: "small" }, cam)).toContain("libopenh264"); // asked for smaller
  expect(s({ size: "fit" }, cam)).toContain("libopenh264");
  expect(s({ res: "720" }, cam)).toContain("-vf scale=-2:720");
  expect(s({}, { ...cam, video: { ...cam.video!, pixFmt: "yuv420p10le" } })).toContain("libopenh264"); // 10-bit won't play everywhere
  expect(s({ trim: { start: 5, end: 60 } }, cam)).toContain("-c:v copy -avoid_negative_ts make_zero");
});

test("mp4 resolution: scales the short side down, never up; portrait too; odd sizes made even", () => {
  expect(s({ res: "720" })).toContain("-vf scale=-2:720");
  expect(s({ res: "720" }, { ...fhd, video: { ...fhd.video!, width: 1080, height: 1920 } })).toContain("-vf scale=720:-2");
  expect(s({ res: "1080" }, { ...fhd, video: { ...fhd.video!, width: 1280, height: 720 } })).not.toContain("-vf");
  expect(s({}, { ...fhd, video: { ...fhd.video!, width: 1279, height: 719 } })).toContain("-vf scale=trunc(iw/2)*2:trunc(ih/2)*2");
  expect(plan(fhd, { ...opts, res: "720" }).vkbps).toBe(1778); // the source cap shrinks with the picture: 2 x 2000 x (720/1080)^2
});

test("mp4 keeps every audio track and text subtitles; bitrate follows the channel count", () => {
  const multi: Probe = {
    ...fhd,
    audio: [{ index: 1, codec: "aac", channels: 2, kbps: 160 }, { index: 2, codec: "opus", channels: 6 }],
    subs: [{ index: 3, codec: "subrip" }, { index: 4, codec: "hdmv_pgs_subtitle" }],
  };
  const a = s({}, multi);
  expect(a).toContain("-map 0:0 -map 0:1 -map 0:2 -map 0:3 -c:v");
  expect(a).not.toContain("0:4"); // picture subtitles can't go into MP4
  expect(a).toContain("-c:a:0 copy -c:a:1 aac -b:a:1 576k -c:s mov_text");
  const fit = s({ size: "fit" }, multi); // a size limit keeps one track
  expect(fit).toContain("-map 0:1 -map 0:3");
  expect(fit).not.toContain("0:2");
  expect(fit).toContain("-c:a:0 aac -b:a:0 128k");
});

test("mp4 fit under: bitrate from the size budget, smaller picture when it gets tight", () => {
  const p = plan(fhd, { ...opts, size: "fit", fitMB: 25 }); // 25 MB over 10 min: ~189k video next to 128k audio
  expect(p.vkbps).toBe(189);
  expect(p.args).toContain("scale=-2:360");
  expect(p.mb).toBeLessThan(25);
  expect(plan({ ...fhd, duration: 30 }, { ...opts, size: "fit", fitMB: 50 }).args).not.toContain("-vf"); // plenty of room
});

test("trim: -ss/-to before -i, and only the kept part counts", () => {
  const a = args({ trim: { start: 15, end: 150.5 } });
  expect(a.slice(a.indexOf("-ss"), a.indexOf("-i"))).toEqual(["-ss", "15", "-to", "150.5"]);
  expect(plan(fhd, { ...opts, trim: { start: 15, end: 150.5 } }).dur).toBe(135.5);
  expect(args({ trim: { start: 0, end: 600 } })).not.toContain("-ss"); // the whole file
  expect(args({ trim: { start: 50, end: 10 } })).not.toContain("-ss"); // nonsense: ignored
});

test("audio: what's already in the target format is kept as it is", () => {
  const mp3: Probe = { duration: 300, audio: [{ index: 0, codec: "mp3", channels: 2, kbps: 320 }], subs: [] };
  expect(s({ target: "to-mp3" }, mp3)).toContain("-map 0:0 -c:a copy");
  expect(plan(mp3, { ...opts, target: "to-mp3" }).mb).toBe(12); // 320k x 300 s
  expect(s({ target: "to-mp3", quality: "standard" }, mp3)).toContain("-c:a libmp3lame -b:a 192k"); // asked for smaller
  expect(s({ target: "to-mp3", loud: true }, mp3)).toContain("loudnorm");
  const aac: Probe = { ...mp3, audio: [{ index: 0, codec: "aac", channels: 2 }] };
  expect(s({ target: "to-m4a" }, aac)).toContain("-c:a copy");
  expect(s({ target: "to-m4a", quality: "standard" }, aac)).toContain("-c:a aac -b:a 192k");
});

test("audio: quality, loudness at a playable rate, bitrate per channel", () => {
  expect(s({ target: "to-mp3" })).toContain("-map 0:1 -c:a libmp3lame -q:a 0");
  expect(s({ target: "to-mp3", quality: "small" })).toContain("-c:a libmp3lame -b:a 128k");
  expect(s({ target: "to-mp3", loud: true })).toContain("-af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -c:a libmp3lame");
  expect(s({ target: "to-mp3", loud: true }, { ...fhd, audio: [{ ...stereoOpus, rate: 96000 }] })).toContain("-ar 48000");
  expect(s({ target: "to-flac", loud: true })).not.toContain("loudnorm"); // lossless stays untouched
  expect(s({ target: "to-m4a" }, { ...fhd, audio: [{ ...stereoOpus, channels: 6 }] })).toContain("-c:a aac -b:a 768k"); // 5.1
  for (const target of ["to-mp3", "to-m4a", "to-wav", "to-flac"] as const) expect(args({ target })).not.toContain("0:0");
});

test("wav keeps the source's depth: float stays float, 24-bit stays 24-bit", () => {
  expect(pcmFor({ index: 0, sampleFmt: "fltp" }).codec).toBe("pcm_f32le"); // decoded MP3/AAC/Opus: no clipping
  expect(pcmFor({ index: 0, sampleFmt: "s32", bits: 24 }).codec).toBe("pcm_s24le"); // 24-bit FLAC
  expect(pcmFor({ index: 0, sampleFmt: "s32", bits: 32 }).codec).toBe("pcm_s32le");
  expect(pcmFor({ index: 0, sampleFmt: "s16" }).codec).toBe("pcm_s16le");
  expect(s({ target: "to-wav" })).toContain("-c:a pcm_f32le");
  expect(Math.round(plan(fhd, { ...opts, target: "to-wav" }).mb)).toBe(230); // 48 kHz stereo 32-bit x 600 s
});

test("album art comes along into MP3, M4A and FLAC, not WAV", () => {
  const song: Probe = { duration: 200, audio: [{ index: 0, codec: "mp3", channels: 2 }], cover: { index: 1, codec: "mjpeg" }, subs: [] };
  expect(s({ target: "to-m4a" }, song)).toContain("-map 0:0 -map 0:1 -c:a aac -b:a 256k -c:v copy -disposition:v:0 attached_pic");
  expect(s({ target: "to-flac" }, song)).toContain("-map 0:1");
  expect(s({ target: "to-mp3" }, song)).toContain("-map 0:1");
  expect(s({ target: "to-wav" }, song)).not.toContain("0:1");
  expect(s({ target: "to-m4a" }, { ...song, cover: { index: 1, codec: "webp" } })).toContain("-c:v mjpeg");
});

test("plan: size estimates", () => {
  expect(Math.round(plan(fhd, { ...opts, target: "to-mp3", quality: "standard" }).mb)).toBe(14); // 192k x 600 s
  expect(Math.round(plan(fhd, opts).mb)).toBe(314); // (4000 + 192) x 600 s
  expect(Math.round(plan(cam, opts).mb)).toBe(1144); // copied: (15000 + 256) x 600 s
});

test("outPath / tempPath: same name, another folder, temp names Rust accepts", () => {
  expect(outPath("D:\\Videos\\clip.final.mkv", "mp3")).toBe("D:\\Videos\\clip.final.mp3");
  expect(outPath("D:\\dir.v2\\noext", "wav")).toBe("D:\\dir.v2\\noext.wav");
  expect(outPath("D:\\Videos\\clip.mkv", "mp4", "E:\\Out\\")).toBe("E:\\Out\\clip.mp4");
  expect(tempPath("D:\\Videos\\clip.mkv", "mp4", undefined, "0a1b2c3d")).toBe("D:\\Videos\\clip.converting-0a1b2c3d.mp4");
});

test("Same format: every track copied, only the cut part, in the file's own format", () => {
  const keep = { ...opts, target: "keep" as const, trim: { start: 2, end: 6 } };
  const a = convertArgs({ source: "D:\\in.mkv", out: "D:\\in.converting-0a1b2c3d.mkv", probe: fhd, opts: keep });
  expect(a.join(" ")).toContain("-ss 2 -to 6 -i D:\\in.mkv -map 0 -dn -c copy -avoid_negative_ts make_zero D:\\in.converting-0a1b2c3d.mkv");
  const pl = plan(fhd, keep);
  expect(pl.copyVideo).toBe(true); // the keyframe note shows
  expect(pl.dur).toBe(4);
  expect(Math.round(pl.mb)).toBe(1); // 150 MB x 4/600
  // Album art: kept where the format holds it, left out where it would stop the cut (Opus).
  const song: Probe = { duration: 200, bytes: 4e6, audio: [stereoOpus], cover: { index: 1, codec: "mjpeg" }, subs: [] };
  expect(plan(song, keep, "opus").args).toContain("-vn");
  expect(plan(song, keep, "mp3").args).not.toContain("-vn");
  expect(plan(fhd, keep, "webm").args).not.toContain("-vn"); // real video stays
  expect(outExt("keep", "D:\\a\\b.final.MKV")).toBe("mkv");
  expect(outExt("to-mp3", "D:\\a\\b.mkv")).toBe("mp3");
});

test("a cut file is named after its part", () => {
  const label = cutLabel({ start: 15, end: 150.5 });
  expect(label).toBe("cut 0.15–2.30");
  expect(cutLabel({ start: 0, end: 3725 })).toBe("cut 0.00–1.02.05");
  expect(cutLabel(undefined)).toBeUndefined();
  expect(outPath("D:\\Videos\\clip.mkv", "mkv", undefined, label)).toBe("D:\\Videos\\clip (cut 0.15–2.30).mkv");
  expect(tempPath("D:\\Videos\\clip.mkv", "mp4", "E:\\Out", "0a1b2c3d", label)).toBe("E:\\Out\\clip (cut 0.15–2.30).converting-0a1b2c3d.mp4");
});

test("Rust's finish/discard commands accept exactly the converter's output formats", () => {
  const rust = readFileSync(join(import.meta.dir, "../../src-tauri/src/lib.rs"), "utf8");
  const listed = [...(rust.match(/OUTPUT_EXTS: \[&str; \d+\] = \[([^\]]*)\]/)?.[1].matchAll(/"(\w+)"/g) ?? [])].map((m) => m[1]);
  const writes = new Set([...Object.values(TARGETS).map((t) => t.ext).filter(Boolean), ...MEDIA_EXTS]);
  expect(listed.sort()).toEqual([...writes].sort());
});

test("parseProbe: streams by index, real video (not album art), every audio track, subtitles", () => {
  const p = parseProbe(JSON.stringify({
    format: { duration: "727.120000", size: "2560274", bit_rate: "2046581" },
    streams: [
      { index: 0, codec_type: "audio", codec_name: "mp3", sample_rate: "44100", channels: 2, sample_fmt: "fltp", bit_rate: "320000" },
      { index: 1, codec_type: "video", codec_name: "mjpeg", width: 500, height: 500, disposition: { attached_pic: 1 } },
      { index: 2, codec_type: "audio", codec_name: "flac", sample_rate: "96000", channels: 2, sample_fmt: "s32", bits_per_raw_sample: "24" },
      { index: 3, codec_type: "subtitle", codec_name: "subrip" },
    ],
  }));
  expect(p).toEqual({
    duration: 727.12,
    bytes: 2560274,
    kbps: 2046.581,
    video: undefined,
    audio: [
      { index: 0, codec: "mp3", rate: 44100, channels: 2, kbps: 320, sampleFmt: "fltp", bits: undefined },
      { index: 2, codec: "flac", rate: 96000, channels: 2, kbps: undefined, sampleFmt: "s32", bits: 24 },
    ],
    cover: { index: 1, codec: "mjpeg" },
    subs: [{ index: 3, codec: "subrip" }],
  });
});

test("parseProgress: percent, eta and size so far; N/A safe; end = 100", () => {
  expect(parseProgress({ out_time_us: "25000000", speed: "2.5x", total_size: "1048576", progress: "continue" }, 100)).toEqual({ percent: 25, speed: "2.5× speed", eta: "0:30", bytes: 1048576 });
  expect(parseProgress({ out_time_us: "N/A", speed: "N/A", total_size: "N/A", progress: "continue" }, 100)).toEqual({ percent: 0, speed: undefined, eta: undefined, bytes: undefined });
  expect(parseProgress({ out_time_us: "120000000", speed: "3x", progress: "continue" }, 100).percent).toBe(100);
  expect(parseProgress({ out_time_us: "50000000", speed: "2x", progress: "end" }, 100)).toMatchObject({ percent: 100, eta: undefined });
});

test("ffmpegError: the first line that names the cause, in words a person can act on", () => {
  expect(ffmpegError("[vost#0:0/libopenh264 @ 0] Error while opening encoder - maybe incorrect parameters\n[vf#0:0 @ 0] Error while filtering: Invalid argument\nConversion failed!\n"))
    .toBe("Error while opening encoder - maybe incorrect parameters");
  expect(ffmpegError("[out#0/mp4 @ 0] Error opening output files: Invalid argument\n")).toBe("Error opening output files: Invalid argument"); // nothing better
  expect(ffmpegError("")).toBe("Conversion failed");
  expect(ffmpegError("[out#0/mp4 @ 0] Error writing trailer: No space left on device")).toContain("Not enough free space");
  expect(probeError("D:\\gone.mkv: No such file or directory")).toContain("isn't there anymore");
  expect(probeError("D:\\x.txt: Invalid data found when processing input")).toContain("Couldn't read this file");
});
