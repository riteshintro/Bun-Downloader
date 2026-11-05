import { ArrowRightLeftIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/IconButton";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TARGETS, type Target } from "@/lib/ffmpeg";
import { basename } from "@/lib/format";
import { enqueue } from "@/lib/queue";
import { useStore, type Item } from "@/lib/store";

const VIDEO: Target[] = ["to-mp4"];
const AUDIO: Target[] = ["to-mp3", "to-m4a", "to-wav", "to-flac"];
const stem = (f: string) => basename(f).replace(/\.[^.]*$/, "");

function names(files: string[]) {
  const shown = files.slice(0, 3).map(basename).join(", ");
  return files.length > 3 ? `${shown} and ${files.length - 3} more` : shown;
}

export function ConvertFiles({ files, onClose }: { files: string[]; onClose: () => void }) {
  const target = useStore((s) => s.settings.target);
  const setSettings = useStore((s) => s.setSettings);

  const start = () => {
    const items: Item[] = files.map((f) => ({
      id: crypto.randomUUID(),
      url: f,
      title: stem(f),
      preset: target,
      status: "queued",
      percent: 0,
      addedAt: Date.now(),
    }));
    useStore.getState().add(items);
    items.forEach(enqueue);
    toast.success(items.length > 1 ? `Converting ${items.length} files to ${TARGETS[target].short}` : `Converting to ${TARGETS[target].short}`, {
      description: items.length > 1 ? undefined : items[0].title,
    });
    onClose();
  };

  // Same look as the download format picker.
  const group = (label: string, items: Target[], hint: string) => (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <ToggleGroup aria-label={label} variant="outline" size="sm" value={[target]} onValueChange={(v) => v[0] && setSettings({ target: v[0] as Target })}>
        {items.map((t) => (
          <ToggleGroupItem
            key={t}
            value={t}
            aria-label={TARGETS[t].label}
            className="px-3 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
          >
            {TARGETS[t].short}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <section className="rounded-xl border bg-card p-4 shadow-xs" aria-label="Convert files">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{files.length > 1 ? `Convert ${files.length} files` : "Convert a file"}</p>
          <p className="mt-1 truncate text-sm text-muted-foreground" title={files.join("\n")}>{names(files)}</p>
        </div>
        <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-1">
          <XIcon />
        </IconButton>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
        {group("Video", VIDEO, "H.264 plays on any device and in any editor.")}
        {group("Audio only", AUDIO, "MP3 and M4A are small. WAV and FLAC are lossless.")}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <p className="mr-auto text-xs text-muted-foreground">Saved next to the original. Nothing gets overwritten.</p>
        <Button size="lg" onClick={start}>
          <ArrowRightLeftIcon />
          Convert{files.length > 1 ? ` ${files.length}` : ""}
        </Button>
      </div>
    </section>
  );
}
