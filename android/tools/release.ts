// Gets a built version ready for GitHub: names the APKs and writes android.json, which the app reads to find updates
// (update/AppUpdater.kt). Uploads nothing. Run it from the repository's root after `gradlew :app:assembleRelease`:
//   bun android/tools/release.ts
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

type Element = { filters: { filterType: string; value: string }[]; versionCode: number; versionName: string; outputFile: string };

const from = join(import.meta.dir, "../app/build/outputs/apk", process.argv[2] ?? "release");
const to = join(import.meta.dir, "../build/release");
const { elements } = (await Bun.file(join(from, "output-metadata.json")).json()) as { elements: Element[] };
if (elements.some((e) => e.outputFile.includes("unsigned"))) throw new Error("These APKs aren't signed: android/keystore.properties is missing");

await rm(to, { recursive: true, force: true });
await mkdir(to, { recursive: true });
const files: Record<string, { name: string; sha256: string }> = {};
for (const e of elements) {
  const abi = e.filters.find((f) => f.filterType === "ABI")!.value;
  const name = `Bun-Downloader-${abi}.apk`;
  await cp(join(from, e.outputFile), join(to, name));
  files[abi] = { name, sha256: new Bun.CryptoHasher("sha256").update(await Bun.file(join(to, name)).arrayBuffer()).digest("hex") };
}
const { versionCode: code, versionName: version } = elements[0];
await Bun.write(join(to, "android.json"), JSON.stringify({ code, version, files }, null, 2));
console.log(`${version} (${code}) is ready in ${to}`);
