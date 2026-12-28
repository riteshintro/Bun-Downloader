// Direct file links (several connections, pause and resume) and torrents run on the Rust side
// (src-tauri/src/engine.rs and torrent.rs); this wraps their commands the way ytdlp.ts wraps yt-dlp.
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";

export type FileProbe = { name: string; size?: number; resumable: boolean; page: boolean };
export type FileProgress = { done: number; total?: number; speed: number; conns: number };
export type TorrentListing = { hash: string; name: string; total: number; files: { index: number; path: string; size: number }[] };
// files: bytes there of each file, by its number in the torrent (empty for a torrent of very many files).
export type TorrentProgress = { done: number; total: number; speed: number; peers: number; state: "checking" | "live" | "paused" | "error"; files: number[]; uploaded: number };
// A finished torrent still sharing: sent `ratio` times its size so far, stops at `target`.
export type Sharing = { id: string; ratio: number; target: number; speed: number };

// What a link is: a file, or a web page (`page`), which goes to yt-dlp.
export const probeFile = (url: string) => invoke<FileProbe>("file_probe", { url });
// A magnet link's files come from peers first: this can take a minute. Rejects with an Error (a query shows .message).
export const inspectTorrent = (source: string) =>
  invoke<TorrentListing>("torrent_inspect", { source }).catch((e) => {
    throw new Error(String(e));
  });

// Aborting with the reason "pause" (or "hours": outside the download hours) keeps what is downloaded; any other
// reason deletes it.
const keeps = (signal: AbortSignal) => signal.reason === "pause" || signal.reason === "hours";

// Resolves with the saved file. Rejects with "Paused", "Canceled" or the error.
export async function runFile(o: { id: string; url: string; dir: string; connections: number; signal: AbortSignal; onProgress: (p: FileProgress) => void }) {
  const ch = new Channel<FileProgress>();
  ch.onmessage = o.onProgress;
  const stop = () => void invoke("file_stop", { id: o.id, discard: !keeps(o.signal) });
  o.signal.addEventListener("abort", stop, { once: true });
  try {
    return await invoke<string>("file_start", { id: o.id, url: o.url, dir: o.dir, connections: o.connections, onProgress: ch });
  } finally {
    o.signal.removeEventListener("abort", stop);
  }
}

// Resolves with the torrent's file, or its folder when it has several.
export async function runTorrent(o: {
  id: string;
  hash: string;
  dir: string;
  only?: number[];
  resume: boolean;
  limit: number; // bytes a second, 0: none
  share: number; // when done, share until it has sent this many times its size (0: stop at once)
  signal: AbortSignal;
  onProgress: (p: TorrentProgress) => void;
}) {
  const ch = new Channel<TorrentProgress>();
  ch.onmessage = o.onProgress;
  const stop = () => void stopTorrent({ ...o, started: o.resume }, !keeps(o.signal));
  o.signal.addEventListener("abort", stop, { once: true });
  try {
    return await invoke<string>("torrent_start", { id: o.id, hash: o.hash, dir: o.dir, only: o.only ?? null, resume: o.resume, limit: o.limit, share: o.share, onProgress: ch });
  } finally {
    o.signal.removeEventListener("abort", stop);
  }
}

const stopTorrent = (t: { id: string; hash: string; dir: string; started: boolean }, discard: boolean) =>
  invoke("torrent_stop", { id: t.id, hash: t.hash, dir: t.dir, started: t.started, discard });

// A file or torrent download that won't go on: delete what it left (a part file, a torrent's unfinished files).
export function discardLeftovers(i: { id: string; kind?: string; hash?: string; dir?: string; started?: boolean }) {
  if (i.kind === "file") return invoke("file_stop", { id: i.id, discard: true });
  if (i.kind === "torrent" && i.hash) return stopTorrent({ id: i.id, hash: i.hash, dir: i.dir ?? "", started: !!i.started }, true);
}

export const torrentSharing = () => invoke<Sharing[]>("torrent_sharing");
export const stopSharing = (id: string) => invoke("torrent_stop_sharing", { id });
// The speed limit for each file download, and for all torrents together (bytes a second, 0: none), followed at once.
export const setSpeedLimit = (bps: number) => invoke("set_speed_limit", { bps });
export const setTorrentLimit = (bps: number) => invoke("set_torrent_limit", { bps });
// Send downloads through a proxy ("": directly). Resolves true when torrents already run and take it after a restart.
export const setProxy = (url: string) => invoke<boolean>("set_proxy", { url });
// Magnet links and .torrent files Windows opened the app with (once); later ones come as "opened" events.
export const openedLinks = () => invoke<string[]>("opened_links");
// A finished file's checksum, hex, in the kind as long as `digits`: 32 MD5, 40 SHA-1, 64 SHA-256, 128 SHA-512.
export const fileChecksum = (path: string, digits: number) => invoke<string>("file_checksum", { path, digits });
// Unpack a finished archive into a new folder beside it; resolves with the folder.
export const unpack = (path: string) => invoke<string>("unpack", { path });
export const power = (action: "sleep" | "shutdown") => invoke("power", { action });
// "Stop and save" for a live recording: its `<file>.part` becomes a proper MP4; resolves with the MP4.
export const saveLive = (part: string) => invoke<string>("save_live", { part });
// The size of a file being written (a live recording), null while it isn't there.
export const fileSize = (path: string) => invoke<number | null>("file_size", { path });
// The in-app player's source for a file of a torrent that is downloading (src-tauri/src/torrent.rs, `serve`).
export const streamUrl = (hash: string, file: number) => convertFileSrc(`${hash}/${file}`, "stream");
// The same for a finished download on this PC.
export const fileUrl = (path: string) => convertFileSrc(`file/${path}`, "stream");
// The offline library (src-tauri/src/library.rs): a download's saved cover, saving it, and a video's captions (WebVTT).
export const coverUrl = (id: string) => convertFileSrc(`cover/${id}`, "stream");
export const saveCover = (o: { id: string; file: string; web?: string; at: number }) => invoke<boolean>("library_cover", o);
export const readCaptions = (file: string) => invoke<string>("library_captions", { file });
// The text of a .txt file of links the person picked.
export const readLinkList = (path: string) => invoke<string>("read_link_list", { path });
