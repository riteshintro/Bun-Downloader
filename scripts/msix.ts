// Packs the release build into an .msix for the Microsoft Store: the exe, bin/ (yt-dlp, Node, ffmpeg), the Store tiles
// and a `store` marker that turns off yt-dlp's self-update (Store installs update through the Store; see is_store in
// src-tauri/src/lib.rs). The Store signs and hosts the package, so no certificate is needed.
// Run: bun run msix   (builds the release exe first). Identity and Store name: src-tauri/msix.json, copied from
// Partner Center (the name must be one reserved there, exactly).
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const id: { identityName: string; publisher: string; publisherDisplayName: string; displayName: string } = JSON.parse(readFileSync(join(root, "src-tauri", "msix.json"), "utf8"));
const release = join(root, "src-tauri", "target", "release");
const exe = join(release, "bundownloader.exe"); // Cargo package name in src-tauri/Cargo.toml
const tools = join(root, "src-tauri", "resources", "bin");
const icons = join(root, "src-tauri", "icons");
if (!existsSync(exe)) throw new Error(`missing ${exe}; run "bun tauri build --no-bundle" first`);
if (!existsSync(join(tools, "yt-dlp.exe"))) throw new Error(`missing tools in ${tools}; run "bun run binaries" first`);

const placeholder = /REPLACE|^CN=0{8}-/.test(`${id.identityName}\n${id.publisher}\n${id.publisherDisplayName}`);
if (placeholder) console.warn("src-tauri/msix.json still has placeholders: fine for a local test install, not for the Store.");
if (!id.displayName) throw new Error(`src-tauri/msix.json needs "displayName": the app's name exactly as reserved in Partner Center`);

// The Store wants four numbers, the last one 0: "0.1.0" -> "0.1.0.0".
const parts = String(conf.version).split(/[.+-]/).slice(0, 3).map(Number);
if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 65535)) throw new Error(`can't turn version "${conf.version}" into an MSIX version`);
const version = `${parts.join(".")}.0`;

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const name: string = conf.productName; // file names only: the Store name may hold ":", which Windows file names can't
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap3 rescap">
  <Identity Name="${xml(id.identityName)}" Publisher="${xml(id.publisher)}" Version="${version}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${xml(id.displayName)}</DisplayName>
    <PublisherDisplayName>${xml(id.publisherDisplayName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <!-- 1809+: WebView2 ships with Windows 11 and comes through Windows Update on Windows 10. -->
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application Id="App" Executable="YTDownloader.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xml(id.displayName)}"
        Description="Download videos, images and torrents from 1000+ websites, and convert them"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Square71x71Logo="Assets\\Square71x71Logo.png" />
      </uap:VisualElements>
      <!-- Magnet links clicked in a browser and .torrent files opened in Explorer start the app with the link or the
           file's path as its argument (src-tauri/src/lib.rs, links_in). -->
      <Extensions>
        <uap3:Extension Category="windows.protocol">
          <uap3:Protocol Name="magnet" Parameters="&quot;%1&quot;" />
        </uap3:Extension>
        <uap:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="torrent" Parameters="&quot;%1&quot;">
            <uap:SupportedFileTypes>
              <uap:FileType>.torrent</uap:FileType>
            </uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <!-- A regular desktop app that runs bundled command-line tools (yt-dlp, ffmpeg); Partner Center asks why. -->
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`;

const out = join(release, "msix");
const layout = join(out, "layout");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(layout, "Assets"), { recursive: true });
copyFileSync(exe, join(layout, "YTDownloader.exe"));
cpSync(tools, join(layout, "bin"), { recursive: true }); // Tauri's resource dir is the exe's folder, as in the portable zip
writeFileSync(join(layout, "store"), "Microsoft Store build: yt-dlp updates come with the app.\n");
copyFileSync(join(root, "src-tauri", "THIRD-PARTY-NOTICES.txt"), join(layout, "THIRD-PARTY-NOTICES.txt"));
for (const icon of ["StoreLogo.png", "Square44x44Logo.png", "Square71x71Logo.png", "Square150x150Logo.png"])
  copyFileSync(join(icons, icon), join(layout, "Assets", icon));
writeFileSync(join(layout, "AppxManifest.xml"), manifest);

// makeappx comes with the Windows 10/11 SDK; take the newest one installed.
const kits = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";
const sdk = existsSync(kits)
  ? readdirSync(kits).filter((v) => /^10\./.test(v) && existsSync(join(kits, v, "x64", "makeappx.exe"))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)
  : undefined;
if (!sdk) throw new Error("makeappx.exe not found: install the Windows SDK (https://developer.microsoft.com/windows/downloads/windows-sdk/)");
const msix = join(out, `${name}_${version}_x64.msix`);
const r = Bun.spawnSync([join(kits, sdk, "x64", "makeappx.exe"), "pack", "/d", layout, "/p", msix, "/o"], { stdout: "pipe", stderr: "pipe" });
if (r.exitCode !== 0) throw new Error(`makeappx failed (exit ${r.exitCode}):\n${r.stdout}\n${r.stderr}`);
console.log(`msix: ${msix} (${(statSync(msix).size / 1024 ** 2).toFixed(1)} MB)${placeholder ? " [test identity]" : ""}`);
console.log(`layout for a local test install: ${layout}`);
