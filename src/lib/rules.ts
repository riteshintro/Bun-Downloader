// Small rules the download queue follows (queue.ts), kept apart from it so they are easy to test.
import { isAudioPreset, type Preset } from "./ytdlp";

// "HH:MM" → minutes after midnight.
const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Downloads may run now: between `from` and `to`, which may cross midnight (23:00 to 07:00). The same time twice: always.
export function inHours(from: string, to: string, now = new Date()) {
  const m = now.getHours() * 60 + now.getMinutes();
  const f = minutes(from), t = minutes(to);
  return f === t || (f < t ? m >= f && m < t : m >= f || m < t);
}

// When sorting by type: the folder a download goes into, inside the download folder (none: it stays there).
const FOLDERS: [string, RegExp][] = [
  ["Video", /\.(mp4|mkv|webm|mov|avi|wmv|flv|m4v|mpe?g|ts|3gp)$/i],
  ["Music", /\.(mp3|m4a|opus|ogg|flac|wav|aac|wma|aiff?)$/i],
  ["Programs", /\.(exe|msi|msix|appx|apk|dmg|pkg|deb|rpm|appimage)$/i],
  ["Archives", /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|iso|img)$/i],
  ["Documents", /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|csv|epub|md)$/i],
  ["Pictures", /\.(jpe?g|png|gif|webp|bmp|svg|heic|avif|tiff?)$/i],
];
export function folderFor(i: { kind?: string; preset?: Preset; title: string; files?: { path: string; size: number }[] }) {
  if (!i.kind || i.kind === "video") return i.preset && isAudioPreset(i.preset) ? "Music" : "Video";
  if (i.kind === "gallery") return "Pictures";
  // A torrent of several files goes by its biggest one (a film's folder with subtitles is a Video).
  const name = i.files?.length ? i.files.reduce((a, b) => (b.size > a.size ? b : a)).path : i.title;
  return FOLDERS.find(([, re]) => re.test(name))?.[0];
}

// A checksum as a download page shows it: the hex of an MD5, SHA-1, SHA-256 or SHA-512, maybe with "SHA256:" before
// it or spaces in it. Undefined: not one.
export function cleanChecksum(s: string) {
  const hex = s.trim().replace(/^(md5|sha-?1|sha-?256|sha-?512)\s*[:=]?\s*/i, "").replace(/\s+/g, "").toLowerCase();
  return /^[0-9a-f]+$/.test(hex) && [32, 40, 64, 128].includes(hex.length) ? hex : undefined;
}
export const checksumName = (hex: string) => ({ 32: "MD5", 40: "SHA-1", 64: "SHA-256", 128: "SHA-512" })[hex.length];

// Archives the app unpacks when asked to (Windows' own tar opens them; src-tauri/src/post.rs).
export const isArchive = (path: string) => /\.(zip|7z|rar|tar|tgz|tar\.(gz|xz|bz2|zst))$/i.test(path);

// The speed each running download may use: the limit itself, or with "all together" an equal share of it.
export const shareOf = (limit: number, together: boolean, running: number) => (limit && together ? Math.floor(limit / Math.max(1, running)) : limit);

// Files the in-app players may manage (WebView2 plays MP4/H.264, WebM, MP3, AAC, Opus, FLAC, WAV; some MKV).
export const watchable = (path: string) => /\.(mp4|m4v|webm|mkv|mov|mp3|m4a|ogg|opus|flac|wav)$/i.test(path);
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const isSong = (path: string) => /\.(mp3|m4a|ogg|opus|flac|wav)$/i.test(path);
