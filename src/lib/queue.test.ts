// The queue with the Rust side replaced: what download hours do to a download that runs.
import { expect, mock, test } from "bun:test";
import { toast } from "sonner";
import type { Item } from "./store";

type Run = { id: string; signal: AbortSignal };
const runs: Run[] = [];
const quiet = async () => {};
const engine = {
  // Runs until stopped, then rejects like the real one.
  runFile: (o: Run) => {
    runs.push(o);
    return new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new Error("Paused"))));
  },
  runTorrent: quiet,
  setSpeedLimit: quiet,
  setTorrentLimit: quiet,
  setProxy: quiet,
  stopSharing: quiet,
  discardLeftovers: quiet,
  fileChecksum: quiet,
  unpack: quiet,
  power: quiet,
  saveLive: quiet,
  fileSize: quiet,
};
mock.module("./engine", () => engine);
mock.module("@tauri-apps/api/path", () => ({ downloadDir: async () => "D:\\Downloads", join: async (...p: string[]) => p.join("\\") }));
mock.module("@tauri-apps/plugin-fs", () => ({ remove: quiet }));
mock.module("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: async () => false, requestPermission: async () => "denied", sendNotification: () => {} }));
mock.module("./deps", () => ({ archiveFile: async () => "archive.txt", NO_CONFIG: "--ignore-config", toolsDir: async () => "C:\\bin", ytDlp: async () => "yt-dlp" }));

// yt-dlp and gallery-dl replaced too: a live recording that runs until stopped, and a gallery of three pictures.
const real = await import("./ytdlp");
mock.module("./ytdlp", () => ({
  ...real,
  runDownload: (o: { url: string; signal: AbortSignal; onEvent: (e: unknown) => void }) => {
    if (o.url.endsWith("refused")) return Promise.reject(new Error("Sign in to confirm you're not a bot"));
    o.onEvent({ kind: "path", path: "D:\\Videos\\News [x] 720p.mp4" });
    return new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new DOMException("Canceled", "AbortError"))));
  },
}));
const saved: string[] = [];
mock.module("./engine", () => ({ ...engine, saveLive: async (part: string) => (saved.push(part), "D:\\Videos\\News [x] 720p.mp4") }));
mock.module("./gallery", () => ({
  runGallery: async (o: { onFile: (p: string) => void }) => {
    for (const n of [1, 2, 3]) o.onFile(`D:\\Pictures\\imgur\\Holiday\\${n}.jpg`);
    return { folder: "D:\\Pictures\\imgur\\Holiday", failed: false };
  },
}));

// The store keeps its state in localStorage, which tests don't have.
const kept = new Map<string, string>();
globalThis.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as Storage;

const { useStore } = await import("./store");
const { enqueue } = await import("./queue");

const settle = () => new Promise((r) => setTimeout(r, 30));
const status = (id: string) => useStore.getState().items.find((i) => i.id === id)?.status;
const at = (h: number) => `${String((h + 24) % 24).padStart(2, "0")}:00`;

test("download hours: a running download waits, keeping what it has, and goes on when they begin", async () => {
  const item = { id: "f1", kind: "file" as const, url: "https://example.com/big.iso", title: "big.iso", status: "queued" as const, percent: 0, addedAt: 0 };
  useStore.getState().add([item]);
  enqueue(item);
  await settle();
  expect(runs.length).toBe(1);
  expect(status("f1")).toBe("downloading");

  // Hours that don't include now: it stops as a pause ("hours" keeps the part file), and waits in the queue.
  const h = new Date().getHours();
  useStore.getState().setSettings({ scheduleOn: true, scheduleFrom: at(h + 2), scheduleTo: at(h + 3) });
  await settle();
  expect(runs[0].signal.reason).toBe("hours");
  expect(useStore.getState().held).toBe(true);
  expect(status("f1")).toBe("queued");
  expect(runs.length).toBe(1); // nothing starts while held

  // The hours begin: it goes on, and Pause still reaches it.
  useStore.getState().setSettings({ scheduleOn: false });
  await settle();
  expect(useStore.getState().held).toBe(false);
  expect(runs.length).toBe(2);
  expect(status("f1")).toBe("downloading");
  const { pause } = await import("./queue");
  pause("f1");
  await settle();
  expect(runs[1].signal.reason).toBe("pause");
  expect(status("f1")).toBe("paused");
});

test("Stop and save: the recording stops, what it has becomes an MP4, and the download finishes", async () => {
  const item = { id: "live1", url: "https://youtu.be/live", title: "News", live: true, preset: "best" as const, status: "queued" as const, percent: 0, addedAt: 0 };
  useStore.getState().add([item]);
  enqueue(item);
  await settle();
  expect(status("live1")).toBe("downloading");
  expect(useStore.getState().items.find((i) => i.id === "live1")?.liveSince).toBeNumber();
  const { stopAndSave } = await import("./queue");
  stopAndSave("live1");
  await settle();
  expect(saved).toEqual(["D:\\Videos\\News [x] 720p.mp4.part"]);
  const done = useStore.getState().items.find((i) => i.id === "live1");
  expect(done?.status).toBe("done");
  expect(done?.file).toBe("D:\\Videos\\News [x] 720p.mp4");
});

test("a gallery counts its pictures and finishes with its folder", async () => {
  const item = { id: "g1", kind: "gallery" as const, url: "https://imgur.com/a/x", title: "Holiday", total: 3, status: "queued" as const, percent: 0, addedAt: 0 };
  useStore.getState().add([item]);
  enqueue(item);
  await settle();
  const done = useStore.getState().items.find((i) => i.id === "g1");
  expect(done).toMatchObject({ status: "done", images: 3, partial: false, file: "D:\\Pictures\\imgur\\Holiday" });
});

// The YouTube tabs (web.ts).
const { placeSite, takePick } = await import("./web");

test("a format picked in a player is downloaded once, and More options opens the Downloads tab", () => {
  useStore.setState({ items: [], tab: "youtube", held: false });
  expect(takePick({ id: "aqz-KE-bpKQ", format: "720p" })).toBe("added");
  expect(takePick({ id: "aqz-KE-bpKQ", format: "720p" })).toBe("listed");
  expect(takePick({ id: "aqz-KE-bpKQ", format: "mp3" })).toBe("added"); // the sound of the same video is another download
  const { items, tab } = useStore.getState();
  expect(items.map((i) => [i.url, i.preset])).toEqual([
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "mp3"],
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "720p"],
  ]);
  expect(tab).toBe("youtube"); // the video goes on
  expect(takePick({ id: "aqz-KE-bpKQ", format: "more" })).toBe("opened");
  expect(takePick({ id: "aqz-KE-bpKQ", format: "constructor" })).toBe("opened"); // not a format
  expect(useStore.getState()).toMatchObject({ tab: "download", link: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" });
});

test("a download that fails while a YouTube tab is open says so there, with the reason", async () => {
  const messages = () => toast.getHistory().filter((t) => "title" in t && t.title === "A download failed");
  const add = (id: string) => {
    const item: Item = { id, kind: "video", url: "https://www.youtube.com/watch?v=refused", title: id, site: "youtube.com", preset: "720p", status: "queued", percent: 0, addedAt: 0 };
    useStore.getState().add([item]);
    enqueue(item);
  };
  useStore.setState({ tab: "download" });
  add("list-shows-it");
  await settle();
  expect([status("list-shows-it"), messages().length]).toEqual(["error", 0]);
  useStore.setState({ tab: "youtube" });
  add("tab-says-it");
  await settle();
  expect([status("tab-says-it"), messages().length]).toEqual(["error", 1]);
  expect((messages()[0] as { description?: string }).description).toContain("not a bot");
  useStore.setState({ tab: "download" });
});

test("a site's place: one request at a time, the newest last", async () => {
  const places: unknown[] = [];
  const invoke = async (_: string, a: { place?: { width: number } }) => (await settle(), void places.push(a.place?.width));
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke } } });
  const at = (width: number) => ({ site: "youtube" as const, blockAds: true, x: 0, y: 0, width, height: 1 });
  void placeSite(at(1));
  void placeSite(at(2));
  void placeSite(at(3));
  await placeSite(); // hidden
  Reflect.deleteProperty(globalThis, "window");
  expect(places).toEqual([1, undefined]);
});

// The app's own updates (update.ts).
test("an update waits for a yes while a download runs, pauses it before the installer starts, and survives a failure", async () => {
  const { installUpdate, useUpdate } = await import("./update");
  const item = { id: "u1", kind: "file" as const, url: "https://example.com/u.zip", title: "u.zip", status: "queued" as const, percent: 0, addedAt: 0 };
  useStore.setState({ items: [item], conversions: [], held: false });
  enqueue(item);
  await settle();
  const seen: string[] = [];
  const found = {
    version: "9.9.9",
    download: async () => void seen.push(`download, u1 ${status("u1")}`),
    install: async () => {
      seen.push(`install, u1 ${status("u1")}`);
      throw new Error("signature mismatch"); // the real one ends the app, or fails like this
    },
  };
  useUpdate.setState({ found: found as never, installed: true, percent: undefined });
  await installUpdate();
  expect(seen).toEqual([]); // asked first
  expect(status("u1")).toBe("downloading");
  await installUpdate(true);
  expect(seen).toEqual(["download, u1 downloading", "install, u1 paused"]);
  expect(useUpdate.getState().percent).toBeUndefined(); // the button works again
  expect(JSON.stringify(toast.getHistory().find((t) => "title" in t && t.title === "Couldn't update the app"))).toContain("signature mismatch");

  // The portable exe opens the download page and replaces nothing.
  const asked: unknown[] = [];
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async (cmd: string, a: { url?: string }) => void asked.push([cmd, a.url]) } } });
  useUpdate.setState({ installed: false });
  await installUpdate();
  Reflect.deleteProperty(globalThis, "window");
  expect(asked).toEqual([["plugin:opener|open_url", "https://github.com/riteshintro/Bun-Downloader/releases/latest"]]);
  expect(seen.length).toBe(2);
});
