import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, CircleUserRoundIcon, DownloadIcon, LibraryBigIcon, Loader2Icon, RotateCwIcon, ShieldCheckIcon, ShieldOffIcon } from "lucide-react";
import { toast, useSonner } from "sonner";
import { cn } from "cn";
import { IconButton } from "@/components/IconButton";
import { Library } from "@/components/Library";
import { Button } from "@/components/ui/button";
import { usePlayer } from "@/lib/player";
import { useStore } from "@/lib/store";
import { goTo, placeSite, siteUrl, type Site } from "@/lib/web";

// Shortcuts to the sites' own pages. YouTube closed its one Trending page in 2025 and keeps these lists instead.
type Page = { label: string; url: string };
const SITES: Record<Site, { name: string; pages: Page[]; trending: Page[]; signIn: string }> = {
  youtube: {
    name: "YouTube",
    pages: [
      { label: "Home", url: "https://www.youtube.com/" },
      { label: "Subscriptions", url: "https://www.youtube.com/feed/subscriptions" },
      { label: "History", url: "https://www.youtube.com/feed/history" },
    ],
    trending: [
      { label: "Music", url: "https://www.youtube.com/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ" },
      { label: "Gaming", url: "https://www.youtube.com/gaming/trending" },
      { label: "Sports", url: "https://www.youtube.com/channel/UCEgdi0XIXXZ-qJOFPf4JSKw" },
      { label: "Podcasts", url: "https://www.youtube.com/podcasts/popularepisodes" },
    ],
    signIn: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3D%252F",
  },
  music: {
    name: "YouTube Music",
    pages: [
      { label: "Home", url: "https://music.youtube.com/" },
      { label: "Explore", url: "https://music.youtube.com/explore" },
      { label: "Library", url: "https://music.youtube.com/library" },
    ],
    trending: [{ label: "Charts", url: "https://music.youtube.com/charts" }],
    signIn: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F",
  },
};

export function WebTab({ site }: { site: Site }) {
  const { name, pages, trending, signIn } = SITES[site];
  const box = useRef<HTMLDivElement>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const picked = usePlayer((s) => !!s.shelf[site]); // the library, chosen by hand
  const setPicked = (on: boolean) => usePlayer.setState((s) => ({ shelf: { ...s.shelf, [site]: on } }));
  const [placement, setPlacement] = useState<"opening" | "ready" | { error: string }>("opening");
  const saved = picked || !online;
  const blockAds = useStore((s) => s.settings.adblock);
  // The site lies over this page and would cover a message, so it makes room while one shows.
  const message = useSonner().toasts.length > 0;

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // Keep the site over its box.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let active = true;
    setPlacement("opening");
    const place = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const interfacePlaying = usePlayer.getState().playing;
      placeSite({ site, blockAds, interfacePlaying, x, y, width, height }).then(
        () => { if (active) setPlacement("ready"); },
        (error) => { if (active) setPlacement({ error: String(error) }); },
      );
    };
    const watch = new ResizeObserver(place); // calls once at the start too
    watch.observe(el);
    const unsubscribe = usePlayer.subscribe((now, before) => {
      if (now.playing !== before.playing) place();
    });
    return () => {
      active = false;
      watch.disconnect();
      unsubscribe();
      void placeSite().catch(() => {});
    };
  }, [site, saved, blockAds]);

  const go = (to: string) => {
    setPicked(false);
    goTo(site, to).catch((e) => toast.error(`Couldn't open this page of ${name}`, { description: String(e) }));
  };
  // The page shown now, a playlist or channel too, on the Downloads tab with every format.
  const download = async () => {
    const url = await siteUrl(site).catch(() => "");
    const video = url.match(/[?&]v=([\w-]{11})/)?.[1]; // alone, without the mix or playlist it plays in
    if (video) useStore.setState({ tab: "download", link: `https://www.youtube.com/watch?v=${video}` });
    else if (/[?&]list=|\/(shorts|live|channel|browse)\/|\/@/.test(url)) useStore.setState({ tab: "download", link: url });
    else toast.info("Open a video, playlist or channel first", { description: "Then press Download here, or the orange button in its player." });
  };
  const pill = (p: Page) => (
    <Button key={p.url} variant="ghost" size="sm" className="shrink-0 px-2" disabled={!online} onClick={() => go(p.url)}>
      {p.label}
    </Button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label={name} className="flex h-12 shrink-0 items-center gap-1 border-b-2 border-border bg-card px-3">
        <IconButton label="Back" onClick={() => go("back")}><ArrowLeftIcon /></IconButton>
        <IconButton label="Reload" onClick={() => go("reload")}><RotateCwIcon /></IconButton>
        {/* A narrow window cuts these off: the wheel moves them. */}
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
          {pages.map(pill)}
          <span className="ml-2 shrink-0 text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">Trending</span>
          {trending.map(pill)}
        </div>
        <IconButton
          label={blockAds ? "Ads are blocked. Turn the blocker off" : "Ads are shown. Turn the blocker on"}
          onClick={() => useStore.getState().setSettings({ adblock: !blockAds })}
          className={cn(blockAds && "text-success")}
        >
          {blockAds ? <ShieldCheckIcon /> : <ShieldOffIcon />}
        </IconButton>
        <Button variant="ghost" size="sm" className="shrink-0 px-2 aria-pressed:bg-muted" title="Your downloads, to play without the internet" aria-pressed={saved} onClick={() => setPicked(!picked)} disabled={!online}>
          <LibraryBigIcon /> Offline
        </Button>
        <Button variant="ghost" size="sm" className="shrink-0 px-2" onClick={() => go(signIn)} disabled={!online} title="Sign in with Google">
          <CircleUserRoundIcon /> Sign in
        </Button>
        <Button size="sm" className="shrink-0" onClick={() => void download()} disabled={saved}>
          <DownloadIcon /> Download
        </Button>
      </div>
      {saved ? (
        <Library site={site} name={name} online={online} />
      ) : (
        <div className={cn("flex min-h-0 flex-1 flex-col", message && "pb-40")}>
          <div ref={box} className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            {placement === "opening" && <><Loader2Icon className="size-4 animate-spin" /> Opening {name}…</>}
            {typeof placement === "object" && <span className="text-destructive select-text">Couldn't open {name}: {placement.error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
