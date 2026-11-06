// Packs a portable build: "<productName>.exe" + bin/ (yt-dlp, Node, ffmpeg) in one zip, no installer.
// Run: bun run portable   (builds the release exe first)
// The app finds its tools in bin/ next to the exe (Tauri's resource dir is the exe folder on Windows).
// Needs the WebView2 runtime, which is built into Windows 11 and installed on most Windows 10 PCs.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const { productName, version } = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const release = join(root, "src-tauri", "target", "release");
const exe = join(release, "bundownloader.exe"); // Cargo package name in src-tauri/Cargo.toml
const tools = join(root, "src-tauri", "resources", "bin");
if (!existsSync(exe)) throw new Error(`missing ${exe}; run "bun tauri build --no-bundle" first`);
if (!existsSync(join(tools, "yt-dlp.exe"))) throw new Error(`missing tools in ${tools}; run "bun run binaries" first`);

const out = join(release, "portable");
const dir = join(out, productName);
rmSync(out, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
copyFileSync(exe, join(dir, `${productName}.exe`));
cpSync(tools, join(dir, "bin"), { recursive: true });
copyFileSync(join(root, "src-tauri", "THIRD-PARTY-NOTICES.txt"), join(dir, "THIRD-PARTY-NOTICES.txt"));

const zip = join(out, `${productName}_${version}_x64-portable.zip`);
const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"); // bsdtar: -a picks zip from the name
const r = Bun.spawnSync([tar, "-a", "-cf", zip, "-C", out, productName], { stderr: "inherit" });
if (r.exitCode !== 0) throw new Error(`zip failed (tar exit ${r.exitCode})`);
console.log(`portable build: ${zip} (${(statSync(zip).size / 1024 ** 2).toFixed(1)} MB)`);
