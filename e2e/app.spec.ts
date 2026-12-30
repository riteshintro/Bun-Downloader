// The app end to end, as a person uses it: real sites, real downloads, real files checked on disk. Needs the internet.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { BIN, DATA, OUT, expect, site, test } from "./app";

test.describe.configure({ mode: "serial" });

const SINTEL =
  "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337" +
  "&tr=udp%3A%2F%2Fexplodie.org%3A6969&xs=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2Fsintel.torrent";

const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: new RegExp(`^${name}`) });
const holds = (page: Page) => page.getByRole("region", { name: "What the link holds" });
const saved = () => readdirSync(OUT, { recursive: true }).map(String);
const seconds = (file: string) =>
  Number(execFileSync(join(BIN, "ffprobe.exe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
const audioCodec = (file: string) =>
  execFileSync(join(BIN, "ffprobe.exe"), ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file]).toString().trim();

async function paste(page: Page, text: string) {
  await section(page, "Downloads").click();
  await page.locator("#link-box").fill(text);
  await page.locator("#link-box").press("Enter");
}

test("it opens on Downloads, and Torrents, Convert and Settings open", async ({ page }) => {
  await expect(page.getByText("Add a download")).toBeVisible();
  await section(page, "Torrents").click();
  await expect(page.getByPlaceholder("Paste a magnet link or a .torrent link")).toBeVisible();
  await section(page, "Convert").click();
  await expect(page.getByRole("button", { name: /Choose files/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  for (const id of ["downloads", "schedule", "torrents", "network"]) await expect(page.locator(`#settings-${id}`)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click(); // back to where Settings was opened from
  await expect(page.getByRole("button", { name: /Choose files/ }).first()).toBeVisible();
});

test("the online browser exits after both idle tabs close", async ({ page }) => {
  await section(page, "YouTube$").click();
  const youtube = await site("www.youtube.com");
  await expect(page.getByText("Opening YouTube…", { exact: true })).toHaveCount(0);
  const browser = youtube.context().browser()!;
  await section(page, "YouTube Music").click();
  expect((await site("music.youtube.com")).context().browser()).toBe(browser);
  await expect(page.getByText("Opening YouTube Music…", { exact: true })).toHaveCount(0);
  await section(page, "Downloads").click();
  await expect.poll(() => browser.isConnected(), { timeout: 40_000 }).toBe(false);
  await expect(page.locator("#link-box")).toBeVisible();
  await section(page, "YouTube$").click();
  expect((await site("www.youtube.com")).context().browser()).not.toBe(browser);
});

test("YouTube plays in the app, and its pages can't use the app", async ({ page }) => {
  await section(page, "YouTube$").click();
  const yt = await site("www.youtube.com");
  await yt.goto("https://www.youtube.com/watch?v=jNQXAC9IVRw", { waitUntil: "commit" });
  await expect(yt.locator("#movie_player .bun-dl")).toBeVisible({ timeout: 60_000 });
  // The app's commands, plugins and files refuse a page from outside.
  const tried = await yt.evaluate(async () => {
    const tauri = (window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: object) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const call = (cmd: string, args?: object) =>
      Promise.race([tauri ? tauri.invoke(cmd, args) : Promise.reject(new Error("none")), new Promise((_, no) => setTimeout(() => no(new Error("no answer")), 5000))]).then(() => "WORKED", () => "refused");
    const file = fetch("http://stream.localhost/file%2FC%3A%5CWindows%5CMedia%5Ctada.wav").then((r) => (r.ok ? "WORKED" : "refused"), () => "refused");
    return Promise.all([call("opened_links"), call("web_url", { site: "youtube" }), call("plugin:clipboard-manager|read_text"), call("plugin:event|emit", { event: "opened", payload: [] }), file]);
  });
  expect(tried).toEqual(["refused", "refused", "refused", "refused", "refused"]);
});

test("ads are taken out of the YouTube player's data, and the shield turns that off", async ({ page }) => {
  // This video has ads. The player keeps the answer it was given.
  const ads = async () => {
    const yt = await site("www.youtube.com");
    await yt.goto("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { waitUntil: "commit" });
    await expect(yt.locator("#movie_player .bun-dl")).toBeVisible({ timeout: 60_000 });
    return yt.evaluate(() => {
      const answer = (window as unknown as { ytInitialPlayerResponse?: { videoDetails?: { videoId: string }; adPlacements?: unknown; adSlots?: unknown } }).ytInitialPlayerResponse;
      return [answer?.videoDetails?.videoId, !!(answer?.adPlacements ?? answer?.adSlots)];
    });
  };
  expect(await ads()).toEqual(["dQw4w9WgXcQ", false]);
  await page.getByRole("button", { name: /Turn the blocker off/ }).click();
  await expect(page.getByRole("button", { name: /Turn the blocker on/ })).toBeVisible();
  await page.waitForTimeout(3000); // the site opens again
  expect(await ads()).toEqual(["dQw4w9WgXcQ", true]);
  await page.getByRole("button", { name: /Turn the blocker on/ }).click();
  await page.waitForTimeout(3000);
  await (await site("www.youtube.com")).goto("https://www.youtube.com/watch?v=jNQXAC9IVRw", { waitUntil: "commit" });
});

test("a format picked in the YouTube player downloads, and plays from the Offline list", async ({ page }) => {
  const yt = await site("www.youtube.com");
  await yt.locator("#movie_player").hover();
  await yt.locator("#movie_player .bun-dl").click();
  await yt.locator(".bun-menu").getByRole("button", { name: "Up to 720p (MP4)" }).click();
  await expect(yt.locator(".bun-menu")).toContainText("Sent to your downloads");
  await page.getByRole("button", { name: "Offline" }).click();
  const library = page.getByRole("region", { name: "Your offline library" });
  const card = library.locator("li", { hasText: "Me at the zoo" });
  await expect(card).toContainText("jawed", { timeout: 180_000 }); // downloaded, and its file read
  await expect.poll(() => card.locator("img").evaluate((i: HTMLImageElement) => i.src.includes("cover") && i.naturalWidth > 0)).toBe(true);
  await card.getByRole("button", { name: /^Play/ }).click();
  const video = page.getByRole("region", { name: "Player" }).locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 }).toBeGreaterThan(1);
  expect(await video.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(15); // the whole 19 s
  await page.getByRole("button", { name: "Stop and close" }).click();
  await page.getByRole("button", { name: "Offline" }).click(); // back to the site
});

test("YouTube Music opens beside YouTube, and Google's sign-in opens in the app", async ({ page }) => {
  await section(page, "YouTube Music").click();
  const music = await site("music.youtube.com");
  await music.goto("https://music.youtube.com/watch?v=lYBUbBu4W08", { waitUntil: "commit" });
  await expect(music.locator("ytmusic-player-bar .bun-dl")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(music.getByRole("textbox", { name: "Email or phone" })).toBeVisible({ timeout: 60_000 });
  expect(new URL(music.url()).hostname).toBe("accounts.google.com");
});

test("several links at once make a list to add", async ({ page }) => {
  await paste(page, "https://www.youtube.com/watch?v=jNQXAC9IVRw https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.tar.gz");
  const list = page.getByRole("region", { name: "Links to add" });
  await expect(list.getByText("2 links")).toBeVisible();
  await expect(list.getByRole("button", { name: "Download 2" })).toBeVisible();
  await list.getByRole("button", { name: "Close" }).click();
  await expect(list).toBeHidden();
});

test("a file link downloads over several connections, and its SHA-256 is checked", async ({ page }) => {
  const release = (await (await fetch("https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest")).json()) as { tag_name: string };
  const sums = await (await fetch(`https://github.com/yt-dlp/yt-dlp/releases/download/${release.tag_name}/SHA2-256SUMS`)).text();
  const sha = sums.split("\n").find((l) => l.trim().endsWith(" yt-dlp.tar.gz"))!.split(/\s+/)[0];
  await paste(page, `https://github.com/yt-dlp/yt-dlp/releases/download/${release.tag_name}/yt-dlp.tar.gz`);
  await holds(page).getByPlaceholder("Paste it to check the file when it finishes").fill(sha);
  await expect(holds(page).getByText("SHA-256: checked when the download finishes")).toBeVisible();
  await holds(page).getByRole("button", { name: /^Download/ }).click();
  await expect(page.locator("li", { hasText: "yt-dlp.tar.gz" }).getByText(/checksum matches/)).toBeVisible({ timeout: 180_000 });
  expect(createHash("sha256").update(readFileSync(join(OUT, "yt-dlp.tar.gz"))).digest("hex")).toBe(sha);
});

test("a YouTube video downloads as Opus sound", async ({ page }) => {
  await paste(page, "https://www.youtube.com/watch?v=jNQXAC9IVRw");
  await expect(holds(page).getByText("Me at the zoo")).toBeVisible({ timeout: 120_000 });
  await holds(page).locator("label", { hasText: /^Opus/ }).click();
  await holds(page).getByRole("button", { name: /^Download/ }).click();
  await expect(page.locator("li", { hasText: "Me at the zoo" }).getByText(/audio\.opus$/)).toBeVisible({ timeout: 240_000 });
  const opus = saved().find((f) => f.endsWith("audio.opus"));
  expect(opus).toBeTruthy();
  expect(seconds(join(OUT, opus!))).toBeGreaterThan(15); // the whole 19 s
});

// Files come from "Convert a recent download": Windows' own file dialog can't be driven, and Tauri won't let a page
// swap out its invoke to fake it.
test("Convert: Same format cuts 0:02–0:06 out of the Opus download without converting it, and MP3 still converts", async ({ page }) => {
  const recent = () => page.getByRole("region", { name: "Convert a recent download" }).getByRole("button", { name: /Me at the zoo.*OPUS/ });
  await section(page, "Convert").click();
  await recent().click();
  await page.getByRole("button", { name: "Same format", exact: true }).click();
  const files = page.getByRole("region", { name: "Files to convert" });
  await expect(files.getByText("Nothing to cut yet")).toBeVisible(); // the Start and End boxes are already open
  await files.getByLabel("Start").fill("0:02");
  await files.getByLabel("End").fill("0:06");
  await expect(files.getByText("Cut to 0:02 – 0:06")).toBeVisible();
  await page.getByRole("button", { name: "Cut 1 file" }).click();
  await expect(page.getByText(/audio \(cut 0\.02–0\.06\)\.opus$/)).toBeVisible({ timeout: 60_000 });
  const clip = saved().find((f) => f.endsWith("audio (cut 0.02–0.06).opus"));
  expect(clip).toBeTruthy();
  expect(seconds(join(OUT, clip!))).toBeCloseTo(4, 0);
  expect(audioCodec(join(OUT, clip!))).toBe("opus"); // the sound as it was: nothing converted

  await page.getByRole("button", { name: "Convert more files" }).click();
  await recent().click();
  await page.getByRole("button", { name: "MP3", exact: true }).click();
  await page.getByRole("button", { name: "Convert 1 file" }).click();
  await expect(page.getByText(/audio\.mp3$/)).toBeVisible({ timeout: 60_000 });
  const mp3 = saved().find((f) => f.endsWith("audio.mp3"));
  expect(mp3).toBeTruthy();
  expect(seconds(join(OUT, mp3!))).toBeGreaterThan(15); // all of it this time
});

test("a picture page goes to gallery-dl, and the picture is saved", async ({ page }) => {
  await paste(page, "https://commons.wikimedia.org/wiki/File:Big_buck_bunny_poster_big.jpg");
  await expect(holds(page).getByText("1 picture")).toBeVisible({ timeout: 120_000 });
  await holds(page).getByRole("button", { name: "Download all" }).click();
  await expect(page.locator("li", { hasText: "Pictures" }).getByText(/^1 picture/)).toBeVisible({ timeout: 240_000 });
  expect(saved().some((f) => /wikimediacommons.+\.jpe?g$/i.test(f))).toBe(true);
});

test("a magnet link lists its files, and one picked file downloads", async ({ page }) => {
  await section(page, "Torrents").click();
  await page.getByPlaceholder("Paste a magnet link or a .torrent link").fill(SINTEL);
  await page.getByRole("button", { name: "Fetch" }).click();
  const card = page.getByRole("region", { name: "The torrent's files" });
  await expect(card.getByText("Sintel.en.srt")).toBeVisible({ timeout: 150_000 });
  await card.getByRole("checkbox", { name: "All files" }).uncheck();
  await card.getByRole("checkbox", { name: "Sintel.en.srt" }).check();
  await card.getByRole("button", { name: /^Download/ }).click();
  await expect(page.locator("li", { hasText: "Sintel" }).getByText(/^Finished/)).toBeVisible({ timeout: 300_000 });
  // Only the picked file is left: none of the others librqbit makes on the way.
  expect(readdirSync(join(OUT, "Sintel"))).toEqual(["Sintel.en.srt"]);
});

// The player, with films and songs made here: no internet needed.
test("the offline player: next, repeat, captions, chapters, and a video goes on where it was left", async ({ page }) => {
  const ffmpeg = (...args: string[]) => execFileSync(join(BIN, "ffmpeg.exe"), ["-v", "error", "-y", ...args], { cwd: OUT });
  const sound = (seconds: number) => ["-f", "lavfi", "-i", `sine=frequency=220:duration=${seconds}`];
  writeFileSync(join(OUT, "a.srt"), "1\n00:00:00,000 --> 00:00:29,000\nHello captions\n");
  writeFileSync(join(OUT, "a.txt"), ";FFMETADATA1\nartist=Test Channel\n" + [["Intro", 0, 10], ["The middle", 10, 30]].map(([t, a, b]) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${a}\nEND=${b}\ntitle=${t}\n`).join(""));
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15:duration=30", ...sound(30), "-i", "a.srt", "-i", "a.txt", "-map", "0", "-map", "1", "-map", "2", "-map_metadata", "3", "-c:v", "libopenh264", "-c:a", "aac", "-c:s", "mov_text", "Film one.mp4");
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15:duration=8", ...sound(8), "-c:v", "libopenh264", "-c:a", "aac", "Film two.mp4");
  ffmpeg("-f", "lavfi", "-i", "color=orange:size=200x200", "-frames:v", "1", "art.jpg");
  for (const n of ["one", "two", "three"]) ffmpeg(...sound(4), "-i", "art.jpg", "-map", "0", "-map", "1", "-c:v", "copy", "-metadata", "artist=Test Band", `Song ${n}.mp3`);
  const names = ["Film one.mp4", "Film two.mp4", "Song one.mp3", "Song two.mp3", "Song three.mp3"];
  await page.evaluate(({ dir, names }) => {
    const kept = JSON.parse(localStorage.getItem("yt-downloader")!);
    kept.state.library = names.map((n, i) => ({ id: `made-${i}`, file: `${dir}\\${n}`, url: "https://www.youtube.com/watch?v=made", title: n.slice(0, -4), audio: n.endsWith("mp3"), addedAt: 100 - i }));
    localStorage.setItem("yt-downloader", JSON.stringify(kept));
    location.reload();
  }, { dir: OUT, names });
  await page.locator("#link-box").waitFor();
  await section(page, "YouTube$").click();
  await page.getByRole("button", { name: "Offline" }).click();

  // What the files say, and covers out of them, kept on the PC.
  const library = page.getByRole("region", { name: "Your offline library" });
  const film = library.locator("li", { hasText: "Film one" });
  await expect(film).toContainText("Test Channel");
  await expect(film).toContainText("0:30");
  await expect.poll(() => names.every((_, i) => existsSync(join(DATA, "covers", `made-${i}.jpg`)))).toBe(true);
  await expect.poll(() => film.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  const player = page.getByRole("region", { name: "Player" });
  const media = player.locator("video");
  const at = () => media.evaluate((v: HTMLVideoElement) => v.currentTime);
  const to = (t: number) => media.evaluate((v: HTMLVideoElement, t) => void (v.currentTime = t), t);
  await film.getByRole("button", { name: /^Play/ }).click();
  await expect.poll(at).toBeGreaterThan(0.5);
  await expect(player.getByText("Hello captions")).toBeVisible();
  await expect(player.getByText("Test Channel · Intro")).toBeVisible();
  await to(9);
  await page.keyboard.press("l");
  await expect(player.getByText("Test Channel · The middle")).toBeVisible();

  // Full screen, also with a YouTube page open beside the app's own (WebView2 refuses the usual way then).
  const fills = () => media.evaluate((v: HTMLVideoElement) => v.clientWidth === screen.width && v.clientHeight === screen.height);
  await page.keyboard.press("f");
  await expect.poll(fills).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(fills).toBe(false);
  await expect(player.getByRole("heading", { name: "Now playing" })).toBeVisible();

  // The bar goes on playing in the other tabs; closing keeps the place.
  await section(page, "Downloads").click();
  const before = await at();
  await expect.poll(at).toBeGreaterThan(before);
  expect(await media.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  await to(14);
  await player.getByRole("button", { name: "Stop and close" }).click();
  await expect(player).toHaveCount(0);
  await section(page, "YouTube$").click();
  await expect(film).toContainText("0:14 watched");
  await film.getByRole("button", { name: /^Play/ }).click();
  await expect.poll(at).toBeGreaterThan(13.5);

  // Its end: the countdown can be canceled; else the next one starts.
  await to(29);
  await player.getByRole("button", { name: "Cancel" }).click();
  await player.getByRole("button", { name: "Play again" }).first().click();
  await expect.poll(at).toBeLessThan(10);
  await to(29);
  await expect(player.getByText(/^Up next in/)).toBeVisible();
  await expect(player.getByText("2 of 2 videos")).toBeVisible({ timeout: 15_000 });
  await expect.poll(at).toBeGreaterThan(0.5);
  await player.getByRole("button", { name: "Stop and close" }).click();

  // Songs follow each other in the bar; repeating one stays on it.
  await library.getByRole("button", { name: /^Songs/ }).click();
  await library.getByRole("button", { name: "Play all" }).click();
  await expect(player.getByText("Song one")).toBeVisible();
  await expect(player.getByText("Song two")).toBeVisible({ timeout: 15_000 });
  await player.getByRole("button", { name: "Repeat is off" }).click();
  await player.getByRole("button", { name: "Repeats the queue" }).click();
  await to(3.5);
  await expect.poll(at).toBeLessThan(2);
  await expect(player.getByText("Song two")).toBeVisible();
  await player.getByRole("button", { name: "Repeats this one" }).click();
  await player.getByRole("button", { name: "Stop and close" }).click();

  // A file that is gone is hidden, and says so.
  rmSync(join(OUT, "Song two.mp3"));
  await section(page, "Downloads").click();
  await section(page, "YouTube$").click();
  await library.getByRole("button", { name: /^Songs/ }).click();
  await expect(library.getByText("1 download hidden")).toBeVisible();
  await expect(library.locator("li")).toHaveCount(2);
  await page.getByRole("button", { name: "Offline" }).click(); // back to the site
});

test("one sound at a time: YouTube or the offline player", async ({ page }) => {
  await section(page, "YouTube$").click();
  const yt = await site("www.youtube.com");
  await yt.goto("https://www.youtube.com/watch?v=aqz-KE-bpKQ", { waitUntil: "commit" });
  const paused = () => yt.locator("#movie_player video").evaluate((v: HTMLVideoElement) => v.paused);
  const playYt = () => yt.locator("#movie_player video").evaluate((v: HTMLVideoElement) => ((v.muted = false), v.play()));
  await yt.locator("#movie_player video").waitFor({ state: "attached", timeout: 60_000 });
  await playYt();
  await expect.poll(paused).toBe(false);
  await page.getByRole("button", { name: "Offline" }).click();
  await page.getByRole("region", { name: "Your offline library" }).getByRole("button", { name: "Play Film one" }).click();
  const player = page.getByRole("region", { name: "Player" });
  const own = () => player.locator("video").evaluate((v: HTMLVideoElement) => v.paused);
  await expect.poll(own).toBe(false);
  await expect.poll(paused).toBe(true);
  await page.waitForTimeout(3000);
  expect([await own(), await paused()]).toEqual([false, true]);
  // The hidden site starts by itself, as YouTube does with its next video: the film goes on.
  await playYt();
  await expect.poll(paused).toBe(true);
  expect(await own()).toBe(false);
  // On screen, beside the bar, it is the user who starts it: the film stops.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Offline" }).click();
  await playYt();
  await expect.poll(own).toBe(true);
  expect(await paused()).toBe(false);
  await player.getByRole("button", { name: "Stop and close" }).click();
  await yt.goto("https://www.youtube.com/", { waitUntil: "commit" });
});

test("a torrent's film plays in the app while it downloads, and Cancel deletes it", async ({ page }) => {
  await section(page, "Torrents").click();
  await page.getByPlaceholder("Paste a magnet link or a .torrent link").fill(SINTEL);
  await page.getByRole("button", { name: "Fetch" }).click();
  const card = page.getByRole("region", { name: "The torrent's files" });
  await expect(card.getByText("Sintel.mp4")).toBeVisible({ timeout: 150_000 });
  await card.getByRole("checkbox", { name: "All files" }).uncheck();
  await card.getByRole("checkbox", { name: "Sintel.mp4" }).check();
  await card.getByRole("button", { name: /^Download/ }).click();
  const row = page.locator("li").filter({ has: page.getByRole("button", { name: "Watch now" }) });
  await row.getByRole("button", { name: "Watch now" }).click({ timeout: 150_000 });
  const player = page.getByRole("dialog", { name: "Watching Sintel.mp4" });
  await expect(player).toBeVisible();
  // It plays: the picture is there and time moves on. Slow when the test before this one just left the same torrent:
  // its peers take a while to come back.
  await expect.poll(() => player.locator("video").evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 240_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => player.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 }).toBeGreaterThan(1);
  await player.getByRole("button", { name: "Close" }).click();
  await row.getByRole("button", { name: "Cancel and delete its files" }).click();
  await expect(page.locator("li", { hasText: "Sintel" }).getByText("Canceled", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => existsSync(join(OUT, "Sintel", "Sintel.mp4")), { timeout: 30_000 }).toBe(false);
  expect(existsSync(join(OUT, "Sintel", "Sintel.en.srt"))).toBe(true); // the earlier download's file stays
});

test("a live stream records, and Stop and save makes a playable MP4", async ({ page }) => {
  await paste(page, "https://www.youtube.com/@aljazeeraenglish/live");
  await expect(holds(page).getByText("LIVE", { exact: true })).toBeVisible({ timeout: 120_000 });
  await holds(page).locator("label", { hasText: /^720p/ }).click();
  await holds(page).getByRole("button", { name: "Record" }).click();
  const row = page.locator("li", { hasText: "Live recording" });
  await expect(row.getByText(/^Recording live · /)).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(20_000);
  await row.getByRole("button", { name: "Stop and save" }).click();
  await expect(row.getByText(/\.mp4$/)).toBeVisible({ timeout: 120_000 });
  const mp4 = saved().find((f) => f.endsWith(".mp4") && !f.endsWith(".part"));
  expect(mp4).toBeTruthy();
  expect(seconds(join(OUT, mp4!))).toBeGreaterThan(8);
  expect(saved().some((f) => f.endsWith(".mp4.part"))).toBe(false);
});

// yt-dlp needs seconds to start, and an exe replaced meanwhile crashed the download (up to 1.2.0). Twelve short videos
// from a page on this PC keep one starting all the time while the update runs.
test("yt-dlp updates while videos download, and every one of them finishes", async ({ page }) => {
  const [exe, old] = [join(DATA, "bin", "yt-dlp.exe"), join(BIN, "yt-dlp.exe")];
  const same = () => readFileSync(exe).equals(readFileSync(old));
  const goBack = () => {
    try {
      copyFileSync(old, exe); // the bundled, older one again
      return true;
    } catch {
      return false; // one still runs
    }
  };
  await expect.poll(goBack, { timeout: 120_000 }).toBe(true);
  const film = join(OUT, "film.mkv");
  execFileSync(join(BIN, "ffmpeg.exe"), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=128x72", "-c:v", "mpeg4", film]);
  const bytes = readFileSync(film);
  const server = createServer((q, r) => {
    const name = q.url!.slice(1);
    if (name.endsWith(".mp4")) r.writeHead(200, { "content-type": "video/mp4", "content-length": bytes.length }).end(q.method === "HEAD" ? undefined : bytes);
    else r.writeHead(200, { "content-type": "text/html" }).end(`<title>${name}</title><video src="/${name}.mp4"></video>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const names = Array.from({ length: 12 }, (_, i) => `short${i + 1}x`);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator("div", { has: page.getByText("Video engine (yt-dlp)", { exact: true }) }).last().getByRole("button", { name: "Check for update" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await paste(page, names.map((n) => `${site}/${n}`).join(" "));
    await page.getByRole("region", { name: "Links to add" }).getByRole("button", { name: "Download 12" }).click();
    await Promise.all([
      expect.poll(() => names.filter((n) => saved().some((f) => f.startsWith(n) && f.endsWith(".mp4"))), { timeout: 240_000 }).toEqual(names),
      expect(page.getByText("The video engine is up to date")).toBeVisible({ timeout: 300_000 }),
    ]);
    test.skip(same(), "The bundled yt-dlp is the newest one: nothing was replaced");
    expect(existsSync(join(DATA, "bin", "update"))).toBe(false);
  } finally {
    server.close();
  }
});
