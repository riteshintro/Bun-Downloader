// The YouTube and YouTube Music tabs (src-tauri/src/web.rs): the real sites, each in a web view laid over this page.
import { invoke } from "@tauri-apps/api/core";
import { addVideo } from "./queue";
import { useStore } from "./store";
import { PRESETS, type Preset } from "./ytdlp";

export type Site = "youtube" | "music";
type Place = { site: Site; blockAds: boolean; interfacePlaying?: boolean; x: number; y: number; width: number; height: number };

// Rust runs commands side by side, so a "hide" could overtake the "show" before it: one at a time, and only the
// newest place counts (resizing the window asks for many).
let wanted: { place?: Place } | undefined;
let busy: Promise<void> | undefined;
let shown = false;
export function placeSite(place?: Place): Promise<void> {
  shown = !!place;
  wanted = { place };
  busy ??= (async () => {
    try {
      while (wanted) {
        const { place } = wanted;
        wanted = undefined;
        await invoke("web_place", { place }).catch((e) => {
          if (!wanted) throw e; // a newer place is waiting: that one counts
        });
      }
    } finally {
      busy = undefined;
    }
  })();
  return busy;
}

export const goTo = (site: Site, to: string) => invoke("web_go", { site, to });
// Only one plays at a time: the sites or the offline player.
export const pauseSites = () => invoke("web_pause");
// Whether the site on screen plays: then the offline player stops. A hidden one that starts (YouTube goes on to its next
// video by itself) is stopped instead.
export async function siteTakesOver(): Promise<boolean> {
  if (!(await invoke<boolean>("web_playing"))) return false;
  if (!shown) await pauseSites();
  return shown;
}
export const siteUrl = (site: Site) => invoke<string>("web_url", { site });

// A format picked in a player. "more" shows the video on the Downloads tab, with every format and its size.
export function takePick({ id, format }: { id: string; format: string }): "added" | "listed" | "opened" {
  const url = `https://www.youtube.com/watch?v=${id}`;
  if (!Object.hasOwn(PRESETS, format)) {
    useStore.setState({ tab: "download", link: url });
    return "opened";
  }
  return addVideo(url, format as Preset) ? "added" : "listed";
}
