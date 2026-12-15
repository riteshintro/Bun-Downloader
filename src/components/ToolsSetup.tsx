import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { installTools, type ToolProgress } from "@/lib/deps";
import { formatBytes } from "@/lib/format";

const WHAT: Record<string, string> = {
  "yt-dlp": "videos",
  "gallery-dl": "image galleries",
  FFmpeg: "converting",
  "Node.js": "YouTube",
};

// First start: the installer carries only the app, so the tools it runs are downloaded here, once.
export function ToolsSetup({ missing, onDone }: { missing: string[]; onDone: () => void }) {
  const [p, setP] = useState<ToolProgress>();
  const install = useMutation({ mutationFn: () => installTools(setP), onSuccess: onDone });
  const pct = p?.total ? Math.round((p.done / p.total) * 100) : null;

  return (
    <Empty className="rounded-[22px] border-2 border-dashed border-border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="sticker size-14 rounded-2xl bg-primary text-primary-foreground [&_svg:not([class*='size-'])]:size-6">
          <DownloadIcon />
        </EmptyMedia>
        <EmptyTitle className="font-heading text-xl font-semibold">One more step: download the tools</EmptyTitle>
        <EmptyDescription>
          Bun Downloader uses free, open-source tools for videos, image galleries and converting. They download once from their
          official websites (about 150 MB) and keep themselves up to date.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="w-full max-w-md gap-4">
        <div className="flex flex-wrap justify-center gap-1.5">
          {missing.map((t) => (
            <Badge key={t} variant="secondary">
              {t}
              {WHAT[t] && <span className="text-muted-foreground"> · {WHAT[t]}</span>}
            </Badge>
          ))}
        </div>
        {install.isPending ? (
          <Progress value={pct} className="w-full" aria-live="polite">
            <ProgressLabel>{p ? `Downloading ${p.tool}…` : "Starting…"}</ProgressLabel>
            <ProgressValue>{() => (p ? (p.total ? `${formatBytes(p.done)} of ${formatBytes(p.total)}` : formatBytes(p.done)) : "")}</ProgressValue>
          </Progress>
        ) : (
          <Button size="lg" onClick={() => install.mutate()}>
            <DownloadIcon /> {install.isError ? "Try again" : "Download tools"}
          </Button>
        )}
        {install.isError && <p className="text-sm text-destructive select-text">{String(install.error)}</p>}
      </EmptyContent>
    </Empty>
  );
}
