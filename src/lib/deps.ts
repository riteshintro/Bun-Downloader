// The installer ships yt-dlp, Node (yt-dlp's JS runtime) and ffmpeg in <install>/bin (see bundle.resources in
// tauri.conf.json). That folder can be read-only (Program Files), so yt-dlp is copied to app data once and
// self-updates there. Node and ffmpeg run straight from the install folder and update with the app.
import { invoke } from "@tauri-apps/api/core";
import { appLocalDataDir, join, resourceDir } from "@tauri-apps/api/path";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";

// Pass on every yt-dlp run: never read its config files. One in the download folder, next to the exe or in
// %APPDATA% would apply to every run; a yt-dlp.conf a browser saved into Downloads could add --exec and run any program.
export const NO_CONFIG = "--ignore-config";

export const toolsDir = async () => join(await resourceDir(), "bin");
export const cacheDir = async () => join(await appLocalDataDir(), "cache"); // saved video lookups (*.info.json)

// yt-dlp's download archive, one per format: having a video as MP4 doesn't skip it when the playlist is fetched as MP3.
export const archiveFile = async (preset: string) => join(await appLocalDataDir(), `archive-${preset}.txt`);
export async function archivedIds(preset: string) {
  const text = await readTextFile(await archiveFile(preset)).catch(() => ""); // none yet
  return new Set(text.split(/\r?\n/).filter(Boolean));
}
// Copies yt-dlp into <app data>\bin (the shell scope's path) when it isn't there yet (not in a Store build). Done in
// Rust so the web view needs no file-system permission for it.
export const prepare = () => invoke<boolean>("prepare_tools");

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
