// The real app under test. It is built with its own identity (src-tauri/tauri.e2e.conf.json), so its data, history and
// settings are never the installed app's; they are wiped before every run. Playwright drives its WebView2 window over
// the Chrome DevTools Protocol, as Microsoft documents for testing WebView2 apps.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, test as base, type Page } from "@playwright/test";

const ROOT = resolve(import.meta.dirname, "..");
const EXE = join(ROOT, "src-tauri", "target", "debug", "bundownloader.exe");
export const BIN = join(ROOT, "src-tauri", "resources", "bin");
export const DATA = join(process.env.LOCALAPPDATA ?? "", "com.ytdownloader.app.e2e"); // the test app's own data only
export const OUT = join(tmpdir(), "bundownloader-e2e"); // where the test app saves its downloads
const PORT = 9444;

export const test = base.extend<{ page: Page }, { app: Page }>({
  app: [
    async ({}, use) => {
      // Windows keeps the folder locked for a moment after an earlier run's app closes. rmSync doesn't wait for that.
      await rm(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      rmSync(OUT, { recursive: true, force: true });
      mkdirSync(OUT, { recursive: true });
      if (existsSync(BIN)) cpSync(BIN, join(DATA, "bin"), { recursive: true }); // else the app downloads its tools first
      const proc = spawn(EXE, [], {
        env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
        stdio: "ignore",
      });
      let browser;
      for (let i = 0; !browser && i < 120; i++) {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => new Promise<undefined>((r) => setTimeout(r, 500)));
      }
      if (!browser) throw new Error("The app's window never opened");
      const context = browser.contexts()[0];
      const page = context.pages()[0] ?? (await context.waitForEvent("page"));
      await page.locator("#link-box").waitFor({ timeout: 120_000 }); // its tools are ready
      // Downloads go to a test folder: Settings picks one with a Windows dialog, which Playwright can't drive.
      await page.evaluate((dir) => {
        localStorage.setItem("yt-downloader", JSON.stringify({ state: { settings: { dir } }, version: 0 }));
        location.reload();
      }, OUT);
      await page.locator("#link-box").waitFor();
      await use(page);
      await browser.close().catch(() => {});
      // With all it started: yt-dlp may still be updating itself, and would keep the data folder locked.
      spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    },
    { scope: "worker", timeout: 180_000 },
  ],
  page: async ({ app }, use) => use(app),
});

export { expect } from "@playwright/test";
