import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { downloadDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderIcon, Loader2Icon, MonitorIcon, MoonIcon, RefreshCwIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isStoreBuild, updateYtDlp, ytDlpVersion } from "@/lib/deps";
import { useStore } from "@/lib/store";
import { COOKIE_BROWSERS, type Cookies } from "@/lib/ytdlp";

const COOKIE_ITEMS = COOKIE_BROWSERS.map((b) => ({ value: b, label: b === "none" ? "Don't use cookies" : b[0].toUpperCase() + b.slice(1) }));
const THEMES = [
  { value: "system", label: "System", icon: MonitorIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function OnOff({ label, value, onChange }: { label: string; value: boolean; onChange: (on: boolean) => void }) {
  return (
    <ToggleGroup aria-label={label} variant="outline" size="sm" spacing={0} value={[value ? "on" : "off"]} onValueChange={(v) => v[0] && onChange(v[0] === "on")}>
      <ToggleGroupItem value="off" className="w-12 aria-pressed:bg-primary/10 aria-pressed:text-primary">Off</ToggleGroupItem>
      <ToggleGroupItem value="on" className="w-12 aria-pressed:bg-primary/10 aria-pressed:text-primary">On</ToggleGroupItem>
    </ToggleGroup>
  );
}

export function SettingsSheet({ open: isOpen, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.setSettings);
  const { theme = "system", setTheme } = useTheme();
  const defaultDir = useQuery({ queryKey: ["downloadDir"], queryFn: downloadDir, staleTime: Infinity });
  const appVersion = useQuery({ queryKey: ["appVersion"], queryFn: getVersion, staleTime: Infinity });
  const ytVersion = useQuery({ queryKey: ["ytdlpVersion"], queryFn: ytDlpVersion, enabled: isOpen, staleTime: 60_000 });
  const store = useQuery({ queryKey: ["store"], queryFn: isStoreBuild, staleTime: Infinity, retry: false });
  const update = useMutation({
    mutationFn: updateYtDlp,
    onSuccess: () => {
      toast.success("Download engine is up to date"); // the new version shows in the row below
      void ytVersion.refetch();
    },
    onError: (e) => toast.error("Couldn't update the download engine", { description: e.message }),
  });
  const dir = s.dir || defaultDir.data || "";

  const browse = async () => {
    const picked = await open({ directory: true, defaultPath: dir || undefined, title: "Choose where to save downloads" });
    if (typeof picked === "string") set({ dir: picked });
  };

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Settings</SheetTitle>
          <SheetDescription>Changes are saved automatically.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-6 overflow-y-auto px-4 pt-2 pb-6">
          <Section title="Downloads">
            <Field label="Save to">
              <div className="flex items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3">
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm" title={dir}>{dir}</span>
                <Button size="sm" variant="outline" onClick={browse}>Change</Button>
              </div>
              {s.dir && (
                <Button variant="link" size="sm" className="h-auto px-0" onClick={() => set({ dir: "" })}>
                  Use the Downloads folder
                </Button>
              )}
            </Field>
            <Field label="Downloads at the same time" hint="More at once can be slower on a weak connection.">
              <ToggleGroup
                aria-label="Downloads at the same time"
                variant="outline"
                size="sm"
                spacing={0}
                value={[String(s.concurrency)]}
                onValueChange={(v) => v[0] && set({ concurrency: Number(v[0]) })}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <ToggleGroupItem key={n} value={String(n)} className="w-10 aria-pressed:bg-primary/10 aria-pressed:text-primary">
                    {n}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <Field
              label="Skip sponsor segments"
              hint="Cuts paid sponsor spots, self-promotion and &quot;subscribe&quot; reminders out of YouTube videos, using SponsorBlock's community-made list."
            >
              <OnOff label="Skip sponsor segments" value={s.sponsorblock} onChange={(on) => set({ sponsorblock: on })} />
            </Field>
            <Field
              label="Subtitles"
              hint="Adds your language's subtitles to videos, auto-generated ones too. Asks YouTube for more, so its rate limit can hit sooner; the video still downloads if subtitles fail."
            >
              <OnOff label="Subtitles" value={s.subtitles} onChange={(on) => set({ subtitles: on })} />
            </Field>
          </Section>

          <Separator />

          <Section title="Sign-in">
            <Field
              label="Use cookies from"
              hint="Needed for age-restricted, members-only or &quot;confirm you're not a bot&quot; videos. Firefox works best; close Chrome or Edge first if it fails."
            >
              <Select items={COOKIE_ITEMS} value={s.cookies} onValueChange={(v) => v && set({ cookies: v as Cookies })}>
                <SelectTrigger aria-label="Use cookies from" className="w-60">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COOKIE_ITEMS.map((i) => (
                    <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </Section>

          <Separator />

          <Section title="Appearance">
            <Field label="Theme">
              <ToggleGroup aria-label="Theme" variant="outline" size="sm" spacing={0} value={[theme]} onValueChange={(v) => v[0] && setTheme(v[0])}>
                {THEMES.map(({ value, label, icon: Icon }) => (
                  <ToggleGroupItem key={value} value={value} className="px-3 aria-pressed:bg-primary/10 aria-pressed:text-primary">
                    <Icon /> {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          </Section>

          <Separator />

          <Section title="About">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Bun YT Downloader and Video Converter</dt>
                <dd className="tabular-nums">{appVersion.data ?? "…"}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Download engine</dt>
                <dd className="flex items-center gap-2 tabular-nums">
                  {ytVersion.data ?? "…"}
                  {store.data === false && (
                    <Button size="sm" variant="outline" onClick={() => update.mutate()} disabled={update.isPending}>
                      {update.isPending ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
                      Check for update
                    </Button>
                  )}
                  {store.data && <span className="text-xs text-muted-foreground">Updated with the app</span>}
                </dd>
              </div>
            </dl>
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
