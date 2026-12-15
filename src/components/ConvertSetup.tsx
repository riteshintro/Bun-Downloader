import type { ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertCircleIcon, ArrowRightIcon, ArrowRightLeftIcon, FolderIcon, PlusIcon, ScissorsIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { FileThumb } from "@/components/ConvertJobs";
import { IconButton } from "@/components/IconButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { chooseFiles, convertStaged, NO_CUT, optionsFrom, parseTime, skipReason, trimOf } from "@/lib/converter";
import { plan, TARGETS, type Probe, type Quality, type Res, type SizeMode, type Target } from "@/lib/ffmpeg";
import { formatBytes, formatDuration } from "@/lib/format";
import { useStore, type Settings, type Staged } from "@/lib/store";

const CODECS: Record<string, string> = {
  h264: "H.264", hevc: "HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8", mpeg4: "MPEG-4", mpeg2video: "MPEG-2", prores: "ProRes", wmv3: "WMV",
  aac: "AAC", mp3: "MP3", opus: "Opus", vorbis: "Vorbis", flac: "FLAC", alac: "ALAC", pcm_s16le: "PCM", pcm_s24le: "PCM", wmav2: "WMA", ac3: "AC-3",
};
const codec = (c?: string) => c && (CODECS[c] ?? c.toUpperCase());

function meta(f: Staged, p: Probe) {
  const ext = f.name.includes(".") ? f.name.split(".").pop()!.toUpperCase() : undefined;
  return [
    ext,
    codec(p.video?.codec ?? p.audio[0]?.codec),
    p.video && `${p.video.width}×${p.video.height}`,
    p.audio.length > 1 && `${p.audio.length} audio tracks`,
    p.subs.length > 0 && "subtitles",
    formatDuration(p.duration),
    formatBytes(p.bytes),
  ]
    .filter(Boolean)
    .join(" · ");
}

const approx = (mb: number) => `≈ ${formatBytes(mb * 1_000_000) ?? "0 B"}`;

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <ToggleGroup aria-label={label} variant="outline" size="sm" value={[value]} onValueChange={(v) => v[0] && onChange(v[0] as T)} className="flex-wrap">
      {options.map(([id, text]) => (
        <ToggleGroupItem key={id} value={id}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-medium">{label}</span>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

function TrimEditor({ f, copy }: { f: Staged; copy?: boolean }) {
  const update = useStore((s) => s.updateStaged);
  const d = f.probe?.duration ?? 0;
  const trim = trimOf(f);
  const start = trim?.start ?? 0;
  const end = trim?.end ?? d;
  const bad = (t: string | undefined, fallback: string) => parseTime(t ?? fallback) === null;
  return (
    <div className="ml-27 flex flex-col gap-2.5 rounded-lg border bg-background/60 p-3">
      <div aria-hidden className="relative h-7 overflow-hidden rounded-md bg-muted">
        <span
          className="absolute inset-y-0 border-x-[3px] border-primary bg-primary/15"
          style={{ left: `${(start / d) * 100}%`, width: `${Math.max(1, ((end - start) / d) * 100)}%` }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Start
          <Input
            value={f.trimStart ?? "0:00"}
            onChange={(e) => update(f.id, { trimStart: e.target.value })}
            aria-invalid={bad(f.trimStart, "0")}
            className="h-7 w-20 tabular-nums"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          End
          <Input
            value={f.trimEnd ?? formatDuration(d) ?? ""}
            onChange={(e) => update(f.id, { trimEnd: e.target.value })}
            aria-invalid={bad(f.trimEnd, formatDuration(d) ?? "0")}
            className="h-7 w-20 tabular-nums"
          />
        </label>
        <span className="text-xs text-muted-foreground">
          Keeps {formatDuration(end - start) ?? "0:00"} of {formatDuration(d)}
        </span>
        {copy && (
          <span className="basis-full text-xs text-muted-foreground">
            The video is kept as it is, so the cut starts at the nearest keyframe before Start, up to a few seconds early.
          </span>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto text-muted-foreground"
          onClick={() => update(f.id, { trimStart: undefined, trimEnd: undefined })}
        >
          Use whole file
        </Button>
      </div>
    </div>
  );
}

function StagedRow({ f, target, estimate, copy }: { f: Staged; target: Target; estimate?: number; copy?: boolean }) {
  const { updateStaged, unstage } = useStore.getState();
  const skip = skipReason(f, target);
  const trim = trimOf(f);
  const canCut = !!f.probe?.duration && (!skip || skip === NO_CUT);
  // "Same format" only cuts, so there each file's Start and End boxes are open from the start.
  const open = canCut && (f.trimOpen ?? !!TARGETS[target].copy);
  return (
    <li className="flex flex-col gap-2.5 py-3 pr-3 pl-4">
      <div className="flex items-center gap-3">
        <FileThumb src={f.thumbnail} audio={!!f.probe && !f.probe.video} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="truncate text-sm font-medium" title={f.path}>{f.name}</p>
          <p className={cn("truncate text-xs", f.probeError ? "text-destructive" : "text-muted-foreground")}>
            {f.probeError ?? (f.probe ? meta(f, f.probe) : "Reading file…")}
          </p>
          {trim && (
            <p className="flex items-center gap-1 text-xs text-primary">
              <ScissorsIcon className="size-3" aria-hidden /> Cut to {formatDuration(trim.start) ?? "0:00"} – {formatDuration(trim.end)}
            </p>
          )}
        </div>
        {!f.probeError && (
          <div className="flex min-w-23 shrink-0 flex-col items-end gap-0.5 text-xs">
            {skip ? (
              <span className="text-muted-foreground">Skipped</span>
            ) : (
              <>
                <span className="flex items-center gap-1 font-semibold">
                  <ArrowRightIcon className="size-3 text-muted-foreground" aria-hidden /> {TARGETS[target].short}
                </span>
                <span className="text-muted-foreground">{estimate === undefined ? "…" : approx(estimate)}</span>
              </>
            )}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {canCut && (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={open}
              onClick={() => updateStaged(f.id, { trimOpen: !open })}
              className={cn(open && "border-primary/40 bg-primary/10 text-primary")}
            >
              <ScissorsIcon /> {open ? "Done" : "Cut"}
            </Button>
          )}
          <IconButton label="Remove from list" onClick={() => unstage(f.id)}>
            <XIcon />
          </IconButton>
        </div>
      </div>
      {skip && (
        <p className="ml-27 flex items-start gap-2 rounded-lg bg-amber-500/15 px-2.5 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-300">
          <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {skip} It will be skipped{target === "to-mp4" && "; pick an audio format to include it"}.
        </p>
      )}
      {open && <TrimEditor f={f} copy={copy} />}
    </li>
  );
}

const SIZE_HINT: Record<SizeMode, string> = {
  best: "Closest to the original, with bigger files. Videos that are already H.264 are kept exactly as they are.",
  balanced: "Good quality at a sensible size. Videos that are already H.264 are kept exactly as they are.",
  small: "Noticeably smaller files, a little softer picture.",
  fit: "For chats and email: quality drops as far as it must to fit.",
};
const QUALITY_HINT: Record<"to-mp3" | "to-m4a", Record<Quality, string>> = {
  "to-mp3": { high: "About 245 kbps, the best MP3 can do.", standard: "192 kbps. Hard to tell apart from High.", small: "128 kbps. Fine for talk and podcasts." },
  "to-m4a": { high: "256 kbps, or the original when it's already AAC.", standard: "192 kbps. Hard to tell apart from High.", small: "128 kbps. Fine for talk and podcasts." },
};

function Options({ settings, total, pending, skipped, count }: { settings: Settings; total: number; pending: boolean; skipped: number; count: number }) {
  const set = useStore((s) => s.setSettings);
  const t = TARGETS[settings.target];
  const lossy = settings.target === "to-mp3" || settings.target === "to-m4a";
  const video = !t.audio && !t.copy; // MP4: picture settings
  const fitBad = video && settings.size === "fit" && !(settings.fitMB >= 1);
  const chooseFolder = async () => {
    const dir = await open({ directory: true, title: "Choose where to save converted files", defaultPath: settings.saveDir || undefined }).catch(() => null);
    if (typeof dir === "string") set({ saveTo: "folder", saveDir: dir });
  };
  return (
    <aside aria-label="Output settings" className="sticker-lg flex flex-[1_1_300px] flex-col gap-4.5 self-start rounded-[22px] bg-card p-5">
      <div className="flex flex-col gap-2.5">
        <h3 className="font-heading text-xl font-semibold">Turn them into</h3>
        <div className="flex flex-wrap gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Video</span>
            <Choice label="Video format" value={settings.target} options={[["to-mp4", "MP4"]]} onChange={(v) => set({ target: v })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Audio</span>
            <Choice
              label="Audio format"
              value={settings.target}
              options={[["to-mp3", "MP3"], ["to-m4a", "M4A"], ["to-wav", "WAV"], ["to-flac", "FLAC"]]}
              onChange={(v) => set({ target: v })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Just cut</span>
            <Choice label="Keep the format" value={settings.target} options={[["keep", "Same format"]]} onChange={(v) => set({ target: v })} />
          </div>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{t.help}</p>
      </div>

      {video && (
        <div className="flex flex-col gap-4.5 border-t pt-4.5">
          <Field label="Resolution" hint={settings.res === "orig" ? "Each video keeps its own resolution." : `Videos bigger than ${settings.res}p are scaled down. Smaller ones stay as they are.`}>
            <Choice<Res> label="Resolution" value={settings.res} options={[["orig", "Original"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"]]} onChange={(v) => set({ res: v })} />
          </Field>
          <Field label="File size" hint={SIZE_HINT[settings.size]}>
            <Choice<SizeMode> label="File size" value={settings.size} options={[["best", "Best"], ["balanced", "Balanced"], ["small", "Small"], ["fit", "Fit under…"]]} onChange={(v) => set({ size: v })} />
            {settings.size === "fit" && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Each video at most
                <Input
                  inputMode="numeric"
                  value={settings.fitMB ? String(settings.fitMB) : ""}
                  onChange={(e) => set({ fitMB: Math.min(100_000, Number(e.target.value.replace(/\D/g, "")) || 0) })}
                  aria-invalid={fitBad}
                  className="h-7 w-16 tabular-nums"
                />
                MB
              </label>
            )}
          </Field>
        </div>
      )}

      {lossy && (
        <div className="flex flex-col gap-4.5 border-t pt-4.5">
          <Field label="Quality" hint={QUALITY_HINT[settings.target as "to-mp3" | "to-m4a"][settings.quality]}>
            <Choice<Quality> label="Quality" value={settings.quality} options={[["high", "High"], ["standard", "Standard"], ["small", "Small"]]} onChange={(v) => set({ quality: v })} />
          </Field>
          <Field label="Even out loudness" hint="Makes quiet and loud files play at about the same volume.">
            <Choice label="Even out loudness" value={settings.loud ? "on" : "off"} options={[["off", "Off"], ["on", "On"]]} onChange={(v) => set({ loud: v === "on" })} />
          </Field>
        </div>
      )}

      {t.lossless && (
        <p className="rounded-lg bg-muted px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Lossless keeps the sound exactly as it is, so there's no quality to choose.
        </p>
      )}

      <div className="border-t pt-4.5">
        <Field
          label="Save to"
          hint={settings.saveTo === "folder" ? "All new files go here. Nothing gets overwritten." : "Each new file lands beside its original. Nothing gets overwritten."}
        >
          <Choice
            label="Save to"
            value={settings.saveTo === "folder" && settings.saveDir ? "folder" : "next"}
            options={[["next", "Next to originals"], ["folder", "One folder"]]}
            onChange={(v) => (v === "next" ? set({ saveTo: "next" }) : settings.saveDir ? set({ saveTo: "folder" }) : void chooseFolder())}
          />
          {settings.saveTo === "folder" && settings.saveDir && (
            <div className="flex items-center gap-2 rounded-lg border py-1 pr-1 pl-2.5">
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-xs" title={settings.saveDir}>{settings.saveDir}</span>
              <Button variant="outline" size="xs" onClick={() => void chooseFolder()}>Change</Button>
            </div>
          )}
        </Field>
      </div>

      <div className="flex flex-col gap-2.5 border-t pt-4.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] text-muted-foreground">Estimated total</span>
          <span className="text-[15px] font-semibold tabular-nums">{count ? (pending ? "…" : approx(total)) : "–"}</span>
        </div>
        {skipped > 0 && (
          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">{skipped === 1 ? "1 file will be skipped." : `${skipped} files will be skipped.`}</span>
        )}
        <Button variant="convert" size="lg" className="h-13 w-full rounded-2xl text-base" disabled={!count || fitBad} onClick={convertStaged}>
          {t.copy ? <ScissorsIcon /> : <ArrowRightLeftIcon />}
          {count ? `${t.copy ? "Cut" : "Convert"} ${count} ${count === 1 ? "file" : "files"}` : t.copy ? "Nothing to cut" : "Nothing to convert"}
        </Button>
      </div>
    </aside>
  );
}

export function ConvertSetup({ converting, onShowJobs }: { converting: number; onShowJobs: () => void }) {
  const staged = useStore((s) => s.staged);
  const settings = useStore((s) => s.settings);
  const opts = optionsFrom(settings);
  const rows = staged.map((f) => {
    const pl = f.probe && plan(f.probe, { ...opts, trim: trimOf(f) });
    return { f, skip: skipReason(f, opts.target), estimate: pl?.mb, copy: pl?.copyVideo };
  });
  const ready = rows.filter((r) => !r.skip && !r.f.probeError);
  const totalDur = staged.reduce((n, f) => n + (f.probe?.duration ?? 0), 0);
  return (
    <div className="flex flex-col gap-4">
      {converting > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-dashed border-border px-4 py-2.5 text-sm">
          <span className="flex-1">{converting === 1 ? "1 file is still converting." : `${converting} files are still converting.`}</span>
          <Button variant="secondary" size="sm" onClick={onShowJobs}>View progress</Button>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <section aria-label="Files to convert" className="min-w-0 flex-[999_1_520px] overflow-hidden rounded-[20px] border-2 border-input bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b-2 border-border py-3 pr-3 pl-4">
            <h3 className="font-heading text-lg font-semibold">Files</h3>
            <span className="text-xs text-muted-foreground">
              {[`${staged.length} ${staged.length === 1 ? "file" : "files"}`, formatDuration(totalDur)].filter(Boolean).join(" · ")}
            </span>
            <span className="flex-1" />
            <Button variant="outline" size="sm" onClick={() => void chooseFiles()}>
              <PlusIcon /> Add files
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => useStore.getState().clearStaged()}>
              Clear all
            </Button>
          </div>
          <ul className="divide-y-2 divide-border">
            {rows.map((r) => (
              <StagedRow key={r.f.id} f={r.f} target={opts.target} estimate={r.estimate} copy={r.copy} />
            ))}
          </ul>
        </section>
        <Options
          settings={settings}
          total={ready.reduce((n, r) => n + (r.estimate ?? 0), 0)}
          pending={ready.some((r) => r.estimate === undefined)}
          skipped={rows.filter((r) => r.skip).length}
          count={ready.length}
        />
      </div>
    </div>
  );
}
