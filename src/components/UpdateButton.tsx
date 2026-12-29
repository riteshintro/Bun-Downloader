import { CircleArrowUpIcon, Loader2Icon } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { installUpdate, useUpdate } from "@/lib/update";

// Only there when a newer version of the app is out. `compact`: a narrow window shows its icon only.
export function UpdateButton({ compact }: { compact?: boolean }) {
  const { found, installed, percent } = useUpdate();
  if (!found) return null;
  const busy = percent !== undefined;
  const label = busy ? `Updating ${percent}%` : `${installed ? "Update to" : "Get"} ${found.version}`;
  return (
    <Button size="sm" className={cn("tabular-nums", compact && "sticker mr-1.5")} title={label} disabled={busy} onClick={() => void installUpdate()}>
      {busy ? <Loader2Icon className="animate-spin" /> : <CircleArrowUpIcon />}
      <span className={cn(compact && "max-[1140px]:sr-only")}>{label}</span>
    </Button>
  );
}
