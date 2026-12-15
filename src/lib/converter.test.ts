// What the Convert tab skips, and the part of a file it keeps.
import { expect, test } from "bun:test";
import { NO_CUT, skipReason, trimOf } from "./converter";
import type { Probe } from "./ffmpeg";

const video: Probe = { duration: 600, bytes: 1e8, video: { index: 0, width: 1920, height: 1080 }, audio: [{ index: 1 }], subs: [] };
const song: Probe = { duration: 200, audio: [{ index: 0 }], subs: [] };

test("trimOf: the End box counts as the full length until it is edited", () => {
  expect(trimOf({ probe: video, trimStart: "0:15" })).toEqual({ start: 15, end: 600 });
  expect(trimOf({ probe: video })).toBeUndefined(); // untouched: the whole file
  expect(trimOf({ probe: video, trimStart: "0:00", trimEnd: "10:00" })).toBeUndefined();
  expect(trimOf({ probe: video, trimEnd: "2:30" })).toEqual({ start: 0, end: 150 });
  expect(trimOf({ probe: video, trimStart: "3:00", trimEnd: "2:30" })).toBeUndefined(); // backwards
});

test("skipReason: Same format needs a cut and a format it can keep", () => {
  expect(skipReason({ path: "D:\\a.mkv", probe: video }, "keep")).toBe(NO_CUT);
  expect(skipReason({ path: "D:\\a.mkv", probe: video, trimStart: "1:00", trimEnd: "2:00" }, "keep")).toBeUndefined();
  expect(skipReason({ path: "D:\\a.opus", probe: song, trimStart: "0:10" }, "keep")).toBeUndefined(); // audio is fine
  expect(skipReason({ path: "D:\\a.mts", probe: video, trimStart: "1:00" }, "keep")).toMatch(/Can't keep this file's format/);
  expect(skipReason({ path: "D:\\a.mkv", probe: { ...video, duration: undefined } }, "keep")).toMatch(/length is unknown/);
  // The others are unchanged.
  expect(skipReason({ path: "D:\\a.mp3", probe: song }, "to-mp4")).toMatch(/Audio only/);
  expect(skipReason({ path: "D:\\a.mkv", probe: video }, "to-mp3")).toBeUndefined();
});
