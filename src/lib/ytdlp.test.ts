import { expect, test } from "bun:test";
import { downloadArgs, lastError, parseLine, PRESETS } from "./ytdlp";

const base = { url: "https://youtu.be/x", preset: "best" as const, dir: "D:\\Videos", cookies: "none" as const, bin: "C:\\bin" };

test("downloadArgs: url last, behind --, never parsed as an option", () => {
  const a = downloadArgs({ ...base, url: "--exec=calc" });
  expect(a.slice(-2)).toEqual(["--", "--exec=calc"]);
});

test("downloadArgs: wires ffmpeg, bundled Node (Deno cleared), output dir, parallel fragments, preset", () => {
  const a = downloadArgs({ ...base, preset: "mp3" });
  const s = a.join(" ");
  expect(s).toContain("--ffmpeg-location C:\\bin");
  expect(s).toContain("--no-js-runtimes --js-runtimes node:C:\\bin\\node.exe"); // order matters: clear, then enable
  expect(s).toContain("-P D:\\Videos");
  expect(s).toContain("--concurrent-fragments 4");
  expect(a).toContain("--audio-format");
  expect(a).not.toContain("--cookies-from-browser");
});

test("downloadArgs: a saved lookup replaces the URL", () => {
  const a = downloadArgs({ ...base, infoFile: "C:\\cache\\x.info.json" });
  expect(a.slice(-2)).toEqual(["--load-info-json", "C:\\cache\\x.info.json"]);
  expect(a).not.toContain(base.url);
  expect(downloadArgs(base).slice(-2)).toEqual(["--", base.url]);
});

test("presets never trade quality for container: no ext preference, caps only limit resolution", () => {
  const all = Object.values(PRESETS).flatMap((p) => p.args).join(" ");
  expect(all).not.toContain("ext:mp4");
  expect(PRESETS.best.args).not.toContain("-S");
  expect(PRESETS["1080p"].args.join(" ")).toContain("-S res:1080");
  expect(PRESETS.audio.args).not.toContain("--audio-format"); // original stream, no conversion
});

test("downloadArgs: cookies flag only when a browser is picked", () => {
  const a = downloadArgs({ ...base, cookies: "firefox" });
  expect(a[a.indexOf("--cookies-from-browser") + 1]).toBe("firefox");
});

test("parseLine: progress from bytes, ANSI stripped", () => {
  const p = { status: "downloading", downloaded_bytes: 50, total_bytes: 200, _speed_str: "\x1b[0;32m 1.00MiB/s\x1b[0m", _eta_str: " 00:03 ", _total_bytes_str: "200B" };
  expect(parseLine(`[bdl:progress]${JSON.stringify(p)}\r`)).toEqual({ kind: "progress", percent: 25, speed: "1.00MiB/s", eta: "00:03", size: "200B" });
});

test("parseLine: falls back to estimate, then percent string; finished = 100", () => {
  expect(parseLine(`[bdl:progress]${JSON.stringify({ downloaded_bytes: 10, total_bytes_estimate: 40 })}`)).toMatchObject({ percent: 25 });
  expect(parseLine(`[bdl:progress]${JSON.stringify({ _percent_str: " 42.5%" })}`)).toMatchObject({ percent: 42.5 });
  expect(parseLine(`[bdl:progress]${JSON.stringify({ status: "finished", downloaded_bytes: 1, total_bytes: 9 })}`)).toMatchObject({ percent: 100 });
});

test("parseLine: file + postprocess markers; everything else ignored", () => {
  expect(parseLine("[bdl:file]D:\\Videos\\a [x].mp4")).toEqual({ kind: "file", path: "D:\\Videos\\a [x].mp4" });
  expect(parseLine("[bdl:post]Merger")).toEqual({ kind: "post", step: "Merger" });
  expect(parseLine("[youtube] x: Downloading webpage")).toBeNull();
  expect(parseLine("[bdl:progress]{not json")).toBeNull();
});

test("lastError: last ERROR line wins, prefix removed", () => {
  expect(lastError("WARNING: a\nERROR: first\nERROR: Video unavailable\n")).toBe("Video unavailable");
  expect(lastError("something broke\n")).toBe("something broke");
  expect(lastError("")).toBe("yt-dlp failed");
});
