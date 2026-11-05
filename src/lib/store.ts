import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Target } from "./ffmpeg";
import type { Cookies, Preset } from "./ytdlp";

export type Status = "queued" | "downloading" | "processing" | "done" | "error" | "canceled";

export type Item = {
  id: string;
  url: string; // conversions: the input file on this PC
  title: string;
  thumbnail?: string;
  site?: string;
  preset: Preset | Target; // a Target means a local file conversion (see isTarget)
  status: Status;
  percent: number;
  speed?: string;
  eta?: string;
  size?: string;
  file?: string;
  infoFile?: string; // preview's saved lookup, reused once so the download starts faster
  error?: string;
  addedAt: number;
};

export type Settings = {
  dir: string; // "" = system Downloads folder
  concurrency: number;
  cookies: Cookies;
  preset: Preset;
  target: Target; // last format picked for converting files
};

type State = {
  items: Item[];
  settings: Settings;
  add: (items: Item[]) => void;
  update: (id: string, patch: Partial<Item>) => void;
  remove: (id: string) => void;
  clearFinished: () => void;
  setSettings: (patch: Partial<Settings>) => void;
};

export const isActive = (s: Status) => s === "queued" || s === "downloading" || s === "processing";

export const useStore = create<State>()(
  persist(
    (set) => ({
      items: [],
      settings: { dir: "", concurrency: 3, cookies: "none", preset: "best", target: "to-mp3" },
      add: (items) => set((s) => ({ items: [...items, ...s.items] })),
      update: (id, patch) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      clearFinished: () => set((s) => ({ items: s.items.filter((i) => isActive(i.status)) })),
      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: "yt-downloader",
      partialize: ({ items, settings }) => ({ items, settings }),
      // Downloads can't survive a restart; show them as canceled so Retry is offered.
      merge: (persisted, current) => {
        const p = persisted as Partial<State> | undefined;
        return {
          ...current,
          settings: { ...current.settings, ...p?.settings },
          items: (p?.items ?? []).map((i) => (isActive(i.status) ? { ...i, status: "canceled" as const, speed: undefined, eta: undefined } : i)),
        };
      },
    },
  ),
);
