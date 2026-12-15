import { useEffect, useState, type ComponentType } from "react";
import { AudioWaveformIcon, FilePlusIcon, FilmIcon, Minimize2Icon, MonitorIcon, MusicIcon, PlusIcon, ScissorsIcon, UploadIcon } from "lucide-react";
import { ConvertJobs, History } from "@/components/ConvertJobs";
import { ConvertSetup } from "@/components/ConvertSetup";
import { Button, buttonVariants } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cancelAll, chooseFiles, stageFiles } from "@/lib/converter";
import { isAudioPreset } from "@/lib/ytdlp";
import { isJobActive, useStore, type Settings } from "@/lib/store";

const GOALS: { title: string; text: string; icon: ComponentType<{ className?: string }>; settings: Partial<Settings> }[] = [
  { title: "Video for any device", text: "MP4 with H.264. Plays on phones, TVs and in video editors.", icon: MonitorIcon, settings: { target: "to-mp4", size: "balanced" } },
  { title: "Just the audio", text: "MP3 from a video, or from another audio file.", icon: MusicIcon, settings: { target: "to-mp3" } },
  { title: "Lossless audio", text: "FLAC keeps every detail, for editing and archiving.", icon: AudioWaveformIcon, settings: { target: "to-flac" } },
  { title: "Small enough to share", text: "Fit a video under 25 MB for chats and email.", icon: Minimize2Icon, settings: { target: "to-mp4", size: "fit", fitMB: 25 } },
  { title: "Cut a clip", text: "Keep just the part you want, in the same format and quality. Takes seconds.", icon: ScissorsIcon, settings: { target: "keep" } },
];

function ConvertStart() {
  const items = useStore((s) => s.items);
  const recent = items.filter((i) => i.status === "done" && i.file && (!i.kind || i.kind === "video")).slice(0, 3); // newest first
  const goal = (settings: Partial<Settings>) => {
    useStore.getState().setSettings(settings);
    void chooseFiles();
  };
  return (
    <div className="flex flex-col gap-7">
      <button
        type="button"
        onClick={() => void chooseFiles()}
        className="flex flex-col items-center gap-3 rounded-[22px] border-[2.5px] border-dashed border-input bg-card/60 px-6 py-11 text-center outline-none transition-colors hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="sticker flex size-16 items-center justify-center rounded-2xl bg-convert text-convert-foreground">
          <UploadIcon className="size-6.5" aria-hidden />
        </span>
        <span className="mt-1 font-heading text-2xl font-semibold">Choose video or audio files</span>
        <span className="max-w-md text-sm leading-relaxed text-muted-foreground">
          MP4, MKV, WebM, MOV, AVI, MP3, M4A, WAV, FLAC and more. Pick one file or many. Convert them, or just cut a part out.
        </span>
        <span className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <span className={buttonVariants({ variant: "convert", size: "lg", className: "rounded-2xl px-5" })}>
            <FilePlusIcon /> Choose files
          </span>
          <span className="text-xs text-muted-foreground">
            or press <Kbd>Ctrl</Kbd> <Kbd>O</Kbd>
          </span>
        </span>
      </button>

      {recent.length > 0 && (
        <section aria-labelledby="recent-title" className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="recent-title" className="font-heading text-lg font-semibold">Convert a recent download</h3>
            <span className="text-xs text-muted-foreground">Finished on the Download tab</span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2">
            {recent.map((i) => {
              const Icon = i.preset && isAudioPreset(i.preset) ? MusicIcon : FilmIcon;
              return (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => stageFiles([{ path: i.file!, title: i.title, thumbnail: i.thumbnail }])}
                  className="flex items-center gap-2.5 rounded-2xl border-2 border-border bg-card py-2 pr-3 pl-2 text-left outline-none transition-colors hover:border-input focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="relative aspect-video w-16 shrink-0 overflow-hidden rounded-lg border-2 border-input bg-muted">
                    {i.thumbnail ? (
                      <img src={i.thumbnail} alt="" className="size-full object-cover" loading="lazy" />
                    ) : (
                      <Icon className="absolute inset-0 m-auto size-4 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-medium">{i.title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[i.file!.split(".").pop()?.toUpperCase(), i.size].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <PlusIcon className="size-3.5" aria-hidden /> Add
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section aria-labelledby="goals-title" className="flex flex-col gap-2.5">
        <h3 id="goals-title" className="font-heading text-lg font-semibold">What do you want to make?</h3>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2">
          {GOALS.map(({ title, text, icon: Icon, settings }) => (
            <button
              key={title}
              type="button"
              onClick={() => goal(settings)}
              className="flex flex-col gap-2.5 rounded-2xl border-2 border-border bg-card p-4 text-left outline-none transition-all hover:border-input hover:shadow-[3px_3px_0_var(--outline)] focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex size-10 items-center justify-center rounded-xl border-2 border-input bg-convert/45 text-foreground">
                <Icon className="size-4.5" aria-hidden />
              </span>
              <span className="text-[15px] font-bold">{title}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{text}</span>
            </button>
          ))}
        </div>
      </section>

      <History />
    </div>
  );
}

const SUBTITLE = {
  start: "Turn video and audio files on this PC into the format you need. Everything happens on your computer.",
  setup: "Pick a format on the right. Each file shows what it will become.",
  busy: "Switch to the Download tab whenever you like. Converting keeps going.",
};

export function ConvertTab() {
  const staged = useStore((s) => s.staged.length);
  const hasJobs = useStore((s) => s.conversions.some((j) => !j.archived));
  const converting = useStore((s) => s.conversions.reduce((n, j) => n + (isJobActive(j.status) ? 1 : 0), 0));
  const [showJobs, setShowJobs] = useState(false);
  useEffect(() => setShowJobs(false), [staged]); // newly added files come first

  const view = staged > 0 && !showJobs ? "setup" : hasJobs ? "jobs" : "start";
  const subtitle = view === "jobs" ? (converting ? SUBTITLE.busy : undefined) : SUBTITLE[view];
  return (
    <section aria-labelledby="convert-title" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-60 flex-1 space-y-1">
          <h2 id="convert-title" className="font-heading text-3xl font-semibold">Convert</h2>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {view === "jobs" && converting > 0 && (
          <Button variant="outline" onClick={cancelAll}>Cancel all</Button>
        )}
      </div>
      {view === "start" && <ConvertStart />}
      {view === "setup" && <ConvertSetup converting={converting} onShowJobs={() => setShowJobs(true)} />}
      {view === "jobs" && <ConvertJobs staged={staged} onBackToStaged={() => setShowJobs(false)} />}
    </section>
  );
}
