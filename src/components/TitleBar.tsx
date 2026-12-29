import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CopyIcon, MinusIcon, SquareIcon, XIcon } from "lucide-react";
import { cn } from "cn";

// Custom title bar (window has decorations: false) so the top of the window follows the app theme.
// data-tauri-drag-region only applies to the element it's on, so every non-interactive piece carries it.

function WindowButton({ label, onClick, className, children }: {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "inline-flex h-full w-12 items-center justify-center text-foreground/80 transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground [&_svg]:size-4 [&_svg]:stroke-[1.5]",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function TitleBar({ tabs, children }: { tabs?: ReactNode; children?: ReactNode }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    const sync = () => void win.isMaximized().then((m) => setMaximized(!!m));
    sync();
    const unlisten = win.onResized(sync);
    return () => void unlisten.then((off) => off());
  }, []);

  return (
    <header data-tauri-drag-region className="flex h-16 shrink-0 items-center gap-3 border-b-2 border-outline bg-card pl-4 select-none max-[700px]:gap-2">
      <img data-tauri-drag-region src="/logo.png" alt="" draggable={false} className="size-10" />
      {/* A narrow window keeps the icon and drops the name, so the window buttons stay on screen. */}
      <h1 data-tauri-drag-region className="min-w-0 truncate font-heading text-xl font-bold tracking-tight max-[1500px]:sr-only">
        Bun{" "}
        <span data-tauri-drag-region className="text-brand">
          Downloader
        </span>
      </h1>
      {tabs}
      <div data-tauri-drag-region className="h-full min-w-0 flex-1" />
      {children && <div className="flex items-center gap-0.5">{children}</div>}
      <div className="flex h-full">
        <WindowButton label="Minimize" onClick={() => void getCurrentWindow().minimize()}>
          <MinusIcon />
        </WindowButton>
        <WindowButton label={maximized ? "Restore down" : "Maximize"} onClick={() => void getCurrentWindow().toggleMaximize()}>
          {maximized ? <CopyIcon className="size-3.5! -scale-x-100" /> : <SquareIcon className="size-3.5!" />}
        </WindowButton>
        <WindowButton
          label="Close"
          onClick={() => void getCurrentWindow().close()}
          className="hover:bg-[#c42b1c] hover:text-white focus-visible:bg-[#c42b1c] focus-visible:text-white"
        >
          <XIcon />
        </WindowButton>
      </div>
    </header>
  );
}
