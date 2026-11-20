// Direct file links (several connections, pause and resume) and torrents run on the Rust side
// (src-tauri/src/engine.rs and torrent.rs); this wraps their commands the way ytdlp.ts wraps yt-dlp.
import { Channel, invoke } from "@tauri-apps/api/core";

export type FileProbe = { name: string; size?: number; resumable: boolean; page: boolean };
export type FileProgress = { done: number; total?: number; speed: number; conns: number };
export type TorrentListing = { hash: string; name: string; total: number; files: { index: number; path: string; size: number }[] };
export type TorrentProgress = { done: number; total: number; speed: number; peers: number; state: "checking" | "live" | "paused" | "error" };

// What a link is: a file, or a web page (`page`), which goes to yt-dlp.
export const probeFile = (url: string) => invoke<FileProbe>("file_probe", { url });
// A magnet link's files come from peers first: this can take a minute. Rejects with an Error (a query shows .message).
export const inspectTorrent = (source: string) =>
  invoke<TorrentListing>("torrent_inspect", { source }).catch((e) => {
    throw new Error(String(e));
  });

// Aborting with the reason "pause" keeps what is downloaded; any other reason deletes it.
const keeps = (signal: AbortSignal) => signal.reason === "pause";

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
  signal: AbortSignal;
  onProgress: (p: TorrentProgress) => void;
}) {
  const ch = new Channel<TorrentProgress>();
  ch.onmessage = o.onProgress;
  const stop = () => void stopTorrent({ ...o, started: o.resume }, !keeps(o.signal));
  o.signal.addEventListener("abort", stop, { once: true });
  try {
    return await invoke<string>("torrent_start", { id: o.id, hash: o.hash, dir: o.dir, only: o.only ?? null, resume: o.resume, onProgress: ch });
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
