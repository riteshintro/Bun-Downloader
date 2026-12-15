// Picture galleries, albums and profiles through gallery-dl, bundled like yt-dlp: it knows 300+ image sites that yt-dlp,
// made for video, doesn't. Pure helpers (arguments, output) are unit-tested.
import { Command } from "@tauri-apps/plugin-shell";
import { siteOf } from "./format";
import { RUN, runTool, type Cookies, type Info } from "./ytdlp";

export type Gallery = { url: string; title: string; site: string; cover?: string; count: number; more: boolean };

// A lookup reads this many pictures: enough for a cover and a count, and quick on a profile of thousands.
export const PEEK = 12;

// No config files (one could make it run commands), as yt-dlp runs with --ignore-config.
export const galleryArgs = (o: { cookies: Cookies; proxy?: string }) => [
  "--config-ignore",
  ...(o.cookies === "none" ? [] : ["--cookies-from-browser", o.cookies]),
  ...(o.proxy ? ["--proxy", o.proxy] : []),
];

// gallery-dl -j prints messages: [2, gallery] for a folder, [3, url, picture] for a file, [6, url, …] for another
// gallery it leads to (which a download follows).
type Message = [number, ...unknown[]];
export function parseGallery(json: string, url: string): Gallery | undefined {
  let messages: Message[];
  try {
    messages = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(messages)) return undefined;
  const items = messages.filter((m) => m[0] === 3 || m[0] === 6);
  if (!items.length) return undefined;
  const files = items.filter((m) => m[0] === 3);
  // ponytail: each site names its gallery differently; these cover the common ones, else the site's name.
  const meta = (messages.find((m) => m[0] === 2)?.[1] ?? files[0]?.[2] ?? {}) as Record<string, any>;
  const title = [meta.album?.title, meta.gallery?.title, meta.page, meta.title, meta.username, meta.user?.name ?? meta.user]
    .find((t): t is string => typeof t === "string" && !!t.trim())
    ?.trim();
  const cover = files.map((m) => String(m[1])).find((u) => /^https?:\/\/\S+\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(u));
  const site = siteOf(url) ?? String(meta.category ?? "");
  return { url, title: title ?? site, site, cover, count: items.length, more: items.length >= PEEK };
}

// yt-dlp also "finds" a lone picture on some pages (a Wikimedia Commons file: a .jpg its only format). That is no video:
// gallery-dl gets the link instead.
export const isPictureOnly = (info: Pick<Info, "_type" | "formats">) =>
  info._type !== "playlist" &&
  !!info.formats?.length &&
  info.formats.every((f) => /^(jpe?g|png|gif|webp|avif|bmp|tiff?)$/i.test(f.ext ?? "") || (f.vcodec === "none" && f.acodec === "none"));

// What a link holds, when gallery-dl finds pictures there (undefined: none, or a site it doesn't know).
export async function findGallery(url: string, cookies: Cookies, proxy = ""): Promise<Gallery | undefined> {
  const res = await Command.create("gallery-dl", [...galleryArgs({ cookies, proxy }), "-j", "--range", `1-${PEEK}`, "--", url], RUN).execute();
  return parseGallery(res.stdout, url);
}

// The path gallery-dl prints for each picture it saves ("# " before it: it was there already).
export function savedPath(line: string) {
  const p = line.trim().replace(/^# /, "");
  return /^([a-z]:\\|\\\\)/i.test(p) ? p : undefined;
}

// Its error lines look like "[imgur][error] HttpError: '404 Not Found' for …".
export function galleryError(stderr: string) {
  const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.findLast((l) => /\]\[error\]/.test(l)) ?? lines.at(-1) ?? "The download failed";
  return line.replace(/^(\[[^\]]*\])*\s*/, "");
}

export const downloadGalleryArgs = (o: { url: string; dir: string; cookies: Cookies; proxy?: string; limit?: number }) => [
  ...galleryArgs(o),
  "-d", o.dir,
  ...(o.limit ? ["--limit-rate", `${Math.max(1, Math.floor(o.limit / 1024))}k`] : []),
  "--", o.url,
];

// Every picture into `dir`, in <site>\<gallery> folders as gallery-dl lays them out. Pictures already there are
// skipped, so a stopped one goes on where it was. Resolves with the gallery's folder, and whether some failed.
export async function runGallery(o: { url: string; dir: string; cookies: Cookies; proxy?: string; limit?: number; signal: AbortSignal; onFile: (path: string) => void }) {
  let first: string | undefined;
  const { code, stderr } = await runTool(Command.create("gallery-dl", downloadGalleryArgs(o), RUN), o.signal, (line) => {
    const path = savedPath(line);
    if (!path) return;
    first ??= path;
    o.onFile(path);
  });
  if (!first) throw new Error(code === 0 ? "There are no pictures to download here" : galleryError(stderr));
  return { folder: first.slice(0, Math.max(first.lastIndexOf("\\"), first.lastIndexOf("/"))), failed: code !== 0 };
}
