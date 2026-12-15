import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  MonitorPlayIcon,
  DownloadIcon,
  FileIcon,
  FolderOpenIcon,
  Loader2Icon,
  MagnetIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  SearchIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { waiting } from "@/components/QueueItem";
import { inspectTorrent, stopSharing, streamUrl, torrentSharing, type Sharing, type TorrentListing } from "@/lib/engine";
import { basename, formatBytes } from "@/lib/format";
import { addTorrent, cancel, enqueue, pause, removeItem } from "@/lib/queue";
import { isActive, isUnfinished, useStore, type Item } from "@/lib/store";
import { isTorrent } from "@/lib/ytdlp";

// Open a .torrent file from this PC on the Torrents tab (its button, and Ctrl+O while it shows).
export async function chooseTorrent() {
  const path = await open({ title: "Open a .torrent file", filters: [{ name: "Torrent", extensions: ["torrent"] }] });
  if (typeof path === "string") useStore.getState().openTorrent(path);
}

const playable = (f?: string) => !!f && /\.(mp4|mkv|webm|mov|mp3|m4a|opus|ogg|wav|flac)$/i.test(f);

function TorrentCard({ torrent, onStart, onClose }: { torrent: TorrentListing; onStart: (picked: number[]) => void; onClose: () => void }) {
  const share = useStore((s) => s.settings.shareRatio);
  const [picked, setPicked] = useState(() => new Set(torrent.files.map((f) => f.index)));
  const chosen = torrent.files.filter((f) => picked.has(f.index));
  const size = formatBytes(chosen.reduce((n, f) => n + f.size, 0));
  const many = torrent.files.length > 1;
  const toggle = (i: number) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border-2 border-input bg-torrent/35">
          <MagnetIcon className="size-7" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-heading text-2xl leading-snug font-semibold break-all" title={torrent.name}>{torrent.name}</p>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            {[many ? `${torrent.files.length} files` : "1 file", formatBytes(torrent.total), many && "pick what you want"].filter(Boolean).join(" · ")}
          </p>
        </div>
        <IconButton label="Close" shortcut="Esc" onClick={onClose} className="-mt-1 -mr-1">
          <XIcon />
        </IconButton>
      </div>
      {many && (
        <div className="overflow-hidden rounded-2xl border-2 border-input">
          <label className="flex min-h-12 cursor-pointer items-center gap-3 bg-muted px-4 text-sm font-semibold">
            <input
              type="checkbox"
              aria-label="All files"
              className="size-[18px] accent-torrent"
              checked={chosen.length === torrent.files.length}
              ref={(el) => {
                if (el) el.indeterminate = chosen.length > 0 && chosen.length < torrent.files.length;
              }}
              onChange={(e) => setPicked(new Set(e.target.checked ? torrent.files.map((f) => f.index) : []))}
            />
            <span className="flex-1">All files</span>
            <span className="text-[13px] font-medium text-muted-foreground tabular-nums">
              {chosen.length} of {torrent.files.length} · {size ?? "0 B"}
            </span>
          </label>
          <ul className="max-h-60 overflow-y-auto py-1.5 [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
            {torrent.files.map((f) => (
              <li key={f.index}>
                <label className="flex min-h-10 cursor-pointer items-center gap-3 px-4 text-sm hover:bg-muted/60">
                  <input
                    type="checkbox"
                    aria-label={f.path}
                    className="size-[18px] shrink-0 accent-torrent"
                    checked={picked.has(f.index)}
                    onChange={() => toggle(f.index)}
                  />
                  <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={f.path}>{f.path}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatBytes(f.size) ?? "0 B"}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-border pt-4">
        <p className="text-[13px] text-muted-foreground">
          {share ? `When it finishes, it shares until it has sent ${share}× its size, then stops.` : "It stops when it finishes: nothing is shared afterwards."}
        </p>
        <Button variant="torrent" className="h-13 rounded-2xl px-6 text-base" disabled={!chosen.length} onClick={() => onStart([...picked])}>
          <DownloadIcon /> Download {size && <span className="font-medium">· {size}</span>}
        </Button>
      </div>
    </div>
  );
}

function AddTorrent() {
  const [input, setInput] = useState("");
  const [source, setSource] = useState("");
  const link = useStore((s) => s.torrentLink);
  const inputRef = useRef<HTMLInputElement>(null);
  const listing = useQuery({
    queryKey: ["torrent", source],
    queryFn: () => inspectTorrent(source),
    enabled: !!source,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const load = (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (!isTorrent(t))
      return void toast.error("That isn't a magnet link or a .torrent file", {
        description: "Video and file links go on the Downloads tab.",
        action: { label: "Go there", onClick: () => useStore.getState().setTab("download") },
      });
    setInput(t);
    setSource(t);
  };

  // A magnet link or .torrent pasted, dropped or opened anywhere in the app lands here.
  useEffect(() => {
    if (!link) return;
    load(link);
    useStore.setState({ torrentLink: undefined });
  }, [link]);

  const reset = () => {
    setInput("");
    setSource("");
    inputRef.current?.focus();
  };

  const start = (t: TorrentListing, picked: number[]) => {
    if (!addTorrent(t, source, picked)) return void toast.info("This torrent is already in your list", { description: t.name });
    toast.success("Torrent added", { description: t.name });
    reset();
  };

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Add a torrent" className="flex flex-col gap-2.5">
        <form
          className="flex flex-wrap gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            load(input);
          }}
        >
          <div className="flex h-14 min-w-0 flex-[1_1_360px] items-center gap-2.5 rounded-2xl border-2 border-input bg-card px-4 focus-within:ring-3 focus-within:ring-ring/50">
            <MagnetIcon className="size-5 shrink-0 text-success" aria-hidden />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && reset()}
              placeholder="Paste a magnet link or a .torrent link"
              aria-label="Magnet link or .torrent link"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-base font-medium outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Button type="button" variant="outline" className="h-14 rounded-2xl px-4 text-[15px]" onClick={() => void chooseTorrent()}>
            <FileIcon /> Open .torrent
          </Button>
          <Button type="submit" variant="torrent" className="h-14 rounded-2xl px-6 text-base" disabled={!input.trim()}>
            {listing.isFetching ? <Loader2Icon className="animate-spin" /> : <SearchIcon />}
            Fetch
          </Button>
        </form>
        {!source && (
          <p className="text-[13px] text-muted-foreground">
            Magnet links you paste or drop anywhere in the app open here. You pick the files before anything downloads.
          </p>
        )}
      </section>

      {source && (
        <section aria-label="The torrent's files" aria-live="polite" className="sticker-lg rounded-[22px] bg-card p-5">
          {listing.isPending ? (
            <div className="flex items-start gap-4">
              <Skeleton className="size-14 shrink-0 rounded-2xl" />
              <div className="flex-1 space-y-3 pt-1">
                <Skeleton className="h-7 w-3/5" />
                <p className="text-sm text-muted-foreground">Asking peers for the torrent's file list. This can take a minute…</p>
              </div>
            </div>
          ) : listing.error ? (
            <div className="flex items-start gap-3">
              <AlertCircleIcon className="mt-0.5 size-6 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="font-heading text-xl font-semibold">Couldn't open this torrent</p>
                <p className="text-sm">{listing.error.message}</p>
                <p className="truncate text-xs text-muted-foreground select-text">{source}</p>
                <Button variant="outline" className="mt-2" onClick={() => listing.refetch()}>
                  <RotateCwIcon /> Try again
                </Button>
              </div>
              <IconButton label="Close" shortcut="Esc" onClick={reset}>
                <XIcon />
              </IconButton>
            </div>
          ) : (
            listing.data && <TorrentCard key={listing.data.hash} torrent={listing.data} onStart={(p) => start(listing.data, p)} onClose={reset} />
          )}
        </section>
      )}
    </div>
  );
}

function Stat({ icon: Icon, children }: { icon: typeof ArrowDownIcon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  );
}

// The torrent's progress as a ring: green while it runs, mustard while it checks its files, grey when paused.
function Ring({ item }: { item: Item }) {
  const done = item.status === "done";
  const color =
    item.status === "error" ? "var(--destructive)"
    : item.status === "paused" || item.status === "canceled" ? "color-mix(in oklch, var(--muted-foreground) 55%, transparent)"
    : item.checking ? "var(--convert)"
    : "var(--torrent)";
  const pct = done ? 100 : Math.floor(item.percent);
  return (
    <div
      role="img"
      aria-label={done ? "Finished" : `${pct} percent`}
      className="flex size-16 shrink-0 items-center justify-center rounded-full"
      style={{ background: `conic-gradient(${color} ${pct}%, var(--track) 0)` }}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-card text-[13px] font-bold tabular-nums">
        {done ? <CheckIcon className="size-5 text-success" strokeWidth={3} /> : item.status === "error" ? <AlertCircleIcon className="size-5 text-destructive" /> : `${pct}%`}
      </span>
    </div>
  );
}

// Files the in-app player may manage (WebView2 plays MP4/H.264, WebM, MP3, AAC, Opus, FLAC, WAV; some MKV).
const watchable = (path: string) => /\.(mp4|m4v|webm|mkv|mov|mp3|m4a|ogg|opus|flac|wav)$/i.test(path);

// Watch a file of a torrent while it downloads: the player asks for the part it plays, which peers then send first.
function Player({ title, src, onClose }: { title: string; src: string; onClose: () => void }) {
  // "format": the file arrives but can't play here; any other text: why the file didn't arrive (yet).
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  // Chromium reports both the same way, so ask the stream itself for the file's first bytes.
  const why = async () => {
    setError("checking");
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 8000);
    try {
      const r = await fetch(src, { headers: { Range: "bytes=0-1" }, signal: ac.signal });
      setError(r.status === 206 ? "format" : (await r.text()) || "It isn't available");
    } catch {
      setError("Peers haven't sent this part yet");
    } finally {
      clearTimeout(t);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Watching ${title}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="sticker-lg flex w-full max-w-4xl flex-col gap-3 rounded-[22px] bg-card p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3">
          <MonitorPlayIcon className="size-5 shrink-0 text-success" aria-hidden />
          <p className="min-w-0 flex-1 truncate font-heading text-lg font-semibold" title={title}>{title}</p>
          <IconButton label="Close" shortcut="Esc" onClick={onClose}>
            <XIcon />
          </IconButton>
        </div>
        {error === undefined ? (
          <video key={tries} src={src} controls autoPlay className="aspect-video w-full rounded-2xl bg-black" onError={() => void why()} />
        ) : (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-2xl bg-muted p-6 text-center">
            {error === "checking" ? (
              <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
            ) : error === "format" ? (
              <p className="max-w-md text-sm">This file's format doesn't play here. Open it in your own player when it finishes.</p>
            ) : (
              <>
                <p className="max-w-md text-sm">{error}. It may come in a moment.</p>
                <Button variant="outline" onClick={() => [setError(undefined), setTries(tries + 1)]}>
                  <RotateCwIcon /> Try again
                </Button>
              </>
            )}
          </div>
        )}
        <p className="text-[13px] text-muted-foreground">What you watch downloads first, and the rest goes on meanwhile. Jumping ahead can take a moment while peers send that part.</p>
      </div>
    </div>
  );
}

// The picked files of a torrent with several, each with how much of it is here.
function FileList({ item, onWatch }: { item: Item; onWatch?: (i: number, path: string) => void }) {
  return (
    <ul aria-label="Its files" className="max-h-60 overflow-y-auto rounded-xl border-2 border-border py-1 [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
      {item.files?.map((f, k) => {
        const got = item.status === "done" ? f.size : item.fileDone?.[k];
        const pct = got === undefined ? undefined : f.size ? Math.min(100, (got / f.size) * 100) : 100;
        return (
          <li key={f.i} className="flex min-h-9 items-center gap-3 px-3 text-[13px]">
            <FileIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={f.path}>{f.path}</span>
            {onWatch && watchable(f.path) && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-[12.5px]" onClick={() => onWatch(f.i, f.path)}>
                <MonitorPlayIcon /> Watch
              </Button>
            )}
            {pct !== undefined && (
              <span role="img" aria-label={`${Math.floor(pct)} percent`} className="h-2 w-20 shrink-0 overflow-hidden rounded-full bg-track">
                <span className={cn("block h-full rounded-full", pct >= 100 ? "bg-success" : "bg-torrent")} style={{ width: `${pct}%` }} />
              </span>
            )}
            <span className="w-16 shrink-0 text-right text-muted-foreground tabular-nums">{formatBytes(f.size) ?? "0 B"}</span>
          </li>
        );
      })}
    </ul>
  );
}

function TorrentRow({ item, sharing }: { item: Item; sharing?: Sharing }) {
  const [open, setOpen] = useState(false);
  const [watch, setWatch] = useState<{ title: string; src: string }>();
  const wait = useStore((s) => waiting(s.held, s.settings.scheduleFrom));
  // While it downloads, its films and songs can be watched (the pieces played come first).
  const live = item.status === "downloading" && !item.checking && !!item.hash;
  const onWatch = live ? (i: number, path: string) => setWatch({ title: path.split("/").pop() ?? path, src: streamUrl(item.hash!, i) }) : undefined;
  const single = item.files?.length === 1 ? item.files[0] : undefined;
  const active = isActive(item.status);
  const fail = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });
  const reveal = () => item.file && revealItemInDir(item.file).catch(fail("Couldn't show the files"));
  const play = () => item.file && openPath(item.file).catch(fail("Couldn't open the file"));
  // Its magnet link: the one it was added with, else one made from its hash (peers find it through the DHT).
  const magnet = /^magnet:/i.test(item.url) ? item.url : `magnet:?xt=urn:btih:${item.hash}&dn=${encodeURIComponent(item.title)}`;
  const copy = () => writeText(magnet).then(() => toast.success("Magnet link copied"), fail("Couldn't copy the link"));
  const unshare = () => stopSharing(item.id).then(() => toast.success("Stopped sharing", { description: item.title }), fail("Couldn't stop sharing"));

  let line: ReactNode;
  if (item.status === "downloading" && !item.note && item.peers !== undefined)
    line = (
      <>
        <Stat icon={ArrowDownIcon}>{item.speed ?? "0 B/s"}</Stat>
        <Stat icon={UsersIcon}>{item.peers ?? 0} {item.peers === 1 ? "peer" : "peers"}</Stat>
        {item.eta && <Stat icon={ClockIcon}>{item.eta} left</Stat>}
      </>
    );
  else if (item.status === "downloading") line = item.note ?? "Starting…";
  else if (item.status === "queued") line = wait;
  else if (item.status === "paused") line = `Paused · Resume goes on from ${Math.floor(item.percent)}%`;
  else if (item.status === "done" && sharing)
    line = (
      <>
        <Stat icon={ArrowUpIcon}>{formatBytes(sharing.speed) ?? "0 B"}/s</Stat>
        <span className="tabular-nums">Sharing · sent {sharing.ratio.toFixed(2)}× of {sharing.target}× its size</span>
      </>
    );
  else if (item.status === "done") line = item.file ? <span className="truncate text-success" title={item.file}>Finished · {basename(item.file)}</span> : "Finished";
  else if (item.status === "error") line = <span className="truncate text-destructive" title={item.error}>{item.error}</span>;
  else line = "Canceled";

  const picked = item.only && `${item.only.length} ${item.only.length === 1 ? "file" : "files"} picked`;
  return (
    <div className={cn("group flex flex-col gap-3 p-3.5 transition-colors", active ? "sticker rounded-[18px] bg-card" : "rounded-[18px] border-2 border-border bg-card/60 hover:bg-card")}>
      <div className="flex items-center gap-4">
        <Ring item={item} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-base font-semibold" title={item.title}>{item.title}</p>
            {item.status === "queued" && <Badge variant="outline">Queued</Badge>}
            {item.status === "paused" && <Badge variant="outline">Paused</Badge>}
            {item.status === "error" && <Badge variant="destructive">Failed</Badge>}
            {item.status === "canceled" && <Badge variant="outline">Canceled</Badge>}
          </div>
          <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            {item.files && item.files.length > 1 ? (
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="-ml-1 inline-flex shrink-0 items-center gap-0.5 rounded-md px-1 font-semibold text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {picked ?? `${item.files.length} files`}
                <ChevronDownIcon className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
              </button>
            ) : (
              picked && <span className="shrink-0">{picked}</span>
            )}
            {((item.files && item.files.length > 1) || picked) && item.size && <span aria-hidden>·</span>}
            <span className="truncate">{item.size}</span>
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">{line}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onWatch && single && watchable(single.path) && (
            <Button variant="outline" size="sm" onClick={() => onWatch(single.i, single.path)}>
              <MonitorPlayIcon /> Watch now
            </Button>
          )}
          {active && (
            <>
              <IconButton label="Pause" onClick={() => pause(item.id)} className="border-2 border-input bg-card">
                <PauseIcon />
              </IconButton>
              <IconButton label="Cancel and delete its files" onClick={() => cancel(item.id)}><XIcon /></IconButton>
            </>
          )}
          {item.status === "paused" && (
            <IconButton label="Resume" onClick={() => enqueue(item)} className="sticker bg-torrent text-torrent-foreground hover:bg-torrent">
              <PlayIcon />
            </IconButton>
          )}
          {(item.status === "error" || item.status === "canceled") && (
            <Button variant="outline" size="sm" onClick={() => enqueue(item)}>
              <RotateCwIcon /> Retry
            </Button>
          )}
          {sharing && (
            <Button variant="outline" size="sm" onClick={unshare}>
              Stop sharing
            </Button>
          )}
          {item.status === "done" && item.file && (
            <>
              {playable(item.file) && <IconButton label="Play" onClick={play}><PlayIcon /></IconButton>}
              <Button variant="outline" size="sm" onClick={reveal}>
                <FolderOpenIcon /> Open folder
              </Button>
            </>
          )}
          {item.hash && (
            <IconButton label="Copy magnet link" onClick={copy} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
              <CopyIcon />
            </IconButton>
          )}
          {!active && (
            <IconButton
              label={item.status === "done" ? (sharing ? "Stop sharing and remove from list" : "Remove from list") : "Remove and delete its files"}
              onClick={() => removeItem(item)}
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Trash2Icon />
            </IconButton>
          )}
        </div>
      </div>
      {open && item.files && <FileList item={item} onWatch={onWatch} />}
      {watch && <Player title={watch.title} src={watch.src} onClose={() => setWatch(undefined)} />}
    </div>
  );
}

export function TorrentsTab() {
  const all = useStore((s) => s.items);
  const torrents = all.filter((i) => i.kind === "torrent");
  const running = torrents.filter((i) => i.status === "downloading");
  const total = running.reduce((n, i) => n + (i.bps ?? 0), 0);
  const peers = running.reduce((n, i) => n + (i.peers ?? 0), 0);
  const clear = () => torrents.filter((i) => !isUnfinished(i.status)).forEach(removeItem);
  // Finished torrents still sharing (Settings, "Share after finishing"), checked while there are finished ones.
  const shared = useQuery({ queryKey: ["sharing"], queryFn: torrentSharing, enabled: torrents.some((i) => i.status === "done"), refetchInterval: 2000 });
  const sharingOf = (id: string) => shared.data?.find((s) => s.id === id);

  return (
    <div className="flex flex-col gap-8">
      <AddTorrent />
      {torrents.length ? (
        <section className="flex flex-col gap-4" aria-labelledby="torrents-title">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <h2 id="torrents-title" className="font-heading text-2xl font-semibold">Torrents</h2>
            {running.length > 0 && (
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted-foreground">
                <Stat icon={ArrowDownIcon}>{formatBytes(total) ?? "0 B"}/s</Stat>
                <span>{running.length} downloading</span>
                <Stat icon={UsersIcon}>{peers} {peers === 1 ? "peer" : "peers"}</Stat>
              </span>
            )}
            <Button variant="ghost" size="sm" className="ml-auto" onClick={clear} disabled={torrents.every((i) => isUnfinished(i.status))}>
              Clear finished
            </Button>
          </div>
          <ul className="flex flex-col gap-3">
            {torrents.map((i) => (
              <li key={i.id}>
                <TorrentRow item={i} sharing={sharingOf(i.id)} />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <Empty className="rounded-[22px] border-2 border-dashed border-border py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon" className="sticker size-14 rounded-2xl bg-torrent text-torrent-foreground [&_svg:not([class*='size-'])]:size-6">
              <MagnetIcon />
            </EmptyMedia>
            <EmptyTitle className="font-heading text-xl font-semibold">No torrents yet</EmptyTitle>
            <EmptyDescription>
              Paste a magnet link above or open a .torrent file. You choose which of its files to download; whether it shares
              afterwards is up to you in Settings.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
