import { downloadDir, join } from "@tauri-apps/api/path";
import { remove } from "@tauri-apps/plugin-fs";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import PQueue from "p-queue";
import { toast } from "sonner";
import { archiveFile } from "./deps";
import { discardLeftovers, fileChecksum, fileSize, power, runFile, runTorrent, saveLive, setProxy, setSpeedLimit, setTorrentLimit, stopSharing, unpack, type TorrentListing } from "./engine";
import { runGallery } from "./gallery";
import { keepItem } from "./library";
import { basename, formatBytes, formatDuration, siteOf } from "./format";
import { checksumName, folderFor, inHours, isArchive, shareOf } from "./rules";
import { isActive, isJobActive, isUnfinished, TORRENT_FILES_MAX, useStore, type Item, type Settings } from "./store";
import { friendlyError, runDownload, type Preset } from "./ytdlp";

// Stream links inside a saved lookup expire (YouTube: after a few hours), so only reuse fresh ones.
const INFO_MAX_AGE_MS = 60 * 60_000;

const queue = new PQueue({ concurrency: useStore.getState().settings.concurrency });
const controllers = new Map<string, AbortController>();

const running = () => useStore.getState().items.filter((i) => i.status === "downloading");
// The speed a download may use now: the limit, or with "all together" an equal share among those running.
const shareNow = (s: Settings) => shareOf(s.speedLimit, s.limitMode === "total", running().length);

// What the Rust side was last told, so each change goes once.
const sent = { file: -1, torrent: -1, proxy: undefined as string | undefined, whenDone: "" };
let finished = false; // a download finished since "When downloads finish" was chosen
function apply({ settings: s }: { settings: Settings }) {
  if (queue.concurrency !== s.concurrency) queue.concurrency = s.concurrency;
  // File links and torrents follow the limit at once; a video takes its share when it starts.
  const share = shareNow(s);
  if (sent.file !== share) void setSpeedLimit((sent.file = share)).catch(() => {});
  const torrents = s.limitMode === "total" && s.speedLimit ? share * Math.max(1, running().filter((i) => i.kind === "torrent").length) : 0;
  if (sent.torrent !== torrents) void setTorrentLimit((sent.torrent = torrents)).catch(() => {});
  if (sent.proxy !== s.proxy) void setProxy((sent.proxy = s.proxy)).catch(() => {}); // Settings checks it as it is typed
  if (sent.whenDone !== s.whenDone) [sent.whenDone, finished] = [s.whenDone, false];
  hours(s);
}

// Download hours (Settings): outside them nothing starts, and what runs waits (as if paused) until they begin.
function hours(s: Settings) {
  const hold = s.scheduleOn && !inHours(s.scheduleFrom, s.scheduleTo);
  if (hold === useStore.getState().held) return;
  useStore.setState({ held: hold });
  if (!hold) return void queue.start();
  queue.pause();
  for (const i of running()) controllers.get(i.id)?.abort("hours");
}
setInterval(() => hours(useStore.getState().settings), 20_000);
apply(useStore.getState());
useStore.subscribe(apply);

// When downloads finish (Settings): sleep or shut down, after a minute anyone can stop. Once: the choice goes back
// to "Do nothing".
function afterAll() {
  const { settings: s, items, conversions } = useStore.getState();
  if (s.whenDone === "nothing" || !finished || items.some((i) => isActive(i.status))) return;
  if (conversions.some((j) => isJobActive(j.status))) return void setTimeout(afterAll, 10_000); // a conversion first
  const what = s.whenDone;
  useStore.getState().setSettings({ whenDone: "nothing" });
  const say = (left: number) => `All downloads finished. ${what === "sleep" ? "Sleeping" : "Shutting down"} in ${left} s`;
  let left = 60;
  const tick = setInterval(() => {
    left -= 1;
    if (left > 0) return void toast.warning(say(left), { id });
    clearInterval(tick);
    toast.dismiss(id);
    void power(what).catch((e) => toast.error(`Couldn't ${what === "sleep" ? "sleep" : "shut down"}`, { description: String(e) }));
  }, 1000);
  const id = toast.warning(say(left), { duration: Infinity, action: { label: "Cancel", onClick: () => clearInterval(tick) } });
  void notify("All downloads finished", `${what === "sleep" ? "Sleeping" : "Shutting down"} in a minute. Open the app to cancel.`);
}
queue.addEventListener("idle", afterAll);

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

// Live recordings that can stop and keep what they have, by download id.
const recordings = new Map<string, AbortController>();
// "Stop and save": yt-dlp stops, and what it recorded becomes an MP4; the download then finishes as usual.
export const stopAndSave = (id: string) => recordings.get(id)?.abort("save");

async function runVideo(item: Item, signal: AbortSignal) {
  const { update } = useStore.getState();
  const preset = item.preset ?? "best";
  const settings = useStore.getState().settings;
  const { cookies, subtitles, sponsorblock, connections, mp3Quality, proxy } = settings;
  const live = !!item.live;
  const saveDir = await folderOf(item);
  const limit = shareNow(settings); // its share now: yt-dlp can't change it later
  const archive = item.archive ? await archiveFile(preset) : undefined;
  // yt-dlp stops with the download, or alone for Stop and save (the download itself goes on to save).
  const stop = new AbortController();
  const relay = () => stop.abort(signal.reason);
  signal.addEventListener("abort", relay, { once: true });
  if (live) recordings.set(item.id, stop);
  // A live recording reports no progress: how big its part file has grown shows instead.
  let part: string | undefined;
  const grow = live
    ? setInterval(() => void (part && fileSize(part).then((n) => n && !stop.signal.aborted && update(item.id, { size: formatBytes(n) }), () => {})), 2000)
    : undefined;
  const run = (infoFile: string | undefined, extras: boolean) =>
    runDownload({
      url: item.url,
      preset,
      dir: saveDir,
      cookies,
      connections: live ? 1 : connections, // a live stream comes in order, one piece at a time
      infoFile,
      archive,
      limit,
      mp3Quality,
      proxy,
      subs: extras && subtitles ? navigator.language.split("-")[0] || "en" : undefined,
      sponsorblock: extras && sponsorblock,
      signal: stop.signal,
      onEvent: (e) => {
        if (stop.signal.aborted) return; // late lines after Cancel must not revive the item
        if (e.kind === "progress") update(item.id, { status: "downloading", percent: e.percent, speed: e.speed, bps: e.bps, eta: e.eta, size: e.size });
        if (e.kind === "post") update(item.id, { status: "processing", speed: undefined, bps: undefined, eta: undefined });
        if (e.kind === "path" && live) {
          part = `${e.path}.part`;
          update(item.id, { liveSince: Date.now() });
        }
        // Links added many at once show their address until yt-dlp names them.
        const now = useStore.getState().items.find((i) => i.id === item.id);
        if (e.kind === "title" && now?.title === item.url) update(item.id, { title: e.title });
        if (e.kind === "thumb" && !now?.thumbnail) update(item.id, { thumbnail: e.url });
      },
    });

  // A live stream's saved lookup is stale at once, and it gets no extras.
  let info = !live && item.infoFile && Date.now() - item.addedAt < INFO_MAX_AGE_MS ? item.infoFile : undefined;
  let extras = !live && (subtitles || sponsorblock);
  try {
    for (;;) {
      try {
        return await run(info, extras);
      } catch (err) {
        if (stop.signal.reason === "save" && !signal.aborted) {
          if (!part) throw new Error("Nothing was recorded yet");
          update(item.id, { status: "processing", note: "Saving the recording as MP4…", size: undefined });
          return await saveLive(part);
        }
        if (signal.aborted) throw err;
        // Subtitles and SponsorBlock are extras: when they fail (YouTube rate limit, API down), still get the video.
        if (extras && /subtitles|sponsorblock/i.test(String(err))) extras = false;
        else if (info) info = undefined; // saved lookup unusable (e.g. links expired): look the URL up again
        else throw err;
      }
    }
  } finally {
    clearInterval(grow);
    recordings.delete(item.id);
    signal.removeEventListener("abort", relay);
  }
}

// A gallery's pictures. A resume runs it again: gallery-dl skips what is there, and counts it.
async function runPictures(item: Item, dir: string, signal: AbortSignal) {
  const { update } = useStore.getState();
  const s = useStore.getState().settings;
  let n = 0;
  const r = await runGallery({
    url: item.url,
    dir,
    cookies: s.cookies,
    proxy: s.proxy,
    limit: shareNow(s),
    signal,
    onFile: () => update(item.id, { images: ++n, percent: item.total ? Math.min(99, (n / item.total) * 100) : 0 }),
  });
  update(item.id, { partial: r.failed });
  return r.folder;
}

// A download keeps its folder from its first start, so a resume finds what it has. With "Sort into folders" it goes
// into Video, Music, Programs… inside the download folder.
async function folderOf(item: Item) {
  if (item.dir) return item.dir;
  const { dir: base, sortFolders } = useStore.getState().settings;
  const root = base || (await downloadDir());
  const sub = sortFolders ? folderFor(item) : undefined;
  const dir = sub ? await join(root, sub) : root;
  useStore.getState().update(item.id, { dir });
  return dir;
}

// After a file: its checksum, when its page gave one, and unpacking it when it is an archive (Settings).
async function afterFile(item: Item, file: string) {
  const { update } = useStore.getState();
  const quiet = { speed: undefined, bps: undefined, eta: undefined, conns: undefined };
  if (item.checksum) {
    update(item.id, { status: "processing", note: `Checking its ${checksumName(item.checksum)}…`, ...quiet });
    if ((await fileChecksum(file, item.checksum.length)) !== item.checksum)
      throw new Error(`Its checksum doesn't match the one you gave: the file may be damaged or changed. It is kept as ${basename(file)}.`);
    update(item.id, { verified: true });
  }
  if (useStore.getState().settings.unpack && isArchive(file)) {
    update(item.id, { status: "processing", note: "Unpacking…", ...quiet });
    await unpack(file).then(
      (folder) => update(item.id, { unpacked: folder }),
      (e) => void toast.error(`Couldn't unpack ${basename(file)}`, { description: String(e) }),
    );
  }
}

async function runOther(item: Item, signal: AbortSignal) {
  const { update } = useStore.getState();
  const dir = await folderOf(item);
  if (item.kind === "gallery") return runPictures(item, dir, signal);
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
  const { speedLimit, limitMode, shareRatio } = useStore.getState().settings;
  // Another download of this torrent into this folder put its files there (the subtitles first, the film later):
  // they are the app's own, so this one may go on with them.
  const sibling = useStore.getState().items.some((i) => i.id !== item.id && i.hash === item.hash && i.started && i.dir === dir);
  return runTorrent({
    id: item.id,
    hash: item.hash!,
    dir,
    only: item.only,
    resume: started || sibling,
    limit: limitMode === "total" ? 0 : speedLimit, // all together: the torrents' shared limit holds them (apply)
    share: shareRatio,
    signal,
    onProgress: (p) => {
      if (signal.aborted) return;
      if (!started) update(item.id, { started: (started = true) }); // added: the files in its folder are its own now
      const checking = p.state === "checking";
      update(item.id, {
        percent: p.total ? (p.done / p.total) * 100 : 0,
        size: formatBytes(p.total),
        peers: p.peers,
        checking,
        note: checking ? (p.done ? "Checking the files already here…" : "Getting ready…") : p.peers ? undefined : "Looking for peers…",
        ...rate(p.done, p.total, checking ? 0 : p.speed),
        ...(item.files && p.files.length ? { fileDone: item.files.map((f) => p.files[f.i] ?? 0) } : {}),
      });
    },
  });
}

export function enqueue(item: Item) {
  const { update } = useStore.getState();
  const ac = new AbortController();
  controllers.set(item.id, ac);
  const idle = { speed: undefined, bps: undefined, eta: undefined, conns: undefined, peers: undefined, note: undefined, checking: undefined };
  update(item.id, { status: "queued", error: undefined, ...idle });

  queue
    .add(
      async () => {
        update(item.id, { status: "downloading" });
        const file = item.kind && item.kind !== "video" ? await runOther(item, ac.signal) : await runVideo(item, ac.signal);
        if (item.kind === "file" && file) await afterFile(item, file);
        update(item.id, { status: "done", percent: 100, file, ...idle });
        const now = useStore.getState().items.find((i) => i.id === item.id); // with the title yt-dlp gave it
        if (now) keepItem(now);
        finished = true;
        if (file) void notify("Download finished", item.title); // no file: the archive says it was downloaded before
      },
      { signal: ac.signal },
    )
    .catch((err) => {
      if (ac.signal.reason === "hours") {
        // Outside the download hours: back in the queue, which waits for them; it goes on from what it has.
        const now = useStore.getState().items.find((i) => i.id === item.id);
        return void (now && enqueue(now));
      }
      if (ac.signal.aborted) return void update(item.id, { status: ac.signal.reason === "pause" ? "paused" : "canceled", ...idle });
      const error = err instanceof Error ? err.message : String(err);
      update(item.id, { status: "error", error, ...idle });
      // The list says why. In the YouTube tabs the list isn't there, and the player said the video was sent.
      const { tab, settings, setTab } = useStore.getState();
      if (tab === "youtube" || tab === "music")
        toast.error("A download failed", {
          description: friendlyError(error, { cookies: settings.cookies !== "none" }).message,
          classNames: { description: "line-clamp-4" }, // what the site leaves room for (WebTab); the list has it all
          action: { label: "Show", onClick: () => setTab("download") },
        });
    })
    .finally(() => {
      if (controllers.get(item.id) === ac) controllers.delete(item.id); // not the one a re-queue made
      // The saved lookup is single-use; a later Retry looks the URL up again.
      if (item.infoFile) {
        void remove(item.infoFile).catch(() => {});
        update(item.id, { infoFile: undefined });
      }
    });
}

// Add a video that wasn't looked up: yt-dlp names it once it starts (runVideo). False when the same download is in the
// list and not finished.
export function addVideo(url: string, preset: Preset) {
  if (useStore.getState().items.some((i) => i.url === url && i.preset === preset && isUnfinished(i.status))) return false;
  const item: Item = { id: crypto.randomUUID(), kind: "video", url, title: url, site: siteOf(url), preset, status: "queued", percent: 0, addedAt: Date.now() };
  useStore.getState().add([item]);
  enqueue(item);
  return true;
}

// Add a listed torrent with the files picked (all when `picked` is missing). False when it is in the list already.
export function addTorrent(t: TorrentListing, source: string, picked?: number[]) {
  if (useStore.getState().items.some((i) => i.hash === t.hash && isUnfinished(i.status))) return false;
  const files = picked ? t.files.filter((f) => picked.includes(f.index)) : t.files;
  const item: Item = {
    id: crypto.randomUUID(),
    kind: "torrent",
    url: source,
    title: t.name,
    hash: t.hash,
    only: files.length < t.files.length ? files.map((f) => f.index) : undefined,
    files: files.length <= TORRENT_FILES_MAX ? files.map((f) => ({ i: f.index, path: f.path, size: f.size })) : undefined,
    size: formatBytes(files.reduce((n, f) => n + f.size, 0)),
    status: "queued",
    percent: 0,
    addedAt: Date.now(),
  };
  useStore.getState().add([item]);
  enqueue(item);
  return true;
}

// Stop and keep what it has; Resume (enqueue) goes on from there. yt-dlp keeps its .part files too.
export const pause = (id: string) => controllers.get(id)?.abort("pause");
export const cancel = (id: string) => controllers.get(id)?.abort("cancel");

// Take a download off the list. One that never finished leaves nothing behind (files and torrents).
export function removeItem(item: Item) {
  if (item.status !== "done") void Promise.resolve(discardLeftovers(item)).catch(() => {});
  else if (item.kind === "torrent") void stopSharing(item.id).catch(() => {});
  useStore.getState().remove(item.id);
}
