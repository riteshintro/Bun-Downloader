import { expect, test } from "bun:test";
import { downloadGalleryArgs, galleryArgs, galleryError, isPictureOnly, parseGallery, PEEK, savedPath } from "./gallery";

test("isPictureOnly: a page yt-dlp reads as one picture goes to gallery-dl; videos and playlists don't", () => {
  expect(isPictureOnly({ formats: [{ ext: "jpg" }] })).toBe(true); // yt-dlp on a Wikimedia Commons picture
  expect(isPictureOnly({ formats: [{ ext: "mhtml", vcodec: "none", acodec: "none" }, { ext: "mp4", vcodec: "avc1", acodec: "mp4a" }] })).toBe(false);
  expect(isPictureOnly({ formats: [{ ext: "webm", vcodec: "none", acodec: "opus" }] })).toBe(false); // sound only
  expect(isPictureOnly({ _type: "playlist" })).toBe(false);
  expect(isPictureOnly({})).toBe(false);
});
import { folderFor } from "./rules";
import { downloadArgs, parseLine, presetsFor } from "./ytdlp";

// What gallery-dl -j printed for a Wikimedia Commons category (cut down): the folder, then two pictures.
const commons = JSON.stringify([
  [2, { category: "wikimediacommons", subcategory: "category", page: "Category:Big_Buck_Bunny", title: "File:A.png" }],
  [3, "https://upload.wikimedia.org/wikipedia/commons/f/fb/A.png?utm_source=commons.wikimedia.org", { title: "File:A.png" }],
  [3, "https://upload.wikimedia.org/wikipedia/commons/d/d1/B.jpg?utm_source=commons.wikimedia.org", { title: "File:B.jpg" }],
]);

test("parseGallery: its name, a cover and how many; nothing when there are no pictures", () => {
  expect(parseGallery(commons, "https://commons.wikimedia.org/wiki/Category:Big_Buck_Bunny")).toEqual({
    url: "https://commons.wikimedia.org/wiki/Category:Big_Buck_Bunny",
    title: "Category:Big_Buck_Bunny",
    site: "commons.wikimedia.org",
    cover: "https://upload.wikimedia.org/wikipedia/commons/f/fb/A.png?utm_source=commons.wikimedia.org",
    count: 2,
    more: false,
  });
  const album = [[2, { category: "imgur", album: { title: "Holiday" } }], ...Array.from({ length: PEEK }, (_, i) => [3, `https://i.imgur.com/${i}.jpg`, {}])];
  expect(parseGallery(JSON.stringify(album), "https://imgur.com/a/x")).toMatchObject({ title: "Holiday", count: PEEK, more: true });
  // A profile that leads to other galleries counts them too; a download follows them.
  expect(parseGallery(JSON.stringify([[6, "https://imgur.com/a/y", {}]]), "https://reddit.com/u/x")).toMatchObject({ count: 1, cover: undefined, title: "reddit.com" });
  expect(parseGallery("[]", "https://x.com")).toBeUndefined();
  expect(parseGallery("not json", "https://x.com")).toBeUndefined();
});

test("gallery-dl's output: saved and skipped pictures, and its error lines", () => {
  expect(savedPath("D:\\Pictures\\imgur\\Holiday\\001.jpg")).toBe("D:\\Pictures\\imgur\\Holiday\\001.jpg");
  expect(savedPath("# D:\\Pictures\\imgur\\Holiday\\001.jpg")).toBe("D:\\Pictures\\imgur\\Holiday\\001.jpg"); // was there already
  expect(savedPath("[imgur][info] No results")).toBeUndefined();
  expect(galleryError("[urllib3][debug] x\n[imgur][error] HttpError: '404 Not Found' for 'https://imgur.com/a/x'\n")).toBe(
    "HttpError: '404 Not Found' for 'https://imgur.com/a/x'",
  );
});

test("gallery-dl's arguments: no config files, the folder, cookies, proxy and speed limit when set, the link last", () => {
  const a = downloadGalleryArgs({ url: "https://imgur.com/a/x", dir: "D:\\Pictures", cookies: "firefox", proxy: "socks5://127.0.0.1:1080", limit: 524288 });
  expect(a[0]).toBe("--config-ignore");
  expect(a[a.indexOf("-d") + 1]).toBe("D:\\Pictures");
  expect(a[a.indexOf("--cookies-from-browser") + 1]).toBe("firefox");
  expect(a[a.indexOf("--proxy") + 1]).toBe("socks5://127.0.0.1:1080");
  expect(a[a.indexOf("--limit-rate") + 1]).toBe("512k");
  expect(a.slice(-2)).toEqual(["--", "https://imgur.com/a/x"]);
  expect(galleryArgs({ cookies: "none" })).toEqual(["--config-ignore"]);
  expect(folderFor({ kind: "gallery", title: "Holiday" })).toBe("Pictures");
});

test("live streams: the recording's path is reported, and they are saved as video only", () => {
  expect(parseLine("[bdl:path]D:\\Videos\\News [x] 720p.mp4")).toEqual({ kind: "path", path: "D:\\Videos\\News [x] 720p.mp4" });
  expect(downloadArgs({ url: "https://youtu.be/x", preset: "best", dir: "D:\\Videos", cookies: "none", bin: "C:\\bin" })).toContain("before_dl:[bdl:path]%(filename)s");
  const formats = [{ height: 720, width: 1280, vcodec: "avc1.4d401f", acodec: "mp4a.40.2" }];
  expect(presetsFor({ formats, is_live: true }).audio).toEqual([]);
  expect(presetsFor({ formats }).audio.length).toBe(5);
});
