import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { join } from "@tauri-apps/api/path";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import {
  AlertCircleIcon,
  CircleIcon,
  ClipboardIcon,
  DownloadIcon,
  FileDownIcon,
  LinkIcon,
  ImagesIcon,
  ListVideoIcon,
  Loader2Icon,
  MagnetIcon,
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
import { inspectTorrent, probeFile, readLinkList, type FileProbe } from "@/lib/engine";
import { findGallery, isPictureOnly, type Gallery } from "@/lib/gallery";
import { addTorrent, addVideo, enqueue } from "@/lib/queue";
import { checksumName, cleanChecksum } from "@/lib/rules";
import { isUnfinished, useStore, type Item } from "@/lib/store";
import {
  archiveKey,
  estimateSize,
  fetchInfo,
  friendlyError,
  isAudioPreset,
  isTorrent,
  linkOrSearch,
  linksIn,
  presetsFor,
  qualityLabel,
  searchQuery,
  YOUTUBE,
  type Cookies,
  type Entry,
  type Info,
  type Mp3Quality,
  type Preset,
} from "@/lib/ytdlp";

const thumbOf = (i: { thumbnail?: string; thumbnails?: { url: string }[] }) => i.thumbnail ?? i.thumbnails?.at(-1)?.url;
const isLink = (s: string) => isUrl(s) || isTorrent(s);
// Text the app takes on paste or drop: a link, or several.
const takes = (s: string) => isLink(s) || linksIn(s).length > 1;
const setBatch = (batch?: string[]) => useStore.setState({ batch });

// What a link turns out to be.
type Found = { kind: "video"; info: Info } | { kind: "file"; file: FileProbe } | { kind: "gallery"; gallery: Gallery };

// A link is asked first: a file (not a page) downloads directly over several connections; a page goes to yt-dlp.
// YouTube is always a page, so it skips the question. (Torrents have their own tab.) A page with no video may still
// have pictures: gallery-dl gets a look before yt-dlp's error shows.
async function lookup(target: string, cookies: Cookies, connections: number, proxy: string): Promise<Found> {
  if (isUrl(target) && !YOUTUBE.test(target)) {
    const file = await probeFile(target).catch(() => undefined); // unreachable: let yt-dlp say why
    if (file && !file.page) return { kind: "file", file };
  }
  try {
    const info = await fetchInfo(target, cookies, connections, proxy);
    if (!isPictureOnly(info)) return { kind: "video", info };
    const gallery = await findGallery(target, cookies, proxy).catch(() => undefined);
    return gallery ? { kind: "gallery", gallery } : { kind: "video", info };
  } catch (e) {
    const gallery = isUrl(target) && !YOUTUBE.test(target) ? await findGallery(target, cookies, proxy).catch(() => undefined) : undefined;
    if (gallery) return { kind: "gallery", gallery };
    throw e;
  }
}

function GalleryCard({ gallery, onStart, onClose }: { gallery: Gallery; onStart: () => void; onClose: () => void }) {
  const count = `${gallery.count}${gallery.more ? "+" : ""} ${gallery.count === 1 && !gallery.more ? "picture" : "pictures"}`;
  const [broken, setBroken] = useState(false); // a host that won't show its pictures to other pages
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-5 min-[560px]:flex-row">
        <div className="relative w-full shrink-0 self-start min-[560px]:w-72 md:w-80">
          {gallery.cover && !broken ? (
            // No referrer: many picture hosts refuse other sites' pages, and they needn't know which app looks.
            <img
              src={gallery.cover}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setBroken(true)}
              className="aspect-video w-full rounded-2xl border-2 border-input bg-muted object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center rounded-2xl border-2 border-input bg-muted">
              <ImagesIcon className="size-9 text-muted-foreground" />
            </div>
          )}
          <span className="absolute right-2 bottom-2 rounded-lg bg-black/80 px-2 py-0.5 text-xs font-bold text-white tabular-nums">{count}</span>
        </div>
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-3 font-heading text-2xl leading-tight font-semibold break-words" title={gallery.title}>{gallery.title}</p>
            <p className="mt-2 text-sm text-muted-foreground">{[gallery.site, "Pictures"].filter(Boolean).join(" · ")}</p>
          </div>
          <CloseButton onClose={onClose} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-border pt-5">
        <p className="max-w-md text-[13px] text-muted-foreground">
          Every picture at full size, into a folder of its own. Pictures already there are skipped, so a stopped one goes on later.
        </p>
        <Button className="h-14 rounded-2xl px-7 text-base" onClick={onStart}>
          <DownloadIcon /> Download all
        </Button>
      </div>
    </div>
  );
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

function FileCard({ url, file, onStart, onClose }: { url: string; file: FileProbe; onStart: (checksum?: string) => void; onClose: () => void }) {
  const connections = useStore((s) => s.settings.connections);
  const [sum, setSum] = useState("");
  const checksum = cleanChecksum(sum);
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
      {/* Download pages often give a checksum; with it, the finished file is checked against it. */}
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold">
          Checksum <span className="font-normal text-muted-foreground">(optional: MD5, SHA-1, SHA-256 or SHA-512 from the download page)</span>
        </span>
        <input
          value={sum}
          onChange={(e) => setSum(e.target.value)}
          placeholder="Paste it to check the file when it finishes"
          spellCheck={false}
          aria-invalid={!!sum.trim() && !checksum}
          className="h-10 rounded-xl border-2 border-input bg-background px-3 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        />
        {!!sum.trim() && (
          <span className={cn("text-[12.5px]", checksum ? "text-success" : "text-destructive")}>
            {checksum ? `${checksumName(checksum)}: checked when the download finishes` : "That isn't an MD5, SHA-1, SHA-256 or SHA-512 checksum"}
          </span>
        )}
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-border pt-4">
        <p className="text-[13px] text-muted-foreground">{how}</p>
        <Button className="h-13 rounded-2xl px-6 text-base" disabled={!!sum.trim() && !checksum} onClick={() => onStart(checksum)}>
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
  if (p === "compat") return "H.264";
  if (p === "opus") return "Opus";
  return p === "mp3" || p === "m4a" || p === "flac" ? p.toUpperCase() : p;
}

const DETAIL: Record<Preset, string> = {
  best: "The highest quality there is, as MP4",
  "1080p": "Capped at 1080p, as MP4",
  "720p": "Capped at 720p, smaller",
  compat: "Plays on old TVs, phones and editors",
  audio: "The best sound, untouched",
  mp3: "Converted, plays everywhere",
  m4a: "AAC, saved as it is",
  opus: "Small and clear, often as it is",
  flac: "No further loss, big files",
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

const sizeLabel = (info: Pick<Info, "formats" | "duration">, p: Preset, q: Mp3Quality) => {
  const s = formatBytes(estimateSize(info, p, q));
  return s && `~${s}`;
};

// One radio card per format, video first, then sound only. Sizes only when the formats are known (not for a playlist).
function FormatCards({ info, value, onChange }: { info: Pick<Info, "formats" | "duration" | "is_live">; value: Preset; onChange: (p: Preset) => void }) {
  const q = useStore((s) => s.settings.mp3Quality);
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
                {info.formats && !info.is_live && <span className="text-[15px] font-bold tabular-nums">{sizeLabel(info, p, q) ?? "Size unknown"}</span>}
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

// Several links at once. A video page goes to yt-dlp; a file link downloads directly; a magnet link is added with all
// its files once peers send its file list. Links already in the list and not finished are left out.
async function addLinks(links: string[], preset: Preset) {
  const busy = new Set(useStore.getState().items.filter((i) => isUnfinished(i.status)).map((i) => i.url));
  const fresh = links.filter((l) => !busy.has(l));
  const left = links.length - fresh.length;
  toast.success(`Adding ${fresh.length} ${fresh.length === 1 ? "download" : "downloads"}`, {
    description: left ? `${left} already in your list.` : fresh.some(isTorrent) ? "Magnet links show up in Torrents once their file list arrives." : undefined,
  });
  for (const m of fresh.filter(isTorrent))
    void inspectTorrent(m).then(
      (t) => addTorrent(t, m) || toast.info("This torrent is already in your list", { description: t.name }),
      (e: Error) => toast.error("Couldn't open a magnet link", { description: e.message }),
    );
  const add = async (url: string) => {
    const file = YOUTUBE.test(url) ? undefined : await probeFile(url).catch(() => undefined);
    if (!file || file.page) return void addVideo(url, preset);
    const item: Item = { id: crypto.randomUUID(), kind: "file", url, title: file.name, site: siteOf(url), size: formatBytes(file.size), status: "queued", percent: 0, addedAt: Date.now() };
    useStore.getState().add([item]);
    enqueue(item);
  };
  const pages = fresh.filter((l) => !isTorrent(l));
  for (let i = 0; i < pages.length; i += 6) await Promise.all(pages.slice(i, i + 6).map(add));
}

function BatchCard({ links, onRemove, onStart, onClose }: { links: string[]; onRemove: (l: string) => void; onStart: (p: Preset) => void; onClose: () => void }) {
  const preset = useStore((s) => s.settings.preset);
  const setSettings = useStore((s) => s.setSettings);
  const magnets = links.filter(isTorrent).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-heading text-2xl font-semibold">{links.length} links</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Video pages download in the format below, file links directly{magnets ? ", magnet links with all their files in Torrents" : ""}.
          </p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <ul aria-label="The links" className="max-h-60 overflow-y-auto rounded-2xl border-2 border-input py-1.5 [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
        {links.map((l) => (
          <li key={l} className="flex min-h-10 items-center gap-3 pr-1.5 pl-4 text-sm">
            {isTorrent(l) ? <MagnetIcon className="size-4 shrink-0 text-success" /> : <LinkIcon className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate" title={l}>{prettyUrl(l)}</span>
            <IconButton label="Leave out" onClick={() => onRemove(l)} className="size-8">
              <XIcon />
            </IconButton>
          </li>
        ))}
      </ul>
      {magnets < links.length && <FormatCards info={{}} value={preset} onChange={(p) => setSettings({ preset: p })} />}
      <div className="flex flex-wrap items-center justify-end gap-3 border-t-2 border-dashed border-border pt-4">
        <Button className="h-14 rounded-2xl px-7 text-base" disabled={!links.length} onClick={() => onStart(preset)}>
          <DownloadIcon /> Download {links.length}
        </Button>
      </div>
    </div>
  );
}

type PlaylistEntry = { url: string; title: string; thumbnail?: string; duration?: number; before: boolean };

// A playlist's videos to choose from. Those this format got before start unticked.
function PlaylistPicker({ entries, isPicked, onToggle, onAll }: { entries: PlaylistEntry[]; isPicked: (e: PlaylistEntry) => boolean; onToggle: (e: PlaylistEntry) => void; onAll: (on: boolean) => void }) {
  const n = entries.filter(isPicked).length;
  const before = entries.filter((e) => e.before).length;
  return (
    <div className="overflow-hidden rounded-2xl border-2 border-input">
      <label className="flex min-h-12 cursor-pointer items-center gap-3 bg-muted px-4 text-sm font-semibold">
        <input
          type="checkbox"
          aria-label="All videos"
          className="size-[18px] accent-primary"
          checked={n === entries.length}
          ref={(el) => {
            if (el) el.indeterminate = n > 0 && n < entries.length;
          }}
          onChange={(e) => onAll(e.target.checked)}
        />
        <span className="flex-1">All videos</span>
        <span className="text-[13px] font-medium text-muted-foreground tabular-nums">
          {n} of {entries.length}{before ? ` · ${before} downloaded before` : ""}
        </span>
      </label>
      <ul className="max-h-80 overflow-y-auto py-1.5 [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
        {entries.map((e) => (
          <li key={e.url} className="[contain-intrinsic-size:auto_60px] [content-visibility:auto]">
            <label className="flex min-h-15 cursor-pointer items-center gap-3 px-4 py-1.5 text-sm hover:bg-muted/60">
              <input type="checkbox" aria-label={e.title} className="size-[18px] shrink-0 accent-primary" checked={isPicked(e)} onChange={() => onToggle(e)} />
              <span className="aspect-video w-20 shrink-0 overflow-hidden rounded-lg border-2 border-input bg-muted">
                {e.thumbnail && <img src={e.thumbnail} alt="" loading="lazy" className="size-full object-cover" />}
              </span>
              <span className="min-w-0 flex-1 truncate" title={e.title}>{e.title}</span>
              {e.before && <span className="shrink-0 rounded-full bg-success/20 px-2.5 py-0.5 text-[12px] font-semibold">Downloaded before</span>}
              {formatDuration(e.duration) && <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatDuration(e.duration)}</span>}
            </label>
          </li>
        ))}
      </ul>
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
  const mp3Quality = useStore((s) => s.settings.mp3Quality);
  const setSettings = useStore((s) => s.setSettings);
  const [input, setInput] = useState("");
  const [url, setUrl] = useState("");
  const proxy = useStore((s) => s.settings.proxy);
  const batch = useStore((s) => s.batch); // several links at once
  const [ticked, setTicked] = useState(new Map<string, boolean>()); // a playlist's videos ticked or unticked by hand
  const [clip, setClip] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const seen = useRef(new Set<string>()); // links already used or dismissed
  const inputRef = useRef<HTMLInputElement>(null);

  const info = useQuery({
    queryKey: ["lookup", url, cookies, connections, proxy],
    queryFn: () => lookup(url, cookies, connections, proxy),
    enabled: !!url,
    retry: false,
    staleTime: 5 * 60_000,
  });

  // A link loads its video, playlist or file; a magnet link or .torrent goes to the Torrents tab; several links make a
  // list to add at once; any other text searches YouTube.
  const load = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    seen.current.add(t);
    setClip(undefined);
    setTicked(new Map());
    const links = linksIn(t);
    if (links.length > 1) {
      useStore.getState().setTab("download");
      setInput("");
      setUrl("");
      return setBatch(links);
    }
    setBatch(undefined);
    if (isTorrent(t)) {
      setInput("");
      return useStore.getState().openTorrent(t);
    }
    const target = linkOrSearch(t);
    useStore.getState().setTab("download"); // a link pasted or dropped on another tab still lands here
    setInput(searchQuery(target) ?? target);
    setUrl(target);
  }, []);

  // A page sent from the YouTube tabs.
  const link = useStore((s) => s.link);
  useEffect(() => {
    if (!link) return;
    useStore.setState({ link: undefined });
    load(link);
  }, [link, load]);

  const reset = () => {
    setInput("");
    setUrl("");
    setBatch(undefined);
    inputRef.current?.focus();
  };

  // A .txt file of links, one a line (as Mister Download Manager's batch import takes them).
  const openList = async () => {
    const path = await open({ title: "Open a list of links", filters: [{ name: "Text", extensions: ["txt"] }] });
    if (typeof path !== "string") return;
    const text = await readLinkList(path).catch((e) => void toast.error("Couldn't read the list", { description: String(e) }));
    if (text === undefined) return;
    const links = linksIn(text);
    if (links.length) load(links.join("\n"));
    else toast.info("There are no links in this file", { description: "Put one link on each line." });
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
      if (takes(text) && !seen.current.has(text)) setClip(text);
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
      if (!takes(text)) return;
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
      const text = dt?.getData("text/uri-list").split(/\r?\n/).filter((l) => l && !l.startsWith("#")).join("\n") || dt?.getData("text/plain") || "";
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

  // A playlist's videos; those this format got in earlier runs (yt-dlp's archive) start unticked.
  const playlist = d?._type === "playlist";
  const archived = useQuery({ queryKey: ["archived", preset], queryFn: () => archivedIds(preset), enabled: playlist });
  const entries: PlaylistEntry[] = playlist
    ? (d.entries ?? []).filter((e) => e.url).map((e) => {
        const key = archiveKey(e);
        return { url: e.url, title: e.title ?? e.url, thumbnail: thumbOf(e), duration: e.duration, before: !!key && !!archived.data?.has(key) };
      })
    : [];
  const isPicked = (e: PlaylistEntry) => ticked.get(e.url) ?? !e.before;
  const picked = entries.filter(isPicked);

  const start = async (d: Info) => {
    const chosen = playlist ? picked : [{ url: d.webpage_url ?? url, title: d.title, thumbnail: thumbOf(d), before: false }];
    const items: Item[] = chosen.map((e) => ({
      id: crypto.randomUUID(),
      kind: "video",
      url: e.url,
      title: e.title,
      thumbnail: e.thumbnail,
      site: d.webpage_url_domain ?? siteOf(e.url),
      size: playlist ? undefined : sizeLabel(d, preset, mp3Quality), // replaced by yt-dlp's real size once it starts
      preset,
      status: "queued",
      percent: 0,
      addedAt: Date.now(),
      // A playlist's new videos go into the archive; one ticked again is downloaded again (the archive would skip it).
      archive: playlist && !e.before,
      live: !playlist && !!d.is_live,
    }));
    if (!playlist && !d.is_live) items[0].infoFile = await saveLookup(d, items[0].id);
    useStore.getState().add(items);
    items.forEach(enqueue);
    toast.success(items.length > 1 ? `Added ${items.length} videos to downloads` : "Added to downloads", { description: items.length > 1 ? undefined : items[0].title });
    reset();
  };

  const startGallery = (g: Gallery) => {
    const item: Item = {
      id: crypto.randomUUID(),
      kind: "gallery",
      url,
      title: g.title,
      thumbnail: g.cover,
      site: siteOf(url),
      total: g.more ? undefined : g.count,
      status: "queued",
      percent: 0,
      addedAt: Date.now(),
    };
    useStore.getState().add([item]);
    enqueue(item);
    toast.success("Added to downloads", { description: g.title });
    reset();
  };

  const startFile = (f: FileProbe, checksum?: string) => {
    const item: Item = { id: crypto.randomUUID(), kind: "file", url, title: f.name, site: siteOf(url), size: formatBytes(f.size), checksum, status: "queued", percent: 0, addedAt: Date.now() };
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
                if (!input && takes(text)) {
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
          <span>Paste many links at once</span>
          <button type="button" onClick={() => void openList()} className="font-semibold text-brand underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/50">
            Open a list of links (.txt)
          </button>
        </p>
      </section>

      {!url && !batch && clip && (
        <div className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-border bg-card/60 py-2 pr-2 pl-4">
          <ClipboardIcon className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="text-muted-foreground">You copied </span>
            <span className="font-semibold">{isLink(clip) ? prettyUrl(clip) : `${linksIn(clip).length} links`}</span>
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

      {batch && (
        <section aria-label="Links to add" className="sticker-lg rounded-[24px] bg-card p-5">
          <BatchCard
            links={batch}
            onRemove={(l) => setBatch(batch.filter((b) => b !== l))}
            onStart={(p) => {
              void addLinks(batch, p);
              reset();
            }}
            onClose={reset}
          />
        </section>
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
            <FileCard url={url} file={found.file} onStart={(sum) => startFile(found.file, sum)} onClose={reset} />
          ) : found?.kind === "gallery" ? (
            <GalleryCard gallery={found.gallery} onStart={() => startGallery(found.gallery)} onClose={reset} />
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
                    {d.is_live ? (
                      <span className="absolute right-2 bottom-2 flex items-center gap-1.5 rounded-lg bg-destructive px-2 py-0.5 text-xs font-bold text-white">
                        <span className="size-2 animate-pulse rounded-full bg-white" aria-hidden /> LIVE
                      </span>
                    ) : (
                      <span className="absolute right-2 bottom-2 rounded-lg bg-black/80 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
                        {d._type === "playlist" ? `${d.playlist_count ?? d.entries?.length ?? 0} videos` : formatDuration(d.duration) ?? "Live"}
                      </span>
                    )}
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
                {playlist && (
                  <PlaylistPicker
                    entries={entries}
                    isPicked={isPicked}
                    onToggle={(e) => setTicked(new Map(ticked).set(e.url, !isPicked(e)))}
                    onAll={(on) => setTicked(new Map(entries.map((e) => [e.url, on])))}
                  />
                )}
                <div className="flex flex-wrap items-center gap-x-7 gap-y-3 border-t-2 border-dashed border-border pt-5">
                  {d.is_live && (
                    <p className="max-w-md text-[13px] text-muted-foreground">
                      It records from now until you press <span className="font-semibold text-foreground">Stop and save</span> on its row, or until the
                      stream ends, and keeps it as an MP4.
                    </p>
                  )}
                  {!isAudioPreset(preset) && !d.is_live && (
                    <label className="flex cursor-pointer items-center gap-2.5 text-[14.5px] font-semibold">
                      <Switch checked={subtitles} onCheckedChange={(on) => setSettings({ subtitles: on })} />
                      Subtitles
                    </label>
                  )}
                  {youtube && !d.is_live && (
                    <label className="flex cursor-pointer items-center gap-2.5 text-[14.5px] font-semibold">
                      <Switch checked={sponsorblock} onCheckedChange={(on) => setSettings({ sponsorblock: on })} />
                      Skip sponsor segments
                    </label>
                  )}
                  <div className="flex-1" />
                  <Button className="h-14 rounded-2xl px-7 text-base" disabled={playlist && !picked.length} onClick={() => void start(d)}>
                    {d.is_live ? <CircleIcon className="fill-current text-destructive" /> : <DownloadIcon />}
                    {playlist ? `Download ${picked.length}` : d.is_live ? "Record" : "Download"}
                    {!playlist && !d.is_live && sizeLabel(d, preset, mp3Quality) && <span className="font-medium">· {sizeLabel(d, preset, mp3Quality)}</span>}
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
