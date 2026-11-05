import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { DownloadIcon } from "lucide-react";
import { QueueItem } from "@/components/QueueItem";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isActive, useStore, type Status } from "@/lib/store";

export const SUPPORTED_SITES_URL = "https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md";
const SITES = ["YouTube", "Vimeo", "X", "Instagram", "TikTok", "Reddit", "Facebook", "SoundCloud", "Twitch", "Dailymotion"];

const FILTERS = {
  all: { label: "All", match: () => true },
  active: { label: "Active", match: isActive },
  done: { label: "Done", match: (s: Status) => s === "done" },
  failed: { label: "Failed", match: (s: Status) => s === "error" || s === "canceled" },
};
type Filter = keyof typeof FILTERS;

function EmptyState() {
  return (
    <Empty className="border border-dashed py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <DownloadIcon />
        </EmptyMedia>
        <EmptyTitle>Your downloads will show up here</EmptyTitle>
        <EmptyDescription>
          Paste a link above, press Ctrl+V anywhere, or drag a link onto this window. To convert a file on this PC, press Ctrl+O.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-1.5">
          {SITES.map((s) => (
            <Badge key={s} variant="secondary">{s}</Badge>
          ))}
        </div>
        <Button variant="link" size="sm" onClick={() => void openUrl(SUPPORTED_SITES_URL)}>
          See all 1000+ supported sites
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export function DownloadList() {
  const items = useStore((s) => s.items);
  const clearFinished = useStore((s) => s.clearFinished);
  const [filter, setFilter] = useState<Filter>("all");

  if (!items.length) return <EmptyState />;
  const shown = items.filter((i) => FILTERS[filter].match(i.status));

  return (
    <section className="space-y-3" aria-label="Downloads">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">Downloads</h2>
        <ToggleGroup aria-label="Filter downloads" size="sm" value={[filter]} onValueChange={(v) => v[0] && setFilter(v[0] as Filter)}>
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <ToggleGroupItem key={f} value={f} className="px-2.5">
              {FILTERS[f].label}
              <span className="text-muted-foreground tabular-nums">{items.filter((i) => FILTERS[f].match(i.status)).length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="ghost" size="sm" onClick={clearFinished} disabled={items.every((i) => isActive(i.status))}>
          Clear finished
        </Button>
      </div>
      {shown.length ? (
        <ul className="space-y-2">
          {shown.map((i) => (
            <li key={i.id}>
              <QueueItem item={i} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">No {FILTERS[filter].label.toLowerCase()} downloads.</p>
      )}
    </section>
  );
}
