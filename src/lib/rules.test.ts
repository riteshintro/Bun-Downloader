import { expect, test } from "bun:test";
import { checksumName, cleanChecksum, folderFor, inHours, isArchive, shareOf } from "./rules";
import { baseArgs, downloadArgs } from "./ytdlp";

const at = (h: number, m = 0) => new Date(2026, 10, 20, h, m);

test("inHours: a window inside the day, one across midnight, and the same time twice", () => {
  expect(inHours("09:00", "17:30", at(9))).toBe(true);
  expect(inHours("09:00", "17:30", at(17, 29))).toBe(true);
  expect(inHours("09:00", "17:30", at(17, 30))).toBe(false); // the end is not inside
  expect(inHours("09:00", "17:30", at(8, 59))).toBe(false);
  expect(inHours("23:00", "07:00", at(23, 30))).toBe(true);
  expect(inHours("23:00", "07:00", at(3))).toBe(true);
  expect(inHours("23:00", "07:00", at(12))).toBe(false);
  expect(inHours("01:00", "01:00", at(12))).toBe(true); // same time twice: always
});

test("folderFor: videos and sound by format, files by name, torrents by their biggest file", () => {
  expect(folderFor({ kind: "video", preset: "best", title: "x" })).toBe("Video");
  expect(folderFor({ preset: "mp3", title: "x" })).toBe("Music"); // lists saved before kinds: a video
  expect(folderFor({ kind: "file", title: "setup-3.2.EXE" })).toBe("Programs");
  expect(folderFor({ kind: "file", title: "distro.iso" })).toBe("Archives");
  expect(folderFor({ kind: "file", title: "manual.pdf" })).toBe("Documents");
  expect(folderFor({ kind: "file", title: "README" })).toBeUndefined(); // stays in the download folder
  const film = [{ path: "Film/film.en.srt", size: 50_000 }, { path: "Film/film.mkv", size: 2e9 }, { path: "Film/poster.jpg", size: 9e5 }];
  expect(folderFor({ kind: "torrent", title: "Film", files: film })).toBe("Video");
  expect(folderFor({ kind: "torrent", title: "Album.zip" })).toBe("Archives");
});

test("cleanChecksum: the four kinds as pages print them; anything else is refused", () => {
  const sha256 = "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD";
  expect(cleanChecksum(sha256)).toBe(sha256.toLowerCase());
  expect(cleanChecksum(`SHA256: ${sha256}`)).toBe(sha256.toLowerCase());
  expect(cleanChecksum("sha-1=a9993e36 4706816a ba3e2571 7850c26c 9cd0d89d")).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  expect(checksumName(cleanChecksum("900150983cd24fb0d6963f7d28e17f72")!)).toBe("MD5");
  expect(cleanChecksum("not a checksum")).toBeUndefined();
  expect(cleanChecksum("abc123")).toBeUndefined(); // too short
});

test("isArchive and shareOf", () => {
  for (const f of ["a.zip", "b.7Z", "c.rar", "d.tar.gz", "e.tgz", "f.tar.zst"]) expect(isArchive(f)).toBe(true);
  for (const f of ["a.gz", "b.exe", "c.zip.part"]) expect(isArchive(f)).toBe(false);
  expect(shareOf(4_000_000, true, 4)).toBe(1_000_000); // all together: an equal share each
  expect(shareOf(4_000_000, true, 0)).toBe(4_000_000);
  expect(shareOf(4_000_000, false, 4)).toBe(4_000_000); // each download: the whole limit
  expect(shareOf(0, true, 4)).toBe(0);
});

test("proxy: yt-dlp gets it on every run, and nothing when there is none", () => {
  const base = { url: "https://youtu.be/x", preset: "best" as const, dir: "D:\\Videos", cookies: "none" as const, bin: "C:\\bin" };
  const a = downloadArgs({ ...base, proxy: "socks5://127.0.0.1:1080" });
  expect(a[a.indexOf("--proxy") + 1]).toBe("socks5://127.0.0.1:1080");
  expect(downloadArgs(base)).not.toContain("--proxy");
  expect(baseArgs("C:\\bin", "none", 1, "http://proxy:8080")).toContain("http://proxy:8080");
});
