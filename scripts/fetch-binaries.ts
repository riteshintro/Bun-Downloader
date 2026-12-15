// Downloads the tools bundled into the installer (src-tauri/resources/bin -> <install>/bin).
// Runs before `tauri dev` / `tauri build`; does nothing when the files are already there.
// ponytail: Windows x64 only; add macOS/Linux builds of each tool when shipping there.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = join(import.meta.dir, "..", "src-tauri", "resources", "bin");
const SYS32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const TAR = join(SYS32, "tar.exe"); // bsdtar, reads .zip
const CURL = join(SYS32, "curl.exe"); // ships with Windows 10+; Bun's fetch stalled on nodejs.org downloads

function download(url: string, file: string) {
  console.log("downloading", url);
  const r = Bun.spawnSync([CURL, "-fL", "--retry", "3", "-o", file, url], { stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error(`download failed (curl exit ${r.exitCode}): ${url}`);
}

// Latest Node LTS (yt-dlp needs Node >= 22). Node is used instead of Deno, whose development ends in 2027.
async function nodeLtsZip() {
  const releases: { version: string; lts: string | false }[] = await (await fetch("https://nodejs.org/dist/index.json")).json();
  const lts = releases.find((r) => r.lts);
  if (!lts) throw new Error("no Node LTS release found");
  return `https://nodejs.org/dist/${lts.version}/node-${lts.version}-win-x64.zip`;
}

// gallery-dl publishes its Windows exe on Codeberg; the newest version's tag comes from its GitHub mirror.
async function galleryDl() {
  const latest: { tag_name: string } = await (await fetch("https://api.github.com/repos/mikf/gallery-dl/releases/latest")).json();
  return `https://codeberg.org/mikf/gallery-dl/releases/download/${latest.tag_name}/gallery-dl.exe`;
}

const TOOLS: { file: string; url: string | (() => Promise<string>); zip?: string[] }[] = [
  { file: "yt-dlp.exe", url: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" },
  // Image galleries and albums (yt-dlp is for video). A 64-bit exe that carries its own Visual C++ runtime.
  { file: "gallery-dl.exe", url: galleryDl },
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

const fresh = new Set<string>(); // downloaded in this run
for (const tool of TOOLS) {
  if (existsSync(join(OUT, tool.file))) continue;
  fresh.add(tool.file);
  const url = typeof tool.url === "string" ? tool.url : await tool.url();
  if (!tool.zip) {
    download(url, join(OUT, tool.file));
    continue;
  }
  const dir = mkdtempSync(join(tmpdir(), "ytd-"));
  try {
    const zip = join(dir, "pkg.zip");
    download(url, zip);
    const out = join(dir, "out");
    mkdirSync(out);
    const tar = Bun.spawnSync([TAR, "-xf", zip, "-C", out, ...tool.zip]);
    if (tar.exitCode !== 0) throw new Error(`extract failed: ${tar.stderr}`);
    for (const f of readdirSync(out)) copyFileSync(join(out, f), join(OUT, f));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// gallery-dl is GPL-2.0, so the source of the very version bundled ships next to it (THIRD-PARTY-NOTICES.txt).
// A new exe gets its own version's source; the version comes from the exe itself, so the two always match.
const sources = readdirSync(OUT).filter((f) => /^gallery-dl-.+-source\.tar\.gz$/.test(f));
if (fresh.has("gallery-dl.exe")) for (const f of sources.splice(0)) rmSync(join(OUT, f));
if (!sources.length) {
  const version = new TextDecoder().decode(Bun.spawnSync([join(OUT, "gallery-dl.exe"), "--version"]).stdout).trim();
  if (!/^\d+(\.\d+)+$/.test(version)) throw new Error(`couldn't read gallery-dl's version: "${version}"`);
  download(`https://github.com/mikf/gallery-dl/archive/refs/tags/v${version}.tar.gz`, join(OUT, `gallery-dl-${version}-source.tar.gz`));
}

// FFmpeg is LGPL v3 (this build is configured with --enable-version3). Next to it goes FFMPEG-SOURCE.txt: its exact
// version and clear directions to its complete source, which are FFmpeg at the commit the build reports and the build
// scripts that made it (they pin every library built in). Commits, not tags: FFmpeg-Builds prunes old releases.
// Copies of both are kept in resources/sources, outside the app, so the source stays available if those links go.
const directions = join(OUT, "FFMPEG-SOURCE.txt");
if (fresh.has("ffmpeg.exe") || !existsSync(directions)) {
  const gh = async (url: string) => {
    const r = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${url}`);
    return r.json();
  };
  const builds = "https://api.github.com/repositories/292087234"; // FFmpeg-Builds (it moved, so by its id)
  const version = /^ffmpeg version (\S+)/m.exec(new TextDecoder().decode(Bun.spawnSync([join(OUT, "ffmpeg.exe"), "-version"]).stdout))?.[1] ?? "";
  const describe = version.replace(/-\d{8}$/, ""); // "n9.0.2-47-gb204e94e90": its date is the commit's
  const short = /-g([0-9a-f]{7,})$/.exec(describe)?.[1];
  if (!short) throw new Error(`couldn't read FFmpeg's commit from its version "${version}"`);
  const commit: string = (await gh(`https://api.github.com/repos/FFmpeg/FFmpeg/commits/${short}`)).sha;
  let release: { tag_name: string } | undefined;
  for (let page = 1; !release && page <= 5; page++) {
    const releases: { tag_name: string; assets: { name: string }[] }[] = await gh(`${builds}/releases?per_page=30&page=${page}`);
    if (!releases.length) break;
    release = releases.find((r) => r.assets.some((a) => a.name.startsWith(`ffmpeg-${describe}-win64-lgpl-shared`)));
  }
  if (!release) throw new Error(`no FFmpeg-Builds release has ffmpeg-${describe}: download ffmpeg again`);
  const tag = await gh(`${builds}/git/ref/tags/${release.tag_name}`);
  const scripts: string = tag.object.type === "commit" ? tag.object.sha : (await gh(tag.object.url)).object.sha;
  const ffmpegSrc = `https://github.com/FFmpeg/FFmpeg/archive/${commit}.tar.gz`;
  const scriptsSrc = `https://github.com/FFmpeg-Builds/FFmpeg-Builds/archive/${scripts}.tar.gz`;
  writeFileSync(
    directions,
    [
      "FFmpeg, as included in this folder (ffmpeg.exe, ffprobe.exe and the av*.dll, sw*.dll libraries)",
      "",
      `Version: ${describe}, the LGPL "shared" build for 64-bit Windows by FFmpeg-Builds`,
      `(https://github.com/FFmpeg-Builds/FFmpeg-Builds), published as ${release.tag_name}. Not modified.`,
      "License: GNU Lesser General Public License, version 3 or later: https://www.gnu.org/licenses/lgpl-3.0.html",
      "The libraries built into it are each under their own license.",
      "",
      "Its complete source code:",
      `- FFmpeg at this version: https://github.com/FFmpeg/FFmpeg/tree/${commit}`,
      `  download: ${ffmpegSrc}`,
      "- The build scripts that made it, which give the exact version and download address of every library built in:",
      `  https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/${scripts}`,
      `  download: ${scriptsSrc}`,
      "",
      "The FFmpeg libraries are separate DLLs, so you may replace them with your own compatible build.",
      "",
    ].join("\r\n"),
  );
  const keep = join(import.meta.dir, "..", "src-tauri", "resources", "sources"); // not shipped: kept for each release
  mkdirSync(keep, { recursive: true });
  download(ffmpegSrc, join(keep, `ffmpeg-${describe}-source.tar.gz`));
  download(scriptsSrc, join(keep, `ffmpeg-builds-${scripts.slice(0, 10)}-source.tar.gz`));
}
console.log("bundled tools ready in", OUT);
