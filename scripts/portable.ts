// The portable build: the app's exe alone, no installer and no zip. It downloads its tools into app data on first
// start, like the installed app. Run: bun run portable   (builds the release exe first)
// Needs the WebView2 runtime, which is built into Windows 11 and installed on most Windows 10 PCs.
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const release = join(import.meta.dir, "..", "src-tauri", "target", "release");
const exe = join(release, "bundownloader.exe"); // Cargo package name in src-tauri/Cargo.toml
if (!existsSync(exe)) throw new Error(`missing ${exe}; run "bun tauri build --no-bundle" first`);

const out = join(release, "portable");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const file = join(out, "BunDownloader-x64-portable.exe"); // the GitHub release asset name the website links to
copyFileSync(exe, file);
console.log(`portable build: ${file} (${(statSync(file).size / 1024 ** 2).toFixed(1)} MB)`);
