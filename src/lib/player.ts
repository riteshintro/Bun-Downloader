// The offline player's queue. One <video> plays everything (OfflinePlayer.tsx hands it over with `attach`); this file
// decides what plays next.
import { create } from "zustand";
import { useStore, type Repeat, type Track } from "./store";
import type { Site } from "./web";

type State = {
  queue: Track[]; // in the order they play
  order: Track[]; // in the order they were given, for when shuffle is turned off
  index: number;
  open: boolean; // the big view; else the bar at the bottom
  playing: boolean;
  ended: boolean;
  rate: number;
  muted: boolean;
  captions: boolean;
  time: number; // seconds into the track
  length: number;
  countdown?: number; // seconds until the next video starts
  shelf: Partial<Record<Site, boolean>>; // the YouTube tabs showing the library instead of the site
};

export const usePlayer = create<State>(() => ({
  queue: [], order: [], index: 0, open: false, playing: false, ended: false, time: 0, length: 0, rate: 1, muted: false, captions: true, shelf: {},
}));
const { getState: get, setState: set } = usePlayer;
export const current = (s: State = get()): Track | undefined => s.queue[s.index];

let media: HTMLVideoElement | null = null;
export const attach = (el: HTMLVideoElement | null) => void (media = el);

// ---- Pure rules (player.test.ts) ----

// What plays after `index`, or undefined at the end.
export const after = (index: number, length: number, repeat: Repeat) => (index + 1 < length ? index + 1 : repeat === "all" && length ? 0 : undefined);

// In a random order, with `first` first.
export function shuffled<T>(list: T[], first: number, random = Math.random): T[] {
  const rest = list.filter((_, i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [list[first], ...rest];
}

export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}
// Where the one at `index` is after moving `from` to `to`.
export const follow = (index: number, from: number, to: number) =>
  index === from ? to : from < index && to >= index ? index - 1 : from > index && to <= index ? index + 1 : index;

// Where to go on with a video next time: not from its first seconds, nor from its end.
export const resumeAt = (at: number, duration: number) => (at > 5 && at < duration - 10 ? Math.floor(at) : undefined);

// ---- Playing ----

let timer: ReturnType<typeof setInterval> | undefined;
export function stopCountdown() {
  clearInterval(timer);
  set({ countdown: undefined });
}

// Remember where a video was left.
export function remember() {
  const t = current();
  if (!t || t.audio || !media?.duration) return;
  const { library, updateTrack } = useStore.getState();
  const at = resumeAt(media.currentTime, media.duration);
  const saved = library.find((track) => track.id === t.id);
  if (saved && saved.at !== at) updateTrack(t.id, { at });
}

function start(patch: Partial<State>) {
  remember();
  stopCountdown();
  const before = current()?.file;
  set({ ...patch, ended: false });
  // Another file starts by itself (autoPlay); the same one again has to be told.
  if (media && before === current()?.file) {
    media.currentTime = 0;
    void media.play().catch(() => {});
  }
}

// Play a list from one of its tracks. Videos open the big view; songs play in the bar.
export function play(tracks: Track[], from = 0, shuffle = useStore.getState().settings.shuffle) {
  if (!tracks[from]) return;
  if (shuffle !== useStore.getState().settings.shuffle) useStore.getState().setSettings({ shuffle });
  start({ order: tracks, queue: shuffle ? shuffled(tracks, from) : tracks, index: shuffle ? 0 : from, open: get().open || !tracks[from].audio });
}

export const jump = (index: number) => void (get().queue[index] && start({ index }));

export function next() {
  const { index, queue } = get();
  // By hand it always moves on, also when one track repeats.
  const n = after(index, queue.length, useStore.getState().settings.repeat === "off" ? "off" : "all");
  if (n !== undefined) start({ index: n });
}

export function previous() {
  const { index, queue } = get();
  if ((media && media.currentTime > 3) || (!index && useStore.getState().settings.repeat === "off")) start({ index });
  else start({ index: index ? index - 1 : queue.length - 1 });
}

export function toggle() {
  if (!media) return;
  stopCountdown();
  if (media.paused) void media.play().catch(() => {});
  else media.pause();
}

export const pause = () => media?.pause();

export function seek(to: number) {
  if (!media?.duration) return;
  stopCountdown();
  media.currentTime = Math.min(Math.max(0, to), media.duration);
}
export const skip = (seconds: number) => media && seek(media.currentTime + seconds);

// The track came to its end.
export function ended() {
  const { repeat, autoNext } = useStore.getState().settings;
  const { index, queue } = get();
  set({ playing: false, ended: true });
  if (repeat === "one") return start({ index });
  const n = after(index, queue.length, repeat);
  if (n === undefined) return;
  if (queue[index].audio) return start({ index: n });
  if (!autoNext) return;
  set({ countdown: 5 });
  timer = setInterval(() => {
    const left = (get().countdown ?? 0) - 1;
    if (left > 0) set({ countdown: left });
    else start({ index: n });
  }, 1000);
}

export function close() {
  remember();
  if (media?.hasAttribute("src")) {
    media.pause();
    media.removeAttribute("src");
    media.load();
  }
  stopCountdown();
  set({ queue: [], order: [], index: 0, open: false, playing: false, ended: false });
}

// ---- The queue ----

export function setShuffle(on: boolean) {
  useStore.getState().setSettings({ shuffle: on });
  const { queue, order, index } = get();
  if (!queue.length) return;
  set(on ? { queue: shuffled(queue, index), index: 0 } : { queue: order, index: Math.max(0, order.indexOf(queue[index])) });
}

export const cycleRepeat = () => {
  const { settings, setSettings } = useStore.getState();
  setSettings({ repeat: settings.repeat === "off" ? "all" : settings.repeat === "all" ? "one" : "off" });
};

// Next in line, or at the end. With nothing playing it starts.
export function addToQueue(track: Track, soon: boolean) {
  const { queue, order, index } = get();
  if (!queue.length) return play([track]);
  const i = queue.findIndex((t) => t.id === track.id);
  if (i === index) return;
  if (i >= 0) return move(i, soon ? index + (i > index ? 1 : 0) : queue.length - 1); // it is there once
  stopCountdown();
  arrange(queue.toSpliced(soon ? index + 1 : queue.length, 0, track), index, [...order, track]);
}

// Without shuffle, the order given is the one you made.
const arrange = (queue: Track[], index: number, order: Track[]) => set({ queue, index, order: useStore.getState().settings.shuffle ? order : queue });

export function move(from: number, to: number) {
  const { queue, order, index } = get();
  if (from === to || !queue[from] || !queue[to]) return;
  stopCountdown();
  arrange(moved(queue, from, to), follow(index, from, to), order);
}

export function removeAt(i: number) {
  const { queue, order, index } = get();
  if (queue.length <= 1) return close();
  const rest = { queue: queue.toSpliced(i, 1), order: order.toSpliced(order.indexOf(queue[i]), 1) };
  if (i === index) start({ ...rest, index: Math.min(index, queue.length - 2) });
  else set({ ...rest, index: i < index ? index - 1 : index });
}

// Going to a tab leaves the big view; the bar goes on playing.
useStore.subscribe((s, old) => {
  if (s.tab !== old.tab || s.visits !== old.visits) set({ open: false });
});
