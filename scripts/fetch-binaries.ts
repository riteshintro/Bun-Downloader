// Downloads the tools bundled into the installer (src-tauri/resources/bin -> <install>/bin).
// Runs before `tauri dev` / `tauri build`; does nothing when the files are already there.
// ponytail: Windows x64 only; add macOS/Linux builds of each tool when shipping there.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = join(import.meta.dir, "..", "src-tauri", "resources", "bin");
const TAR = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"); // bsdtar, reads .zip

// Latest Node LTS (yt-dlp needs Node >= 22). Node is used instead of Deno, whose development ends in 2027.
async function nodeLtsZip() {
  const releases: { version: string; lts: string | false }[] = await (await fetch("https://nodejs.org/dist/index.json")).json();
  const lts = releases.find((r) => r.lts);
  if (!lts) throw new Error("no Node LTS release found");
  return `https://nodejs.org/dist/${lts.version}/node-${lts.version}-win-x64.zip`;
}

const TOOLS: { file: string; url: string | (() => Promise<string>); zip?: string[] }[] = [
  { file: "yt-dlp.exe", url: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" },
  // yt-dlp runs YouTube's player JS through a JS runtime to solve its signature challenges.
  { file: "node.exe", url: nodeLtsZip, zip: ["--strip-components", "1", "--include", "*/node.exe"] },
  // LGPL shared build (redistributable): ffmpeg + ffprobe + their DLLs, without ffplay.
  {
    file: "ffmpeg.exe",
    url: "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.0-latest-win64-lgpl-shared-9.0.zip",
    zip: ["--strip-components", "2", "--include", "*/bin/*", "--exclude", "*/bin/ffplay.exe"],
  },
];

mkdirSync(OUT, { recursive: true });

for (const tool of TOOLS) {
  if (existsSync(join(OUT, tool.file))) continue;
  const url = typeof tool.url === "string" ? tool.url : await tool.url();
  console.log("downloading", url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  if (!tool.zip) {
    await Bun.write(join(OUT, tool.file), res);
    continue;
  }
  const dir = mkdtempSync(join(tmpdir(), "ytd-"));
  try {
    const zip = join(dir, "pkg.zip");
    await Bun.write(zip, res);
    const out = join(dir, "out");
    mkdirSync(out);
    const tar = Bun.spawnSync([TAR, "-xf", zip, "-C", out, ...tool.zip]);
    if (tar.exitCode !== 0) throw new Error(`extract failed: ${tar.stderr}`);
    for (const f of readdirSync(out)) copyFileSync(join(out, f), join(OUT, f));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log("bundled tools ready in", OUT);
