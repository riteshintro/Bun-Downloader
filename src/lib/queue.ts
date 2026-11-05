import { downloadDir } from "@tauri-apps/api/path";
import { remove } from "@tauri-apps/plugin-fs";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import PQueue from "p-queue";
import { isTarget, runConvert } from "./ffmpeg";
import { useStore, type Item } from "./store";
import { runDownload } from "./ytdlp";

// Stream links inside a saved lookup expire (YouTube: after a few hours), so only reuse fresh ones.
const INFO_MAX_AGE_MS = 60 * 60_000;

// ponytail: conversions share this queue's concurrency; give them their own if parallel encodes overload the CPU.
const queue = new PQueue({ concurrency: useStore.getState().settings.concurrency });
useStore.subscribe(({ settings }) => {
  if (queue.concurrency !== settings.concurrency) queue.concurrency = settings.concurrency;
});

const controllers = new Map<string, AbortController>();

async function notify(heading: string, body: string) {
  if ((await isPermissionGranted()) || (await requestPermission()) === "granted")
    sendNotification({ title: heading, body });
}

export function enqueue(item: Item) {
  const { update } = useStore.getState();
  const ac = new AbortController();
  controllers.set(item.id, ac);
  update(item.id, { status: "queued", percent: 0, error: undefined, speed: undefined, eta: undefined });

  queue
    .add(
      async () => {
        update(item.id, { status: "downloading" });
        const { preset } = item;
        if (isTarget(preset)) {
          const file = await runConvert({
            source: item.url,
            target: preset,
            signal: ac.signal,
            onEvent: (e) => update(item.id, { status: "downloading", ...e }),
          });
          update(item.id, { status: "done", percent: 100, file, speed: undefined, eta: undefined });
          return void notify("Conversion finished", item.title);
        }
        const { dir, cookies } = useStore.getState().settings;
        const saveDir = dir || (await downloadDir());
        const run = (infoFile?: string) =>
          runDownload({
            url: item.url,
            preset,
            dir: saveDir,
            cookies,
            infoFile,
            signal: ac.signal,
            onEvent: (e) => {
              if (ac.signal.aborted) return; // late lines after Cancel must not revive the item
              if (e.kind === "progress") update(item.id, { status: "downloading", percent: e.percent, speed: e.speed, eta: e.eta, size: e.size });
              if (e.kind === "post") update(item.id, { status: "processing", speed: undefined, eta: undefined });
            },
          });

        const fresh = item.infoFile && Date.now() - item.addedAt < INFO_MAX_AGE_MS ? item.infoFile : undefined;
        let file: string | undefined;
        try {
          file = await run(fresh);
        } catch (err) {
          if (!fresh || ac.signal.aborted) throw err;
          file = await run(); // saved lookup unusable (e.g. links expired): look the URL up again
        }
        update(item.id, { status: "done", percent: 100, file, speed: undefined, eta: undefined });
        void notify("Download finished", item.title);
      },
      { signal: ac.signal },
    )
    .catch((err) =>
      update(item.id, ac.signal.aborted
        ? { status: "canceled", speed: undefined, eta: undefined }
        : { status: "error", error: err instanceof Error ? err.message : String(err), speed: undefined, eta: undefined }),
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

export const cancel = (id: string) => controllers.get(id)?.abort();
