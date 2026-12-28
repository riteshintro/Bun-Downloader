import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { useQuery } from "@tanstack/react-query";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { AudioLinesIcon, EllipsisIcon, ExternalLinkIcon, FilmIcon, FolderOpenIcon, ListEndIcon, ListStartIcon, MusicIcon, PlayIcon, SearchIcon, ShuffleIcon, Trash2Icon, WifiOffIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { coverUrl, fileSize } from "@/lib/engine";
import { formatDuration } from "@/lib/format";
import { forget, keep } from "@/lib/library";
import { addToQueue, current, play, toggle, usePlayer } from "@/lib/player";
import { plural } from "@/lib/rules";
import { useStore, type Track } from "@/lib/store";
import type { Site } from "@/lib/web";

// A track's picture: the one saved on this PC, else the one on the web, else an icon.
export function Cover({ track, className }: { track: Track; className?: string }) {
  const sources = [track.cover && coverUrl(track.id), track.thumbnail].filter((s) => !!s) as string[];
  const [failed, setFailed] = useState<string[]>([]);
  const src = sources.find((s) => !failed.includes(s));
  const Fallback = track.audio ? MusicIcon : FilmIcon;
  return src ? (
    <img src={src} alt="" draggable={false} loading="lazy" className={cn("size-full object-cover", className)} onError={() => setFailed([...failed, src])} />
  ) : (
    <span className={cn("flex size-full items-center justify-center bg-muted text-muted-foreground", className)}>
      <Fallback className="size-1/3 max-h-16 max-w-16" aria-hidden />
    </span>
  );
}

const fail = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });
export const openOutside = (file: string) => void openPath(file).catch(fail("Couldn't open the file"));

function More({ track, className }: { track: Track; className?: string }) {
  const item = (icon: ReactNode, label: string, onClick: () => void, danger?: boolean) => (
    <Menu.Item
      onClick={onClick}
      className={cn("flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-muted [&_svg]:size-4 [&_svg]:shrink-0", danger && "text-destructive")}
    >
      {icon} {label}
    </Menu.Item>
  );
  const queue = (soon: boolean) => {
    if (usePlayer.getState().queue.length) toast.success(soon ? "Plays next" : "Added to the queue", { description: track.title }); // else it starts, which you see
    addToQueue(track, soon);
  };
  return (
    <Menu.Root>
      <Menu.Trigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${track.title}`} className={className} />}>
        <EllipsisIcon />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} className="z-50">
          <Menu.Popup className="sticker min-w-52 rounded-xl bg-popover p-1 text-popover-foreground outline-none">
            {item(<ListStartIcon />, "Play next", () => queue(true))}
            {item(<ListEndIcon />, "Add to the queue", () => queue(false))}
            {item(<FolderOpenIcon />, "Show in folder", () => void revealItemInDir(track.file).catch(fail("Couldn't show the file")))}
            {item(<ExternalLinkIcon />, "Open in your own player", () => openOutside(track.file))}
            {item(
              <Trash2Icon />,
              "Remove from library",
              () => {
                forget([track]);
                toast("Removed from the library", { description: "The file is still in its folder.", action: { label: "Undo", onClick: () => keep({ ...track, cover: undefined, looked: undefined }) } });
              },
              true,
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

const SORTS = [
  { value: "new", label: "Newest first" },
  { value: "title", label: "Title, A to Z" },
  { value: "artist", label: "Artist, A to Z" },
  { value: "long", label: "Longest first" },
];
const byText = (a = "", b = "") => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const ORDER: Record<string, (a: Track, b: Track) => number> = {
  new: (a, b) => b.addedAt - a.addedAt,
  title: (a, b) => byText(a.title, b.title),
  artist: (a, b) => byText(a.artist ?? "\uffff", b.artist ?? "\uffff") || byText(a.title, b.title), // the ones without at the end
  long: (a, b) => (b.duration ?? 0) - (a.duration ?? 0),
};

// The mark on the track that plays now.
const Playing = ({ moving }: { moving: boolean }) => <AudioLinesIcon className={cn("size-5", moving && "motion-safe:animate-pulse")} aria-label="Playing now" />;

function VideoCard({ track, now, moving, onPlay }: { track: Track; now: boolean; moving: boolean; onPlay: () => void }) {
  return (
    <li className="group flex min-w-0 flex-col gap-2">
      <button
        type="button"
        aria-label={`Play ${track.title}`}
        onClick={onPlay}
        className={cn("sticker relative aspect-video w-full overflow-hidden rounded-2xl bg-muted outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring/60 motion-safe:hover:-translate-y-0.5", now && "border-primary")}
      >
        <Cover track={track} />
        <span className={cn("absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100", now && "opacity-100")}>
          <span className="flex size-12 items-center justify-center rounded-full border-2 border-outline bg-primary text-primary-foreground">
            {now ? <Playing moving={moving} /> : <PlayIcon className="size-5 translate-x-px fill-current" aria-hidden />}
          </span>
        </span>
        {track.duration && <span className="absolute right-2 bottom-2.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">{formatDuration(track.duration)}</span>}
        {/* How far you got. */}
        {!!track.at && !!track.duration && (
          <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/50" aria-hidden>
            <span className="block h-full bg-tube" style={{ width: `${(track.at / track.duration) * 100}%` }} />
          </span>
        )}
      </button>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm leading-snug font-semibold" title={track.title}>{track.title}</p>
          <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
            {[track.artist, track.at && `${formatDuration(track.at)} watched`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <More track={track} className="-mr-1" />
      </div>
    </li>
  );
}

function SongRow({ track, now, moving, onPlay }: { track: Track; now: boolean; moving: boolean; onPlay: () => void }) {
  return (
    <li className={cn("group flex items-center gap-3 rounded-2xl border-2 border-transparent p-1.5 pr-2 hover:bg-card", now && "border-outline bg-card")} onDoubleClick={onPlay}>
      <button type="button" aria-label={`Play ${track.title}`} onClick={onPlay} className="relative size-12 shrink-0 overflow-hidden rounded-xl border-2 border-input outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
        <Cover track={track} />
        <span className={cn("absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 group-focus-within:opacity-100 group-hover:opacity-100", now && "opacity-100")}>
          {now ? <Playing moving={moving} /> : <PlayIcon className="size-5 fill-current" aria-hidden />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[15px] font-semibold", now && "text-brand")} title={track.title}>{track.title}</p>
        <p className="truncate text-[13px] text-muted-foreground">{track.artist ?? "Unknown artist"}</p>
      </div>
      <span className="text-[13px] text-muted-foreground tabular-nums">{formatDuration(track.duration)}</span>
      <More track={track} />
    </li>
  );
}

// What was downloaded from YouTube, to play without the internet.
export function Library({ site, name, online }: { site: Site; name: string; online: boolean }) {
  const library = useStore((s) => s.library);
  const [songs, setSongs] = useState(site === "music");
  const [query, setQuery] = useState("");
  const words = useDeferredValue(query).toLowerCase().split(/\s+/).filter(Boolean);
  const [sort, setSort] = useState("new");
  const id = usePlayer((s) => current(s)?.id);
  const moving = usePlayer((s) => s.playing);

  // A file moved, deleted, or on a drive that isn't plugged in is hidden, and back when its file is.
  // ponytail: one question per file each time the library opens; ask for all at once if thousands get slow.
  const files = library.map((t) => t.file);
  const missing = useQuery({
    queryKey: ["missing", files],
    queryFn: async () => new Set((await Promise.all(files.map(async (f) => ((await fileSize(f)) === null ? f : "")))).filter(Boolean)),
    staleTime: 0,
    placeholderData: (before) => before,
  });
  const there = library.filter((t) => !missing.data?.has(t.file));
  const gone = library.length - there.length;
  const count = { songs: there.filter((t) => t.audio).length, videos: there.filter((t) => !t.audio).length };
  // Opened on the empty side, with something on the other one: show that.
  useEffect(() => {
    if (missing.data && !(songs ? count.songs : count.videos) && (songs ? count.videos : count.songs)) setSongs(!songs);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the library opens
  }, [!!missing.data]);

  const shown = there
    .filter((t) => t.audio === songs && words.every((w) => `${t.title} ${t.artist ?? ""}`.toLowerCase().includes(w)))
    .sort(ORDER[sort]);
  // The one that plays already: open or go on with it, rather than start it over.
  const start = (i: number) => {
    if (shown[i].id !== id) return play(shown, i);
    if (!songs) usePlayer.setState({ open: true });
    if (songs || !moving) toggle();
  };
  const total = formatDuration(shown.reduce((n, t) => n + (t.duration ?? 0), 0));

  return (
    <div className="flex-1 overflow-y-auto [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
      <section aria-labelledby="library-title" className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 pt-7 pb-12">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1">
            <h2 id="library-title" className="font-heading text-2xl font-semibold">Your offline library</h2>
            <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
              {!online && <WifiOffIcon className="size-4 shrink-0" aria-hidden />}
              {online ? "Downloaded from YouTube. Plays here without the internet." : `You're offline. ${name} comes back with your connection; these play without it.`}
            </p>
          </div>
          <div className="flex gap-2.5">
            <Button onClick={() => play(shown, 0, false)} disabled={!shown.length}>
              <PlayIcon className="fill-current" /> Play all
            </Button>
            <Button
              variant="outline"
              disabled={!shown.length}
              onClick={() => play(shown, Math.floor(Math.random() * shown.length), true)}
            >
              <ShuffleIcon /> Shuffle
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div role="group" aria-label="Show" className="flex gap-1 rounded-full border-2 border-input bg-muted p-1">
            {[{ on: !songs, label: "Videos", n: count.videos, set: false }, { on: songs, label: "Songs", n: count.songs, set: true }].map((b) => (
              <button
                key={b.label}
                type="button"
                aria-pressed={b.on}
                onClick={() => setSongs(b.set)}
                className="flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-foreground aria-pressed:text-background"
              >
                {b.label} <span className="tabular-nums opacity-70">{b.n}</span>
              </button>
            ))}
          </div>
          <div className="relative min-w-44 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your library" aria-label="Search your library" className="h-10 rounded-xl border-2 border-input bg-card pl-9" />
          </div>
          <Select items={SORTS} value={sort} onValueChange={(v) => v && setSort(v)}>
            <SelectTrigger aria-label="Sort" className="h-10 w-40 rounded-xl border-2 border-input bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {!shown.length ? (
          <p className="rounded-[22px] border-2 border-dashed border-border px-6 py-14 text-center text-sm text-muted-foreground">
            {words.length && (songs ? count.songs : count.videos)
              ? `Nothing here matches “${query.trim()}”.`
              : songs
                ? "No songs yet. Press the orange Download button in a player and pick an audio format; the song shows up here when it finishes."
                : "No videos yet. Press the orange Download button in a player; the video shows up here when it finishes."}
          </p>
        ) : songs ? (
          <ul aria-label="Songs" className="flex flex-col gap-0.5">
            {shown.map((t, i) => <SongRow key={t.id} track={t} now={t.id === id} moving={moving} onPlay={() => start(i)} />)}
          </ul>
        ) : (
          <ul aria-label="Videos" className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-5 gap-y-6">
            {shown.map((t, i) => <VideoCard key={t.id} track={t} now={t.id === id} moving={moving} onPlay={() => start(i)} />)}
          </ul>
        )}
        <p className="text-[13px] text-muted-foreground">
          {[shown.length > 1 && total && `${plural(shown.length, songs ? "song" : "video")}, ${total} in all`, gone > 0 && `${plural(gone, "download")} hidden: the file was moved or its drive isn't connected`].filter(Boolean).join(" · ")}
        </p>
      </section>
    </div>
  );
}
