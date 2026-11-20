import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertCircleIcon,
  ArrowRightLeftIcon,
  CheckIcon,
  FileDownIcon,
  FilmIcon,
  FolderOpenIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { stageFiles } from "@/lib/converter";
import { basename } from "@/lib/format";
import { cancel, enqueue, pause, removeItem } from "@/lib/queue";
import { isActive, isUnfinished, useStore, type Item } from "@/lib/store";
import { friendlyError, isAudioPreset, PRESETS, type Preset } from "@/lib/ytdlp";

const isAudio = (i: Item) => !!i.preset && isAudioPreset(i.preset);
const isVideo = (i: Item) => !i.kind || i.kind === "video";
// What the app may open in its player: the opener's scope in capabilities/default.json.
const playable = (f?: string) => !!f && /\.(mp4|mkv|webm|mov|mp3|m4a|opus|ogg|wav|flac)$/i.test(f);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const SHORT: Record<Preset, string> = { best: "Best", "1080p": "1080p", "720p": "720p", audio: "Audio", mp3: "MP3", m4a: "M4A" };
// The little label on the thumbnail: the format, or a file's type.
const badgeOf = (i: Item) => (i.kind === "file" ? i.title.split(".").pop()?.slice(0, 4).toUpperCase() : i.preset && SHORT[i.preset]);

function detail(i: Item, cookies: boolean) {
  switch (i.status) {
    case "queued": return "Waiting for a free slot…";
    case "downloading": return [i.speed, i.eta && `${i.eta} left`, i.kind === "file" && i.conns && plural(i.conns, "connection")].filter(Boolean).join(" · ") || "Starting…";
    case "processing": return isAudio(i) ? "Converting audio…" : "Merging video and audio…";
    case "paused": return `Paused · Resume goes on from ${Math.floor(i.percent)}%`;
    case "done": return i.file ? basename(i.file) : i.archive ? "Already downloaded, skipped" : "Saved";
    case "error": return isVideo(i) ? friendlyError(i.error ?? "", { cookies }).message : i.error;
    case "canceled": return "Canceled";
  }
}

function Thumb({ item, small }: { item: Item; small?: boolean }) {
  const Fallback = item.kind === "file" ? FileDownIcon : isAudio(item) ? MusicIcon : FilmIcon;
  const badge = badgeOf(item);
  return (
    <div className={cn("relative aspect-video shrink-0", small ? "w-24" : "w-32")}>
      <div className="size-full overflow-hidden rounded-xl border-2 border-input bg-muted">
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <Fallback className="absolute inset-0 m-auto size-6 text-muted-foreground" />
        )}
      </div>
      {!small && badge && (
        <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/80 px-1.5 text-[11px] font-bold text-white">{badge}</span>
      )}
      {item.status === "done" && (
        <span className="absolute -right-2 -bottom-2 flex size-6 items-center justify-center rounded-full border-2 border-input bg-success text-white" aria-hidden>
          <CheckIcon className="size-3.5" strokeWidth={3.5} />
        </span>
      )}
      {item.status === "error" && (
        <span className="absolute -right-2 -bottom-2 flex size-6 items-center justify-center rounded-full border-2 border-input bg-destructive text-white" aria-hidden>
          <AlertCircleIcon className="size-3.5" strokeWidth={3} />
        </span>
      )}
    </div>
  );
}

export function QueueItem({ item }: { item: Item }) {
  const active = isActive(item.status);
  const working = isUnfinished(item.status); // running, waiting or paused: the raised card
  const cookies = useStore((s) => s.settings.cookies !== "none");
  const fail = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });
  const play = () => item.file && openPath(item.file).catch(fail("Couldn't open the file"));
  const reveal = () => item.file && revealItemInDir(item.file).catch(fail("Couldn't show the file"));
  const kindLabel = item.kind === "file" ? "File" : item.preset && PRESETS[item.preset].label;

  return (
    <div
      className={cn(
        "group flex items-center gap-4 transition-colors",
        working ? "sticker rounded-[18px] bg-card p-3" : "rounded-2xl border-2 border-border bg-card/60 p-2.5 hover:bg-card",
      )}
      onDoubleClick={item.status === "done" && playable(item.file) ? play : undefined}
    >
      <Thumb item={item} small={!working} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[15px] font-semibold" title={item.title}>{item.title}</p>
          {item.status === "queued" && <Badge variant="outline">Queued</Badge>}
          {item.status === "paused" && <Badge variant="outline">Paused</Badge>}
          {item.status === "error" && <Badge variant="destructive">Failed</Badge>}
          {item.status === "canceled" && <Badge variant="outline">Canceled</Badge>}
        </div>
        <p className="truncate text-[13px] text-muted-foreground">{[item.site, kindLabel, item.size].filter(Boolean).join(" · ")}</p>
        {working && (
          <div className="flex items-center gap-3">
            <Progress
              value={item.status === "processing" ? 100 : item.percent}
              className={cn(
                "flex-1",
                item.status === "processing" && "animate-pulse [&_[data-slot=progress-indicator]]:bg-convert",
                item.status === "paused" && "[&_[data-slot=progress-indicator]]:bg-muted-foreground/45",
              )}
              aria-label={`Progress for ${item.title}`}
            />
            <span className="w-11 text-right text-[13px] font-bold tabular-nums">{item.status === "queued" ? "" : `${Math.floor(item.percent)}%`}</span>
          </div>
        )}
        <p
          className={cn("truncate text-[13px] tabular-nums", item.status === "error" ? "text-destructive" : "text-muted-foreground")}
          title={item.error ?? item.file}
        >
          {detail(item, cookies)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {active && (
          <>
            <IconButton label="Pause" onClick={() => pause(item.id)} className="border-2 border-input bg-card">
              <PauseIcon />
            </IconButton>
            <IconButton label="Cancel" onClick={() => cancel(item.id)}><XIcon /></IconButton>
          </>
        )}
        {item.status === "paused" && (
          <IconButton label="Resume" onClick={() => enqueue(item)} className="sticker bg-primary text-primary-foreground hover:bg-primary">
            <PlayIcon />
          </IconButton>
        )}
        {item.status === "done" && item.file && (
          <>
            {playable(item.file) && <IconButton label="Play" onClick={play}><PlayIcon /></IconButton>}
            <IconButton label="Show in folder" onClick={reveal}><FolderOpenIcon /></IconButton>
            {isVideo(item) && (
              <Button
                variant="outline"
                size="sm"
                className="ml-1"
                onClick={() => item.file && stageFiles([{ path: item.file, title: item.title, thumbnail: item.thumbnail }])}
              >
                <ArrowRightLeftIcon /> Convert
              </Button>
            )}
          </>
        )}
        {(item.status === "error" || item.status === "canceled") && (
          <Button variant="outline" size="sm" onClick={() => enqueue(item)}>
            <RotateCwIcon /> Retry
          </Button>
        )}
        {!active && (
          <IconButton
            label={item.status === "done" || isVideo(item) ? "Remove from list" : "Remove and delete what it downloaded"}
            onClick={() => removeItem(item)}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Trash2Icon />
          </IconButton>
        )}
      </div>
    </div>
  );
}
