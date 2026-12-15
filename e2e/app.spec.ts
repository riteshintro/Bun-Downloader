// The app end to end, as a person uses it: real sites, real downloads, real files checked on disk. Needs the internet.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { BIN, OUT, expect, test } from "./app";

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
  const recent = () => page.getByRole("region", { name: "Convert a recent download" }).getByRole("button", { name: /Me at the zoo/ });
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
  // It plays: the picture is there and time moves on.
  await expect.poll(() => player.locator("video").evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 120_000 }).toBeGreaterThanOrEqual(2);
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
