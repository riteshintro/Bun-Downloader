// The bundled ffmpeg really cuts a file in its own format: the part asked for, nothing re-encoded. Skipped when the
// tools aren't downloaded (bun run fetch-binaries).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { convertArgs, parseProbe, probeArgs } from "./ffmpeg";

const BIN = join(import.meta.dir, "../../src-tauri/resources/bin");
const tool = (name: string, args: string[]) => execFileSync(join(BIN, `${name}.exe`), args).toString();
const probe = (file: string) => parseProbe(tool("ffprobe", probeArgs(file)));
const dir = mkdtempSync(join(tmpdir(), "bdl-cut-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.skipIf(!existsSync(join(BIN, "ffmpeg.exe")))("Same format cuts 0:02–0:06 out of an MKV without converting it", () => {
  const src = join(dir, "clip.mkv");
  // 8 s of test picture with a keyframe every second, and a tone.
  tool("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x240:r=25:d=8", "-f", "lavfi", "-i", "sine=f=440:d=8", "-c:v", "mpeg4", "-g", "25", "-c:a", "aac", src]);
  const out = join(dir, "clip (cut 0.02–0.06).mkv");
  const opts = { target: "keep" as const, res: "orig" as const, size: "balanced" as const, fitMB: 25, quality: "high" as const, loud: false, trim: { start: 2, end: 6 } };
  tool("ffmpeg", convertArgs({ source: src, out, probe: probe(src), opts }));
  const p = probe(out);
  expect(p.duration).toBeGreaterThan(3.8);
  expect(p.duration).toBeLessThan(4.3);
  expect(p.video?.codec).toBe("mpeg4"); // copied, not turned into H.264
  expect(p.audio.map((a) => a.codec)).toEqual(["aac"]);
});
