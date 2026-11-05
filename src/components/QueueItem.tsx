import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { AlertCircleIcon, ArrowRightLeftIcon, CircleCheckIcon, FilmIcon, FolderOpenIcon, MusicIcon, PlayIcon, RotateCwIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { stageFiles } from "@/lib/converter";
import { basename } from "@/lib/format";
import { cancel, enqueue } from "@/lib/queue";
import { isActive, useStore, type Item } from "@/lib/store";
import { friendlyError, isAudioPreset, PRESETS } from "@/lib/ytdlp";

const isAudio = (i: Item) => isAudioPreset(i.preset);

function detail(i: Item, cookies: boolean) {
  switch (i.status) {
    case "queued": return "Waiting in queue…";
    case "downloading": return [i.speed, i.eta && `${i.eta} left`].filter(Boolean).join(" · ") || "Starting…";
    case "processing": return isAudio(i) ? "Converting audio…" : "Merging video and audio…";
    case "done": return i.file ? basename(i.file) : i.archive ? "Already downloaded, skipped" : "Saved";
    case "error": return friendlyError(i.error ?? "", { cookies }).message;
    case "canceled": return "Canceled";
  }
}

function Thumb({ item }: { item: Item }) {
  const Fallback = isAudio(item) ? MusicIcon : FilmIcon;
  return (
    <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-muted">
      {item.thumbnail ? (
        <img src={item.thumbnail} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <Fallback className="absolute inset-0 m-auto size-5 text-muted-foreground" />
      )}
      {item.status === "done" && (
        <CircleCheckIcon className="absolute right-1 bottom-1 size-5 rounded-full bg-emerald-600 p-0.5 text-white" aria-hidden />
      )}
      {item.status === "error" && (
        <AlertCircleIcon className="absolute right-1 bottom-1 size-5 rounded-full bg-destructive p-0.5 text-white" aria-hidden />
      )}
    </div>
  );
}

export function QueueItem({ item }: { item: Item }) {
  const active = isActive(item.status);
  const cookies = useStore((s) => s.settings.cookies !== "none");
  const fail = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });
  const play = () => item.file && openPath(item.file).catch(fail("Couldn't open the file"));
  const reveal = () => item.file && revealItemInDir(item.file).catch(fail("Couldn't show the file"));

  return (
    <div
      className="group flex items-center gap-3 rounded-xl border bg-card p-2.5 pr-2 transition-colors hover:bg-muted/40"
      onDoubleClick={item.status === "done" ? play : undefined}
    >
      <Thumb item={item} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium" title={item.title}>{item.title}</p>
          {item.status === "queued" && <Badge variant="outline">Queued</Badge>}
          {item.status === "error" && <Badge variant="destructive">Failed</Badge>}
          {item.status === "canceled" && <Badge variant="outline">Canceled</Badge>}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {[item.site, PRESETS[item.preset].label, item.size].filter(Boolean).join(" · ")}
        </p>
        {active && (
          <div className="flex items-center gap-2">
            <Progress
              value={item.status === "processing" ? 100 : item.percent}
              className={cn("flex-1", item.status === "processing" && "animate-pulse")}
              aria-label={`Progress for ${item.title}`}
            />
            <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
              {item.status === "downloading" ? `${Math.floor(item.percent)}%` : ""}
            </span>
          </div>
        )}
        <p
          className={cn("truncate text-xs", item.status === "error" ? "text-destructive" : "text-muted-foreground")}
          title={item.error ?? item.file}
        >
          {detail(item, cookies)}
        </p>
      </div>
      <div className="flex shrink-0 items-center">
        {active && <IconButton label="Cancel" onClick={() => cancel(item.id)}><XIcon /></IconButton>}
        {item.status === "done" && item.file && (
          <>
            <IconButton label="Play" onClick={play}><PlayIcon /></IconButton>
            <IconButton label="Show in folder" onClick={reveal}><FolderOpenIcon /></IconButton>
            <Button
              variant="outline"
              size="sm"
              className="ml-1"
              onClick={() => item.file && stageFiles([{ path: item.file, title: item.title, thumbnail: item.thumbnail }])}
            >
              <ArrowRightLeftIcon /> Convert
            </Button>
          </>
        )}
        {(item.status === "error" || item.status === "canceled") && (
          <IconButton label="Retry" onClick={() => enqueue(item)}><RotateCwIcon /></IconButton>
        )}
        {!active && (
          <IconButton
            label="Remove from list"
            onClick={() => useStore.getState().remove(item.id)}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Trash2Icon />
          </IconButton>
        )}
      </div>
    </div>
  );
}
