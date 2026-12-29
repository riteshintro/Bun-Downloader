import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

// Full screen for a player on the app's own page: the window fills the screen, and the player lays its picture over the
// page. requestFullscreen won't do: WebView2 refuses it here ("not granted") once a YouTube page is open beside this one.
export function useFullScreen() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    void getCurrentWindow().setFullscreen(true).catch(() => {});
    return () => void getCurrentWindow().setFullscreen(false).catch(() => {});
  }, [full]);
  return [full, setFull] as const;
}
