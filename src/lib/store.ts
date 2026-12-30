import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isTarget, type ConvertOptions, type Probe, type Quality, type Res, type SizeMode, type Target } from "./ffmpeg";
import { isSong, watchable } from "./rules";
import { YOUTUBE, type Cookies, type Mp3Quality, type Preset } from "./ytdlp";

export type Status = "queued" | "downloading" | "processing" | "paused" | "done" | "error" | "canceled";

// video: a page yt-dlp reads. file: a direct link, downloaded over several connections. torrent: magnet or .torrent.
// gallery: pictures gallery-dl reads (an album, a post, a profile).
export type Kind = "video" | "file" | "torrent" | "gallery";

export type Item = {
  id: string;
  kind?: Kind; // missing: a video (lists saved before files and torrents)
  url: string; // a torrent's magnet link, .torrent link or .torrent file
  title: string;
  thumbnail?: string;
  site?: string;
  preset?: Preset; // videos only
  status: Status;
  percent: number;
  speed?: string;
  bps?: number; // the speed in bytes per second, for the totals in the title bar and on the Torrents tab
  eta?: string;
  size?: string;
  file?: string; // a torrent's folder when it has several files
  infoFile?: string; // preview's saved lookup, reused once so the download starts faster
  archive?: boolean; // from a playlist's "Download all": recorded in (and skipped via) the download archive
  error?: string;
  addedAt: number;
  dir?: string; // files and torrents: their folder, kept from the first start so a resume finds what it has
  conns?: number; // file: connections receiving now
  peers?: number; // torrent: peers connected now
  note?: string; // torrent: what it does while not receiving ("Checking files…")
  checking?: boolean; // torrent: reading the files already there (its ring turns mustard)
  hash?: string; // torrent: info hash
  only?: number[]; // torrent: the files picked (all when missing)
  files?: { i: number; path: string; size: number }[]; // torrent: the picked files, when there are a few (TORRENT_FILES_MAX)
  fileDone?: number[]; // torrent: bytes there of each of `files`
  checksum?: string; // file: the checksum its page gives (lowercase hex), checked when it finishes
  verified?: boolean; // file: its checksum matched
  unpacked?: string; // file: the folder its archive was unpacked into
  live?: boolean; // video: a live stream, recorded until Stop and save or its end
  liveSince?: number; // video: when its recording began
  images?: number; // gallery: pictures saved so far
  total?: number; // gallery: how many it has, when the lookup saw them all
  partial?: boolean; // gallery: some pictures couldn't be downloaded
  started?: boolean; // torrent: it began once, so the files in its folder are its own
};

// A finished YouTube download in the offline library. Clearing the downloads list leaves it here.
export type Track = {
  id: string; // the download's
  file: string;
  url: string;
  title: string;
  audio: boolean; // a song; else a video
  thumbnail?: string; // on the web
  addedAt: number;
  at?: number; // where a video was left, in seconds
  // Read from the file (library.ts, `look`):
  looked?: boolean;
  artist?: string;
  duration?: number;
  chapters?: { at: number; title: string }[];
  captions?: boolean;
  cover?: boolean; // saved on this PC
};

export type Repeat = "off" | "all" | "one";

export type Settings = {
  dir: string; // "" = system Downloads folder
  concurrency: number;
  connections: number; // per download: files, YouTube's pieces, HLS/DASH fragments
  speedLimit: number; // bytes a second (0: none)
  limitMode: "each" | "total"; // the limit holds each download, or all of them together
  scheduleOn: boolean; // download only between scheduleFrom and scheduleTo ("HH:MM")
  scheduleFrom: string;
  scheduleTo: string;
  whenDone: "nothing" | "sleep" | "shutdown"; // once, when all downloads finish; back to "nothing" at every start
  sortFolders: boolean; // Video, Music, Programs… folders inside the download folder
  unpack: boolean; // unpack archives when they finish downloading
  proxy: string; // "" = direct; http://, https://, socks4:// or socks5:// (torrents: SOCKS5 only)
  mp3Quality: Mp3Quality;
  shareRatio: number; // a finished torrent shares until it has sent this many times its size (0: not at all)
  cookies: Cookies;
  preset: Preset;
  subtitles: boolean;
  sponsorblock: boolean;
  adblock: boolean; // take the ads out of the YouTube tabs
  // The offline player, remembered.
  volume: number; // 0 to 1
  repeat: Repeat;
  shuffle: boolean;
  autoNext: boolean; // the next video starts by itself
  // Converter, remembered between batches.
  target: Target;
  res: Res;
  size: SizeMode;
  fitMB: number;
  quality: Quality;
  loud: boolean;
  saveTo: "next" | "folder";
  saveDir: string;
};

// A file conversion. Runs one at a time on the Convert tab, apart from downloads.
export type JobStatus = "queued" | "converting" | "done" | "error" | "canceled" | "skipped";
export type Job = {
  id: string;
  source: string;
  title: string;
  thumbnail?: string;
  opts: ConvertOptions;
  status: JobStatus;
  percent: number; // 0, or 100 when done; live progress lives in converter.ts (useLive), not in saved history
  dur?: number; // seconds that get converted, for the overall progress
  srcBytes?: number;
  outBytes?: number;
  file?: string;
  temp?: string; // being written here; left over after a crash, discarded at the next launch
  error?: string;
  archived?: boolean; // finished in an earlier batch: shown under "Earlier"
  addedAt: number;
  doneAt?: number;
};

// A file picked on the Convert tab, not started yet. Lives only while the app runs.
export type Staged = {
  id: string;
  path: string;
  name: string;
  title?: string;
  thumbnail?: string;
  probe?: Probe;
  probeError?: string;
  trimOpen?: boolean;
  trimStart?: string; // as typed, "1:30"
  trimEnd?: string;
};

export type Tab = "download" | "youtube" | "music" | "torrents" | "convert" | "settings";

type State = {
  items: Item[];
  library: Track[];
  settings: Settings;
  conversions: Job[];
  staged: Staged[];
  tab: Tab;
  visits: number; // goes up whenever a tab is opened, the one that shows too: the big player makes way (player.ts)
  torrentLink?: string; // a magnet link or .torrent pasted or dropped elsewhere, for the Torrents tab to open
  link?: string; // a YouTube page to look up on the Downloads tab, from the YouTube tabs
  batch?: string[]; // several links at once, waiting on the Downloads tab for "Download N"
  held: boolean; // outside the download hours: nothing starts
  add: (items: Item[]) => void;
  update: (id: string, patch: Partial<Item>) => void;
  remove: (id: string) => void;
  keep: (track: Track) => void;
  updateTrack: (id: string, patch: Partial<Track>) => void;
  forget: (ids: string[]) => void;
  setSettings: (patch: Partial<Settings>) => void;
  setTab: (tab: Tab) => void;
  openTorrent: (link: string) => void;
  stage: (files: Staged[]) => void;
  updateStaged: (id: string, patch: Partial<Staged>) => void;
  unstage: (id: string) => void;
  clearStaged: () => void;
  addJobs: (jobs: Job[]) => void;
  updateJob: (id: string, patch: Partial<Job>) => void;
  removeJob: (id: string) => void;
  archiveFinished: () => void;
  clearHistory: () => void;
};

export const isActive = (s: Status) => s === "queued" || s === "downloading" || s === "processing";
export const isUnfinished = (s: Status) => isActive(s) || s === "paused";
export const isJobActive = (s: JobStatus) => s === "queued" || s === "converting";

const HISTORY_MAX = 100;
// A torrent's files get their own progress on its row when it has at most this many picked.
export const TORRENT_FILES_MAX = 100;

export const DEFAULT_SETTINGS: Settings = {
  dir: "",
  concurrency: 3,
  connections: 4,
  speedLimit: 0,
  limitMode: "total",
  scheduleOn: false,
  scheduleFrom: "01:00",
  scheduleTo: "07:00",
  whenDone: "nothing",
  sortFolders: false,
  unpack: false,
  proxy: "",
  mp3Quality: "0",
  shareRatio: 0,
  cookies: "none",
  preset: "compat",
  subtitles: false,
  sponsorblock: false,
  adblock: true,
  volume: 1,
  repeat: "off",
  shuffle: false,
  autoNext: true,
  target: "to-mp4",
  res: "orig",
  size: "balanced",
  fitMB: 25,
  quality: "high",
  loud: false,
  saveTo: "next",
  saveDir: "",
};

// A finished download as the player takes it, and whether the library keeps it: what came from YouTube.
export const trackOf = (i: Item): Track | undefined =>
  i.file && watchable(i.file) ? { id: i.id, file: i.file, url: i.url, title: i.title, audio: isSong(i.file), thumbnail: i.thumbnail, addedAt: Date.now() } : undefined;
export const isKept = (t: Track) => YOUTUBE.test(t.url);

const settingsToOpts = (s: Settings): ConvertOptions => ({ target: s.target, res: s.res, size: s.size, fitMB: s.fitMB, quality: s.quality, loud: s.loud });

export const useStore = create<State>()(
  persist(
    (set) => ({
      items: [],
      library: [],
      settings: DEFAULT_SETTINGS,
      conversions: [],
      staged: [],
      tab: "download",
      visits: 0,
      held: false,
      add: (items) => set((s) => ({ items: [...items, ...s.items] })),
      update: (id, patch) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      keep: (track) => set((s) => ({ library: [track, ...s.library] })),
      updateTrack: (id, patch) => set((s) => ({ library: s.library.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
      forget: (ids) => set((s) => ({ library: s.library.filter((t) => !ids.includes(t.id)) })),
      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      setTab: (tab) => set((s) => ({ tab, visits: s.visits + 1 })),
      openTorrent: (link) => set({ tab: "torrents", torrentLink: link }),
      stage: (files) => set((s) => ({ staged: [...s.staged, ...files] })),
      updateStaged: (id, patch) => set((s) => ({ staged: s.staged.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
      unstage: (id) => set((s) => ({ staged: s.staged.filter((f) => f.id !== id) })),
      clearStaged: () => set({ staged: [] }),
      addJobs: (jobs) => set((s) => ({ conversions: [...s.conversions, ...jobs] })),
      updateJob: (id, patch) => set((s) => ({ conversions: s.conversions.map((j) => (j.id === id ? { ...j, ...patch } : j)) })),
      removeJob: (id) => set((s) => ({ conversions: s.conversions.filter((j) => j.id !== id) })),
      // Finished jobs move to "Earlier"; only the newest HISTORY_MAX are kept.
      archiveFinished: () =>
        set((s) => {
          const all = s.conversions.map((j) => (!j.archived && !isJobActive(j.status) ? { ...j, archived: true } : j));
          const old = all.filter((j) => j.archived).slice(-HISTORY_MAX);
          return { conversions: [...old, ...all.filter((j) => !j.archived)] };
        }),
      clearHistory: () => set((s) => ({ conversions: s.conversions.filter((j) => !j.archived) })),
    }),
    {
      name: "yt-downloader",
      partialize: ({ items, library, settings, conversions }) => ({ items, library, settings, conversions }),
      merge: (persisted, current) => {
        const p = persisted as Partial<State> | undefined;
        // "When downloads finish" counts for the run it was chosen in only.
        const settings = { ...current.settings, ...p?.settings, whenDone: "nothing" as const };
        const items = p?.items ?? [];
        // Conversions used to sit in the downloads list; they belong to the Convert tab's history now.
        const moved: Job[] = items
          .filter((i) => isTarget(i.preset as string))
          .map((i) => ({
            id: i.id,
            source: i.url,
            title: i.title,
            opts: { ...settingsToOpts(settings), target: i.preset as unknown as Target },
            status: i.status === "done" ? "done" : i.status === "error" ? "error" : "canceled",
            percent: i.percent,
            file: i.file,
            error: i.error,
            archived: true,
            addedAt: i.addedAt,
            doneAt: i.addedAt,
          }));
        return {
          ...current,
          settings,
          // Before the library existed: it starts with the finished downloads still in the list.
          library: p?.library ?? items.filter((i) => i.status === "done").flatMap((i) => trackOf(i) ?? []).filter(isKept),
          // Downloads stop when the app closes; they show as paused, and Resume goes on from what they have.
          items: items
            .filter((i) => !isTarget(i.preset as string))
            .map((i) =>
              isActive(i.status) ? { ...i, status: "paused" as const, speed: undefined, bps: undefined, eta: undefined, conns: undefined, peers: undefined, note: undefined, checking: undefined } : i,
            ),
          conversions: [...moved, ...(p?.conversions ?? [])].map((j) =>
            isJobActive(j.status) ? { ...j, status: "canceled" as const } : j,
          ),
        };
      },
    },
  ),
);
