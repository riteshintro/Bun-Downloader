import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { QueueItem } from "@/components/QueueItem";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { removeItem } from "@/lib/queue";
import { isUnfinished, useStore, type Item, type Status } from "@/lib/store";

const SITES = ["YouTube", "Vimeo", "X", "Instagram", "TikTok", "Reddit", "Facebook", "SoundCloud", "Twitch", "Dailymotion", "File links"];

const FILTERS = {
  all: { label: "All", match: () => true },
  active: { label: "Active", match: isUnfinished },
  done: { label: "Done", match: (s: Status) => s === "done" },
  failed: { label: "Failed", match: (s: Status) => s === "error" || s === "canceled" },
};
type Filter = keyof typeof FILTERS;

function EmptyState() {
  return (
    <Empty className="rounded-[22px] border-2 border-dashed border-border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="sticker size-14 rounded-2xl bg-primary text-primary-foreground [&_svg:not([class*='size-'])]:size-6">
          <DownloadIcon />
        </EmptyMedia>
        <EmptyTitle className="font-heading text-xl font-semibold">Your downloads will show up here</EmptyTitle>
        <EmptyDescription>
          Paste a video or file link above, press Ctrl+V anywhere, or drag a link onto this window. Torrents have their own tab; to
          convert a file on this PC, press Ctrl+O.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-1.5">
          {SITES.map((s) => (
            <Badge key={s} variant="secondary">{s}</Badge>
          ))}
        </div>
      </EmptyContent>
    </Empty>
  );
}

function Group({ title, items }: { title: string; items: Item[] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h3 className="text-xs font-bold tracking-[0.08em] text-muted-foreground uppercase">{title}</h3>
      <ul className="flex flex-col gap-3">
        {items.map((i) => (
          <li key={i.id}>
            <QueueItem item={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DownloadList() {
  const all = useStore((s) => s.items);
  const items = all.filter((i) => i.kind !== "torrent"); // torrents have their own tab
  const [filter, setFilter] = useState<Filter>("all");
  // Failed file downloads leave what they had (a part file); clearing them deletes it.
  const clearFinished = () => items.filter((i) => !isUnfinished(i.status)).forEach(removeItem);

  if (!items.length) return <EmptyState />;
  const shown = items.filter((i) => FILTERS[filter].match(i.status));

  return (
    <section className="flex flex-col gap-4" aria-labelledby="downloads-title">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="downloads-title" className="mr-auto font-heading text-2xl font-semibold">Downloads</h2>
        <ToggleGroup aria-label="Show" value={[filter]} onValueChange={(v) => v[0] && setFilter(v[0] as Filter)}>
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <ToggleGroupItem key={f} value={f} size="sm">
              {FILTERS[f].label}
              <span className="font-medium text-muted-foreground tabular-nums">{items.filter((i) => FILTERS[f].match(i.status)).length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="ghost" size="sm" onClick={clearFinished} disabled={items.every((i) => isUnfinished(i.status))}>
          Clear finished
        </Button>
      </div>
      {shown.length ? (
        <div className="flex flex-col gap-6">
          <Group title="In progress" items={shown.filter((i) => isUnfinished(i.status))} />
          <Group title="Finished" items={shown.filter((i) => !isUnfinished(i.status))} />
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">No {FILTERS[filter].label.toLowerCase()} downloads.</p>
      )}
    </section>
  );
}
