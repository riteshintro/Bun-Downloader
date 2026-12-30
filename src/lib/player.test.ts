// The offline player and its library, with a pretend <video>.
import { beforeEach, expect, mock, test } from "bun:test";
import type { Track } from "./store";

// The store keeps its state in localStorage, which tests don't have.
const kept = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as Storage;

const { DEFAULT_SETTINGS, isKept, trackOf, useStore } = await import("./store");
const { parseDetails, parseVtt } = await import("./library");
const p = await import("./player");

const track = (id: string, audio = true): Track => ({ id, file: `D:\\${id}.${audio ? "opus" : "mp4"}`, url: "https://www.youtube.com/watch?v=x", title: id, audio, addedAt: 0 });
const songs = ["a", "b", "c", "d"].map((id) => track(id));
const videos = ["v", "w"].map((id) => track(id, false));
const now = () => p.current()?.id;
const ids = () => p.usePlayer.getState().queue.map((t) => t.id).join("");
const video = { currentTime: 0, duration: 100, paused: false, play: mock(async () => {}), pause: mock(() => {}), hasAttribute: () => true, removeAttribute: mock(() => {}), load: mock(() => {}) };

beforeEach(() => {
  p.close();
  useStore.setState({ settings: { ...DEFAULT_SETTINGS }, library: [] });
  Object.assign(video, { currentTime: 0, duration: 100, paused: false });
  video.play.mockClear();
  p.attach(video as unknown as HTMLVideoElement);
});

test("songs follow each other and stop after the last one", () => {
  p.play(songs, 2);
  p.ended();
  expect(now()).toBe("d");
  p.ended();
  expect([now(), p.usePlayer.getState().ended]).toEqual(["d", true]);
});

test("repeat: all goes back to the first, one plays the same again, and Next still moves on", () => {
  p.play(songs, 3);
  useStore.getState().setSettings({ repeat: "all" });
  p.ended();
  expect(now()).toBe("a");
  useStore.getState().setSettings({ repeat: "one" });
  video.currentTime = 100;
  p.ended();
  expect([now(), video.currentTime, video.play.mock.calls.length]).toEqual(["a", 0, 1]);
  p.next();
  expect(now()).toBe("b");
});

test("the next video starts after a countdown, unless it is canceled or turned off", async () => {
  p.play(videos);
  expect(p.usePlayer.getState().open).toBe(true); // songs stay in the bar
  p.ended();
  expect([now(), p.usePlayer.getState().countdown]).toEqual(["v", 5]);
  await new Promise((r) => setTimeout(r, 1100));
  expect(p.usePlayer.getState().countdown).toBe(4);
  p.stopCountdown();
  await new Promise((r) => setTimeout(r, 1100));
  expect([now(), p.usePlayer.getState().countdown]).toEqual(["v", undefined]);
  useStore.getState().setSettings({ autoNext: false });
  p.ended();
  expect(p.usePlayer.getState().countdown).toBeUndefined();
});

test("Previous starts the track over, and goes back from its first seconds", () => {
  p.play(songs, 1);
  video.currentTime = 40;
  p.previous();
  expect([now(), video.currentTime]).toEqual(["b", 0]);
  p.previous();
  expect(now()).toBe("a");
  p.previous();
  expect(now()).toBe("a"); // nothing before the first
});

test("shuffle keeps what plays and every track, and turning it off brings the order back", () => {
  p.play(songs, 1);
  p.setShuffle(true);
  expect([now(), ids()[0], [...ids()].sort().join("")]).toEqual(["b", "b", "abcd"]);
  p.setShuffle(false);
  expect([now(), ids()]).toEqual(["b", "abcd"]);
  expect(p.shuffled([1, 2, 3, 4], 2, () => 0)).toEqual([3, 2, 4, 1]);
});

test("the queue: play next, add, move and remove keep the playing track in place", () => {
  p.play(songs.slice(0, 2));
  p.addToQueue(songs[2], true);
  p.addToQueue(songs[3], false);
  expect([ids(), now()]).toEqual(["acbd", "a"]);
  p.move(0, 2);
  expect([ids(), now()]).toEqual(["cbad", "a"]);
  p.move(3, 0);
  expect([ids(), now()]).toEqual(["dcba", "a"]);
  p.removeAt(0);
  expect([ids(), now()]).toEqual(["cba", "a"]);
  p.removeAt(2); // the one playing: the one before it takes over at the end of the list
  expect([ids(), now()]).toEqual(["cb", "b"]);
  p.removeAt(0);
  p.removeAt(0);
  expect(now()).toBeUndefined();
});

test("a video goes on where it was left, a song and a finished video don't", () => {
  useStore.setState({ library: [...videos, songs[0]] });
  const left = (id: string) => useStore.getState().library.find((t) => t.id === id)?.at;
  p.play(videos);
  video.currentTime = 42.7;
  p.next();
  expect(left("v")).toBe(42);
  video.currentTime = 95;
  p.play([songs[0]]);
  expect(left("w")).toBeUndefined();
  video.currentTime = 50;
  p.close();
  expect(left("a")).toBeUndefined();
});

test("another tab leaves the big view and goes on playing in the bar", () => {
  p.play(videos);
  useStore.setState({ tab: "convert" });
  expect([p.usePlayer.getState().open, now()]).toEqual([false, "v"]);
  p.usePlayer.setState({ open: true });
  useStore.getState().setTab("convert"); // the tab under it
  expect([p.usePlayer.getState().open, now()]).toEqual([false, "v"]);
  useStore.setState({ tab: "download" });
});

test("the library keeps finished films and songs from YouTube only", () => {
  const item = { id: "1", title: "t", status: "done" as const, percent: 100, addedAt: 0 };
  const yes = trackOf({ ...item, url: "https://youtu.be/x", file: "D:\\a.MP3" });
  expect([yes?.audio, yes && isKept(yes)]).toEqual([true, true]);
  expect(isKept(trackOf({ ...item, url: "https://vimeo.com/1", file: "D:\\a.mp4" })!)).toBe(false);
  expect(trackOf({ ...item, url: "https://youtu.be/x", file: "D:\\a.zip" })).toBeUndefined();
  expect(trackOf({ ...item, url: "https://youtu.be/x" })).toBeUndefined();
});

test("a file's details: artist from the file or its stream, chapters, captions", () => {
  expect(
    parseDetails(JSON.stringify({
      format: { duration: "19.014", tags: { artist: "jawed" } },
      streams: [{ codec_type: "video" }, { codec_type: "subtitle" }],
      chapters: [{ start_time: "0.0", tags: { title: "Intro" } }, { start_time: "5.0" }],
    })),
  ).toEqual({ artist: "jawed", duration: 19.014, chapters: [{ at: 0, title: "Intro" }, { at: 5, title: "Chapter 2" }], captions: true });
  expect(parseDetails(JSON.stringify({ format: { duration: "3" }, streams: [{ codec_type: "audio", tags: { ARTIST: "Queen" } }] }))).toEqual({ artist: "Queen", duration: 3, chapters: undefined, captions: undefined });
});

test("captions from WebVTT, with and without hours", () => {
  expect(parseVtt("WEBVTT\r\n\r\n00:00.500 --> 00:02.000\r\nHello\r\nthere\r\n\r\n01:00:01.000 --> 01:00:02.500 align:start\r\nLate\r\n")).toEqual([
    { from: 0.5, to: 2, text: "Hello\nthere" },
    { from: 3601, to: 3602.5, text: "Late" },
  ]);
});
