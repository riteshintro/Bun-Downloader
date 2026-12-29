// New versions of the app itself. latest.json beside the newest GitHub release names one (scripts/release.ts makes it),
// and the updater plugin refuses a download that isn't signed with the project's key for that very version.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Command } from "@tauri-apps/plugin-shell";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { toast } from "sonner";
import { create } from "zustand";
import { cancelAll } from "./converter";
import { NO_CONFIG } from "./deps";
import { pause } from "./queue";
import { isActive, isJobActive, useStore } from "./store";
import { lastError, RUN, runTool } from "./ytdlp";

// `installed`: the portable exe can't replace itself, so it opens the download page instead.
export const useUpdate = create<{ found?: Update; installed?: boolean; percent?: number }>(() => ({}));

export async function checkForUpdate() {
  const { proxy } = useStore.getState().settings;
  const [found, installed] = await Promise.all([check({ timeout: 20_000, ...(proxy && { proxy }) }), invoke<boolean>("is_installed")]);
  if (useUpdate.getState().percent === undefined) useUpdate.setState({ found: found ?? undefined, installed });
  return !!found;
}

const working = () => {
  const { items, conversions } = useStore.getState();
  return items.some((i) => isActive(i.status)) || conversions.some((j) => isJobActive(j.status));
};

// Downloads the new version, then its installer closes the app, replaces it and opens it again.
export async function installUpdate(sure = false) {
  const { found, installed, percent } = useUpdate.getState();
  if (!found || percent !== undefined) return;
  if (!installed) return openUrl("https://github.com/riteshintro/Bun-Downloader/releases/latest");
  if (working() && !sure)
    return void toast("Something is still running", {
      description: "Downloads pause, and Resume goes on after the update. Conversions and live recordings stop.",
      action: { label: "Update now", onClick: () => void installUpdate(true) },
    });
  try {
    useUpdate.setState({ percent: 0 });
    let [done, total] = [0, 0];
    await found.download((e) => {
      if (e.event === "Started") total = e.data.contentLength ?? 0;
      if (e.event === "Progress") useUpdate.setState({ percent: total && Math.floor(((done += e.data.chunkLength) / total) * 100) });
    });
    // The app ends without a goodbye: a yt-dlp still running would go on behind the new version, into the same file.
    useStore.getState().items.forEach((i) => isActive(i.status) && pause(i.id));
    cancelAll();
    for (let i = 0; working() && i < 50; i++) await new Promise((r) => setTimeout(r, 200));
    await found.install();
  } catch (e) {
    useUpdate.setState({ percent: undefined });
    toast.error("Couldn't update the app", { description: String(e) });
  }
}

// The video engine (yt-dlp): YouTube breaks old versions often, so it updates at every launch. `yt-dlp -U` works on a
// copy, which takes over once no yt-dlp runs (tools.rs). At launch it lets downloads go first, and stops for one that
// starts: its 23 MB would slow them down. Asked for in Settings, it doesn't wait.
// ponytail: it waits 30 minutes at most, as a torrent can download for days and an old yt-dlp fails on YouTube.
let patience = 0; // until when downloads go first
let running: Promise<true> | undefined;
export function updateEngine(asked = false) {
  patience = asked ? 0 : Date.now() + 30 * 60_000;
  return (running ??= engineUpdate().finally(() => (running = undefined)));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const downloadsFirst = () => Date.now() < patience && useStore.getState().items.some((i) => i.status === "downloading");

async function engineUpdate(): Promise<true> {
  for (let done = false; !done; ) {
    while (downloadsFirst()) await sleep(1000);
    const { proxy } = useStore.getState().settings;
    const stop = new AbortController();
    const off = useStore.subscribe(() => downloadsFirst() && stop.abort());
    try {
      // Busy: an update started before this page was loaded still runs.
      for (let tries = 0; !(await invoke<boolean>("ytdlp_copy")); tries++) {
        if (tries === 300) throw new Error("An earlier update is still running. Try again later.");
        await sleep(1000);
      }
      const { code, stderr } = await runTool(Command.create("yt-dlp-update", [NO_CONFIG, ...(proxy ? ["--proxy", proxy] : []), "-U"], RUN), stop.signal, () => {});
      if (code !== 0) throw new Error(lastError(stderr));
      done = true;
    } catch (e) {
      if (!stop.signal.aborted) throw e;
    } finally {
      off();
    }
  }
  for (let told = false; !(await invoke<boolean>("ytdlp_swap")); await sleep(1000)) {
    if (told || patience || !working()) continue;
    toast("The new video engine is ready", { description: "It takes over when the videos downloading now are done." });
    told = true;
  }
  return true;
}
