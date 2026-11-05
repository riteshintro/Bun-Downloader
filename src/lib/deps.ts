// The installer ships yt-dlp, Node (yt-dlp's JS runtime) and ffmpeg in <install>/bin (see bundle.resources in
// tauri.conf.json). That folder can be read-only (Program Files), so yt-dlp is copied to app data once and
// self-updates there. Node and ffmpeg run straight from the install folder and update with the app.
import { appLocalDataDir, join, resourceDir } from "@tauri-apps/api/path";
import { copyFile, exists, mkdir, readTextFile } from "@tauri-apps/plugin-fs";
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
const ytDlpDir = async () => join(await appLocalDataDir(), "bin"); // matches the shell scope in capabilities

// ponytail: copies only when missing; a newer bundled yt-dlp doesn't replace an older copy, `-U` at launch does.
export async function prepare() {
  const dir = await ytDlpDir();
  const dest = await join(dir, "yt-dlp.exe");
  if (await exists(dest)) return true;
  await mkdir(dir, { recursive: true });
  await copyFile(await join(await toolsDir(), "yt-dlp.exe"), dest);
  return true;
}

export async function ytDlpVersion() {
  return (await Command.create("yt-dlp", [NO_CONFIG, "--version"]).execute()).stdout.trim();
}

// YouTube breaks old yt-dlp versions often, so self-update on every launch (best effort).
export async function updateYtDlp() {
  const res = await Command.create("yt-dlp", [NO_CONFIG, "-U"]).execute();
  return res.stdout.trim().split("\n").at(-1) ?? "";
}
