import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type DragEvent, type KeyboardEvent as ReactKey, type PointerEvent as ReactPointer } from "react";
import {
  AudioLinesIcon, CaptionsIcon, CaptionsOffIcon, ChevronDownIcon, ExternalLinkIcon, ListMusicIcon, ListVideoIcon, Maximize2Icon, MaximizeIcon, MinimizeIcon, PauseIcon, PlayIcon, Repeat1Icon,
  RepeatIcon, RotateCcwIcon, RotateCwIcon, ShuffleIcon, SkipBackIcon, SkipForwardIcon, Volume1Icon, Volume2Icon, VolumeXIcon, XIcon,
} from "lucide-react";
import { cn } from "cn";
import { Cover, openOutside } from "@/components/Library";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { coverUrl, fileSize, fileUrl, readCaptions } from "@/lib/engine";
import { formatDuration } from "@/lib/format";
import { useFullScreen } from "@/lib/fullscreen";
import { parseVtt } from "@/lib/library";
import { after, attach, close, current, cycleRepeat, ended, jump, move, next, previous, remember, removeAt, seek, setShuffle, skip, stopCountdown, toggle, usePlayer } from "@/lib/player";
import { plural } from "@/lib/rules";
import { useStore, type Track } from "@/lib/store";
import { pauseSites, siteTakesOver } from "@/lib/web";

const time = (sec: number) => formatDuration(sec) ?? "0:00";
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

// A round button on the picture or on the bar.
function Ctl({ label, keys, on, className, ...props }: ComponentProps<"button"> & { label: string; keys?: string; on?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={keys ? `${label} (${keys})` : label}
      aria-pressed={on}
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-current/12 focus-visible:ring-3 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-[18px]",
        on && "after:absolute after:bottom-0.5 after:size-1.5 after:rounded-full after:bg-primary",
        className,
      )}
      {...props}
    />
  );
}

function PlayButton({ className }: { className?: string }) {
  const playing = usePlayer((s) => s.playing);
  const over = usePlayer((s) => s.ended);
  const Icon = playing ? PauseIcon : over ? RotateCcwIcon : PlayIcon;
  const label = playing ? "Pause" : over ? "Play again" : "Play";
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (Space)`}
      onClick={toggle}
      className={cn("flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-outline bg-primary text-primary-foreground outline-none transition-transform hover:brightness-105 focus-visible:ring-3 focus-visible:ring-ring/60 active:scale-95 [&_svg]:size-5", className)}
    >
      <Icon className={cn(!over && "fill-current", !playing && !over && "translate-x-px")} />
    </button>
  );
}

function useEnds() {
  const index = usePlayer((s) => s.index);
  const length = usePlayer((s) => s.queue.length);
  const repeat = useStore((s) => s.settings.repeat);
  return { last: after(index, length, repeat === "off" ? "off" : "all") === undefined };
}

const Previous = () => <Ctl label="Previous" keys="P" onClick={previous}><SkipBackIcon className="fill-current" /></Ctl>;
function Next() {
  const { last } = useEnds();
  return <Ctl label="Next" keys="N" onClick={next} disabled={last}><SkipForwardIcon className="fill-current" /></Ctl>;
}
function Shuffle({ className }: { className?: string }) {
  const on = useStore((s) => s.settings.shuffle);
  return <Ctl label="Shuffle" on={on} onClick={() => setShuffle(!on)} className={className}><ShuffleIcon /></Ctl>;
}
function RepeatButton({ className }: { className?: string }) {
  const repeat = useStore((s) => s.settings.repeat);
  return (
    <Ctl label={{ off: "Repeat is off", all: "Repeats the queue", one: "Repeats this one" }[repeat]} keys="R" on={repeat !== "off"} onClick={cycleRepeat} className={className}>
      {repeat === "one" ? <Repeat1Icon /> : <RepeatIcon />}
    </Ctl>
  );
}

function Ten({ by }: { by: 10 | -10 }) {
  const Icon = by > 0 ? RotateCwIcon : RotateCcwIcon;
  return (
    <Ctl label={by > 0 ? "Forward 10 seconds" : "Back 10 seconds"} keys={by > 0 ? "L" : "J"} onClick={() => skip(by)} className="@max-[600px]:hidden">
      <Icon className="size-[23px]! stroke-[1.6]" />
      <span aria-hidden className="absolute text-[8px] font-extrabold tabular-nums">10</span>
    </Ctl>
  );
}

function Volume({ className }: { className?: string }) {
  const volume = useStore((s) => s.settings.volume);
  const muted = usePlayer((s) => s.muted);
  const level = muted ? 0 : volume;
  const Icon = !level ? VolumeXIcon : level < 0.5 ? Volume1Icon : Volume2Icon;
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Ctl label={muted ? "Turn the sound on" : "Mute"} keys="M" onClick={mute}><Icon /></Ctl>
      <input
        type="range"
        data-own-keys
        aria-label="Volume"
        min={0}
        max={1}
        step={0.05}
        value={level}
        onChange={(e) => setVolume(+e.target.value)}
        className="slider w-16"
        style={{ "--p": level } as React.CSSProperties}
      />
    </div>
  );
}
const mute = () => {
  const { muted } = usePlayer.getState();
  if (!muted || useStore.getState().settings.volume) usePlayer.setState({ muted: !muted });
  else setVolume(0.5); // muted at zero: back to something you can hear
};
const setVolume = (volume: number) => {
  usePlayer.setState({ muted: false });
  useStore.getState().setSettings({ volume: Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100 });
};

function Speed() {
  const rate = usePlayer((s) => s.rate);
  return (
    <select
      aria-label="Speed"
      title="Speed"
      value={rate}
      onChange={(e) => usePlayer.setState({ rate: +e.target.value })}
      className="h-9 shrink-0 cursor-pointer appearance-none rounded-full bg-transparent px-2.5 text-center text-[13px] font-bold tabular-nums outline-none hover:bg-current/12 focus-visible:ring-3 focus-visible:ring-ring/60 [&>option]:bg-popover [&>option]:text-popover-foreground"
    >
      {RATES.map((r) => <option key={r} value={r}>{r}×</option>)}
    </select>
  );
}

// The time bar, with a gap where each chapter starts and the time under the mouse.
function Seek({ track, className }: { track: Track; className?: string }) {
  const at = usePlayer((s) => s.time);
  const length = usePlayer((s) => s.length);
  const [hover, setHover] = useState<number>(); // 0 to 1
  const p = length ? Math.min(1, at / length) : 0;
  // The knob is 16 px wide and stays inside the bar, so the ends are 8 px in.
  const left = (x: number) => `calc(${x} * (100% - 16px) + 8px)`;
  const point = (e: ReactPointer<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(1, Math.max(0, (e.clientX - r.left - 8) / (r.width - 16))));
  };
  const chapter = hover === undefined ? undefined : track.chapters?.findLast((c) => c.at <= hover * length);
  return (
    <div className={cn("relative flex min-w-0 items-center", className)} onPointerMove={point} onPointerLeave={() => setHover(undefined)}>
      <input
        type="range"
        aria-label="Time"
        aria-valuetext={`${time(at)} of ${time(length)}`}
        min={0}
        max={length || 1}
        step="any"
        value={Math.min(at, length || 1)}
        disabled={!length}
        onChange={(e) => seek(+e.target.value)}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          skip(by);
        }}
        className="slider w-full"
        style={{ "--p": p } as React.CSSProperties}
      />
      {!!length && track.chapters?.map((c) => c.at > 0 && c.at < length && <span key={c.at} aria-hidden className="pointer-events-none absolute h-1.5 w-[3px] -translate-x-1/2 bg-black/70" style={{ left: left(c.at / length) }} />)}
      {hover !== undefined && !!length && (
        <span aria-hidden className="pointer-events-none absolute bottom-full z-10 mb-1 max-w-64 -translate-x-1/2 truncate rounded-lg bg-black/85 px-2 py-1 text-xs font-semibold text-white tabular-nums" style={{ left: `clamp(3rem, ${left(hover)}, 100% - 3rem)` }}>
          {chapter ? `${chapter.title} · ` : ""}{time(hover * length)}
        </span>
      )}
    </div>
  );
}

function Clock({ className, part }: { className?: string; part?: "now" | "end" }) {
  const at = usePlayer((s) => s.time);
  const length = usePlayer((s) => s.length);
  return <span className={cn("shrink-0 text-[13px] font-medium tabular-nums", className)}>{part === "now" ? time(at) : part === "end" ? time(length) : `${time(at)} / ${time(length)}`}</span>;
}

// The queue beside the player, in the order it plays. Drag a row, or press Alt with the up and down keys, to move it.
function Queue({ audio, className }: { audio: boolean; className?: string }) {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const autoNext = useStore((s) => s.settings.autoNext);
  const library = useStore((s) => s.library);
  const known = useMemo(() => new Map(library.map((t) => [t.id, t])), [library]);
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  const now = useRef<HTMLLIElement>(null);
  // Only the list scrolls to it: scrollIntoView would move the whole player in a narrow window.
  useEffect(() => {
    const row = now.current, list = row?.parentElement;
    if (row && list && (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = row.offsetTop - list.clientHeight / 3;
  }, [index]);
  const onKey = (e: ReactKey, i: number) => {
    const to = e.altKey ? { ArrowUp: i - 1, ArrowDown: i + 1 }[e.key] : undefined;
    if (to === undefined) return;
    e.preventDefault();
    move(i, to);
  };
  const over = (e: DragEvent, i: number) => {
    if (!drag) return;
    e.preventDefault();
    if (drag.to !== i) setDrag({ ...drag, to: i });
  };
  return (
    <aside aria-label="Up next" className={cn("flex min-h-0 flex-col overflow-hidden rounded-[22px] border-2 border-input bg-card/85", className)}>
      <div className="flex items-center gap-3 border-b-2 border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-heading text-lg leading-tight font-semibold">Up next</h3>
          <p className="text-[13px] text-muted-foreground tabular-nums">{index + 1} of {plural(queue.length, audio ? "song" : "video")}</p>
        </div>
        {!audio && (
          <label className="flex items-center gap-2 text-[13px] font-semibold" title="Start the next video by itself">
            Autoplay
            <Switch checked={autoNext} onCheckedChange={(on) => useStore.getState().setSettings({ autoNext: on })} />
          </label>
        )}
      </div>
      <ol className="relative min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
        {queue.map((q, i) => {
          const t = known.get(q.id) ?? q;
          const on = i === index;
          return (
            <li
              key={t.id}
              ref={on ? now : undefined}
              aria-current={on || undefined}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDrag({ from: i, to: i });
              }}
              onDragOver={(e) => over(e, i)}
              onDrop={() => drag && move(drag.from, drag.to)}
              onDragEnd={() => setDrag(undefined)}
              className={cn(
                "group/row relative flex items-center gap-1 rounded-xl hover:bg-muted",
                on && "bg-primary/20 hover:bg-primary/20",
                drag?.from === i && "opacity-40",
                drag && drag.to === i && drag.from !== i && (drag.to < drag.from ? "shadow-[0_-3px_0_var(--primary)]" : "shadow-[0_3px_0_var(--primary)]"),
              )}
            >
              <button
                type="button"
                onClick={() => (on ? toggle() : jump(i))}
                onKeyDown={(e) => onKey(e, i)}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                title={t.title}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                <span className={cn("relative shrink-0 overflow-hidden rounded-lg border border-input", t.audio ? "size-10" : "aspect-video w-20")}>
                  <Cover track={t} />
                  {on && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white">
                      <AudioLinesIcon className={cn("size-5", playing && "motion-safe:animate-pulse")} aria-label="Playing now" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("text-[13px] leading-snug font-semibold", t.audio ? "block truncate" : "line-clamp-2")}>{t.title}</span>
                  <span className="block truncate text-xs text-muted-foreground tabular-nums">{[t.artist, formatDuration(t.duration)].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
              <Ctl label={`Take ${t.title} out of the queue`} onClick={() => removeAt(i)} className="mr-1 size-7 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"><XIcon /></Ctl>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

const openView = () => usePlayer.setState({ open: true });
const toBar = () => usePlayer.setState({ open: false });

// Plays the library: a big view, or the bar at the bottom of every tab. There is one <video>, always at the same place
// in the page, so going from one to the other never interrupts it.
export function OfflinePlayer() {
  const id = usePlayer((s) => current(s)?.id);
  return id ? <Dock /> : null;
}

function Dock() {
  const queued = usePlayer((s) => current(s)!);
  const track = useStore((s) => s.library.find((t) => t.id === queued.id)) ?? queued; // with what was read from the file since
  const { audio, file } = track;
  const open = usePlayer((s) => s.open);
  const playing = usePlayer((s) => s.playing);
  const over = usePlayer((s) => s.ended);
  const rate = usePlayer((s) => s.rate);
  const muted = usePlayer((s) => s.muted);
  const captions = usePlayer((s) => s.captions);
  const countdown = usePlayer((s) => s.countdown);
  const following = usePlayer((s) => s.queue[after(s.index, s.queue.length, useStore.getState().settings.repeat) ?? -1]);
  const volume = useStore((s) => s.settings.volume);
  const { last } = useEnds();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string>();
  const [side, setSide] = useState(true); // the queue beside the picture
  const [full, setFull] = useFullScreen();
  const [awake, setAwake] = useState(true); // the controls over the picture show
  const [caption, setCaption] = useState("");

  useEffect(() => {
    attach(video.current);
    return () => attach(null);
  }, []);

  useEffect(() => {
    if (!video.current) return;
    video.current.volume = volume;
    video.current.muted = muted;
  }, [volume, muted]);
  useEffect(() => {
    if (video.current) video.current.playbackRate = video.current.defaultPlaybackRate = rate;
  }, [rate]);

  // Another track: its times show at once, before the file is open (and never after: hence before the page paints).
  useLayoutEffect(() => {
    usePlayer.setState({ time: 0, length: useStore.getState().library.find((t) => t.file === file)?.duration ?? 0 });
    setError(undefined);
  }, [file]);

  // Full screen is for a film in the big view.
  useEffect(() => {
    if (!open || audio) setFull(false);
  }, [open, audio]);

  // Captions are drawn here rather than by the browser, to sit above the controls.
  const cues = useRef<TextTrack>(null);
  useEffect(() => {
    setCaption("");
    if (!track.captions || !video.current) return;
    const list = (cues.current ??= video.current.addTextTrack("captions"));
    list.mode = "hidden"; // read, not drawn
    const show = () => setCaption([...(list.activeCues ?? [])].map((c) => (c as VTTCue).getCueAsHTML().textContent).join("\n"));
    list.addEventListener("cuechange", show);
    let stale = false;
    void readCaptions(file).then((vtt) => !stale && parseVtt(vtt).forEach((c) => list.addCue(new VTTCue(c.from, c.to, c.text))), () => {});
    return () => {
      stale = true;
      list.removeEventListener("cuechange", show);
      for (const c of [...(list.cues ?? [])]) list.removeCue(c);
    };
  }, [file, track.captions]);

  // One sound at a time: starting here stops the YouTube tabs, and playing something there pauses this.
  useEffect(() => {
    if (!playing) return;
    void pauseSites().catch(() => {});
    const t = setInterval(() => void siteTakesOver().then((yes) => yes && video.current?.pause(), () => {}), 1000);
    return () => clearInterval(t);
  }, [playing]);

  // The keyboard's media keys and the player in Windows' volume panel.
  useEffect(() => {
    const s = navigator.mediaSession;
    s.metadata = new MediaMetadata({ title: track.title, artist: track.artist ?? "", artwork: [track.cover ? coverUrl(track.id) : track.thumbnail].flatMap((src) => (src ? [{ src }] : [])) });
  }, [track.id, track.title, track.artist, track.cover, track.thumbnail]);
  useEffect(() => {
    const s = navigator.mediaSession;
    const on: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      previoustrack: previous,
      nexttrack: last ? undefined : next,
      seekto: (d) => seek(d.seekTime ?? 0),
      seekbackward: () => skip(-10),
      seekforward: () => skip(10),
      stop: close,
    };
    for (const [action, handler] of Object.entries(on)) s.setActionHandler(action as MediaSessionAction, handler ?? null);
    return () => {
      for (const action of Object.keys(on)) s.setActionHandler(action as MediaSessionAction, null);
    };
  }, [last]);
  useEffect(() => () => void (navigator.mediaSession.metadata = null), []);

  // Closing the app keeps the place in a video.
  useEffect(() => {
    window.addEventListener("pagehide", remember);
    return () => window.removeEventListener("pagehide", remember);
  }, []);

  useEffect(() => {
    if (!open) return;
    const louder = (by: number) => setVolume((usePlayer.getState().muted ? 0 : useStore.getState().settings.volume) + by);
    const keys: Record<string, () => void> = {
      " ": toggle, k: toggle, j: () => skip(-10), l: () => skip(10), arrowleft: () => skip(-5), arrowright: () => skip(5), arrowup: () => louder(0.05), arrowdown: () => louder(-0.05),
      home: () => seek(0), m: mute, n: next, p: previous, r: cycleRepeat, c: () => usePlayer.setState((s) => ({ captions: !s.captions })),
      f: () => !audio && setFull(!full),
      escape: () => (full ? setFull(false) : toBar()),
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as Element;
      if (e.ctrlKey || e.altKey || e.metaKey || el.closest?.("[data-own-keys], input:not([type=range]), textarea, select, [role=listbox], [role=menu]")) return;
      if (e.key === " " && el.closest?.("button, [role=switch]")) return; // presses that button
      const act = keys[e.key.toLowerCase()];
      if (!act) return;
      e.preventDefault();
      act();
      wake();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, audio, full]);

  // The controls leave the picture a moment after the mouse stops.
  const sleep = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = () => {
    setAwake(true);
    clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(false), 2500);
  };
  useEffect(() => () => clearTimeout(sleep.current), []);
  const controls = awake || !playing;

  const failed = async () => {
    usePlayer.setState({ playing: false });
    const there = await fileSize(file).catch(() => null);
    setError(there === null ? "This file isn't there anymore. It may have been moved, or its drive isn't connected." : "This file's format doesn't play here.");
  };
  const errorActions = (
    <>
      {!last && <Button size="sm" onClick={next}><SkipForwardIcon className="fill-current" /> Next</Button>}
      <Button size="sm" variant="outline" className="text-foreground" onClick={() => openOutside(file)}><ExternalLinkIcon /> Open in your own player</Button>
    </>
  );
  const picture = !audio && !error;
  const updateTime = (v: HTMLVideoElement, immediate = false) => {
    const before = usePlayer.getState().time;
    const now = v.currentTime;
    const crossedCheckpoint = Math.floor(before / 10) !== Math.floor(now / 10);
    if (immediate || crossedCheckpoint || Math.abs(now - before) >= 0.4) usePlayer.setState({ time: now });
    if (immediate || crossedCheckpoint) remember();
  };

  return (
    <section aria-label="Player" className={cn("relative flex", open ? "min-h-0 flex-1 overflow-hidden" : "z-10 h-[76px] shrink-0 border-t-2 border-outline bg-card")}>
      {open && audio && (
        // The song's own colours, softly behind everything.
        <div aria-hidden className="absolute inset-0 overflow-hidden">
          <Cover key={track.id} track={track} className="scale-125 opacity-45 blur-3xl saturate-150 dark:opacity-35" />
          <div className="absolute inset-0 bg-background/45" />
        </div>
      )}
      <div
        key="frame"
        className={cn(
          "relative min-w-0 flex-1",
          open
            ? cn("grid grid-rows-[auto_minmax(0,1fr)_auto] gap-x-5 gap-y-3 px-5 pt-2 pb-5", side ? "grid-cols-[minmax(0,1fr)_300px] max-[860px]:grid-cols-1 max-[860px]:grid-rows-[repeat(4,max-content)] max-[860px]:content-start max-[860px]:overflow-y-auto" : "grid-cols-1")
            : "flex items-center gap-3 px-3",
        )}
      >
        <div
          key="stage"
          onPointerMove={open ? wake : undefined}
          onPointerLeave={() => setAwake(false)}
          className={cn(
            "relative overflow-hidden",
            open
              ? cn(full ? "z-50" : "sticker-lg z-[1]", "col-start-1 row-start-2", audio ? cn("aspect-square h-full max-h-[400px] max-w-full self-end justify-self-center rounded-[28px] bg-muted", side && "max-[860px]:h-[42vh]") : cn("@container size-full rounded-[22px] bg-black", side && !full && "max-[860px]:aspect-video max-[860px]:h-auto"), full && "fixed inset-0 rounded-none", !controls && picture && "cursor-none")
              : cn("shrink-0 rounded-xl border-2 border-input bg-black", audio ? "size-14" : "aspect-video h-14"),
          )}
        >
          <video
            key="media"
            ref={video}
            src={fileUrl(file)}
            autoPlay
            playsInline
            className={cn("size-full object-contain", !picture && "hidden")}
            onClick={open ? toggle : undefined}
            onDoubleClick={open ? () => setFull(!full) : undefined}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              const at = useStore.getState().library.find((t) => t.id === track.id)?.at;
              if (!audio && at) v.currentTime = at;
              usePlayer.setState({ length: v.duration, time: v.currentTime });
            }}
            onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && usePlayer.setState({ length: e.currentTarget.duration })}
            onTimeUpdate={(e) => updateTime(e.currentTarget)}
            onSeeked={(e) => updateTime(e.currentTarget, true)}
            onPlay={() => [usePlayer.setState({ playing: true, ended: false }), wake()]}
            onPause={(e) => [usePlayer.setState({ playing: false }), updateTime(e.currentTarget, true)]}
            onEnded={ended}
            onError={() => void failed()}
          />
          {audio && <Cover key={track.id} track={track} className="absolute inset-0" />}

          {!open && (
            <button type="button" aria-label="Open the player" title="Open the player" onClick={openView} className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 outline-none hover:opacity-100 focus-visible:opacity-100">
              <Maximize2Icon className="size-5" />
            </button>
          )}

          {open && error && (
            <div className={cn("absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-white", audio ? "bg-black/75" : "bg-black")}>
              <p className="max-w-md text-sm">{error}</p>
              <div className="flex flex-wrap justify-center gap-2.5">{errorActions}</div>
            </div>
          )}

          {open && picture && (
            <>
              {captions && caption && (
                <p className={cn("pointer-events-none absolute inset-x-0 mx-auto w-fit max-w-[84%] rounded-lg bg-black/75 px-3 py-1 text-center font-medium whitespace-pre-line text-white transition-[bottom]", full ? "text-2xl" : "text-base", controls ? "bottom-24" : "bottom-5")}>
                  {caption}
                </p>
              )}
              {countdown !== undefined && following ? (
                <div className="absolute inset-0 flex items-center justify-center bg-black/75 p-4 text-white">
                  <div className="flex w-full max-w-sm flex-col items-center gap-3 text-center">
                    <p className="text-sm font-semibold" aria-live="polite">Up next in <span className="tabular-nums">{countdown}</span></p>
                    <div className="aspect-video w-52 overflow-hidden rounded-xl border-2 border-white/80"><Cover key={following.id} track={following} /></div>
                    <p className="line-clamp-2 font-heading text-lg leading-snug font-semibold">{following.title}</p>
                    <div className="flex gap-2.5">
                      <Button variant="outline" className="text-foreground" onClick={stopCountdown}>Cancel</Button>
                      <Button onClick={next}><PlayIcon className="fill-current" /> Play now</Button>
                    </div>
                  </div>
                </div>
              ) : (
                !playing && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                    <span className="pointer-events-auto"><PlayButton className="size-16 [&_svg]:size-7" /></span>
                  </span>
                )
              )}
              {countdown === undefined && (
                <div
                  className={cn(
                    "absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/50 to-transparent px-3.5 pt-14 pb-2 text-white transition-opacity focus-within:opacity-100",
                    !controls && "opacity-0",
                  )}
                >
                  <Seek track={track} />
                  <div className="flex items-center gap-0.5">
                    <Ctl label={playing ? "Pause" : over ? "Play again" : "Play"} keys="Space" onClick={toggle}>
                      {playing ? <PauseIcon className="fill-current" /> : over ? <RotateCcwIcon /> : <PlayIcon className="fill-current" />}
                    </Ctl>
                    <Previous />
                    <Next />
                    <Ten by={-10} />
                    <Ten by={10} />
                    <Volume className="@max-[520px]:[&_input]:hidden" />
                    <Clock className="ml-2" />
                    <span className="flex-1" />
                    {track.captions && (
                      <Ctl label={captions ? "Hide captions" : "Show captions"} keys="C" on={captions} onClick={() => usePlayer.setState({ captions: !captions })}>
                        {captions ? <CaptionsIcon /> : <CaptionsOffIcon />}
                      </Ctl>
                    )}
                    <Speed />
                    <Shuffle className="@max-[560px]:hidden" />
                    <RepeatButton />
                    <Ctl label={full ? "Leave full screen" : "Full screen"} keys="F" onClick={() => setFull(!full)}>{full ? <MinimizeIcon /> : <MaximizeIcon />}</Ctl>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {open ? (
          <>
            <div className="relative col-span-full row-start-1 flex items-center gap-1">
              <Ctl label="Keep playing at the bottom" keys="Esc" onClick={toBar}><ChevronDownIcon className="size-6!" /></Ctl>
              <h2 className="ml-1 flex-1 font-heading text-lg font-semibold">Now playing</h2>
              <Ctl label={side ? "Hide up next" : "Show up next"} on={side} onClick={() => setSide(!side)}>{audio ? <ListMusicIcon /> : <ListVideoIcon />}</Ctl>
              <Ctl label="Open in your own player" onClick={() => [video.current?.pause(), openOutside(file)]}><ExternalLinkIcon /></Ctl>
              <Ctl label="Stop and close" onClick={close}><XIcon /></Ctl>
            </div>
            {audio ? (
              <div className="relative col-start-1 row-start-3 mx-auto flex w-full max-w-xl flex-col items-center gap-1 pt-3">
                <p className="line-clamp-2 text-center font-heading text-[26px] leading-tight font-semibold select-text" title={track.title}>{track.title}</p>
                <p className="max-w-full truncate text-[15px] text-muted-foreground select-text">{track.artist ?? "Unknown artist"}</p>
                <div className="mt-3 flex w-full items-center gap-2">
                  <Clock part="now" className="w-12 text-right" />
                  <Seek track={track} className="flex-1" />
                  <Clock part="end" className="w-12" />
                </div>
                <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
                  <Volume className="max-[520px]:[&_input]:hidden" />
                  <div className="flex items-center gap-1.5">
                    <Shuffle />
                    <Previous />
                    <PlayButton className="sticker mx-1 size-14 [&_svg]:size-6" />
                    <Next />
                    <RepeatButton />
                  </div>
                  <div className="flex justify-end"><Speed /></div>
                </div>
              </div>
            ) : (
              <div className="col-start-1 row-start-3 min-w-0">
                <p className="line-clamp-2 font-heading text-xl leading-snug font-semibold select-text" title={track.title}>{track.title}</p>
                <p className="truncate text-sm text-muted-foreground select-text">{[track.artist, track.chapters && <Chapter key="chapter" track={track} />].filter(Boolean).flatMap((x, i) => (i ? [" · ", x] : [x]))}</p>
              </div>
            )}
            {side && <Queue audio={audio} className="relative col-start-2 row-span-2 row-start-2 max-[860px]:col-start-1 max-[860px]:row-span-1 max-[860px]:row-start-4" />}
          </>
        ) : (
          <>
            <button type="button" onClick={openView} title={track.title} className="min-w-0 flex-1 basis-0 rounded-lg px-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
              <span className="block truncate text-sm font-semibold">{track.title}</span>
              <span className={cn("block truncate text-[13px]", error ? "text-destructive" : "text-muted-foreground")}>{error ?? (countdown === undefined ? (track.artist ?? (audio ? "Unknown artist" : "Video")) : `Next one in ${countdown}…`)}</span>
            </button>
            <div className="flex w-[44%] max-w-xl flex-col items-center max-[760px]:w-auto">
              <div className="flex items-center gap-1">
                <Shuffle className="max-[760px]:hidden" />
                <Previous />
                <PlayButton className="size-9 [&_svg]:size-4" />
                <Next />
                <RepeatButton className="max-[760px]:hidden" />
              </div>
              <div className="flex w-full items-center gap-2 max-[760px]:absolute max-[760px]:inset-x-0 max-[760px]:-top-[11px]">
                <Clock part="now" className="w-10 text-right text-xs text-muted-foreground max-[760px]:hidden" />
                <Seek track={track} className="flex-1" />
                <Clock part="end" className="w-10 text-xs text-muted-foreground max-[760px]:hidden" />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 basis-0 items-center justify-end gap-0.5 max-[760px]:flex-none">
              {countdown !== undefined && <Button variant="outline" size="sm" onClick={stopCountdown}>Cancel</Button>}
              <Volume className="max-[860px]:hidden" />
              <Ctl label="Open the player and up next" onClick={openView}>{audio ? <ListMusicIcon /> : <ListVideoIcon />}</Ctl>
              <Ctl label="Stop and close" onClick={close}><XIcon /></Ctl>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Chapter({ track }: { track: Track }) {
  const name = usePlayer((s) => track.chapters?.findLast((c) => c.at <= s.time)?.title);
  return <>{name}</>;
}
