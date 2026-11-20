import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { join } from "@tauri-apps/api/path";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import {
  AlertCircleIcon,
  ClipboardIcon,
  DownloadIcon,
  FileDownIcon,
  LinkIcon,
  ListVideoIcon,
  Loader2Icon,
  RotateCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { basename, formatBytes, formatDate, formatDuration, formatViews, isUrl, prettyUrl, siteOf } from "@/lib/format";
import { chooseFiles } from "@/lib/converter";
import { archivedIds, cacheDir } from "@/lib/deps";
import { probeFile, type FileProbe } from "@/lib/engine";
import { enqueue } from "@/lib/queue";
import { useStore, type Item } from "@/lib/store";
import {
  archiveKey,
  estimateSize,
  fetchInfo,
  friendlyError,
  isAudioPreset,
  isTorrent,
  linkOrSearch,
  PRESETS,
  presetsFor,
  qualityLabel,
  searchQuery,
  type Cookies,
  type Entry,
  type Info,
  type Preset,
} from "@/lib/ytdlp";

const thumbOf = (i: { thumbnail?: string; thumbnails?: { url: string }[] }) => i.thumbnail ?? i.thumbnails?.at(-1)?.url;
const isLink = (s: string) => isUrl(s) || isTorrent(s);

// What a link turns out to be.
type Found = { kind: "video"; info: Info } | { kind: "file"; file: FileProbe };

// A link is asked first: a file (not a page) downloads directly over several connections; a page goes to yt-dlp.
// YouTube is always a page, so it skips the question. (Torrents have their own tab.)
async function lookup(target: string, cookies: Cookies, connections: number): Promise<Found> {
  if (isUrl(target) && !/^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be)\//i.test(target)) {
    const file = await probeFile(target).catch(() => undefined); // unreachable: let yt-dlp say why
    if (file && !file.page) return { kind: "file", file };
  }
  return { kind: "video", info: await fetchInfo(target, cookies, connections) };
}

// While typing: what the box will do with its text. Only a hint; Fetch decides for real.
function hintFor(text: string) {
  const t = text.trim();
  if (!t) return { label: "Video, file, magnet or search", tone: "bg-muted text-muted-foreground" };
  if (isTorrent(t)) return { label: "Magnet · opens in Torrents", tone: "bg-torrent/35" };
  if (/^(https?:\/\/)?([a-z0-9-]+\.)*(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|soundcloud\.com|twitch\.tv|dailymotion\.com|instagram\.com|x\.com|twitter\.com|reddit\.com|facebook\.com)\//i.test(t))
    return { label: "Video page", tone: "bg-primary/30" };
  if (/^https?:\/\/\S+\.(zip|rar|7z|iso|img|exe|msi|dmg|pdf|apk|tar|gz|xz|mp4|mkv|mov|webm|mp3|flac|wav)([?#]\S*)?$/i.test(t))
    return { label: "File link", tone: "bg-sky-500/25" };
  if (linkOrSearch(t) === t || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*$/i.test(t)) return { label: "Link", tone: "bg-muted text-muted-foreground" };
  return { label: "Search YouTube", tone: "bg-convert/40" };
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <IconButton label="Close" shortcut="Esc" onClick={onClose} className="-mt-1 -mr-1">
      <XIcon />
    </IconButton>
  );
}

function FileCard({ url, file, onStart, onClose }: { url: string; file: FileProbe; onStart: () => void; onClose: () => void }) {
  const connections = useStore((s) => s.settings.connections);
  const size = formatBytes(file.size);
  const how = file.resumable
    ? connections > 1 ? `${connections} connections at once, and it resumes if stopped` : "Resumes if stopped"
    : "One connection: this server sends the file whole, so it can't resume";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border-2 border-input bg-sky-500/20">
          <FileDownIcon className="size-7" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-heading text-xl leading-snug font-semibold break-all" title={file.name}>{file.name}</p>
          <p className="mt-1 truncate text-sm text-muted-foreground">{[siteOf(url), size ?? "Size unknown"].join(" · ")}</p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-border pt-4">
        <p className="text-[13px] text-muted-foreground">{how}</p>
        <Button className="h-13 rounded-2xl px-6 text-base" onClick={onStart}>
          <DownloadIcon /> Download {size && <span className="font-medium">· {size}</span>}
        </Button>
      </div>
    </div>
  );
}

// YouTube search results: pick one, then it loads like a pasted link.
function SearchResults({ query, entries, onPick, onClose }: { query: string; entries: Entry[]; onPick: (url: string) => void; onClose: () => void }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 truncate font-heading text-xl font-semibold">Results for “{query}”</p>
        <CloseButton onClose={onClose} />
      </div>
      {entries.length ? (
        <ul className="-mx-2 max-h-[28rem] overflow-y-auto [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
          {entries.map((e) => (
            <li key={e.url}>
              <button
                type="button"
                onClick={() => onPick(e.url)}
                className="flex w-full items-center gap-3.5 rounded-2xl border-2 border-transparent p-2 text-left outline-none hover:border-input hover:bg-muted/50 focus-visible:border-input focus-visible:bg-muted/50"
              >
                <span className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-xl border-2 border-input bg-muted">
                  {thumbOf(e) && <img src={thumbOf(e)} alt="" loading="lazy" className="size-full object-cover" />}
                  {formatDuration(e.duration) && (
                    <span className="absolute right-1 bottom-1 rounded-md bg-black/80 px-1.5 text-[11px] font-bold text-white tabular-nums">
                      {formatDuration(e.duration)}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[14.5px] leading-snug font-semibold">{e.title ?? e.url}</span>
                  <span className="mt-1 block truncate text-[13px] text-muted-foreground">
                    {[e.channel ?? e.uploader, formatViews(e.view_count)].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">No videos found. Try other words.</p>
      )}
    </div>
  );
}

function shortLabel(p: Preset, maxRes?: number) {
  if (p === "best") return maxRes ? `Best · ${qualityLabel(maxRes)}` : "Best";
  if (p === "audio") return "Original";
  return p === "mp3" || p === "m4a" ? p.toUpperCase() : p;
}

const DETAIL: Record<Preset, string> = {
  best: "The highest quality there is, as MP4",
  "1080p": "Capped at 1080p, as MP4",
  "720p": "Capped at 720p, smaller",
  audio: "The best sound, untouched",
  mp3: "Converted, plays everywhere",
  m4a: "AAC, saved as it is",
};

// Save the preview's lookup so the download skips looking the video up again (best effort).
async function saveLookup(info: Info, id: string) {
  try {
    const dir = await cacheDir();
    await mkdir(dir, { recursive: true });
    const file = await join(dir, `${id}.info.json`);
    await writeTextFile(file, JSON.stringify(info));
    return file;
  } catch {
    return undefined; // the download just looks the URL up itself
  }
}

const sizeLabel = (info: Info, p: Preset) => {
  const s = formatBytes(estimateSize(info, p));
  return s && `~${s}`;
};

// One radio card per format, video first, then sound only.
function FormatCards({ info, value, onChange }: { info: Info; value: Preset; onChange: (p: Preset) => void }) {
  const { video, audio, maxRes } = presetsFor(info);
  const group = (title: string, items: Preset[]) =>
    items.length > 0 && (
      <fieldset className="min-w-0">
        <legend className="mb-2.5 font-heading text-lg font-semibold">{title}</legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2.5">
          {items.map((p) => {
            const on = p === value;
            return (
              <label
                key={p}
                className={cn(
                  "relative flex cursor-pointer flex-col gap-1 rounded-2xl border-2 border-input p-3.5 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                  on ? "bg-primary/20 shadow-[3px_3px_0_var(--outline)]" : "bg-card hover:bg-muted/60",
                )}
              >
                <input type="radio" name="format" value={p} checked={on} onChange={() => onChange(p)} className="sr-only" />
                <span className="flex items-center justify-between gap-2">
                  <span className="font-heading text-xl font-semibold">{shortLabel(p, maxRes)}</span>
                  <span aria-hidden className={cn("flex size-5 items-center justify-center rounded-full border-2 border-input", on ? "bg-primary" : "bg-card")}>
                    {on && <span className="size-2 rounded-full bg-[#2b1a12]" />}
                  </span>
                </span>
                <span className="text-[12.5px] text-muted-foreground">{DETAIL[p]}</span>
                <span className="text-[15px] font-bold tabular-nums">{sizeLabel(info, p) ?? "Size unknown"}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  return (
    <div className="flex flex-col gap-4">
      {group("Video", video)}
      {group("Sound only", audio)}
    </div>
  );
}

export function AddDownload({ onOpenSettings }: { onOpenSettings: () => void }) {
  const cookies = useStore((s) => s.settings.cookies);
  const connections = useStore((s) => s.settings.connections);
  const savedPreset = useStore((s) => s.settings.preset);
  const saveDir = useStore((s) => s.settings.dir);
  const subtitles = useStore((s) => s.settings.subtitles);
  const sponsorblock = useStore((s) => s.settings.sponsorblock);
  const setSettings = useStore((s) => s.setSettings);
  const [input, setInput] = useState("");
  const [url, setUrl] = useState("");
  const [clip, setClip] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const seen = useRef(new Set<string>()); // links already used or dismissed
  const inputRef = useRef<HTMLInputElement>(null);

  const info = useQuery({
    queryKey: ["lookup", url, cookies, connections],
    queryFn: () => lookup(url, cookies, connections),
    enabled: !!url,
    retry: false,
    staleTime: 5 * 60_000,
  });

  // A link loads its video, playlist or file; a magnet link or .torrent goes to the Torrents tab; any other text
  // searches YouTube.
  const load = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    seen.current.add(t);
    if (isTorrent(t)) {
      setInput("");
      setClip(undefined);
      return useStore.getState().openTorrent(t);
    }
    const target = linkOrSearch(t);
    useStore.getState().setTab("download"); // a link pasted or dropped on another tab still lands here
    setClip(undefined);
    setInput(searchQuery(target) ?? target);
    setUrl(target);
  }, []);

  const reset = () => {
    setInput("");
    setUrl("");
    inputRef.current?.focus();
  };

  const pasteClipboard = async () => {
    const text = (await readText().catch(() => "")).trim();
    if (text) load(text);
    else toast.info("There's nothing to paste", { description: "Copy a link first." });
  };

  // Offer a freshly copied link whenever the window gets focus (never auto-fetch it).
  useEffect(() => {
    const check = async () => {
      const text = (await readText().catch(() => "")).trim();
      if (isLink(text) && !seen.current.has(text)) setClip(text);
    };
    void check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);

  // Ctrl+V anywhere outside a text field fetches the pasted link.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable]")) return;
      const text = e.clipboardData?.getData("text") ?? "";
      if (!isLink(text)) return;
      e.preventDefault();
      load(text);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [load]);

  // Drag a link from the browser onto the window.
  useEffect(() => {
    let depth = 0;
    // Files can't be taken from a drop (the page never sees their paths), but the drop must never reach WebView2,
    // which would open the file in place of the app.
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const hasLink = (e: DragEvent) => !hasFiles(e) && !!e.dataTransfer?.types.some((t) => t === "text/uri-list" || t === "text/plain");
    const enter = (e: DragEvent) => {
      if (!hasLink(e)) return;
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => (hasFiles(e) || hasLink(e)) && e.preventDefault();
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (hasFiles(e)) {
        useStore.getState().setTab("convert");
        toast.info("Dropping files doesn't work here", {
          description: "Pick them with Choose files instead, or press Ctrl+O.",
          action: { label: "Choose files", onClick: () => void chooseFiles() },
        });
        return;
      }
      const dt = e.dataTransfer;
      const text = dt?.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#")) || dt?.getData("text/plain") || "";
      if (text) load(text);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [load]);

  const found = info.data;
  const d = found?.kind === "video" ? found.info : undefined;
  const query = searchQuery(url); // set when the box held words, not a link
  const options = d && presetsFor(d);
  // Remembered format, unless this video doesn't offer it (e.g. 1080p on a 720p video).
  const preset = options && ![...options.video, ...options.audio].includes(savedPreset) ? options.video[0] ?? "mp3" : savedPreset;
  const hint = hintFor(input);

  const start = async (d: Info) => {
    const list = d._type === "playlist";
    const entries = list
      ? (d.entries ?? []).filter((e) => e.url).map((e) => ({ url: e.url, title: e.title ?? e.url, thumbnail: thumbOf(e), key: archiveKey(e) }))
      : [{ url: d.webpage_url ?? url, title: d.title, thumbnail: thumbOf(d), key: undefined }];
    if (!entries.length) return void toast.error("This playlist is empty");
    // "Download all" skips what this format already got in earlier runs (yt-dlp's archive); a single video always downloads.
    const archived = list ? await archivedIds(preset) : new Set<string>();
    const skipped = entries.filter((e) => e.key && archived.has(e.key));
    const make = (picked: typeof entries, archive: boolean): Item[] =>
      picked.map((e) => ({
        id: crypto.randomUUID(),
        kind: "video",
        url: e.url,
        title: e.title,
        thumbnail: e.thumbnail,
        site: d.webpage_url_domain ?? siteOf(e.url),
        size: list ? undefined : sizeLabel(d, preset), // replaced by yt-dlp's real size once it starts
        preset,
        status: "queued",
        percent: 0,
        addedAt: Date.now(),
        archive,
      }));
    const push = (items: Item[]) => {
      useStore.getState().add(items);
      items.forEach(enqueue);
    };

    const items = make(entries.filter((e) => !skipped.includes(e)), list);
    if (!list) items[0].infoFile = await saveLookup(d, items[0].id);
    push(items);
    const again = skipped.length ? { action: { label: "Download again", onClick: () => push(make(skipped, false)) }, duration: 10_000 } : {};
    if (!items.length) toast.info(`All ${skipped.length} videos were downloaded before`, { description: `Nothing new for ${PRESETS[preset].label}.`, ...again });
    else
      toast.success(items.length > 1 ? `Added ${items.length} videos to downloads` : "Added to downloads", {
        description: skipped.length ? `Skipped ${skipped.length} downloaded before.` : items.length > 1 ? undefined : d.title,
        ...again,
      });
    reset();
  };

  const startFile = (f: FileProbe) => {
    const item: Item = { id: crypto.randomUUID(), kind: "file", url, title: f.name, site: siteOf(url), size: formatBytes(f.size), status: "queued", percent: 0, addedAt: Date.now() };
    useStore.getState().add([item]);
    enqueue(item);
    toast.success("Added to downloads", { description: f.name });
    reset();
  };

  const err = info.error ? friendlyError(info.error.message, { cookies: cookies !== "none" }) : undefined;
  const meta = d &&
    [d.webpage_url_domain ?? siteOf(url), d.uploader ?? d.channel, d._type === "playlist" ? "Playlist" : formatViews(d.view_count), formatDate(d.upload_date)]
      .filter(Boolean)
      .join(" · ");
  const youtube = /youtube\.com|youtu\.be/.test(d?.webpage_url_domain ?? url);

  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Add a download" className="sticker-lg flex flex-col gap-3.5 rounded-[22px] bg-card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <label htmlFor="link-box" className="font-heading text-2xl font-semibold">Add a download</label>
          <p className="text-[13px] text-muted-foreground">
            Saving to <span className="font-semibold text-foreground">{saveDir ? basename(saveDir) : "Downloads"}</span> ·{" "}
            <button type="button" onClick={onOpenSettings} className="font-semibold text-brand underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/50">
              Change
            </button>
          </p>
        </div>
        <form
          className="flex flex-wrap gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            load(input);
          }}
        >
          <div className="flex h-14 min-w-0 flex-[1_1_380px] items-center gap-2.5 rounded-2xl border-2 border-input bg-background pr-2 pl-4 focus-within:ring-3 focus-within:ring-ring/50">
            <LinkIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              id="link-box"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text");
                if (!input && isLink(text)) {
                  e.preventDefault();
                  load(text);
                }
              }}
              onKeyDown={(e) => e.key === "Escape" && reset()}
              placeholder="Paste a link, or type to search YouTube"
              spellCheck={false}
              autoFocus
              className="h-full min-w-0 flex-1 bg-transparent text-base font-medium outline-none placeholder:text-muted-foreground"
            />
            <span className={cn("hidden shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-semibold whitespace-nowrap sm:inline-flex", hint.tone)}>{hint.label}</span>
          </div>
          <Button type="button" variant="outline" className="h-14 rounded-2xl px-4 text-[15px]" onClick={() => void pasteClipboard()}>
            <ClipboardIcon /> Paste
          </Button>
          <Button type="submit" className="h-14 rounded-2xl px-6 text-base" disabled={!input.trim()}>
            {info.isFetching ? <Loader2Icon className="animate-spin" /> : <SearchIcon />}
            Fetch
          </Button>
        </form>
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
          <span>
            Press <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> anywhere
          </span>
          <span>Drag a link onto the window</span>
          <span>Magnet links open in Torrents</span>
        </p>
      </section>

      {!url && clip && (
        <div className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-border bg-card/60 py-2 pr-2 pl-4">
          <ClipboardIcon className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="text-muted-foreground">You copied </span>
            <span className="font-semibold">{prettyUrl(clip)}</span>
          </p>
          <Button size="sm" variant="convert" onClick={() => load(clip)}>
            Use it
          </Button>
          <IconButton
            label="Dismiss"
            onClick={() => {
              seen.current.add(clip);
              setClip(undefined);
            }}
          >
            <XIcon />
          </IconButton>
        </div>
      )}

      {url && (
        <section aria-label="What the link holds" aria-live="polite" className="sticker-lg rounded-[24px] bg-card p-5">
          {info.isPending ? (
            <div className="flex flex-col gap-5 min-[560px]:flex-row">
              <Skeleton className="aspect-video w-full rounded-2xl min-[560px]:w-72" />
              <div className="flex-1 space-y-3 pt-1">
                <Skeleton className="h-7 w-4/5" />
                <Skeleton className="h-4 w-1/2" />
                <p className="pt-2 text-sm text-muted-foreground">{query !== undefined ? "Searching YouTube…" : "Looking up the link…"}</p>
              </div>
            </div>
          ) : err ? (
            <div className="flex items-start gap-3">
              <AlertCircleIcon className="mt-0.5 size-6 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="font-heading text-xl font-semibold">{query !== undefined ? "Couldn't search YouTube" : "Couldn't load this link"}</p>
                <p className="text-sm">{err.message}</p>
                <p className="truncate text-xs text-muted-foreground select-text">{query ?? prettyUrl(url)}</p>
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer select-none hover:text-foreground">Technical details</summary>
                  <p className="mt-1 font-mono break-words whitespace-pre-wrap select-text">{info.error?.message}</p>
                </details>
                <div className="flex gap-2 pt-2">
                  <Button variant="outline" onClick={() => info.refetch()}>
                    <RotateCwIcon /> Try again
                  </Button>
                  {err.needsCookies && (
                    <Button variant="outline" onClick={onOpenSettings}>
                      <SlidersHorizontalIcon /> Open settings
                    </Button>
                  )}
                </div>
              </div>
              <CloseButton onClose={reset} />
            </div>
          ) : found?.kind === "file" ? (
            <FileCard url={url} file={found.file} onStart={() => startFile(found.file)} onClose={reset} />
          ) : d && query !== undefined ? (
            <SearchResults query={query} entries={d.entries ?? []} onPick={load} onClose={reset} />
          ) : (
            d && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-col gap-5 min-[560px]:flex-row">
                  <div className="relative w-full shrink-0 self-start min-[560px]:w-72 md:w-80">
                    {thumbOf(d) ? (
                      <img src={thumbOf(d)} alt="" className="aspect-video w-full rounded-2xl border-2 border-input bg-muted object-cover" />
                    ) : (
                      <div className="flex aspect-video w-full items-center justify-center rounded-2xl border-2 border-input bg-muted">
                        <ListVideoIcon className="size-9 text-muted-foreground" />
                      </div>
                    )}
                    <span className="absolute right-2 bottom-2 rounded-lg bg-black/80 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
                      {d._type === "playlist" ? `${d.playlist_count ?? d.entries?.length ?? 0} videos` : formatDuration(d.duration) ?? "Live"}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-3 font-heading text-2xl leading-tight font-semibold" title={d.title}>{d.title}</p>
                      {meta && <p className="mt-2 text-sm text-muted-foreground">{meta}</p>}
                    </div>
                    <CloseButton onClose={reset} />
                  </div>
                </div>
                <FormatCards info={d} value={preset} onChange={(p) => setSettings({ preset: p })} />
                <div className="flex flex-wrap items-center gap-x-7 gap-y-3 border-t-2 border-dashed border-border pt-5">
                  {!isAudioPreset(preset) && (
                    <label className="flex cursor-pointer items-center gap-2.5 text-[14.5px] font-semibold">
                      <Switch checked={subtitles} onCheckedChange={(on) => setSettings({ subtitles: on })} />
                      Subtitles
                    </label>
                  )}
                  {youtube && (
                    <label className="flex cursor-pointer items-center gap-2.5 text-[14.5px] font-semibold">
                      <Switch checked={sponsorblock} onCheckedChange={(on) => setSettings({ sponsorblock: on })} />
                      Skip sponsor segments
                    </label>
                  )}
                  <div className="flex-1" />
                  <Button className="h-14 rounded-2xl px-7 text-base" onClick={() => void start(d)}>
                    <DownloadIcon />
                    {d._type === "playlist" ? `Download all ${d.entries?.length ?? ""}`.trim() : "Download"}
                    {d._type !== "playlist" && sizeLabel(d, preset) && <span className="font-medium">· {sizeLabel(d, preset)}</span>}
                  </Button>
                </div>
              </div>
            )
          )}
        </section>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-3xl border-4 border-dashed border-primary bg-background/85 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2">
            <DownloadIcon className="size-12 text-brand" />
            <p className="font-heading text-2xl font-semibold">Drop the link to download</p>
          </div>
        </div>
      )}
    </div>
  );
}
