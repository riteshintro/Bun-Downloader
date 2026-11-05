import { expect, test } from "bun:test";
import { formatBytes, formatDuration } from "./format";
import { estimateSize, friendlyError, presetsFor, type Info } from "./ytdlp";

const MB = 1_000_000;
const video: Pick<Info, "formats" | "duration"> = {
  duration: 100,
  formats: [
    { ext: "webm", height: 1080, width: 1920, vcodec: "vp9", acodec: "none", filesize: 90 * MB },
    { ext: "mp4", height: 1080, width: 1920, vcodec: "avc1", acodec: "none", filesize: 100 * MB },
    { ext: "mp4", height: 2160, width: 3840, vcodec: "av01", acodec: "none", filesize: 400 * MB },
    { ext: "webm", vcodec: "none", acodec: "opus", tbr: 160, filesize: 6 * MB },
    { ext: "m4a", vcodec: "none", acodec: "mp4a", tbr: 128, filesize: 5 * MB },
  ],
};

test("estimateSize: quality-first like yt-dlp (top res, better codec, Opus over AAC)", () => {
  expect(estimateSize(video, "best")).toBe(406 * MB); // 4K AV1 + Opus
  expect(estimateSize(video, "1080p")).toBe(96 * MB); // VP9 beats H.264 at the same res, + Opus
  expect(estimateSize(video, "720p")).toBeUndefined(); // nothing <= 720p and no combined stream
  expect(estimateSize(video, "audio")).toBe(6 * MB); // original Opus
  expect(estimateSize(video, "m4a")).toBe(5 * MB);
  expect(estimateSize(video, "mp3")).toBe((245_000 * 100) / 8);
});

test("estimateSize: combined-only sites and bitrate fallback", () => {
  const combined = { duration: 10, formats: [{ ext: "mp4", height: 720, width: 1280, vcodec: "avc1", acodec: "mp4a", tbr: 800 }] };
  expect(estimateSize(combined, "best")).toBe((800 * 1000 * 10) / 8);
  expect(estimateSize({ formats: [] }, "best")).toBeUndefined();
});

test("presetsFor: hides qualities the video doesn't have; Shorts count as 1080p", () => {
  expect(presetsFor(video)).toMatchObject({ video: ["best", "1080p", "720p"], maxRes: 2160 });
  const short = { formats: [{ height: 1920, width: 1080, vcodec: "vp9" }] };
  expect(presetsFor(short)).toMatchObject({ video: ["best", "720p"], maxRes: 1080 });
  expect(presetsFor({ formats: [{ vcodec: "none", acodec: "opus" }] }).video).toEqual([]); // audio-only source
  expect(presetsFor({}).video).toEqual(["best", "1080p", "720p"]); // playlists: no format info
});

test("friendlyError: maps common yt-dlp failures", () => {
  expect(friendlyError("ERROR: [youtube] x: Sign in to confirm you're not a bot").needsCookies).toBe(true);
  expect(friendlyError("ERROR: Could not copy Chrome cookie database").message).toContain("Close the browser");
  expect(friendlyError("ERROR: Unsupported URL: https://example.com").message).toContain("isn't supported");
  expect(friendlyError("something odd").message).toBe("something odd");
});

test("formatBytes and formatDuration", () => {
  expect(formatBytes(405 * MB)).toBe("386 MB");
  expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
  expect(formatBytes(undefined)).toBeUndefined();
  expect(formatDuration(727)).toBe("12:07");
  expect(formatDuration(3725)).toBe("1:02:05");
  expect(formatDuration(0)).toBeUndefined();
});
