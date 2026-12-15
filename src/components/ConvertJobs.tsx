import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { AlertCircleIcon, CircleCheckIcon, FilmIcon, FolderOpenIcon, InfoIcon, MusicIcon, PlayIcon, PlusIcon, RotateCwIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cancel, convertAs, dismiss, retry, useLive } from "@/lib/converter";
import { isAudioFile, TARGETS, type ConvertEvent, type ConvertOptions } from "@/lib/ffmpeg";
import { basename, formatBytes, formatDuration } from "@/lib/format";
import { isJobActive, useStore, type Job } from "@/lib/store";

const fail = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });
const play = (file: string) => void openPath(file).catch(fail("Couldn't open the file"));
const reveal = (path: string) => void revealItemInDir(path).catch(fail("Couldn't show the file"));
// The result is sound only: an audio format, or an audio file cut in its own format.
const soundOnly = (j: Job) => TARGETS[j.opts.target].audio || (!!TARGETS[j.opts.target].copy && isAudioFile(j.source));

export function FileThumb({ src, audio, state }: { src?: string; audio?: boolean; state?: "done" | "error" }) {
  const Icon = audio ? MusicIcon : FilmIcon;
  return (
    <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-xl border-2 border-input bg-muted">
      {src ? (
        <img src={src} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <Icon className="absolute inset-0 m-auto size-5 text-muted-foreground" />
      )}
      {state === "done" && <CircleCheckIcon className="absolute right-1 bottom-1 size-5 rounded-full bg-emerald-600 p-0.5 text-white" aria-hidden />}
      {state === "error" && <AlertCircleIcon className="absolute right-1 bottom-1 size-5 rounded-full bg-destructive p-0.5 text-white" aria-hidden />}
    </div>
  );
}

const RES_LABEL = { orig: "Original resolution", "1080": "Up to 1080p", "720": "Up to 720p", "480": "Up to 480p" };
const SIZE_LABEL = { best: "Best quality", balanced: "Balanced size", small: "Small size" };
const QUALITY_LABEL = { high: "High quality", standard: "Standard quality", small: "Small size" };

function chips(o: ConvertOptions) {
  const t = TARGETS[o.target];
  const how = t.copy
    ? []
    : !t.audio
      ? [RES_LABEL[o.res], o.size === "fit" ? `Under ${o.fitMB} MB each` : SIZE_LABEL[o.size]]
      : t.lossless
        ? ["Lossless"]
        : [QUALITY_LABEL[o.quality], ...(o.loud ? ["Even loudness"] : [])];
  return [t.label, ...how, o.dir ? `Into ${basename(o.dir)}` : "Next to originals"];
}

export const trimText = (o: ConvertOptions) => o.trim && `${formatDuration(o.trim.start) ?? "0:00"} – ${formatDuration(o.trim.end)}`;

function timeLeft(sec: number) {
  if (sec < 60) return "less than a minute left";
  const m = Math.round(sec / 60);
  return m < 60 ? `about ${m} min left` : `about ${Math.floor(m / 60)} h ${m % 60} min left`;
}

function detail(j: Job, waitingBehind: boolean, live?: ConvertEvent) {
  const t = TARGETS[j.opts.target];
  const trim = trimText(j.opts);
  switch (j.status) {
    case "queued":
      return waitingBehind ? "Waiting · starts when the one above is done" : "Waiting…";
    case "converting":
      return [live?.speed, live?.eta && `${live.eta} left`, trim && `cut to ${trim}`].filter(Boolean).join(" · ") || "Starting…";
    case "done": {
      const sizes = j.srcBytes && j.outBytes ? `${formatBytes(j.srcBytes)} → ${formatBytes(j.outBytes)}` : formatBytes(j.outBytes);
      return [t.short, trim && `kept ${trim}`, sizes].filter(Boolean).join(" · ");
    }
    case "canceled":
      return "Canceled";
    default:
      return j.error;
  }
}

function JobRow({ job, waitingBehind }: { job: Job; waitingBehind: boolean }) {
  const live = useLive((s) => s.live[job.id]);
  const percent = live?.percent ?? 0;
  // Skipped because MP4 got an audio-only file: an audio format still works.
  const audioInstead = job.status === "skipped" && job.opts.target === "to-mp4";
  return (
    <li className="flex items-center gap-3 py-3 pr-3 pl-4">
      <FileThumb src={job.thumbnail} audio={soundOnly(job) || audioInstead} state={job.status === "done" ? "done" : job.status === "error" ? "error" : undefined} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className={cn("min-w-0 truncate text-sm font-medium", job.status === "skipped" && "text-muted-foreground")} title={job.file ?? job.source}>
            {basename(job.file ?? job.source)}
          </p>
          {job.status === "error" && <Badge variant="destructive">Failed</Badge>}
          {job.status === "skipped" && <Badge variant="secondary">Skipped</Badge>}
          {job.status === "canceled" && <Badge variant="outline">Canceled</Badge>}
        </div>
        {job.status === "converting" && (
          <div className="flex items-center gap-2">
            <Progress value={percent} className="flex-1 [&_[data-slot=progress-indicator]]:bg-convert" aria-label={`Progress for ${job.title}`} />
            <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{Math.floor(percent)}%</span>
          </div>
        )}
        <p className={cn("truncate text-xs", job.status === "error" ? "text-destructive" : job.status === "done" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
          {detail(job, waitingBehind, live)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {job.status === "converting" && <IconButton label="Cancel" onClick={() => cancel(job.id)}><XIcon /></IconButton>}
        {job.status === "queued" && <IconButton label="Remove from queue" onClick={() => dismiss(job.id)}><XIcon /></IconButton>}
        {job.status === "done" && job.file && (
          <>
            <IconButton label="Play" onClick={() => play(job.file!)}><PlayIcon /></IconButton>
            <IconButton label="Show in folder" onClick={() => reveal(job.file!)}><FolderOpenIcon /></IconButton>
          </>
        )}
        {(job.status === "error" || job.status === "canceled") && (
          <Button variant="outline" size="sm" onClick={() => retry(job)}>
            <RotateCwIcon /> Try again
          </Button>
        )}
        {audioInstead && (
          <Button variant="outline" size="sm" onClick={() => convertAs(job, "to-m4a")}>
            Convert to M4A
          </Button>
        )}
        {(job.status === "error" || job.status === "canceled" || job.status === "skipped") && (
          <IconButton label="Remove from list" onClick={() => dismiss(job.id)}><XIcon /></IconButton>
        )}
      </div>
    </li>
  );
}

function Overall({ jobs }: { jobs: Job[] }) {
  const live = useLive((s) => s.live);
  const work = jobs.filter((j) => isJobActive(j.status) || j.status === "done");
  const weight = (j: Job) => j.dur ?? 60;
  const total = work.reduce((n, j) => n + weight(j), 0);
  const doneWork = work.reduce((n, j) => n + (j.status === "done" ? weight(j) : j.status === "converting" ? (weight(j) * (live[j.id]?.percent ?? 0)) / 100 : 0), 0);
  const percent = total ? Math.min(100, Math.round((doneWork / total) * 100)) : 0;
  const now = work.find((j) => j.status === "converting") ?? work.find((j) => j.status === "queued");
  const speed = parseFloat((now && live[now.id]?.speed) ?? "");
  const done = work.filter((j) => j.status === "done").length;
  const targets = new Set(work.map((j) => j.opts.target));
  const only = targets.size === 1 ? TARGETS[work[0].opts.target] : undefined;
  const files = `${work.length} ${work.length === 1 ? "file" : "files"}`;
  return (
    <section aria-label="Overall progress" className="sticker flex flex-col gap-3 rounded-[20px] bg-card p-5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-heading text-xl font-semibold">{only?.copy ? `Cutting ${files}` : `Converting ${files}${only ? ` to ${only.short}` : ""}`}</h3>
        <span className="text-sm text-muted-foreground">
          {[`${done} of ${work.length} done`, speed > 0 && timeLeft((total - doneWork) / speed)].filter(Boolean).join(" · ")}
        </span>
        <span className="ml-auto text-sm font-semibold tabular-nums">{percent}%</span>
      </div>
      <Progress value={percent} aria-label="Overall progress" className="[&_[data-slot=progress-indicator]]:bg-convert [&_[data-slot=progress-track]]:h-4" />
      {now && (
        <div className="flex flex-wrap gap-1.5">
          {chips(now.opts).map((c) => (
            <span key={c} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{c}</span>
          ))}
        </div>
      )}
    </section>
  );
}

function Summary({ jobs }: { jobs: Job[] }) {
  const done = jobs.filter((j) => j.status === "done");
  const count = (s: Job["status"]) => jobs.filter((j) => j.status === s).length;
  const problems = [
    count("error") && `${count("error")} failed`,
    count("skipped") && `${count("skipped")} ${count("skipped") === 1 ? "was" : "were"} skipped`,
    count("canceled") && `${count("canceled")} ${count("canceled") === 1 ? "was" : "were"} canceled`,
  ].filter(Boolean);
  const where = done.length ? (done[0].opts.dir ? `Saved to ${done[0].opts.dir}.` : "Saved next to the originals.") : "";
  const issues = problems.length ? `${problems.join(" and ").replace(/^./, (c) => c.toUpperCase())}; see below.` : "";
  return (
    <section aria-label="Summary" className="flex flex-wrap items-center gap-3.5 rounded-[20px] border-2 border-input bg-card p-5">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", done.length ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
        {done.length ? <CircleCheckIcon className="size-5.5" /> : <InfoIcon className="size-5" />}
      </span>
      <div className="min-w-56 flex-1 space-y-0.5">
        <h3 className="text-[15px] font-semibold">
          {done.length ? `${done.length} ${done.length === 1 ? "file" : "files"} converted` : "Nothing was converted"}
        </h3>
        {(where || issues) && <p className="text-sm text-muted-foreground">{[where, issues].filter(Boolean).join(" ")}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {done[0]?.file && (
          <Button variant="outline" size="lg" onClick={() => reveal(done[0].file!)}>
            <FolderOpenIcon /> Show in folder
          </Button>
        )}
        <Button size="lg" onClick={() => useStore.getState().archiveFinished()}>
          <PlusIcon /> Convert more files
        </Button>
      </div>
    </section>
  );
}

function when(ts?: number) {
  if (!ts) return undefined;
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = (now.getTime() - ts) / 86_400_000;
  if (days < 6) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Finished conversions from earlier batches.
export function History() {
  const conversions = useStore((s) => s.conversions);
  const earlier = conversions.filter((j) => j.archived && j.status === "done" && j.file).reverse().slice(0, 10);
  if (!earlier.length) return null;
  return (
    <section aria-labelledby="earlier-title" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="earlier-title" className="font-heading text-lg font-semibold">Earlier</h3>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => useStore.getState().clearHistory()}>
          Clear history
        </Button>
      </div>
      <ul className="flex flex-col">
        {earlier.map((j) => {
          const t = TARGETS[j.opts.target];
          const Icon = soundOnly(j) ? MusicIcon : FilmIcon;
          return (
            <li key={j.id} className="flex items-center gap-2.5 rounded-lg py-1.5 pr-1 pl-3 hover:bg-muted/40">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm" title={j.file}>{basename(j.file!)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{[t.short, formatBytes(j.outBytes), when(j.doneAt)].filter(Boolean).join(" · ")}</span>
              <IconButton label="Show in folder" onClick={() => reveal(j.file!)}><FolderOpenIcon /></IconButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ConvertJobs({ staged, onBackToStaged }: { staged: number; onBackToStaged: () => void }) {
  const conversions = useStore((s) => s.conversions);
  const jobs = conversions.filter((j) => !j.archived);
  const active = jobs.some((j) => isJobActive(j.status));
  const firstConverting = jobs.findIndex((j) => j.status === "converting");
  return (
    <div className="flex flex-col gap-5">
      {staged > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-dashed border-border px-4 py-2.5 text-sm">
          <span className="flex-1">{staged === 1 ? "1 file is waiting to be set up." : `${staged} files are waiting to be set up.`}</span>
          <Button variant="secondary" size="sm" onClick={onBackToStaged}>Back to them</Button>
        </div>
      )}
      {active ? <Overall jobs={jobs} /> : <Summary jobs={jobs} />}
      <section aria-label={active ? "Files being converted" : "Results"} className="overflow-hidden rounded-[20px] border-2 border-input bg-card">
        <ul className="divide-y-2 divide-border">
          {jobs.map((j, i) => (
            <JobRow key={j.id} job={j} waitingBehind={firstConverting >= 0 && i > firstConverting} />
          ))}
        </ul>
      </section>
      {active ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <InfoIcon className="size-3.5 shrink-0" aria-hidden />
          Closing the app stops conversions that haven't finished. Finished files are kept.
        </p>
      ) : (
        <History />
      )}
    </div>
  );
}
