import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { downloadDir } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpenIcon, SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { AddDownload } from "@/components/AddDownload";
import { DownloadList } from "@/components/DownloadList";
import { IconButton } from "@/components/IconButton";
import { SettingsSheet } from "@/components/SettingsSheet";
import { TitleBar } from "@/components/TitleBar";
import { prepare, updateYtDlp } from "@/lib/deps";
import { useStore } from "@/lib/store";

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const deps = useQuery({ queryKey: ["deps"], queryFn: prepare, staleTime: Infinity, retry: false });
  useQuery({ queryKey: ["ytdlp-update"], queryFn: updateYtDlp, enabled: deps.data === true, staleTime: Infinity, retry: false });
  const dir = useStore((s) => s.settings.dir);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showFolder = async () =>
    revealItemInDir(dir || (await downloadDir())).catch((e) => toast.error("Couldn't open the folder", { description: String(e) }));

  return (
    <div className="flex h-svh flex-col">
      <TitleBar>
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
        <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 pt-6 pb-8">
          {deps.isError ? (
            <p className="text-sm text-destructive select-text">
              Couldn't start the downloader: {deps.error.message}. Reinstalling YT Downloader should fix this.
            </p>
          ) : (
            deps.data && (
              <>
                <AddDownload onOpenSettings={() => setSettingsOpen(true)} />
                <DownloadList />
              </>
            )
          )}
        </main>
      </div>

      <SettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
