import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { downloadDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronLeftIcon, FolderIcon, Loader2Icon, MonitorIcon, MoonIcon, RefreshCwIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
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
const SECTIONS = [
  ["settings-downloads", "Downloads"],
  ["settings-torrents", "Torrents"],
  ["settings-signin", "Sign-in"],
  ["settings-look", "Appearance"],
  ["settings-about", "About"],
] as const;

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 rounded-[20px] border-2 border-input bg-card px-5 pt-4 pb-1.5">
      <h3 id={`${id}-title`} className="font-heading text-xl font-semibold">{title}</h3>
      <div className="divide-y-2 divide-border">{children}</div>
    </section>
  );
}

// One setting: what it is on the left, its control on the right (below it in a narrow window).
function Row({ label, hint, id, children }: { label: string; hint?: string; id?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 py-4">
      <div className="min-w-0 flex-[1_1_240px]">
        <p id={id} className="text-[14.5px] font-bold">{label}</p>
        {hint && <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Numbers({ label, value, options, onChange }: { label: string; value: number; options: number[]; onChange: (n: number) => void }) {
  return (
    <ToggleGroup aria-label={label} value={[String(value)]} onValueChange={(v) => v[0] && onChange(Number(v[0]))}>
      {options.map((n) => (
        <ToggleGroupItem key={n} value={String(n)} className="min-w-11 tabular-nums">
          {n}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function SettingsPage({ onBack }: { onBack: () => void }) {
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.setSettings);
  const shown = useStore((st) => st.tab === "settings");
  const { theme = "system", setTheme } = useTheme();
  const defaultDir = useQuery({ queryKey: ["downloadDir"], queryFn: downloadDir, staleTime: Infinity });
  const appVersion = useQuery({ queryKey: ["appVersion"], queryFn: getVersion, staleTime: Infinity });
  const ytVersion = useQuery({ queryKey: ["ytdlpVersion"], queryFn: ytDlpVersion, enabled: shown, staleTime: 60_000 });
  const store = useQuery({ queryKey: ["store"], queryFn: isStoreBuild, staleTime: Infinity, retry: false });
  const update = useMutation({
    mutationFn: updateYtDlp,
    onSuccess: () => {
      toast.success("The video engine is up to date"); // the new version shows in its row
      void ytVersion.refetch();
    },
    onError: (e) => toast.error("Couldn't update the video engine", { description: e.message }),
  });
  const dir = s.dir || defaultDir.data || "";

  const browse = async () => {
    const picked = await open({ directory: true, defaultPath: dir || undefined, title: "Choose where to save downloads" });
    if (typeof picked === "string") set({ dir: picked });
  };

  return (
    <section aria-labelledby="settings-title" className="flex flex-wrap items-start gap-x-8 gap-y-6">
      <nav aria-label="Settings sections" className="flex min-w-0 flex-[1_1_180px] flex-col gap-1">
        <Button variant="ghost" size="sm" className="-ml-2 mb-3 w-fit" onClick={onBack}>
          <ChevronLeftIcon /> Back
        </Button>
        <h2 id="settings-title" className="mb-3 font-heading text-3xl font-semibold">Settings</h2>
        {SECTIONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" })}
            className="flex h-10 items-center rounded-xl border-2 border-transparent px-3 text-left text-[14.5px] font-semibold text-muted-foreground outline-none hover:border-input hover:bg-card hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {label}
          </button>
        ))}
        <p className="mt-3 text-[13px] text-muted-foreground">Changes save as you go.</p>
      </nav>

      <div className="flex min-w-0 flex-[999_1_540px] flex-col gap-5">
        <Card id="settings-downloads" title="Downloads">
          <Row label="Save to" hint={dir}>
            <div className="flex items-center gap-2">
              {s.dir && (
                <Button variant="ghost" size="sm" onClick={() => set({ dir: "" })}>
                  Use Downloads
                </Button>
              )}
              <Button variant="outline" onClick={browse}>
                <FolderIcon /> Change…
              </Button>
            </div>
          </Row>
          <Row id="together" label="Downloads at the same time" hint="More at once can be slower on a weak connection.">
            <Numbers label="Downloads at the same time" value={s.concurrency} options={[1, 2, 3, 4, 5]} onChange={(n) => set({ concurrency: n })} />
          </Row>
          <Row
            label="Connections per download"
            hint="Fetches several parts of a file at once: faster from servers that slow down each connection, like YouTube's and many file hosts'. It can't go past your internet line's speed. 1 downloads the usual way."
          >
            <Numbers label="Connections per download" value={s.connections} options={[1, 2, 4, 8, 16]} onChange={(n) => set({ connections: n })} />
          </Row>
          <Row label="Subtitles" hint="Adds your language's subtitles to videos, auto-generated ones too. The video still downloads if they fail.">
            <Switch label="Subtitles" checked={s.subtitles} onCheckedChange={(on) => set({ subtitles: on })} />
          </Row>
          <Row label="Skip sponsor segments" hint="Cuts paid spots, self-promotion and &quot;subscribe&quot; reminders out of YouTube videos, using SponsorBlock's community list.">
            <Switch label="Skip sponsor segments" checked={s.sponsorblock} onCheckedChange={(on) => set({ sponsorblock: on })} />
          </Row>
        </Card>

        <Card id="settings-torrents" title="Torrents">
          <p className="py-4 text-[14px] leading-relaxed">
            A torrent stops when it finishes and shares nothing afterwards. One with several files gets a folder of its own in your
            download folder, and a new torrent never writes over files that are already there. Cancel deletes what it downloaded.
          </p>
        </Card>

        <Card id="settings-signin" title="Sign-in">
          <Row
            label="Use cookies from"
            hint="For age-restricted, members-only and &quot;confirm you're not a bot&quot; videos. Firefox works best; close Chrome or Edge first if it fails."
          >
            <Select items={COOKIE_ITEMS} value={s.cookies} onValueChange={(v) => v && set({ cookies: v as Cookies })}>
              <SelectTrigger aria-label="Use cookies from" className="h-10 w-56 rounded-xl border-2 border-input bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COOKIE_ITEMS.map((i) => (
                  <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Card>

        <Card id="settings-look" title="Appearance">
          <Row label="Theme">
            <ToggleGroup aria-label="Theme" value={[theme]} onValueChange={(v) => v[0] && setTheme(v[0])}>
              {THEMES.map(({ value, label, icon: Icon }) => (
                <ToggleGroupItem key={value} value={value}>
                  <Icon /> {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
        </Card>

        <Card id="settings-about" title="About">
          <dl>
            <div className="flex items-center justify-between gap-4 py-3.5">
              <dt className="text-sm text-muted-foreground">Bun Downloader</dt>
              <dd className="font-bold tabular-nums">{appVersion.data ?? "…"}</dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-border py-3.5">
              <dt className="text-sm text-muted-foreground">Video engine (yt-dlp)</dt>
              <dd className="flex items-center gap-2.5 font-bold tabular-nums">
                {ytVersion.data ?? "…"}
                {store.data === false && (
                  <Button variant="outline" size="sm" onClick={() => update.mutate()} disabled={update.isPending}>
                    {update.isPending ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
                    Check for update
                  </Button>
                )}
                {store.data && <span className="text-xs font-normal text-muted-foreground">Updated with the app</span>}
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </section>
  );
}
