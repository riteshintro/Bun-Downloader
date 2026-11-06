import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { downloadDir } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowRightLeftIcon, DownloadIcon, FolderOpenIcon, SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { AddDownload } from "@/components/AddDownload";
import { ConvertTab } from "@/components/ConvertTab";
import { DownloadList } from "@/components/DownloadList";
import { IconButton } from "@/components/IconButton";
import { SettingsSheet } from "@/components/SettingsSheet";
import { TitleBar } from "@/components/TitleBar";
import { chooseFiles } from "@/lib/converter";
import { isStoreBuild, prepare, updateYtDlp } from "@/lib/deps";
import { isJobActive, useStore, type Tab } from "@/lib/store";

function SectionTab({ id, label, icon: Icon, count }: { id: Tab; label: string; icon: ComponentType<{ className?: string }>; count?: number }) {
  const active = useStore((s) => s.tab === id);
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => useStore.getState().setTab(id)}
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "bg-muted text-foreground shadow-xs" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" />
      {label}
      {!!count && (
        <span className="-mr-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular-nums">
          <span className="sr-only">, converting </span>
          {count}
        </span>
      )}
    </button>
  );
}

function SectionTabs() {
  const converting = useStore((s) => s.conversions.reduce((n, j) => n + (isJobActive(j.status) ? 1 : 0), 0));
  return (
    <nav aria-label="Sections" className="flex shrink-0 gap-0.5 rounded-[10px] border bg-card p-[3px]">
      <SectionTab id="download" label="Download" icon={DownloadIcon} />
      <SectionTab id="convert" label="Convert" icon={ArrowRightLeftIcon} count={converting} />
    </nav>
  );
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const deps = useQuery({ queryKey: ["deps"], queryFn: prepare, staleTime: Infinity, retry: false });
  const store = useQuery({ queryKey: ["store"], queryFn: isStoreBuild, staleTime: Infinity, retry: false });
  // Outside the Store yt-dlp updates itself at launch; a Store install gets it with app updates instead.
  useQuery({ queryKey: ["ytdlp-update"], queryFn: updateYtDlp, enabled: deps.data === true && store.data === false, staleTime: Infinity, retry: false });
  const dir = useStore((s) => s.settings.dir);
  const tab = useStore((s) => s.tab);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
      if (e.ctrlKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (!settingsOpen) void chooseFiles(); // not over the settings sheet
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen]);

  const showFolder = async () =>
    revealItemInDir(dir || (await downloadDir())).catch((e) => toast.error("Couldn't open the folder", { description: String(e) }));

  return (
    <div className="flex h-svh flex-col">
      <TitleBar tabs={deps.data && <SectionTabs />}>
        {deps.data && (
          <>
            <IconButton label="Show downloads folder" onClick={showFolder}>
              <FolderOpenIcon />
            </IconButton>
            <IconButton label="Settings" shortcut="Ctrl+," onClick={() => setSettingsOpen(true)}>
              <SettingsIcon />
            </IconButton>
            <div className="mx-1.5 h-5 w-px bg-border" aria-hidden />
          </>
        )}
      </TitleBar>

      {/* Only this area scrolls, so the title bar and window buttons stay put. */}
      <div className="flex-1 overflow-y-auto [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin]">
        <main className="mx-auto w-full max-w-4xl px-6 pt-6 pb-8">
          {deps.isError ? (
            <p className="text-sm text-destructive select-text">
              Couldn't start the downloader: {deps.error.message}. Reinstalling the app should fix this.
            </p>
          ) : (
            deps.data && (
              <>
                {/* Both tabs stay mounted, so switching never loses a half-typed link or picked files. */}
                <div hidden={tab !== "download"}>
                  <div className="flex flex-col gap-8">
                    <AddDownload onOpenSettings={() => setSettingsOpen(true)} />
                    <DownloadList />
                  </div>
                </div>
                <div hidden={tab !== "convert"}>
                  <ConvertTab />
                </div>
              </>
            )
          )}
        </main>
      </div>

      <SettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
