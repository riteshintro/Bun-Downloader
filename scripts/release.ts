// The three files of a GitHub release, in src-tauri/target/release/github: the installer, the portable exe, and
// latest.json, which tells installed apps about this version (src/lib/update.ts). Run: bun run release
// It publishes nothing. A release must have all three, under these names: the website links to the first two, and
// without latest.json the installed apps don't hear of new versions.
//
// Updates are signed with a private key that isn't in the project: ~/.tauri/bun-downloader.key, or what
// TAURI_SIGNING_PRIVATE_KEY says. Its public half is in tauri.conf.json. Never make a new pair: apps already installed
// only take updates signed with this one.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const { version, productName } = JSON.parse(read("src-tauri/tauri.conf.json")) as { version: string; productName: string };
if (JSON.parse(read("package.json")).version !== version || !read("src-tauri/Cargo.toml").includes(`\nversion = "${version}"`))
  throw new Error(`package.json, Cargo.toml and tauri.conf.json (${version}) name different versions`);

const key = process.env.TAURI_SIGNING_PRIVATE_KEY ?? join(homedir(), ".tauri", "bun-downloader.key");
if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !existsSync(key)) throw new Error(`The signing key isn't at ${key}: put its backup there`);
const built = spawnSync("bun", ["tauri", "build", "--config", "src-tauri/tauri.release.conf.json"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" },
});
if (built.status !== 0) throw new Error("The build failed");

const release = join(root, "src-tauri", "target", "release");
const setup = join(release, "bundle", "nsis", `${productName}_${version}_x64-setup.exe`);
const signature = readFileSync(`${setup}.sig`, "utf8").trim();
// The apps refuse an update whose signature doesn't name its version.
if (!Buffer.from(signature, "base64").toString().includes(`version:${version}`)) throw new Error("The signature doesn't name the version: update @tauri-apps/cli");

const out = join(release, "github");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
copyFileSync(setup, join(out, "BunDownloader-x64-setup.exe"));
copyFileSync(join(release, "bundownloader.exe"), join(out, "BunDownloader-x64-portable.exe"));
const url = `https://github.com/riteshintro/Bun-Downloader/releases/download/v${version}/BunDownloader-x64-setup.exe`;
writeFileSync(join(out, "latest.json"), JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { "windows-x86_64": { signature, url } } }, null, 2));
for (const f of ["BunDownloader-x64-setup.exe", "BunDownloader-x64-portable.exe", "latest.json"]) console.log(`${join(out, f)} (${statSync(join(out, f)).size} bytes)`);
