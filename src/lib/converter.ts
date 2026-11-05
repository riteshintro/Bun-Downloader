// The Convert tab: pick files, stage them with their details, then convert them one at a time with the bundled ffmpeg.
import { open } from "@tauri-apps/plugin-dialog";
import PQueue from "p-queue";
import { toast } from "sonner";
import { plan, probe, runConvert, TARGETS, type ConvertOptions, type Target } from "./ffmpeg";
import { basename } from "./format";
import { notify } from "./queue";
import { useStore, type Job, type Settings, type Staged } from "./store";

const MEDIA = ["mp4", "mkv", "webm", "mov", "avi", "m4v", "flv", "wmv", "ts", "3gp", "mp3", "m4a", "aac", "opus", "ogg", "wav", "flac", "wma"];

// One at a time: a single encode already keeps every core busy.
const queue = new PQueue({ concurrency: 1 });
const controllers = new Map<string, AbortController>();

export const stem = (path: string) => basename(path).replace(/\.[^.]*$/, "");

export const optionsFrom = (s: Settings): ConvertOptions => ({
  target: s.target,
  res: s.res,
  size: s.size,
  fitMB: s.fitMB,
  quality: s.quality,
  loud: s.loud,
  dir: s.saveTo === "folder" && s.saveDir ? s.saveDir : undefined,
});

// "90", "1:30", "1:02:03" -> seconds; null when it isn't a time.
export function parseTime(t?: string) {
  const parts = (t ?? "").trim().split(":");
  if (!parts[0] || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

// The part of a staged file to keep, when its trim fields hold a valid range that isn't the whole file.
export function trimOf(f: Pick<Staged, "probe" | "trimStart" | "trimEnd">) {
  const d = f.probe?.duration;
  const start = parseTime(f.trimStart ?? "0");
  const end = parseTime(f.trimEnd);
  if (!d || start === null || end === null || end <= start || end > d + 0.5) return undefined;
  return start > 0 || end < d - 0.5 ? { start, end: Math.min(end, d) } : undefined;
}

// Why a staged file won't convert to this target, or undefined when it will.
export function skipReason(f: Pick<Staged, "probe">, target: Target) {
  if (!f.probe) return undefined;
  if (!TARGETS[target].audio && !f.probe.video) return `Audio only, so it can't become ${TARGETS[target].short}.`;
  if (TARGETS[target].audio && !f.probe.audio) return "There's no sound in this file.";
  return undefined;
}

export async function pickFiles() {
  const files = await open({
    multiple: true,
    title: "Choose files to convert",
    filters: [{ name: "Video and audio", extensions: MEDIA }, { name: "All files", extensions: ["*"] }],
  });
  return files ?? [];
}

// Add files to the Convert tab and read their details in the background.
export function stageFiles(files: { path: string; title?: string; thumbnail?: string }[]) {
  const { staged, stage, updateStaged, setTab } = useStore.getState();
  setTab("convert");
  const have = new Set(staged.map((f) => f.path.toLowerCase()));
  const fresh: Staged[] = files
    .filter((f) => !have.has(f.path.toLowerCase()) && have.add(f.path.toLowerCase()))
    .map((f) => ({ id: crypto.randomUUID(), path: f.path, name: basename(f.path), title: f.title, thumbnail: f.thumbnail }));
  stage(fresh);
  for (const f of fresh)
    probe(f.path).then(
      (p) => updateStaged(f.id, { probe: p }),
      (e) => updateStaged(f.id, { probeError: e instanceof Error ? e.message : String(e) }),
    );
}

export async function chooseFiles() {
  try {
    const files = await pickFiles();
    if (files.length) stageFiles(files.map((path) => ({ path })));
  } catch (e) {
    toast.error("Couldn't open the file picker", { description: String(e) });
  }
}

let watching = false;
function notifyWhenIdle() {
  if (watching) return;
  watching = true;
  void queue.onIdle().then(() => {
    watching = false;
    const done = useStore.getState().conversions.filter((j) => !j.archived && j.status === "done").length;
    if (done) void notify("Conversion finished", done === 1 ? "1 file converted" : `${done} files converted`);
  });
}

function run(job: Job) {
  const { updateJob } = useStore.getState();
  const ac = new AbortController();
  controllers.set(job.id, ac);
  updateJob(job.id, { status: "queued", percent: 0, speed: undefined, eta: undefined, error: undefined, file: undefined, outBytes: undefined });
  queue
    .add(
      async () => {
        updateJob(job.id, { status: "converting" });
        const { file, bytes } = await runConvert({
          source: job.source,
          opts: job.opts,
          signal: ac.signal,
          onEvent: (e) => updateJob(job.id, { status: "converting", percent: e.percent, speed: e.speed, eta: e.eta, outBytes: e.bytes }),
        });
        updateJob(job.id, { status: "done", percent: 100, file, outBytes: bytes, speed: undefined, eta: undefined, doneAt: Date.now() });
      },
      { signal: ac.signal },
    )
    .catch((err) =>
      updateJob(job.id, ac.signal.aborted
        ? { status: "canceled", speed: undefined, eta: undefined }
        : { status: "error", error: err instanceof Error ? err.message : String(err), speed: undefined, eta: undefined, doneAt: Date.now() }),
    )
    .finally(() => controllers.delete(job.id));
  notifyWhenIdle();
}

// Start the staged files with the current settings. Results from earlier batches move to "Earlier".
export function convertStaged() {
  const { staged, settings, addJobs, clearStaged, archiveFinished } = useStore.getState();
  const opts = optionsFrom(settings);
  archiveFinished();
  const now = Date.now();
  const jobs: Job[] = staged.map((f, i) => {
    const o = { ...opts, trim: trimOf(f) };
    const skip = skipReason(f, opts.target);
    return {
      id: crypto.randomUUID(),
      source: f.path,
      title: f.title ?? stem(f.path),
      thumbnail: f.thumbnail,
      opts: o,
      status: f.probeError ? "error" : skip ? "skipped" : "queued",
      error: f.probeError ?? skip,
      percent: 0,
      dur: f.probe ? plan(f.probe, o).dur : undefined,
      srcBytes: f.probe?.bytes,
      addedAt: now + i,
    };
  });
  addJobs(jobs);
  clearStaged();
  jobs.filter((j) => j.status === "queued").forEach(run);
}

export const retry = (job: Job) => run(job);

// A skipped or finished file, again in another format (same trim and save place).
export function convertAs(job: Job, target: Target) {
  const opts = { ...job.opts, target };
  useStore.getState().updateJob(job.id, { opts });
  run({ ...job, opts });
}

export const cancel = (id: string) => controllers.get(id)?.abort();
export const cancelAll = () => controllers.forEach((c) => c.abort());

// Take a job off the list (canceling it first when it is still waiting or running).
export function dismiss(id: string) {
  cancel(id);
  useStore.getState().removeJob(id);
}
