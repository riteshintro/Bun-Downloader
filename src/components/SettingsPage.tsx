import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { downloadDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronLeftIcon, FolderIcon, Loader2Icon, MonitorIcon, MoonIcon, RefreshCwIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { UpdateButton } from "@/components/UpdateButton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isStoreBuild, updateYtDlp, ytDlpVersion } from "@/lib/deps";
import { setProxy } from "@/lib/engine";
import { useStore, type Settings } from "@/lib/store";
import { checkForUpdate, useUpdate } from "@/lib/update";
import { COOKIE_BROWSERS, MP3_QUALITIES, type Cookies, type Mp3Quality } from "@/lib/ytdlp";

const COOKIE_ITEMS = COOKIE_BROWSERS.map((b) => ({ value: b, label: b === "none" ? "Don't use cookies" : b[0].toUpperCase() + b.slice(1) }));
const LIMITS = [0, 512, 1024, 2048, 5120, 10240].map((k) => ({ value: String(k * 1024), label: !k ? "No limit" : k < 1024 ? `${k} KB/s` : `${k / 1024} MB/s` }));
const MP3_ITEMS = MP3_QUALITIES.map((q) => ({ value: q.value, label: q.label }));
const LIMIT_MODES = [
  { value: "total", label: "All together" },
  { value: "each", label: "Each download" },
];
const WHEN_DONE = [
  { value: "nothing", label: "Do nothing" },
  { value: "sleep", label: "Sleep" },
  { value: "shutdown", label: "Shut down" },
];
const SHARES = [
  { value: "0", label: "Don't share" },
  { value: "1", label: "Until 1×" },
  { value: "2", label: "Until 2×" },
];
const THEMES = [
  { value: "system", label: "System", icon: MonitorIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
];
const SECTIONS = [
  ["settings-downloads", "Downloads"],
  ["settings-schedule", "Schedule"],
  ["settings-torrents", "Torrents"],
  ["settings-network", "Network"],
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

// A drop-down of fixed choices.
function Pick({ label, value, items, onChange }: { label: string; value: string; items: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <Select items={items} value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger aria-label={label} className="h-10 w-56 rounded-xl border-2 border-input bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const TIME = "h-10 rounded-xl border-2 border-input bg-card px-3 text-[14px] font-semibold tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// The proxy is checked as it is saved (Enter, or leaving the box): a wrong one never gets used.
function ProxyRow() {
  const saved = useStore((s) => s.settings.proxy);
  const [text, setText] = useState(saved);
  const [error, setError] = useState<string>();
  const save = async () => {
    const url = text.trim();
    if (url === saved) return setError(undefined);
    try {
      const restart = await setProxy(url);
      useStore.getState().setSettings({ proxy: url });
      setError(undefined);
      toast.success(url ? "Downloads now go through the proxy" : "Downloads now connect directly", {
        description: restart ? "Torrents follow after the app restarts." : undefined,
      });
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <Row
      label="Proxy"
      hint="Videos and file links go through any of these. Torrents need a SOCKS5 one: it carries their peers and web trackers, finding peers through the DHT is turned off, and UDP trackers still connect directly. Leave it empty to connect directly."
    >
      <div className="flex w-full max-w-72 flex-col gap-1">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === "Enter" && void save()}
          placeholder="socks5://127.0.0.1:1080"
          aria-label="Proxy"
          aria-invalid={!!error}
          spellCheck={false}
          className="h-10 rounded-xl border-2 border-input bg-card px-3 font-mono text-[13px] outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        />
        {error && <span className="text-[12.5px] text-destructive">{error}</span>}
      </div>
    </Row>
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
    mutationFn: () => updateYtDlp(useStore.getState().settings.proxy),
    onSuccess: () => {
      toast.success("The video engine is up to date"); // the new version shows in its row
      void ytVersion.refetch();
    },
    onError: (e) => toast.error("Couldn't update the video engine", { description: e.message }),
  });
  const newer = useUpdate((u) => !!u.found);
  const look = useMutation({
    mutationFn: checkForUpdate,
    onSuccess: (found) => void (found || toast.success("You have the newest version")),
    onError: (e) => toast.error("Couldn't check for a new version", { description: String(e) }),
  });
  const dir = s.dir || defaultDir.data || "";

  const browse = async () => {
    const picked = await open({ directory: true, defaultPath: dir || undefined, title: "Choose where to save downloads" });
    if (typeof picked === "string") set({ dir: picked });
  };

  return (
    <section aria-labelledby="settings-title" className="flex flex-wrap items-start gap-x-8 gap-y-6">
      {/* Stays put while the cards scroll, once it sits beside them (narrower, it's above them: from ~806 px). */}
      <nav aria-label="Settings sections" className="flex min-w-0 flex-[1_1_180px] flex-col gap-1 min-[840px]:sticky min-[840px]:top-8">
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
          <Row
            label="Speed limit"
            hint="So the rest of your internet stays quick. All together: shared out among the downloads running. File links and torrents follow a change at once; a video from its next start."
          >
            <div className="flex flex-col items-end gap-2">
              <Pick label="Speed limit" value={String(s.speedLimit)} items={LIMITS} onChange={(v) => set({ speedLimit: Number(v) })} />
              <ToggleGroup aria-label="The limit holds" value={[s.limitMode]} onValueChange={(v) => v[0] && set({ limitMode: v[0] as Settings["limitMode"] })}>
                {LIMIT_MODES.map((o) => (
                  <ToggleGroupItem key={o.value} value={o.value} disabled={!s.speedLimit}>{o.label}</ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </Row>
          <Row label="Sort into folders" hint="Video, Music, Programs, Archives, Documents and Pictures folders inside your download folder.">
            <Switch label="Sort into folders" checked={s.sortFolders} onCheckedChange={(on) => set({ sortFolders: on })} />
          </Row>
          <Row label="Unpack archives" hint="Unpacks a downloaded .zip, .7z, .rar or .tar file into a folder beside it, and keeps the file. 7z and RAR need Windows 11.">
            <Switch label="Unpack archives" checked={s.unpack} onCheckedChange={(on) => set({ unpack: on })} />
          </Row>
          <Row label="MP3 quality" hint="For &quot;Audio only (MP3)&quot;. Best (VBR) sounds like 320 kbps in smaller files; lower ones save space.">
            <Pick label="MP3 quality" value={s.mp3Quality} items={MP3_ITEMS} onChange={(v) => set({ mp3Quality: v as Mp3Quality })} />
          </Row>
          <Row label="Subtitles" hint="Adds your language's subtitles to videos, auto-generated ones too. The video still downloads if they fail.">
            <Switch label="Subtitles" checked={s.subtitles} onCheckedChange={(on) => set({ subtitles: on })} />
          </Row>
          <Row label="Skip sponsor segments" hint="Cuts paid spots, self-promotion and &quot;subscribe&quot; reminders out of YouTube videos, using SponsorBlock's community list.">
            <Switch label="Skip sponsor segments" checked={s.sponsorblock} onCheckedChange={(on) => set({ sponsorblock: on })} />
          </Row>
        </Card>

        <Card id="settings-schedule" title="Schedule">
          <Row id="hours" label="Download only between" hint="Outside these hours nothing downloads: what runs waits and goes on when they begin. Handy for a cheaper or quieter time of the night.">
            <div className="flex items-center gap-2.5">
              <Switch label="Download only between" checked={s.scheduleOn} onCheckedChange={(on) => set({ scheduleOn: on })} />
              <input type="time" aria-label="From" value={s.scheduleFrom} disabled={!s.scheduleOn} onChange={(e) => e.target.value && set({ scheduleFrom: e.target.value })} className={TIME} />
              <span className="text-sm text-muted-foreground">to</span>
              <input type="time" aria-label="To" value={s.scheduleTo} disabled={!s.scheduleOn} onChange={(e) => e.target.value && set({ scheduleTo: e.target.value })} className={TIME} />
            </div>
          </Row>
          <Row label="When downloads finish" hint="Once: after it, and whenever the app starts, this is back to Do nothing. You get a minute to cancel first.">
            <Pick label="When downloads finish" value={s.whenDone} items={WHEN_DONE} onChange={(v) => set({ whenDone: v as Settings["whenDone"] })} />
          </Row>
        </Card>

        <Card id="settings-torrents" title="Torrents">
          <Row
            id="share"
            label="Share after finishing"
            hint="A finished torrent keeps sending to others until it has sent its own size once or twice, then stops. Its row shows how far it is, and you can stop it there."
          >
            <ToggleGroup aria-labelledby="share" value={[String(s.shareRatio)]} onValueChange={(v) => v[0] && set({ shareRatio: Number(v[0]) })}>
              {SHARES.map((o) => (
                <ToggleGroupItem key={o.value} value={o.value}>{o.label}</ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
          <Row
            label="Open magnet links with this app"
            hint="Magnet links you click in a browser, and .torrent files you open, come here. If another app still gets them, choose this one in Windows' default apps."
          >
            <Button variant="outline" onClick={() => void openUrl("ms-settings:defaultapps").catch((e) => toast.error("Couldn't open Windows Settings", { description: String(e) }))}>
              Default apps…
            </Button>
          </Row>
          <p className="py-4 text-[14px] leading-relaxed">
            A torrent with several files gets a folder of its own in your download folder, and a new torrent never writes over files
            that are already there. Cancel deletes what it downloaded. While one downloads, you can watch its videos from its row.
          </p>
        </Card>

        <Card id="settings-network" title="Network">
          <ProxyRow />
        </Card>

        <Card id="settings-signin" title="Sign-in">
          <Row
            label="Use cookies from"
            hint="For age-restricted, members-only and &quot;confirm you're not a bot&quot; videos. Firefox works best; close Chrome or Edge first if it fails."
          >
            <Pick label="Use cookies from" value={s.cookies} items={COOKIE_ITEMS} onChange={(v) => set({ cookies: v as Cookies })} />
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
            <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
              <dt className="text-sm text-muted-foreground">Bun Downloader</dt>
              <dd className="flex items-center gap-2.5 font-bold tabular-nums">
                {appVersion.data ?? "…"}
                {store.data === false &&
                  (newer ? (
                    <UpdateButton />
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => look.mutate()} disabled={look.isPending}>
                      {look.isPending ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
                      Check for update
                    </Button>
                  ))}
              </dd>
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
