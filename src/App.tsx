import { useEffect, useRef, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { downloadDir } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowDownIcon, ArrowRightLeftIcon, DownloadIcon, FolderOpenIcon, MagnetIcon, MusicIcon, SlidersHorizontalIcon, SquarePlayIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { AddDownload } from "@/components/AddDownload";
import { ConvertTab } from "@/components/ConvertTab";
import { DownloadList } from "@/components/DownloadList";
import { IconButton } from "@/components/IconButton";
import { OfflinePlayer } from "@/components/OfflinePlayer";
import { SettingsPage } from "@/components/SettingsPage";
import { TitleBar } from "@/components/TitleBar";
import { ToolsSetup } from "@/components/ToolsSetup";
import { UpdateButton } from "@/components/UpdateButton";
import { WebTab } from "@/components/WebTab";
import { chooseTorrent, TorrentsTab } from "@/components/TorrentsTab";
import { chooseFiles } from "@/lib/converter";
import { isStoreBuild, missingTools, updateYtDlp } from "@/lib/deps";
import { openedLinks } from "@/lib/engine";
import { formatBytes } from "@/lib/format";
import { look } from "@/lib/library";
import { usePlayer } from "@/lib/player";
import { isActive, isJobActive, useStore, type Tab } from "@/lib/store";
import { checkForUpdate, useUpdate } from "@/lib/update";
import { takePick } from "@/lib/web";

// Each section wears a colour from the icon: fries for downloads, ketchup for YouTube, the pickle for torrents, mustard
// for converting.
const ACCENT: Partial<Record<Tab, string>> = {
  download: "bg-primary text-primary-foreground",
  youtube: "bg-tube text-tube-foreground",
  music: "bg-tube text-tube-foreground",
  torrents: "bg-torrent text-torrent-foreground",
  convert: "bg-convert text-convert-foreground",
};

function SectionTab({ id, label, icon: Icon, count, countLabel }: {
  id: Tab;
  label: string;
  icon: ComponentType<{ className?: string }>;
  count?: number;
  countLabel?: string; // read before the count by screen readers: ", converting 2"
}) {
  const active = useStore((s) => s.tab === id);
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      title={label}
      onClick={() => useStore.getState().setTab(id)}
      className={cn(
        "flex h-9 items-center gap-2 rounded-full border-2 px-3.5 max-[1320px]:px-2.5 text-[13.5px] font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? cn(ACCENT[id], "border-outline shadow-[2px_2px_0_var(--outline)]") : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {/* Narrower windows show the names only, then the icons only, so the window buttons stay on screen. */}
      <Icon className="size-4 min-[960px]:max-[1320px]:hidden" />
      <span className="whitespace-nowrap max-[960px]:sr-only">{label}</span>
      {!!count && (
        <span
          className={cn(
            "-mr-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums",
            active ? "bg-[#2b1a12] text-[#fff7ec]" : "bg-border text-foreground",
          )}
        >
          <span className="sr-only">, {countLabel} </span>
          {count}
        </span>
      )}
    </button>
  );
}

function SectionTabs() {
  const downloads = useStore((s) => s.items.reduce((n, i) => n + (i.kind !== "torrent" && isActive(i.status) ? 1 : 0), 0));
  const torrents = useStore((s) => s.items.reduce((n, i) => n + (i.kind === "torrent" && isActive(i.status) ? 1 : 0), 0));
  const converting = useStore((s) => s.conversions.reduce((n, j) => n + (isJobActive(j.status) ? 1 : 0), 0));
  return (
    <nav aria-label="Sections" className="ml-1 flex shrink-0 gap-1 rounded-full border-2 border-input bg-muted p-1">
      <SectionTab id="download" label="Downloads" icon={DownloadIcon} count={downloads} countLabel="downloading" />
      <SectionTab id="youtube" label="YouTube" icon={SquarePlayIcon} />
      <SectionTab id="music" label="YouTube Music" icon={MusicIcon} />
      <SectionTab id="torrents" label="Torrents" icon={MagnetIcon} count={torrents} countLabel="downloading" />
      <SectionTab id="convert" label="Convert" icon={ArrowRightLeftIcon} count={converting} countLabel="converting" />
    </nav>
  );
}

// All downloads together, videos, files and torrents.
function Speed() {
  const bps = useStore((s) => s.items.reduce((n, i) => n + (i.status === "downloading" ? (i.bps ?? 0) : 0), 0));
  const update = useUpdate((u) => !!u.found); // its button takes this place in a narrower window
  if (!bps) return null;
  return (
    <span title="Download speed of everything together" className={cn("flex h-9 items-center gap-1.5 rounded-full bg-muted px-3 text-[13px] font-semibold whitespace-nowrap tabular-nums max-[820px]:hidden min-[960px]:max-[1000px]:hidden", update && "max-[1140px]:hidden")}>
      <ArrowDownIcon className="size-3.5 text-brand" aria-hidden />
      {formatBytes(bps)}/s
    </span>
  );
}

export default function App() {
  const tools = useQuery({ queryKey: ["tools"], queryFn: missingTools, staleTime: Infinity, retry: false });
  const ready = tools.data?.length === 0; // every tool downloaded
  const store = useQuery({ queryKey: ["store"], queryFn: isStoreBuild, staleTime: Infinity, retry: false });
  // Outside the Store yt-dlp updates itself at launch; a Store install gets it with app updates instead.
  useQuery({
    queryKey: ["ytdlp-update"],
    queryFn: () => updateYtDlp(useStore.getState().settings.proxy),
    enabled: ready && store.data === false,
    staleTime: Infinity,
    retry: false,
  });

  // A newer version of the app itself (the Store brings its own).
  useQuery({ queryKey: ["app-update"], queryFn: checkForUpdate, enabled: ready && store.data === false, staleTime: Infinity, retry: false });

  // The library's files that weren't read yet: from before it existed, or finished as the app closed.
  useEffect(() => {
    if (ready) useStore.getState().library.forEach(look);
  }, [ready]);

  // Magnet links and .torrent files opened with the app: as it starts, and from a second start while it runs (a magnet
  // link clicked in a browser). One opens on the Torrents tab; several wait as a list on the Downloads tab.
  useEffect(() => {
    let got: string[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = (links: string[]) => {
      got.push(...links);
      clearTimeout(timer);
      // Explorer starts the app once per picked file: gather them first.
      timer = setTimeout(() => {
        const all = [...new Set(got)];
        got = [];
        if (all.length === 1) useStore.getState().openTorrent(all[0]);
        else if (all.length) useStore.setState({ tab: "download", batch: all });
      }, 400);
    };
    void openedLinks().then(take, () => {});
    const off = listen<string[]>("opened", (e) => take(e.payload));
    return () => {
      clearTimeout(timer);
      void off.then((f) => f());
    };
  }, []);
  // A format picked in a player of the YouTube tabs. The player says it was sent, so only surprises get a message.
  useEffect(() => {
    const off = listen<{ id: string; format: string }>("web-download", (e) => {
      if (takePick(e.payload) === "listed") toast.info("This download is already in your list");
    });
    return () => void off.then((f) => f());
  }, []);
  const dir = useStore((s) => s.settings.dir);
  const tab = useStore((s) => s.tab);
  const playing = usePlayer((s) => s.open && s.queue.length > 0); // the big player takes the tab's place
  const site = tab === "youtube" || tab === "music" ? tab : undefined;
  const back = useRef<Tab>("download"); // where Settings' Back goes

  // Read only the store and the ref, so the key listener below can be registered once.
  const openSettings = () => {
    const current = useStore.getState().tab;
    if (current !== "settings") back.current = current;
    useStore.getState().setTab("settings");
  };
  const closeSettings = () => useStore.getState().setTab(back.current);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const onSettings = useStore.getState().tab === "settings";
      if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        openSettings();
      }
      const inField = e.target instanceof Element && !!e.target.closest("input, textarea, select, [role=listbox]");
      if (e.key === "Escape" && onSettings && !inField) closeSettings();
      if (e.ctrlKey && e.key.toLowerCase() === "o" && !onSettings) {
        e.preventDefault();
        void (useStore.getState().tab === "torrents" ? chooseTorrent() : chooseFiles());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showFolder = async () =>
    revealItemInDir(dir || (await downloadDir())).catch((e) => toast.error("Couldn't open the folder", { description: String(e) }));

  return (
    <div className="flex h-svh flex-col">
      <TitleBar tabs={ready && <SectionTabs />}>
        {ready && (
          <>
            {/* In the title bar, as the YouTube pages cover everything below it. */}
            <UpdateButton compact />
            <Speed />
            <IconButton label="Show downloads folder" onClick={showFolder}>
              <FolderOpenIcon />
            </IconButton>
            <IconButton
              label="Settings"
              shortcut="Ctrl+,"
              onClick={() => (tab === "settings" ? closeSettings() : openSettings())}
              className={cn(tab === "settings" && "sticker bg-primary text-primary-foreground hover:bg-primary")}
            >
              <SlidersHorizontalIcon />
            </IconButton>
            <div className="mx-1.5 h-6 w-0.5 rounded-full bg-border" aria-hidden />
          </>
        )}
      </TitleBar>

      {ready && site && !playing && <WebTab key={site} site={site} />}
      {/* Only this area scrolls, so the title bar and window buttons stay put. */}
      <div hidden={ready && (!!site || playing)} className="flex-1 overflow-y-auto [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
        <main className="mx-auto w-full max-w-5xl px-6 pt-8 pb-12">
          {tools.isError ? (
            <p className="text-sm text-destructive select-text">
              Couldn't start the downloader: {String(tools.error)}. Reinstalling the app should fix this.
            </p>
          ) : tools.data && !ready ? (
            <ToolsSetup missing={tools.data} onDone={() => void tools.refetch()} />
          ) : (
            ready && (
              <>
                {/* Every section stays mounted, so switching never loses a half-typed link or picked files. */}
                <div hidden={tab !== "download"}>
                  <div className="flex flex-col gap-8">
                    <AddDownload onOpenSettings={openSettings} />
                    <DownloadList />
                  </div>
                </div>
                <div hidden={tab !== "torrents"}>
                  <TorrentsTab />
                </div>
                <div hidden={tab !== "convert"}>
                  <ConvertTab />
                </div>
                <div hidden={tab !== "settings"}>
                  <SettingsPage onBack={closeSettings} />
                </div>
              </>
            )
          )}
        </main>
      </div>
      {ready && <OfflinePlayer />}
    </div>
  );
}
