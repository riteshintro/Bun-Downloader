// runConvert end to end with fake ffprobe/ffmpeg processes and fake Rust commands: a finished conversion is renamed
// into place, a failed or canceled one is discarded, and nothing is spawned for a file that can't be converted.
import { beforeEach, expect, mock, test } from "bun:test";

type Call = { cmd: string; args?: unknown };
let calls: Call[] = [];
let scenario: "ok" | "fail" | "hang" = "ok";
let probeJson = "";

const VIDEO = JSON.stringify({
  format: { duration: "10" },
  streams: [
    { index: 0, codec_type: "video", codec_name: "vp9", width: 640, height: 360, pix_fmt: "yuv420p" },
    { index: 1, codec_type: "audio", codec_name: "opus", channels: 2 },
  ],
});
const AUDIO_ONLY = JSON.stringify({ format: { duration: "10" }, streams: [{ index: 0, codec_type: "audio", codec_name: "mp3", channels: 2 }] });

class FakeCommand {
  static create(program: string, args: string[]) {
    return new FakeCommand(program, args);
  }
  private handlers: Record<string, (x: { code: number | null }) => void> = {};
  private out = (_: string) => {};
  private err = (_: string) => {};
  stdout = { on: (_: string, cb: (line: string) => void) => void (this.out = cb) };
  stderr = { on: (_: string, cb: (line: string) => void) => void (this.err = cb) };
  constructor(readonly program: string, readonly args: string[]) {}
  on(event: string, cb: (x: { code: number | null }) => void) {
    this.handlers[event] = cb;
    return this;
  }
  async execute() {
    return { code: 0, stdout: probeJson, stderr: "" };
  }
  async spawn() {
    calls.push({ cmd: "spawn", args: this.args });
    queueMicrotask(() => {
      if (scenario === "ok") {
        for (const l of ["out_time_us=5000000", "speed=2x", "total_size=1234", "progress=continue", "progress=end"]) this.out(l);
        this.handlers.close({ code: 0 });
      } else if (scenario === "fail") {
        this.err("[vost#0:0/libopenh264 @ 0] Error while opening encoder");
        this.err("Conversion failed!");
        this.handlers.close({ code: 1 });
      }
    });
    return { kill: async () => (calls.push({ cmd: "kill" }), this.handlers.close({ code: null })) };
  }
}

// Mocks apply to every test file in the run, so keep the real exports and swap only what runConvert uses.
const realShell = { ...(await import("@tauri-apps/plugin-shell")) };
const realCore = { ...(await import("@tauri-apps/api/core")) };
mock.module("@tauri-apps/plugin-shell", () => ({ ...realShell, Command: FakeCommand }));
mock.module("@tauri-apps/api/core", () => ({
  ...realCore,
  invoke: async (cmd: string, args: { temp: string }) => {
    calls.push({ cmd, args });
    return cmd === "finish_conversion" ? args.temp.replace(/\.converting-[0-9a-f]{8}(\.\w+)$/, "$1") : null;
  },
}));

const { runConvert } = await import("./ffmpeg");
const opts = { target: "to-mp4" as const, res: "orig" as const, size: "balanced" as const, fitMB: 25, quality: "high" as const, loud: false };
const outputOf = () => (calls.find((c) => c.cmd === "spawn")!.args as string[]).at(-1)!;

beforeEach(() => {
  calls = [];
  scenario = "ok";
  probeJson = VIDEO;
});

test("success: written to a temp name, then renamed into place by Rust", async () => {
  const events: number[] = [];
  let temp = "";
  const res = await runConvert({ source: "D:\\v\\a.mkv", opts, signal: new AbortController().signal, onEvent: (e) => events.push(e.percent), onTemp: (t) => (temp = t) });
  expect(outputOf()).toMatch(/^D:\\v\\a\.converting-[0-9a-f]{8}\.mp4$/);
  expect(temp).toBe(outputOf());
  expect(calls.filter((c) => c.cmd.endsWith("_conversion"))).toEqual([{ cmd: "finish_conversion", args: { temp } }]);
  expect(res).toEqual({ file: "D:\\v\\a.mp4", bytes: 1234 });
  expect(events).toEqual([50, 100]);
});

test("failure: the temp file is discarded and the cause is reported", async () => {
  scenario = "fail";
  await expect(runConvert({ source: "D:\\v\\a.mkv", opts, signal: new AbortController().signal, onEvent: () => {} })).rejects.toThrow("Error while opening encoder");
  expect(calls.filter((c) => c.cmd.endsWith("_conversion"))).toEqual([{ cmd: "discard_conversion", args: { temp: outputOf() } }]);
});

test("cancel: ffmpeg is killed and the temp file discarded", async () => {
  scenario = "hang";
  const ac = new AbortController();
  const run = runConvert({ source: "D:\\v\\a.mkv", opts, signal: ac.signal, onEvent: () => {} });
  await new Promise((r) => setTimeout(r, 10));
  ac.abort();
  await expect(run).rejects.toThrow("Canceled");
  expect(calls.map((c) => c.cmd)).toEqual(["spawn", "kill", "discard_conversion"]);
});

test("an audio-only file can't become MP4: nothing is started or left behind", async () => {
  probeJson = AUDIO_ONLY;
  await expect(runConvert({ source: "D:\\v\\a.mp3", opts, signal: new AbortController().signal, onEvent: () => {} })).rejects.toThrow("no video");
  expect(calls).toEqual([]);
});

test("Same format: an audio file is cut into its own format, named after the part", async () => {
  probeJson = AUDIO_ONLY;
  const keep = { ...opts, target: "keep" as const, trim: { start: 2, end: 6 } };
  const res = await runConvert({ source: "D:/v/a.mp3", opts: keep, signal: new AbortController().signal, onEvent: () => {} });
  expect(outputOf()).toMatch(/^D:\/v\/a \(cut 0\.02–0\.06\)\.converting-[0-9a-f]{8}\.mp3$/);
  expect(res.file).toBe("D:/v/a (cut 0.02–0.06).mp3");
});
