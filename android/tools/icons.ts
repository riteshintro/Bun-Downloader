// Makes the app's icons (res/drawable/ic_*.xml) from Lucide, the set the Windows app uses. Run it from the
// repository's root after changing the list: bun android/tools/icons.ts
import { join } from "node:path";

const ICONS = [
  "download", "library", "settings", "clipboard-paste", "search", "x", "play", "pause", "skip-back", "skip-forward", "shuffle", "repeat",
  "repeat-1", "music", "film", "trash-2", "rotate-ccw", "share-2", "check", "chevron-down", "triangle-alert",
  "arrow-left", "arrow-right-left", "ellipsis-vertical", "list-end", "list-start", "magnet", "square", "square-play",
  "maximize", "minimize", "rotate-cw", "picture-in-picture-2", "volume-2", "volume-x", "captions", "lock", "unlock",
  "list-video", "proportions",
];
const root = join(import.meta.dir, "..", "..");
type Attrs = Record<string, string>;

const circle = (x: number, y: number, rx: number, ry: number) => `M${x - rx},${y}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0`;
function rect(a: Attrs) {
  const [x, y, w, h] = [+(a.x ?? 0), +(a.y ?? 0), +a.width, +a.height];
  const r = +(a.rx ?? a.ry ?? 0);
  const corner = (dx: number, dy: number) => (r ? `a${r},${r} 0 0 1 ${dx},${dy}` : "");
  return `M${x + r},${y}h${w - 2 * r}${corner(r, r)}v${h - 2 * r}${corner(-r, r)}h${2 * r - w}${corner(-r, -r)}v${2 * r - h}${corner(r, -r)}z`;
}
function path(tag: string, a: Attrs): string {
  if (tag === "path") return a.d;
  if (tag === "circle") return circle(+a.cx, +a.cy, +a.r, +a.r);
  if (tag === "rect") return rect(a);
  if (tag === "line") return `M${a.x1},${a.y1}L${a.x2},${a.y2}`;
  if (tag === "polyline" || tag === "polygon") return `M${a.points.trim().split(/\s+/).join(" ")}${tag === "polygon" ? "z" : ""}`;
  throw new Error(`No path for <${tag}>`);
}

// Some names are only another name for an icon: `export { default } from './trash.mjs'`.
async function load(name: string) {
  const file = join(root, "node_modules/lucide-react/dist/esm/icons", `${name}.mjs`);
  const other = (await Bun.file(file).text()).match(/^export \{ default \} from '\.\/(.+)\.mjs'/m)?.[1];
  return import(other ? join(file, "..", `${other}.mjs`) : file);
}

for (const name of ICONS) {
  const { __iconData } = await load(name);
  const paths = (__iconData.node as [string, Attrs][]).map(
    ([tag, attrs]) => `    <path
        android:pathData="${path(tag, attrs)}"
        android:strokeColor="#FF000000"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:strokeWidth="2" />`,
  );
  await Bun.write(
    join(root, "android/app/src/main/res/drawable", `ic_${name.replaceAll("-", "_")}.xml`),
    `<?xml version="1.0" encoding="utf-8"?>
<!-- Lucide "${name}" (ISC license), made by tools/icons.ts -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
${paths.join("\n")}
</vector>
`,
  );
}
console.log(`${ICONS.length} icons`);
