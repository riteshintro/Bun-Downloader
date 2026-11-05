import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { join } from "@tauri-apps/api/path";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import { AlertCircleIcon, ClipboardIcon, DownloadIcon, LinkIcon, ListVideoIcon, Loader2Icon, RotateCwIcon, SearchIcon, SettingsIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/IconButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "cn";
import { formatBytes, formatDate, formatDuration, formatViews, isUrl, prettyUrl, siteOf } from "@/lib/format";
import { chooseFiles } from "@/lib/converter";
import { archivedIds, cacheDir } from "@/lib/deps";
import { enqueue } from "@/lib/queue";
import { useStore, type Item } from "@/lib/store";
import {
  archiveKey,
  estimateSize,
  fetchInfo,
  friendlyError,
  linkOrSearch,
  PRESETS,
  presetsFor,
  qualityLabel,
  searchQuery,
  type Entry,
  type Info,
  type Preset,
} from "@/lib/ytdlp";

const thumbOf = (i: { thumbnail?: string; thumbnails?: { url: string }[] }) => i.thumbnail ?? i.thumbnails?.at(-1)?.url;

// YouTube search results: pick one, then it loads like a pasted link.
function SearchResults({ query, entries, onPick, onClose }: { query: string; entries: Entry[]; onPick: (url: string) => void; onClose: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 truncate font-semibold">Results for “{query}”</p>
        <IconButton label="Close" shortcut="Esc" onClick={onClose} className="-mt-1 -mr-1">
          <XIcon />
        </IconButton>
      </div>
      {entries.length ? (
        <ul className="-mx-2 max-h-[26rem] overflow-y-auto [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
          {entries.map((e) => (
            <li key={e.url}>
              <button
                type="button"
                onClick={() => onPick(e.url)}
                className="flex w-full items-center gap-3 rounded-lg p-2 text-left outline-none hover:bg-muted focus-visible:bg-muted"
              >
                <span className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-md bg-muted">
                  {thumbOf(e) && <img src={thumbOf(e)} alt="" loading="lazy" className="size-full object-cover" />}
                  {formatDuration(e.duration) && (
                    <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[11px] font-medium text-white tabular-nums">
                      {formatDuration(e.duration)}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm leading-snug font-medium">{e.title ?? e.url}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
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

function FormatPicker({ info, value, onChange }: { info: Info; value: Preset; onChange: (p: Preset) => void }) {
  const { video, audio, maxRes } = presetsFor(info);
  const sizes = Object.fromEntries([...video, ...audio].map((p) => [p, sizeLabel(info, p)]));
  const showSizes = Object.values(sizes).some(Boolean);
  const group = (label: string, items: Preset[], hint?: string) =>
    items.length > 0 && (
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <ToggleGroup aria-label={label} variant="outline" size="sm" value={[value]} onValueChange={(v) => v[0] && onChange(v[0] as Preset)}>
          {items.map((p) => (
            <ToggleGroupItem
              key={p}
              value={p}
              aria-label={[PRESETS[p].label, sizes[p]].filter(Boolean).join(", ")}
              className={cn(
                "px-3 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary",
                showSizes && "h-auto flex-col gap-0 py-1",
              )}
            >
              <span>{shortLabel(p, maxRes)}</span>
              {showSizes && (
                <span className="text-[11px] font-normal text-muted-foreground tabular-nums group-aria-pressed/toggle:text-primary/80">
                  {sizes[p] ?? "Size unknown"}
                </span>
              )}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    );
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      {group("Video", video)}
      {group("Audio only", audio, "Original keeps the best audio untouched. M4A is saved as-is when available; MP3 is converted.")}
    </div>
  );
}

export function AddDownload({ onOpenSettings }: { onOpenSettings: () => void }) {
  const cookies = useStore((s) => s.settings.cookies);
  const savedPreset = useStore((s) => s.settings.preset);
  const setSettings = useStore((s) => s.setSettings);
  const [input, setInput] = useState("");
  const [url, setUrl] = useState("");
  const [clip, setClip] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const seen = useRef(new Set<string>()); // links already used or dismissed
  const inputRef = useRef<HTMLInputElement>(null);

  const info = useQuery({
    queryKey: ["info", url, cookies],
    queryFn: () => fetchInfo(url, cookies),
    enabled: !!url,
    retry: false,
    staleTime: 5 * 60_000,
  });

  // A link loads its video or playlist; any other text searches YouTube.
  const load = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    const target = linkOrSearch(t);
    seen.current.add(t);
    useStore.getState().setTab("download"); // a link pasted or dropped on the Convert tab still lands here
    setClip(undefined);
    setInput(searchQuery(target) ?? target);
    setUrl(target);
  }, []);

  const reset = () => {
    setInput("");
    setUrl("");
    inputRef.current?.focus();
  };

  // Offer a freshly copied link whenever the window gets focus (never auto-fetch it).
  useEffect(() => {
    const check = async () => {
      const text = (await readText().catch(() => "")).trim();
      if (isUrl(text) && !seen.current.has(text)) setClip(text);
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
      if (!isUrl(text)) return;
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

  const d = info.data;
  const query = searchQuery(url); // set when the box held words, not a link
  const options = d && presetsFor(d);
  // Remembered format, unless this video doesn't offer it (e.g. 1080p on a 720p video).
  const preset = options && ![...options.video, ...options.audio].includes(savedPreset) ? options.video[0] ?? "mp3" : savedPreset;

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

  const err = info.error ? friendlyError(info.error.message, { cookies: cookies !== "none" }) : undefined;
  const meta = d &&
    [d.webpage_url_domain ?? siteOf(url), d.uploader ?? d.channel, d._type === "playlist" ? "Playlist" : formatViews(d.view_count), formatDate(d.upload_date)]
      .filter(Boolean)
      .join(" · ");

  return (
    <section className="space-y-3" aria-label="Add a download">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          load(input);
        }}
      >
        <div className="relative flex-1">
          <LinkIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (!input && isUrl(text)) {
                e.preventDefault();
                load(text);
              }
            }}
            onKeyDown={(e) => e.key === "Escape" && reset()}
            placeholder="Paste a link, or type to search YouTube"
            aria-label="Video link or search words"
            className="h-11 pl-9 text-base md:text-base"
            spellCheck={false}
            autoFocus
          />
        </div>
        <Button type="submit" size="lg" className="h-11 px-5" disabled={!input.trim()}>
          {info.isFetching ? <Loader2Icon className="animate-spin" /> : <SearchIcon />}
          Fetch
        </Button>
      </form>

      {!url &&
        (clip ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed py-1.5 pr-1.5 pl-3 text-sm">
            <ClipboardIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-muted-foreground">Copied link</span>
            <span className="min-w-0 flex-1 truncate">{prettyUrl(clip)}</span>
            <Button size="sm" variant="secondary" onClick={() => load(clip)}>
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
        ) : (
          <p className="text-xs text-muted-foreground">
            Tip: press <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> anywhere or drag a link onto this window. Type words to search YouTube.
          </p>
        ))}

      {url && (
        <div className="rounded-xl border bg-card p-4 shadow-xs" aria-live="polite">
          {info.isPending ? (
            <div className="flex flex-col gap-4 min-[500px]:flex-row">
              <Skeleton className="aspect-video w-full rounded-lg min-[500px]:w-44 md:w-60" />
              <div className="flex-1 space-y-2.5 pt-1">
                <Skeleton className="h-5 w-4/5" />
                <Skeleton className="h-4 w-1/2" />
                <p className="pt-2 text-sm text-muted-foreground">{query !== undefined ? "Searching YouTube…" : "Getting video details…"}</p>
              </div>
            </div>
          ) : err ? (
            <div className="flex items-start gap-3">
              <AlertCircleIcon className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">{query !== undefined ? "Couldn't search YouTube" : "Couldn't load this link"}</p>
                <p className="text-sm text-muted-foreground">{err.message}</p>
                <p className="truncate text-xs text-muted-foreground/70 select-text">{query ?? prettyUrl(url)}</p>
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer select-none hover:text-foreground">Technical details</summary>
                  <p className="mt-1 font-mono break-words whitespace-pre-wrap select-text">{info.error?.message}</p>
                </details>
                <div className="flex gap-2 pt-2">
                  <Button size="sm" variant="outline" onClick={() => info.refetch()}>
                    <RotateCwIcon /> Try again
                  </Button>
                  {err.needsCookies && (
                    <Button size="sm" variant="outline" onClick={onOpenSettings}>
                      <SettingsIcon /> Open settings
                    </Button>
                  )}
                </div>
              </div>
              <IconButton label="Close" shortcut="Esc" onClick={reset}>
                <XIcon />
              </IconButton>
            </div>
          ) : d && query !== undefined ? (
            <SearchResults query={query} entries={d.entries ?? []} onPick={load} onClose={reset} />
          ) : (
            d && (
              <div className="flex flex-col gap-4 min-[500px]:flex-row">
                <div className="relative w-full shrink-0 self-start min-[500px]:w-44 md:w-60">
                  {thumbOf(d) ? (
                    <img src={thumbOf(d)} alt="" className="aspect-video w-full rounded-lg bg-muted object-cover" />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-muted">
                      <ListVideoIcon className="size-8 text-muted-foreground" />
                    </div>
                  )}
                  <span className="absolute right-1.5 bottom-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
                    {d._type === "playlist" ? `${d.playlist_count ?? d.entries?.length ?? 0} videos` : formatDuration(d.duration) ?? "Live"}
                  </span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-4">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 leading-snug font-semibold" title={d.title}>{d.title}</p>
                      {meta && <p className="mt-1 truncate text-sm text-muted-foreground">{meta}</p>}
                    </div>
                    <IconButton label="Close" shortcut="Esc" onClick={reset} className="-mt-1 -mr-1">
                      <XIcon />
                    </IconButton>
                  </div>
                  <FormatPicker info={d} value={preset} onChange={(p) => setSettings({ preset: p })} />
                  <div className="mt-auto flex justify-end">
                    <Button size="lg" onClick={() => void start(d)}>
                      <DownloadIcon />
                      {d._type === "playlist" ? `Download all ${d.entries?.length ?? ""}`.trim() : "Download"}
                      {d._type !== "playlist" && sizeLabel(d, preset) && (
                        <span className="font-normal opacity-80">· {sizeLabel(d, preset)}</span>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/85 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 text-primary">
            <DownloadIcon className="size-10" />
            <p className="text-lg font-semibold">Drop the link to download</p>
          </div>
        </div>
      )}
    </section>
  );
}
