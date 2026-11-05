export function formatDuration(sec?: number) {
  if (!sec) return undefined;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

export const formatViews = (n?: number) =>
  n == null ? undefined : `${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n)} views`;

// yt-dlp dates look like "20240115".
export function formatDate(d?: string) {
  if (!d || !/^\d{8}$/.test(d)) return undefined;
  return new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function siteOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^(www|m)\./, "");
  } catch {
    return undefined;
  }
}

export function formatBytes(n?: number) {
  if (!n) return undefined;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export const prettyUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "");
export const basename = (p: string) => p.split(/[\\/]/).pop() || p;
export const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());
