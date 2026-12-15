// The installer has only the app. On first start it downloads yt-dlp, gallery-dl, FFmpeg and Node (yt-dlp's JS
// runtime) from their official releases into <app data>\bin (src-tauri/src/tools.rs); yt-dlp self-updates there.
import { Channel, invoke } from "@tauri-apps/api/core";
import { appLocalDataDir, join } from "@tauri-apps/api/path";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";

// Pass on every yt-dlp run: never read its config files. One in the download folder, next to the exe or in
// %APPDATA% would apply to every run; a yt-dlp.conf a browser saved into Downloads could add --exec and run any program.
export const NO_CONFIG = "--ignore-config";

export const toolsDir = async () => join(await appLocalDataDir(), "bin");
export const cacheDir = async () => join(await appLocalDataDir(), "cache"); // saved video lookups (*.info.json)

// yt-dlp's download archive, one per format: having a video as MP4 doesn't skip it when the playlist is fetched as MP3.
export const archiveFile = async (preset: string) => join(await appLocalDataDir(), `archive-${preset}.txt`);
export async function archivedIds(preset: string) {
  const text = await readTextFile(await archiveFile(preset)).catch(() => ""); // none yet
  return new Set(text.split(/\r?\n/).filter(Boolean));
}
// The tools not downloaded yet, by name ("yt-dlp", "gallery-dl", "Node.js", "FFmpeg").
export const missingTools = () => invoke<string[]>("tools_missing");

export type ToolProgress = { tool: string; done: number; total: number | null };
// Downloads every missing tool, one after another. Done in Rust so the web view needs no file-system permission.
export function installTools(onProgress: (p: ToolProgress) => void) {
  const ch = new Channel<ToolProgress>();
  ch.onmessage = onProgress;
  return invoke<void>("install_tools", { onProgress: ch });
}

// Installed from the Microsoft Store: yt-dlp updates come with the app, never by itself (Store policy 10.2.2).
export const isStoreBuild = () => invoke<boolean>("is_store");

// The shell-scope command that runs yt-dlp. A Store build runs the packaged one: Windows lets only processes with the
// package identity run the packaged ffmpeg and Node, and an exe outside the package (the app data copy) starts its
// child processes without it. yt-dlp then says "ffmpeg not found" and has no JS runtime for YouTube.
export const ytDlp = async () => ((await isStoreBuild()) ? "yt-dlp-store" : "yt-dlp");

export async function ytDlpVersion() {
  return (await Command.create(await ytDlp(), [NO_CONFIG, "--version"]).execute()).stdout.trim();
}

// YouTube breaks old yt-dlp versions often, so self-update on every launch (best effort).
export async function updateYtDlp(proxy = "") {
  const res = await Command.create("yt-dlp", [NO_CONFIG, ...(proxy ? ["--proxy", proxy] : []), "-U"]).execute();
  return res.stdout.trim().split("\n").at(-1) ?? "";
}
