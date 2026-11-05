// Dev-only fake Tauri backend so `bun run dev` renders in a normal browser. Never bundled in the app
// (main.tsx only imports it when running in dev outside Tauri).
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { useStore, type Item } from "@/lib/store";

const thumb = (bg: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="${bg}"/><path d="M6.5 2.75v3.5L9.5 4.5z" fill="#fff" opacity=".85"/></svg>`)}`;

const INFO = {
  id: "abc123",
  title: "How rockets land themselves: the physics of propulsive landing explained",
  webpage_url: "https://www.youtube.com/watch?v=abc123",
  webpage_url_domain: "youtube.com",
  thumbnail: thumb("#3b5b8c"),
  channel: "Science Channel",
  duration: 727,
  view_count: 1_234_567,
  upload_date: "20260412",
  formats: [
    { ext: "mp4", height: 360, width: 640, vcodec: "avc1", acodec: "none", filesize: 9_800_000 },
    { ext: "mp4", height: 720, width: 1280, vcodec: "avc1", acodec: "none", filesize: 38_000_000 },
    { ext: "mp4", height: 1080, width: 1920, vcodec: "avc1", acodec: "none", filesize: 92_000_000 },
    { ext: "webm", height: 2160, width: 3840, vcodec: "vp9", acodec: "none", filesize: 512_000_000 },
    { ext: "m4a", vcodec: "none", acodec: "mp4a.40.2", tbr: 129, filesize: 11_700_000 },
    { ext: "webm", vcodec: "none", acodec: "opus", tbr: 135, filesize: 12_100_000 },
  ],
};

const ITEMS: Item[] = [
  { id: "1", url: "https://youtu.be/1", title: "Lo-fi beats to study and relax to", thumbnail: thumb("#7a4b8c"), site: "youtube.com", preset: "best", status: "downloading", percent: 48.2, speed: "4.21MiB/s", eta: "00:12", size: "182.4MiB", addedAt: 5 },
  { id: "2", url: "https://vimeo.com/2", title: "Short film: The last lighthouse keeper", thumbnail: thumb("#2f6f5e"), site: "vimeo.com", preset: "1080p", status: "processing", percent: 100, size: "96.1MiB", addedAt: 4 },
  { id: "3", url: "https://soundcloud.com/3", title: "Morning jazz session", site: "soundcloud.com", preset: "mp3", status: "queued", percent: 0, addedAt: 3 },
  { id: "4", url: "https://youtu.be/4", title: "Cooking pasta in 10 minutes", thumbnail: thumb("#a0522d"), site: "youtube.com", preset: "best", status: "done", percent: 100, size: "54.0MiB", file: "C:\\Users\\you\\Downloads\\Cooking pasta in 10 minutes [4].mp4", addedAt: 2 },
  { id: "5", url: "https://youtu.be/5", title: "Members-only behind the scenes", thumbnail: thumb("#555"), site: "youtube.com", preset: "720p", status: "error", percent: 0, error: "ERROR: [youtube] 5: Sign in to confirm you're not a bot", addedAt: 1 },
];

mockWindows("main");
mockIPC((cmd, payload) => {
  const args = payload as Record<string, any>;
  switch (cmd) {
    case "plugin:path|resolve_directory":
      return "C:\\Users\\you\\Downloads";
    case "plugin:path|join":
      return (args.paths as string[]).join("\\");
    case "plugin:fs|exists":
      return String(args.path).endsWith("yt-dlp.exe"); // bundled tools are "installed"; convert outputs are free names
    case "plugin:app|version":
      return "0.1.0";
    case "plugin:dialog|open":
      return ["C:\\Users\\you\\Videos\\Holiday trip 2026.mkv", "C:\\Users\\you\\Videos\\Interview.webm"];
    case "plugin:clipboard-manager|read_text":
      return "https://www.youtube.com/watch?v=abc123";
    case "plugin:shell|execute": {
      const a = args.args as string[];
      if (args.program === "ffprobe")
        return { code: 0, signal: null, stderr: "", stdout: JSON.stringify({ format: { duration: "93.5" }, streams: [{ codec_type: "video", width: 1920, height: 1080 }, { codec_type: "audio", codec_name: "opus" }] }) };
      if (a.includes("-J") && a.some((x) => x.includes("429")))
        return {
          code: 1,
          signal: null,
          stdout: "",
          stderr:
            "WARNING: [youtube] x: Unable to download webpage: HTTP Error 429: Too Many Requests\nERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.\n",
        };
      const stdout = a.includes("-J") ? JSON.stringify(INFO) : a.includes("--version") ? "2026.10.29" : "yt-dlp is up to date (stable@2026.10.29)";
      return { code: 0, signal: null, stdout, stderr: "" };
    }
    default:
      return null;
  }
});

if (!useStore.getState().items.length) useStore.setState({ items: ITEMS });
