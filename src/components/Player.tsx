import { useEffect, useRef, useState } from "react";
import { Loader2Icon, MaximizeIcon, MonitorPlayIcon, RotateCwIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Button } from "@/components/ui/button";
import { useFullScreen } from "@/lib/fullscreen";
import { pause } from "@/lib/player";
import { pauseSites } from "@/lib/web";

// Watch a file of a torrent while it downloads: the player asks for the part it plays, which peers then send first.
export function Player({ title, src, onClose }: { title: string; src: string; onClose: () => void }) {
  // "format": the file arrives but can't play here; any other text: why the file didn't arrive (yet).
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  const started = useRef(0);
  const at = useRef(0); // where a new try goes on
  useEffect(() => void (started.current = Date.now()), [tries]);
  const [full, setFull] = useFullScreen();
  // Chromium reports both the same way, so ask the stream itself for the file's first bytes.
  const why = async () => {
    setError("checking");
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 8000);
    try {
      const r = await fetch(src, { headers: { Range: "bytes=0-1" }, signal: ac.signal });
      if (r.status !== 206) return setError((await r.text()) || "It isn't available");
      // It comes: the first try may have been too early for it, so only a second one blames the format. Not one that
      // took a minute, though: a slow part ran into the stream's own limit (torrent.rs, `serve`).
      if (tries && Date.now() - started.current < 55_000) return setError("format");
      setTries(tries + 1);
      setError(undefined);
    } catch {
      setError("Peers haven't sent this part yet");
    } finally {
      clearTimeout(t);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && (full ? setFull(false) : onClose());
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, full]);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Watching ${title}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="sticker-lg flex w-full max-w-4xl flex-col gap-3 rounded-[22px] bg-card p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3">
          <MonitorPlayIcon className="size-5 shrink-0 text-success" aria-hidden />
          <p className="min-w-0 flex-1 truncate font-heading text-lg font-semibold" title={title}>{title}</p>
          <IconButton label="Full screen" onClick={() => setFull(true)}>
            <MaximizeIcon />
          </IconButton>
          <IconButton label="Close" shortcut="Esc" onClick={onClose}>
            <XIcon />
          </IconButton>
        </div>
        {error === undefined ? (
          <video key={tries} src={src} controls controlsList="nofullscreen" autoPlay onDoubleClick={() => setFull(!full)} className={cn("bg-black", full ? "fixed inset-0 size-full" : "aspect-video w-full rounded-2xl")} onPlay={() => [pause(), void pauseSites().catch(() => {})]} onLoadedMetadata={(e) => void (at.current && (e.currentTarget.currentTime = at.current))} onTimeUpdate={(e) => void (at.current = e.currentTarget.currentTime)} onError={() => void why()} />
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
