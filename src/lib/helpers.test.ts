import { expect, test } from "bun:test";
import { formatBytes, formatDuration } from "./format";
import { estimateSize, friendlyError, lastError, presetsFor, type Info } from "./ytdlp";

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
  expect(presetsFor(video)).toMatchObject({ video: ["best", "1080p", "720p", "compat"], maxRes: 2160 });
  const short = { formats: [{ height: 1920, width: 1080, vcodec: "vp9" }] };
  expect(presetsFor(short)).toMatchObject({ video: ["best", "720p"], maxRes: 1080 }); // no H.264: no "Most compatible"
  expect(presetsFor({ formats: [{ vcodec: "none", acodec: "opus" }] }).video).toEqual([]); // audio-only source
  expect(presetsFor({}).video).toEqual(["best", "1080p", "720p", "compat"]); // playlists: no format info
  expect(presetsFor({}).audio).toEqual(["audio", "mp3", "m4a", "opus", "flac"]);
});

test("estimateSize: H.264 + AAC, Opus, FLAC and the MP3 bitrate", () => {
  expect(estimateSize(video, "compat")).toBe(105 * MB); // the best H.264 (1080p) + AAC, not the 4K AV1
  expect(estimateSize(video, "opus")).toBe(6 * MB); // the Opus stream, moved as it is
  expect(estimateSize(video, "flac")).toBe((900_000 * 100) / 8);
  expect(estimateSize(video, "mp3", "128K")).toBe((128_000 * 100) / 8);
  const vp9 = { formats: [{ height: 1080, width: 1920, vcodec: "vp9", acodec: "none", filesize: 90 * MB }, { vcodec: "none", acodec: "opus", filesize: 6 * MB }] };
  expect(estimateSize(vp9, "compat")).toBe(96 * MB); // no H.264 at all: what its -f falls back to, like Best
});

test("friendlyError: maps common yt-dlp failures", () => {
  const bot = "[youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.";
  expect(friendlyError(bot)).toMatchObject({ needsCookies: true, message: expect.stringContaining("not a bot") });
  expect(friendlyError(bot, { cookies: true }).message).toContain("still wants a sign-in");
  // Cookie-read failures are only claimed when cookies are actually on.
  expect(friendlyError("ERROR: Could not copy Chrome cookie database", { cookies: true }).message).toContain("Couldn't read sign-in cookies");
  expect(friendlyError("ERROR: Could not copy Chrome cookie database").message).not.toContain("Couldn't read sign-in cookies");
  // A 429 warning earlier in stderr survives lastError and wins over the bot-check text.
  const stderr = `WARNING: [youtube] x: Unable to download webpage: HTTP Error 429: Too Many Requests\nERROR: ${bot}\n`;
  expect(lastError(stderr)).toStartWith("HTTP Error 429");
  expect(friendlyError(lastError(stderr)).message).toContain("limiting requests");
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
