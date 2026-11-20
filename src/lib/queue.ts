import { downloadDir } from "@tauri-apps/api/path";
import { remove } from "@tauri-apps/plugin-fs";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import PQueue from "p-queue";
import { archiveFile } from "./deps";
import { discardLeftovers, runFile, runTorrent } from "./engine";
import { formatBytes, formatDuration } from "./format";
import { useStore, type Item } from "./store";
import { runDownload } from "./ytdlp";

// Stream links inside a saved lookup expire (YouTube: after a few hours), so only reuse fresh ones.
const INFO_MAX_AGE_MS = 60 * 60_000;

const queue = new PQueue({ concurrency: useStore.getState().settings.concurrency });
useStore.subscribe(({ settings }) => {
  if (queue.concurrency !== settings.concurrency) queue.concurrency = settings.concurrency;
});

const controllers = new Map<string, AbortController>();

export async function notify(heading: string, body: string) {
  if ((await isPermissionGranted()) || (await requestPermission()) === "granted")
    sendNotification({ title: heading, body });
}

// Speed and time left as the list shows them, from bytes.
const rate = (done: number, total: number | undefined, speed: number) => ({
  bps: speed,
  speed: speed ? `${formatBytes(speed)}/s` : undefined,
  eta: total && speed && total > done ? formatDuration(Math.max(1, (total - done) / speed)) : undefined,
});

async function runVideo(item: Item, signal: AbortSignal) {
  const { update } = useStore.getState();
  const preset = item.preset ?? "best";
  const { dir, cookies, subtitles, sponsorblock, connections } = useStore.getState().settings;
  const saveDir = dir || (await downloadDir());
  const archive = item.archive ? await archiveFile(preset) : undefined;
  const run = (infoFile: string | undefined, extras: boolean) =>
    runDownload({
      url: item.url,
      preset,
      dir: saveDir,
      cookies,
      connections,
      infoFile,
      archive,
      subs: extras && subtitles ? navigator.language.split("-")[0] || "en" : undefined,
      sponsorblock: extras && sponsorblock,
      signal,
      onEvent: (e) => {
        if (signal.aborted) return; // late lines after Cancel must not revive the item
        if (e.kind === "progress") update(item.id, { status: "downloading", percent: e.percent, speed: e.speed, bps: e.bps, eta: e.eta, size: e.size });
        if (e.kind === "post") update(item.id, { status: "processing", speed: undefined, bps: undefined, eta: undefined });
      },
    });

  let info = item.infoFile && Date.now() - item.addedAt < INFO_MAX_AGE_MS ? item.infoFile : undefined;
  let extras = subtitles || sponsorblock;
  for (;;) {
    try {
      return await run(info, extras);
    } catch (err) {
      if (signal.aborted) throw err;
      // Subtitles and SponsorBlock are extras: when they fail (YouTube rate limit, API down), still get the video.
      if (extras && /subtitles|sponsorblock/i.test(String(err))) extras = false;
      else if (info) info = undefined; // saved lookup unusable (e.g. links expired): look the URL up again
      else throw err;
    }
  }
}

// Files and torrents keep their folder from their first start, so a resume finds what they have.
async function folderOf(item: Item) {
  const dir = item.dir ?? (useStore.getState().settings.dir || (await downloadDir()));
  if (!item.dir) useStore.getState().update(item.id, { dir });
  return dir;
}

async function runOther(item: Item, signal: AbortSignal) {
  const { update } = useStore.getState();
  const dir = await folderOf(item);
  if (item.kind === "file")
    return runFile({
      id: item.id,
      url: item.url,
      dir,
      connections: useStore.getState().settings.connections,
      signal,
      onProgress: (p) => {
        if (signal.aborted) return;
        const total = p.total ?? undefined;
        update(item.id, { percent: total ? (p.done / total) * 100 : 0, size: formatBytes(total ?? p.done), conns: p.conns, ...rate(p.done, total, p.speed) });
      },
    });
  let started = !!item.started;
  return runTorrent({
    id: item.id,
    hash: item.hash!,
    dir,
    only: item.only,
    resume: started,
    signal,
    onProgress: (p) => {
      if (signal.aborted) return;
      if (!started) update(item.id, { started: (started = true) }); // added: the files in its folder are its own now
      const checking = p.state === "checking";
      update(item.id, {
        percent: p.total ? (p.done / p.total) * 100 : 0,
        size: formatBytes(p.total),
        peers: p.peers,
        note: checking ? (p.done ? "Checking the files already here…" : "Getting ready…") : p.peers ? undefined : "Looking for peers…",
        ...rate(p.done, p.total, checking ? 0 : p.speed),
      });
    },
  });
}

export function enqueue(item: Item) {
  const { update } = useStore.getState();
  const ac = new AbortController();
  controllers.set(item.id, ac);
  const idle = { speed: undefined, bps: undefined, eta: undefined, conns: undefined, peers: undefined, note: undefined };
  update(item.id, { status: "queued", error: undefined, ...idle });

  queue
    .add(
      async () => {
        update(item.id, { status: "downloading" });
        const file = item.kind === "file" || item.kind === "torrent" ? await runOther(item, ac.signal) : await runVideo(item, ac.signal);
        update(item.id, { status: "done", percent: 100, file, ...idle });
        if (file) void notify("Download finished", item.title); // no file: the archive says it was downloaded before
      },
      { signal: ac.signal },
    )
    .catch((err) =>
      update(item.id, ac.signal.aborted
        ? { status: ac.signal.reason === "pause" ? "paused" : "canceled", ...idle }
        : { status: "error", error: err instanceof Error ? err.message : String(err), ...idle }),
    )
    .finally(() => {
      controllers.delete(item.id);
      // The saved lookup is single-use; a later Retry looks the URL up again.
      if (item.infoFile) {
        void remove(item.infoFile).catch(() => {});
        update(item.id, { infoFile: undefined });
      }
    });
}

// Stop and keep what it has; Resume (enqueue) goes on from there. yt-dlp keeps its .part files too.
export const pause = (id: string) => controllers.get(id)?.abort("pause");
export const cancel = (id: string) => controllers.get(id)?.abort("cancel");

// Take a download off the list. One that never finished leaves nothing behind (files and torrents).
export function removeItem(item: Item) {
  if (item.status !== "done") void Promise.resolve(discardLeftovers(item)).catch(() => {});
  useStore.getState().remove(item.id);
}
