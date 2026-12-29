// Microsoft Store screenshots from the dev preview (`bun run dev`, whose fake backend needs no tools or network), at
// 1280×720 shown at 150%: 1920×1080 PNGs, as Partner Center wants. The samples are free films (Blender's open movies),
// made-up titles and drawn pictures: no other product's name or artwork (but the app's own tabs name YouTube).
// Run `bun run dev`, then: node scripts/screenshots.ts  ->  store-screenshots/{dark,light}/
// (Node, not Bun: Bun can't start the browser through Playwright's pipe.) The order matches the screenshot captions in
// store/README.md; 09 and 10 are for the website, whose docs/shot-*.png are the dark ones. Uses the Edge that comes with Windows.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";

const APP = "http://localhost:1420";
const OUT = join(import.meta.dirname, "..", "store-screenshots");

// Drawn 16:9 pictures.
const svg = ([a, b]: [string, string], body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="s" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="160" height="90" fill="url(#s)"/>${body}</svg>`;
const uri = (s: string) => `data:image/svg+xml,${encodeURIComponent(s)}`;
const stars = [[12, 10], [30, 22], [52, 8], [96, 14], [118, 6], [140, 20], [70, 26]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".8" fill="#fff"/>`).join("");
const towers = [[0, 34, 50], [22, 26, 38], [46, 30, 58], [74, 22, 44], [94, 28, 62], [120, 18, 40], [136, 24, 52]]
  .map(([x, w, h]) => {
    let s = `<rect x="${x}" y="${90 - h}" width="${w}" height="${h}" fill="#12172b"/>`;
    for (let wy = 96 - h; wy < 84; wy += 8)
      for (let wx = x + 4; wx < x + w - 4; wx += 7) if ((wx * 7 + wy * 3) % 5 < 3) s += `<rect x="${wx}" y="${wy}" width="3" height="4" fill="#ffd56b" opacity=".85"/>`;
    return s;
  })
  .join("");
const keys = Array.from({ length: 16 }, (_, i) => `<rect x="${i * 10 + 0.5}" y="62" width="9" height="28" fill="#f5f0ea"/>${[0, 1, 3, 4, 5].includes(i % 7) ? `<rect x="${i * 10 + 7}" y="62" width="5" height="16" fill="#1c1020"/>` : ""}`).join("");
const tiles = Array.from({ length: 40 }, (_, i) => {
  const x = (i % 8) * 20, y = Math.floor(i / 8) * 20;
  return `<rect x="${x}" y="${y}" width="20" height="20" fill="#fbfcfe" stroke="#c9d6ea" stroke-width=".5"/><circle cx="${x + 10}" cy="${y + 10}" r="5" fill="none" stroke="#1f4e9c" stroke-width="1.5"/><path d="M${x + 10} ${y + 1}v4M${x + 10} ${y + 15}v4M${x + 1} ${y + 10}h4M${x + 15} ${y + 10}h4" stroke="#1f4e9c" stroke-width="1.5"/>`;
}).join("");
const pines = [[14, 40, "#2f6b3a"], [34, 30, "#3d7d45"], [58, 44, "#2f6b3a"], [84, 26, "#4a8c50"], [108, 38, "#2f6b3a"], [132, 30, "#3d7d45"], [152, 42, "#2f6b3a"]]
  .map(([x, y, c]) => `<path d="M${x} ${y}l12 22h-24zm0 12 14 26h-28z" fill="${c}"/>`)
  .join("");
const blooms = [[14, 70, "#ff6f91"], [30, 80, "#ffc75f"], [48, 66, "#845ec2"], [64, 78, "#ff6f91"], [82, 68, "#ffc75f"], [98, 82, "#ff9671"], [116, 70, "#845ec2"], [134, 80, "#ff6f91"], [150, 68, "#ffc75f"]]
  .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="4" fill="${c}"/><circle cx="${x}" cy="${y}" r="1.4" fill="#fff6c9"/>`)
  .join("");
const ART = {
  aurora: svg(["#06142e", "#17405f"], `${stars}<path d="M0 46C40 14 84 52 160 22v14C92 62 44 28 0 60Z" fill="#3ee0a1" opacity=".55"/><path d="M0 34C50 6 96 40 160 10v8C100 46 52 18 0 44Z" fill="#2bc4d8" opacity=".35"/><path d="M0 90V64l30-18 25 19 30-27 30 28 25-16 20 10v30Z" fill="#0a1626"/>`),
  rocket: svg(["#0b1a33", "#2a4a7a"], `${stars}<circle cx="130" cy="20" r="8" fill="#f3f0d7"/><rect y="78" width="160" height="12" fill="#14243d"/><rect x="62" y="74" width="36" height="4" rx="1" fill="#5c6f8f"/><path d="M76 72q4 16 8 0z" fill="#ffb347"/><path d="M74 62l-7 11 7-2zM86 62l7 11-7-2z" fill="#d9534f"/><path d="M74 72V36q6-20 12 0v36z" fill="#e9edf5"/><circle cx="80" cy="44" r="3" fill="#4a90d9"/>`),
  harbour: svg(["#ff8a5c", "#ffd27a"], `<circle cx="80" cy="54" r="16" fill="#fff2c4" opacity=".9"/><path d="M0 52h18v-8h6v8h10V40h8v12h70v-6h8v6h40v6H0z" fill="#7a3f3f" opacity=".5"/><rect y="58" width="160" height="32" fill="#2c4f7c"/><path d="M60 64h40M66 70h28M72 76h16" stroke="#ffd9a0" stroke-width="1.5" opacity=".7"/><path d="M28 66h26l-4 6H32z" fill="#1d2b44"/><path d="M41 66V48l10 16z" fill="#f4f1ea"/>`),
  city: svg(["#1b2140", "#6b4f9a"], `${stars}${towers}`),
  jazz: svg(["#3a1c4f", "#8a3f73"], `<g fill="#ffd9f0"><circle cx="50" cy="40" r="4"/><rect x="53" y="18" width="1.6" height="22"/><circle cx="72" cy="34" r="4"/><rect x="75" y="12" width="1.6" height="22"/><rect x="53" y="12" width="23.6" height="3" transform="rotate(-15 64 14)"/><circle cx="110" cy="30" r="4"/><rect x="113" y="10" width="1.6" height="20"/></g>${keys}`),
  bread: svg(["#f3d2a2", "#d8975a"], `<rect y="70" width="160" height="20" fill="#8a5a33"/><ellipse cx="80" cy="60" rx="42" ry="16" fill="#b8692c"/><ellipse cx="80" cy="54" rx="38" ry="15" fill="#d98e44"/><path d="M58 50l10 8M74 46l10 8M90 46l10 8" stroke="#f6c98a" stroke-width="3" stroke-linecap="round"/>`),
  tram: svg(["#87b8e8", "#fde2b8"], `<path d="M0 14 160 4" stroke="#333" stroke-width=".6"/><path d="M0 64 160 40v50H0z" fill="#c9b8a6"/><path d="M0 70 160 46" stroke="#6d6258" stroke-width="1.5"/><g transform="rotate(-8.5 80 50)"><rect x="52" y="30" width="56" height="30" rx="4" fill="#f2c230"/><rect x="56" y="34" width="10" height="10" rx="1" fill="#5b88b5"/><rect x="70" y="34" width="10" height="10" rx="1" fill="#5b88b5"/><rect x="84" y="34" width="10" height="10" rx="1" fill="#5b88b5"/><rect x="98" y="34" width="6" height="10" rx="1" fill="#5b88b5"/><rect x="52" y="52" width="56" height="4" fill="#e6e1d6"/><path d="M80 30V12" stroke="#333" stroke-width="1.2"/></g><rect y="10" width="26" height="60" fill="#e9d6c0"/><rect x="134" width="26" height="46" fill="#d9c2a7"/>`),
  tiles: svg(["#f4f7fb", "#f4f7fb"], tiles),
  lake: svg(["#8ec5ea", "#e3f2fb"], `<path d="M0 60 35 22l25 28 30-35 35 37 35-22v30z" fill="#6c7f99"/><path d="M35 22l-8 9 6-2 4 3zm55-7-9 11 7-2 4 3 6-2z" fill="#fff"/><rect y="60" width="160" height="30" fill="#4f8fbf"/><path d="M0 60 35 82l25-12 30 18 35-16 35 8V60z" fill="#6c7f99" opacity=".35"/>`),
  desert: svg(["#f9d38a", "#f4a261"], `<circle cx="118" cy="28" r="12" fill="#fff4d6"/><path d="M0 66q40-20 80-2t80-6v32H0z" fill="#e9925a"/><path d="M0 78q50-14 100 0t60-4v16H0z" fill="#d97a43"/>`),
  forest: svg(["#cfe8c4", "#f3f8e9"], `${pines}<rect y="84" width="160" height="6" fill="#5b8c4e"/>`),
  beach: svg(["#79d0f2", "#c9f0ff"], `<circle cx="34" cy="22" r="9" fill="#fff6c9"/><rect y="50" width="160" height="16" fill="#1f9bd1"/><path d="M0 62q80-10 160 2v26H0z" fill="#f1d39a"/><path d="M120 76q-2-18 6-30" stroke="#8a5a33" stroke-width="3" fill="none"/><path d="M126 46q-14-6-22 2q10-2 22-2zm0 0q12-8 22 0q-10-2-22 0zm0 0q-4-12 6-16q-4 8-6 16z" fill="#2e8b57"/>`),
  flowers: svg(["#ffd1dc", "#fff1e6"], `<path d="M0 56q80-12 160 0v34H0z" fill="#7cb342"/>${blooms}`),
};
const GALLERY = [ART.tram, ART.tiles, ART.city, ART.harbour, ART.beach, ART.flowers, ART.desert, ART.forest];

const now = Date.now();
const DAY = 86_400_000;
const ITEMS = [
  { id: "v1", url: "https://vimeo.com/76979871", title: "Northern lights over Lofoten: 4K timelapse", thumbnail: uri(ART.aurora), site: "vimeo.com", preset: "best", status: "downloading", percent: 64.2, speed: "6.84MiB/s", eta: "00:21", size: "1.21GiB", addedAt: 9 },
  { id: "v2", url: "https://www.dailymotion.com/video/harbour-live", title: "Live: sunset over the harbour", thumbnail: uri(ART.harbour), site: "dailymotion.com", preset: "best", live: true, liveSince: now - 754_000, status: "downloading", percent: 0, size: "214 MB", addedAt: 8 },
  { id: "f1", kind: "file", url: "https://mirror.example.org/linux/distro-24.04-desktop-amd64.iso", title: "distro-24.04-desktop-amd64.iso", site: "mirror.example.org", status: "downloading", percent: 37.4, speed: "11.8 MB/s", eta: "2:41", size: "5.7 GB", conns: 8, addedAt: 7 },
  { id: "g1", kind: "gallery", url: "https://imgur.com/a/lisbon", title: "Lisbon street photography", thumbnail: uri(ART.tram), site: "imgur.com", status: "downloading", percent: 46, images: 23, total: 50, addedAt: 6 },
  { id: "v3", url: "https://soundcloud.com/night-keys/late-night-jazz", title: "Late-night jazz piano for focus", thumbnail: uri(ART.jazz), site: "soundcloud.com", preset: "mp3", status: "processing", percent: 100, size: "164 MB", addedAt: 5 },
  { id: "v4", url: "https://vimeo.com/90210", title: "How bread is made: a short documentary", thumbnail: uri(ART.bread), site: "vimeo.com", preset: "1080p", status: "done", percent: 100, size: "412 MB", file: "C:\\Users\\you\\Downloads\\Video\\How bread is made.mp4", addedAt: 4 },
  { id: "g2", kind: "gallery", url: "https://www.flickr.com/photos/x/albums/1", title: "Mountain lakes of Patagonia", thumbnail: uri(ART.lake), site: "flickr.com", status: "done", percent: 100, images: 36, file: "C:\\Users\\you\\Downloads\\Pictures\\flickr\\Mountain lakes of Patagonia", addedAt: 3 },
  { id: "f2", kind: "file", url: "https://mirror.example.org/fonts/fonts-2.0.zip", title: "fonts-2.0.zip", site: "mirror.example.org", status: "done", percent: 100, size: "18 MB", file: "C:\\Users\\you\\Downloads\\Archives\\fonts-2.0.zip", verified: true, unpacked: "C:\\Users\\you\\Downloads\\Archives\\fonts-2.0", addedAt: 2 },
  // Torrents: Blender's open films. "11" is the one the fake backend reports as sharing.
  { id: "t1", kind: "torrent", url: "magnet:?xt=urn:btih:6a9759bffd5c0af65319979fb7832189f4f3c35d&dn=Elephants+Dream", title: "Elephants Dream", hash: "6a9759bffd5c0af65319979fb7832189f4f3c35d", status: "downloading", percent: 64.2, speed: "3.4 MB/s", bps: 3_565_158, eta: "0:38", size: "129 MB", peers: 12, started: true, addedAt: 10,
    files: [{ i: 0, path: "Elephants Dream.mp4", size: 129_000_000 }, { i: 1, path: "Elephants Dream.en.srt", size: 9_412 }, { i: 2, path: "Extras/making-of.txt", size: 21_300 }], fileDone: [82_000_000, 9_412, 0] },
  { id: "t2", kind: "torrent", url: "magnet:?xt=urn:btih:c9e15763f722f23e98a29decdfae341b98d53056&dn=Cosmos+Laundromat", title: "Cosmos Laundromat", hash: "c9e15763f722f23e98a29decdfae341b98d53056", status: "downloading", percent: 21.5, speed: "1.9 MB/s", bps: 1_992_294, eta: "1:32", size: "220 MB", peers: 7, started: true, addedAt: 9.5,
    files: [{ i: 0, path: "Cosmos Laundromat.mp4", size: 220_000_000 }], fileDone: [47_300_000] },
  { id: "11", kind: "torrent", url: "magnet:?xt=urn:btih:209c8226b299b308beaf2b9cd3fb49212dbd13ec&dn=Tears+of+Steel", title: "Tears of Steel", hash: "209c8226b299b308beaf2b9cd3fb49212dbd13ec", status: "done", percent: 100, size: "571 MB", file: "C:\\Users\\you\\Downloads\\Tears of Steel", started: true, addedAt: -2,
    files: [{ i: 0, path: "tears_of_steel_1080p.webm", size: 598_000_000 }, { i: 1, path: "tears_of_steel.en.srt", size: 12_400 }] },
];
const OPTS = { target: "to-mp4", res: "orig", size: "balanced", fitMB: 25, quality: "high", loud: false };
const done = (id: string, source: string, file: string, outBytes: number, ago: number, opts = {}) =>
  ({ id, source, title: source.split("\\").pop()!.replace(/\.\w+$/, ""), opts: { ...OPTS, ...opts }, status: "done", percent: 100, file, outBytes, archived: true, addedAt: now - ago, doneAt: now - ago });
const CONVERSIONS = [ // oldest first: "Earlier" lists the newest first
  done("c3", "C:\\Users\\you\\Downloads\\Northern lights over Lofoten.webm", "C:\\Users\\you\\Downloads\\Northern lights over Lofoten.mp4", 512_000_000, 3 * DAY),
  done("c2", "C:\\Users\\you\\Downloads\\Late-night jazz piano for focus.webm", "C:\\Users\\you\\Downloads\\Late-night jazz piano for focus.mp3", 164_000_000, DAY, { target: "to-mp3" }),
  done("c1", "C:\\Users\\you\\Videos\\Holiday trip 2026.mkv", "C:\\Users\\you\\Videos\\Holiday trip 2026 (cut 0.15–2.30).mkv", 41_800_000, DAY / 4, { target: "keep", trim: { start: 15, end: 150 } }),
];
const INFO = { webpage_url: "https://vimeo.com/824804225", webpage_url_domain: "vimeo.com", title: "How rockets land themselves: the physics of propulsive landing", channel: "Science Explained", thumbnail: uri(ART.rocket) };
const COVERS: Record<string, string> = { v1: uri(ART.rocket), v3: uri(ART.tram), v4: uri(ART.forest) };
const PICTURES = GALLERY.map((_, i) => `https://i.imgur.com/alfama-${i + 1}.jpg`);
const SINTEL = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel";

// Sample data into the app, and the fake backend answering with it: no clipboard link, the video and album above.
async function setUp(page: Page) {
  await page.route("https://i.imgur.com/**", (route) => {
    const i = Number(/alfama-(\d+)/.exec(route.request().url())?.[1] ?? 1) - 1;
    return route.fulfill({ contentType: "image/svg+xml", body: GALLERY[i] ?? GALLERY[0] });
  });
  await page.goto(APP);
  await page.locator("#link-box").waitFor();
  await page.evaluate(async (d) => {
    const { useStore } = await import("/src/lib/store.ts");
    const library = useStore.getState().library.map((t) => ({ ...t, thumbnail: d.covers[t.id] ?? t.thumbnail })); // the fake backend's
    useStore.setState({ items: d.items, conversions: d.conversions, staged: [], library } as never);
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: any, o?: unknown) => Promise<any> } }).__TAURI_INTERNALS__;
    const real = tauri.invoke;
    tauri.invoke = async (cmd, args, o) => {
      if (cmd === "plugin:clipboard-manager|read_text") return "";
      const r = await real(cmd, args, o);
      if (cmd !== "plugin:shell|execute" || r.code !== 0) return r;
      if (args.program === "gallery-dl")
        return { ...r, stdout: JSON.stringify([[2, { category: "imgur", album: { title: "Alfama, Lisbon: a walk in pictures" } }], ...d.pictures.map((u: string) => [3, u, {}])]) };
      const info = args.args.includes("-J") ? JSON.parse(r.stdout) : undefined;
      return info && !info._type && !info.is_live ? { ...r, stdout: JSON.stringify({ ...info, ...d.info }) } : r;
    };
  }, { items: ITEMS, conversions: CONVERSIONS, info: INFO, pictures: PICTURES, covers: COVERS });
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 1500 }).catch(() => {}); // the fake clipboard's first link
}

const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
// No hover, no focus ring, transitions done.
const settle = async (page: Page) => {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(600);
};
// An empty link box, or the sponsor-segments setting, would show other products' names: those screens scroll past.
const scrollTo = (target: Locator) => target.first().evaluate((el) => el.scrollIntoView({ block: "start" }));

async function shots(page: Page, dir: string) {
  const shot = async (name: string) => {
    await settle(page);
    await page.screenshot({ path: join(dir, `${name}.png`) });
    console.log(`  ${name}.png`);
  };
  const holds = page.getByRole("region", { name: "What the link holds" });

  await section(page, "Downloads");
  await page.locator("#link-box").fill(INFO.webpage_url);
  await page.locator("#link-box").press("Enter");
  await holds.getByText("How rockets land themselves").waitFor();
  await shot("01-download");

  await page.locator("#link-box").fill("https://imgur.com/a/alfama");
  await page.locator("#link-box").press("Enter");
  await holds.getByText("Alfama, Lisbon").waitFor();
  await shot("02-images");

  await section(page, "Torrents");
  await page.getByPlaceholder("Paste a magnet link or a .torrent link").fill(SINTEL);
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("region", { name: "The torrent's files" }).getByText("Sintel.mp4").waitFor();
  await shot("03-torrents");

  await section(page, "Convert");
  await page.getByRole("button", { name: /Choose files/ }).first().click();
  const files = page.getByRole("region", { name: "Files to convert" });
  await files.getByText("Interview 4K.mov").waitFor();
  await files.getByRole("button", { name: "Remove from list" }).nth(2).click(); // the two videos: the music can't be MP4
  await page.getByRole("button", { name: "MP4", exact: true }).click();
  await files.getByText("Reading file…").first().waitFor({ state: "detached" });
  await shot("04-convert");

  await page.getByRole("button", { name: "Same format", exact: true }).click();
  await files.getByLabel("Start").nth(0).fill("0:15");
  await files.getByLabel("End").nth(0).fill("2:30");
  await files.getByLabel("Start").nth(1).fill("1:05");
  await files.getByLabel("End").nth(1).fill("3:40");
  await files.getByText("Cut to 1:05 – 3:40").waitFor();
  await shot("05-cut");

  await section(page, "Downloads");
  await holds.getByRole("button", { name: "Close" }).click();
  await scrollTo(page.getByRole("heading", { name: "Downloads", exact: true }));
  await shot("06-downloads");

  await page.evaluate(async () => {
    const { useStore } = await import("/src/lib/store.ts");
    useStore.getState().setSettings({ speedLimit: 5 * 1024 * 1024, scheduleOn: true, sortFolders: true, unpack: true });
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await scrollTo(page.locator("#settings-schedule")); // schedule, torrent sharing and proxy
  await shot("07-settings");

  await page.getByRole("button", { name: "Back" }).click();
  await section(page, "Convert");
  await page.getByRole("button", { name: "Clear all" }).click();
  await page.getByRole("heading", { name: "What do you want to make?" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot("08-convert-start");

  // The offline player. The fake backend's videos are silence without a picture: a drawn one stands in for it.
  await section(page, "YouTube$");
  await page.getByRole("button", { name: "Offline" }).click();
  await page.getByRole("button", { name: /^Play How rockets/ }).click();
  const player = page.getByRole("region", { name: "Player" });
  await player.locator("video").evaluate((v: HTMLVideoElement, picture) => { v.poster = picture; v.currentTime = 296; }, uri(ART.rocket));
  await player.locator("video").hover(); // its controls
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(dir, "09-video-player.png") });
  console.log("  09-video-player.png");
  await player.getByRole("button", { name: "Stop and close" }).click();
  await section(page, "YouTube Music");
  await page.getByRole("button", { name: "Offline" }).click();
  await page.getByRole("button", { name: /^Play Paper lanterns/ }).click();
  await player.locator("video").evaluate((v: HTMLVideoElement) => { v.currentTime = 64; });
  await page.keyboard.press("Escape"); // the bar, with the library above it
  await shot("10-music");
}

const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const theme of ["dark", "light"] as const) {
    const dir = join(OUT, theme);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    console.log(`${theme}:`);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, colorScheme: theme });
    const page = await context.newPage();
    await setUp(page);
    await shots(page, dir);
    await context.close();
  }
} finally {
  await browser.close();
}
