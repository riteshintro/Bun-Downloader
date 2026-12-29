// The offline library: finished YouTube downloads with what their files say about themselves (artist, length, chapters)
// and a cover kept on this PC. The list is in the store.
import { appLocalDataDir, join } from "@tauri-apps/api/path";
import { remove } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import PQueue from "p-queue";
import { saveCover } from "./engine";
import { isKept, trackOf, useStore, type Item, type Track } from "./store";

type Tags = Record<string, string>;
type Raw = {
  format?: { duration?: string; tags?: Tags };
  streams?: { codec_type?: string; tags?: Tags }[];
  chapters?: { start_time?: string; tags?: Tags }[];
};

// ffprobe's answer about a file. MP4 and MP3 keep the tags on the file, Opus on its stream, FLAC in capitals.
export function parseDetails(json: string): Pick<Track, "artist" | "duration" | "chapters" | "captions"> {
  const raw = JSON.parse(json) as Raw;
  const streams = raw.streams ?? [];
  const tags = Object.fromEntries([raw.format?.tags, ...streams.map((s) => s.tags)].reverse().flatMap((t) => Object.entries(t ?? {}).map(([k, v]) => [k.toLowerCase(), v])));
  const chapters = (raw.chapters ?? []).map((c, i) => ({ at: Number(c.start_time) || 0, title: c.tags?.title || `Chapter ${i + 1}` }));
  return {
    artist: tags.artist || undefined,
    duration: Number(raw.format?.duration) || undefined,
    chapters: chapters.length > 1 ? chapters : undefined,
    captions: streams.some((s) => s.codec_type === "subtitle") || undefined,
  };
}

const looking = new PQueue({ concurrency: 2 });
const asked = new Set<string>(); // looked at, or waiting to be, since the app started

// Read a new track's file and save its cover. A file that can't be read now is tried again at the next start.
export function look(track: Track) {
  if (track.looked || asked.has(track.id)) return;
  asked.add(track.id);
  void looking
    .add(async () => {
      if (!useStore.getState().library.some((t) => t.id === track.id)) return; // removed while it waited
      const args = ["-v", "error", "-show_entries", "format=duration:format_tags=artist:stream=codec_type:stream_tags=artist:chapter=start_time:chapter_tags=title", "-of", "json", "-i", track.file];
      const res = await Command.create("ffprobe", args).execute();
      if (res.code !== 0) return;
      const details = parseDetails(res.stdout);
      // A video's own picture (no cover on the web, or offline) from a little way in: the first one is often black.
      const at = track.audio ? 0 : Math.min((details.duration ?? 0) / 10, 60);
      const cover = await saveCover({ id: track.id, file: track.file, web: track.thumbnail, at }).catch(() => false);
      useStore.getState().updateTrack(track.id, { ...details, cover, looked: true });
    })
    .catch(() => {});
}

// A download finished: YouTube's stay in the library.
export function keepItem(item: Item) {
  const track = trackOf(item);
  if (track && isKept(track)) keep(track);
}

export function keep(track: Track) {
  // Downloaded again: the entry it replaces goes, with its cover.
  forget(useStore.getState().library.filter((t) => t.file === track.file));
  useStore.getState().keep(track);
  look(track);
}

// Captions as ffmpeg writes them (WebVTT): when each one shows, in seconds, and its text.
export function parseVtt(vtt: string) {
  const sec = (s: string) => s.split(":").reduce((n, part) => n * 60 + Number(part), 0);
  return vtt.split(/\r?\n\r?\n/).flatMap((block) => {
    const m = /^((?:\d+:)?\d\d:\d\d\.\d{3}) --> ((?:\d+:)?\d\d:\d\d\.\d{3}).*\n([\s\S]+)/m.exec(block.replaceAll("\r", ""));
    return m ? [{ from: sec(m[1]), to: sec(m[2]), text: m[3].trim() }] : [];
  });
}

// Take tracks out of the library. Their files stay where they are.
export function forget(tracks: Track[]) {
  useStore.getState().forget(tracks.map((t) => t.id));
  for (const t of tracks) asked.delete(t.id);
  for (const t of tracks) if (t.cover) void appLocalDataDir().then((d) => join(d, "covers", `${t.id}.jpg`)).then((f) => remove(f)).catch(() => {});
}
