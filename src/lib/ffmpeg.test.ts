import { expect, test } from "bun:test";
import { convertArgs, ffmpegError, isTarget, outPath, parseProbe, parseProgress, TARGETS, type Probe } from "./ffmpeg";
import { PRESETS } from "./ytdlp";

const fhd: Probe = { duration: 100, video: { width: 1920, height: 1080 }, acodec: "opus" };
const args = (target: keyof typeof TARGETS, probe: Probe = fhd) => convertArgs({ source: "D:\\in.mkv", out: "D:\\in.mp4", target, probe });

test("target keys never collide with yt-dlp presets", () => {
  expect(Object.keys(PRESETS).some(isTarget)).toBe(false);
  expect(Object.keys(TARGETS).every(isTarget)).toBe(true);
  expect(isTarget("toString")).toBe(false);
});

test("convertArgs: never overwrites, input after -i, output last", () => {
  const a = args("to-mp3");
  expect(a).toContain("-n");
  expect(a).not.toContain("-y");
  expect(a[a.indexOf("-i") + 1]).toBe("D:\\in.mkv");
  expect(a.at(-1)).toBe("D:\\in.mp4");
});

test("convertArgs: mp4 is 8-bit H.264 at a bitrate for its resolution, album art skipped", () => {
  const s = args("to-mp4").join(" ");
  expect(s).toContain("-map 0:V:0 -map 0:a:0?");
  expect(s).toContain("-c:v libopenh264 -b:v 8000k -slices 8 -pix_fmt yuv420p");
  expect(s).toContain("-c:a aac -b:a 192k"); // opus isn't copied into H.264 MP4
  expect(args("to-mp4", { ...fhd, video: { width: 1080, height: 1920 } }).join(" ")).toContain("-b:v 8000k"); // vertical = short side
  expect(args("to-mp4", { ...fhd, video: { width: 3840, height: 2160 } }).join(" ")).toContain("-b:v 35000k");
  expect(args("to-mp4", { ...fhd, video: { width: 640, height: 360 } }).join(" ")).toContain("-b:v 2500k");
});

test("convertArgs: AAC is copied untouched into m4a/mp4, re-encoded otherwise", () => {
  const aac = { ...fhd, acodec: "aac" };
  expect(args("to-m4a", aac).join(" ")).toContain("-map 0:a:0 -c:a copy");
  expect(args("to-mp4", aac).join(" ")).toContain("-c:a copy");
  expect(args("to-m4a").join(" ")).toContain("-c:a aac -b:a 256k");
});

test("convertArgs: audio targets map only the audio stream", () => {
  for (const t of ["to-mp3", "to-m4a", "to-wav", "to-flac"] as const) {
    const a = args(t);
    expect(a.slice(a.indexOf("-map"), a.indexOf("-map") + 2)).toEqual(["-map", "0:a:0"]);
    expect(a).not.toContain("0:V:0");
  }
  expect(args("to-mp3").join(" ")).toContain("libmp3lame -q:a 0");
  expect(args("to-wav")).toContain("pcm_s16le");
});

test("outPath: swaps the last extension, numbers duplicates", () => {
  expect(outPath("D:\\Videos\\clip.final.mkv", "mp3")).toBe("D:\\Videos\\clip.final.mp3");
  expect(outPath("D:\\Videos\\clip.mkv", "mp4", 2)).toBe("D:\\Videos\\clip (2).mp4");
  expect(outPath("D:\\dir.v2\\noext", "wav")).toBe("D:\\dir.v2\\noext.wav");
});

test("parseProbe: duration, real video (not album art), first audio codec", () => {
  const p = parseProbe(JSON.stringify({
    format: { duration: "727.120000" },
    streams: [
      { codec_type: "video", codec_name: "mjpeg", width: 500, height: 500, disposition: { attached_pic: 1 } },
      { codec_type: "audio", codec_name: "mp3" },
    ],
  }));
  expect(p).toEqual({ duration: 727.12, video: undefined, acodec: "mp3" });
  expect(parseProbe(JSON.stringify({ format: { duration: "N/A" }, streams: [{ codec_type: "video", width: 1280, height: 720, disposition: { attached_pic: 0 } }] })))
    .toEqual({ duration: undefined, video: { width: 1280, height: 720 }, acodec: undefined });
});

test("parseProgress: percent and eta from out_time_us and speed; N/A safe; end = 100", () => {
  expect(parseProgress({ out_time_us: "25000000", speed: "2.5x", progress: "continue" }, 100)).toEqual({ percent: 25, speed: "2.5× speed", eta: "0:30" });
  expect(parseProgress({ out_time_us: "N/A", speed: "N/A", progress: "continue" }, 100)).toEqual({ percent: 0, speed: undefined, eta: undefined });
  expect(parseProgress({ out_time_us: "120000000", speed: "3x", progress: "continue" }, 100).percent).toBe(100);
  expect(parseProgress({ out_time_us: "50000000", speed: "2x", progress: "end" }, 100)).toMatchObject({ percent: 100, eta: undefined });
  expect(parseProgress({ out_time_us: "50000000", speed: "2x", progress: "continue" })).toMatchObject({ percent: 0, eta: undefined }); // no duration
});

test("ffmpegError: the cause, not the closing 'Conversion failed!'", () => {
  expect(ffmpegError("[vost#0:0/libopenh264 @ 000001] Error while opening encoder\nConversion failed!\n")).toBe("Error while opening encoder");
  expect(ffmpegError("Conversion failed!")).toBe("Conversion failed");
  expect(ffmpegError("")).toBe("Conversion failed");
  // -n on an existing file (ffmpeg exits 0 here, runConvert must still fail and keep that file)
  expect(ffmpegError("File 'D:\\a (1).wav' already exists. Exiting.\nError opening output file D:\\a (1).wav.\n")).toContain("appeared while converting");
});
