//! After a download: its checksum against the one its page gives, unpacking an archive, and sleeping or shutting
//! down the PC once everything is done.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

use md5::Md5;
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};

/// The file's checksum, lowercase hex, in the kind `digits` points to (as long as the one the page gives): 32 MD5,
/// 40 SHA-1, 64 SHA-256, 128 SHA-512.
pub fn checksum(path: &Path, digits: usize) -> Result<String, String> {
    fn hash<D: Digest>(mut f: impl Read) -> std::io::Result<String> {
        let mut d = D::new();
        let mut buf = vec![0; 1 << 20];
        loop {
            match f.read(&mut buf)? {
                0 => break,
                n => d.update(&buf[..n]),
            }
        }
        Ok(d.finalize().iter().map(|b| format!("{b:02x}")).collect())
    }
    let f = std::fs::File::open(path).map_err(|e| format!("Couldn't read the file: {e}"))?;
    match digits {
        32 => hash::<Md5>(f),
        40 => hash::<Sha1>(f),
        64 => hash::<Sha256>(f),
        128 => hash::<Sha512>(f),
        _ => return Err("A checksum has 32, 40, 64 or 128 hex digits (MD5, SHA-1, SHA-256 or SHA-512)".into()),
    }
    .map_err(|e| format!("Couldn't read the file: {e}"))
}

/// Archives Windows' own tar (bsdtar, part of Windows since 2018) opens. 7z and RAR need a recent Windows 11.
const ARCHIVES: [&str; 9] = [".zip", ".7z", ".rar", ".tar", ".tgz", ".tar.gz", ".tar.xz", ".tar.bz2", ".tar.zst"];

/// A program in Windows' own folder, never one of the same name found elsewhere on the PATH.
pub(crate) fn system32(exe: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32").join(exe)
}

pub(crate) fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes up
    }
    cmd
}

/// Unpack `archive` into a new folder beside it, named after it ("x.zip" → "x", or "x (1)" when that is taken), and
/// return the folder. bsdtar never writes outside it: it refuses absolute paths and ".." in the archive.
pub fn unpack(archive: &Path) -> Result<PathBuf, String> {
    let name = archive.file_name().and_then(|n| n.to_str()).ok_or("Not an archive")?;
    let lower = name.to_ascii_lowercase();
    let ext = ARCHIVES.iter().find(|e| lower.ends_with(*e)).ok_or("Not an archive this app unpacks")?;
    let stem = &name[..name.len() - ext.len()];
    let dir = archive.parent().ok_or("Not an archive")?;
    // A folder made now, so an existing one is never written into.
    let out = (0..1000)
        .map(|n| dir.join(crate::numbered(stem, "", n)))
        .find(|p| std::fs::create_dir(p).is_ok())
        .ok_or("Couldn't make a folder to unpack into")?;
    let r = quiet(Command::new(system32("tar.exe")).arg("-xf").arg(archive).arg("-C").arg(&out))
        .output()
        .map_err(|e| format!("Couldn't run Windows' unpacker: {e}"))?;
    if !r.status.success() {
        // Nothing half-unpacked stays, nor what came out of an archive with an entry that tried to escape.
        let _ = std::fs::remove_dir_all(&out);
        let err = String::from_utf8_lossy(&r.stderr);
        let why = err
            .lines()
            .map(|l| l.trim().trim_start_matches("tar.exe: ").trim_start_matches("tar: "))
            .find(|l| !l.is_empty() && !l.starts_with("Removing leading") && !l.starts_with("Error exit delayed"))
            .unwrap_or("it failed");
        return Err(format!("Couldn't unpack it: {why}"));
    }
    Ok(out)
}

/// "Stop and save" for a live recording. yt-dlp records a live stream into `<file>.part` as MPEG-TS, which can be
/// cut at any moment; this copies its video and sound, unchanged, into a proper MP4 beside it (never over a file
/// that is there), deletes the part, and returns the MP4. A failed copy keeps the part.
pub fn save_live(ffmpeg: &Path, part: &Path) -> Result<PathBuf, String> {
    let name = part.file_name().and_then(|n| n.to_str()).ok_or("Not a recording")?;
    let done_name = name.strip_suffix(".part").filter(|n| !n.is_empty()).ok_or("Not a recording")?;
    if std::fs::metadata(part).map_or(0, |m| m.len()) == 0 {
        return Err("Nothing was recorded yet".into());
    }
    let (stem, _) = crate::split_ext(done_name);
    let dir = part.parent().ok_or("Not a recording")?;
    let tag = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let temp = dir.join(format!("{stem}.saving-{tag:x}.mp4"));
    let r = quiet(Command::new(ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y", "-i"]).arg(part))
        // Data streams (a stream's timed tags) can't go into an MP4: video and sound only.
        .args(["-map", "0:v?", "-map", "0:a?", "-c", "copy", "-movflags", "+faststart"])
        .arg(&temp)
        .output()
        .map_err(|e| format!("Couldn't run ffmpeg: {e}"))?;
    if !r.status.success() || std::fs::metadata(&temp).map_or(0, |m| m.len()) == 0 {
        let _ = std::fs::remove_file(&temp);
        let err = String::from_utf8_lossy(&r.stderr);
        return Err(format!("Couldn't save the recording: {}", err.lines().find(|l| !l.trim().is_empty()).unwrap_or("nothing playable yet").trim()));
    }
    let out = crate::place(&temp, dir, stem, "mp4")?;
    let _ = std::fs::remove_file(part);
    Ok(out)
}

/// Sleep or shut down the PC, as the person chose for when all downloads finish.
pub fn power(action: &str) -> Result<(), String> {
    match action {
        #[cfg(windows)]
        "sleep" => {
            // SAFETY: a plain Win32 call; false: sleep, not hibernate; don't force; wake timers still work.
            if unsafe { windows_sys::Win32::System::Power::SetSuspendState(false, false, false) } {
                Ok(())
            } else {
                Err("Windows didn't go to sleep".into())
            }
        }
        "shutdown" => quiet(Command::new(system32("shutdown.exe")).args(["/s", "/t", "0"]))
            .spawn()
            .map(drop)
            .map_err(|e| format!("Couldn't shut down: {e}")),
        _ => Err(format!("Unknown action: {action}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bdl-post-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn checksums_match_the_published_ones() {
        let d = temp("sum");
        let f = d.join("abc.txt");
        std::fs::write(&f, b"abc").unwrap();
        // The standard test vectors for "abc".
        assert_eq!(checksum(&f, 32).unwrap(), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(checksum(&f, 40).unwrap(), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(checksum(&f, 64).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(checksum(&f, 128).unwrap().starts_with("ddaf35a193617aba"));
        assert!(checksum(&f, 33).is_err());
        assert!(checksum(&d.join("missing"), 64).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A live recording cut off mid-way, as a killed yt-dlp leaves it: saved as a playable MP4 under a free name.
    #[test]
    fn a_cut_off_live_recording_becomes_a_playable_mp4() {
        let bin = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("bin");
        let (ffmpeg, ffprobe) = (bin.join("ffmpeg.exe"), bin.join("ffprobe.exe"));
        if !ffmpeg.exists() {
            eprintln!("skipped: no bundled ffmpeg (bun run binaries)");
            return;
        }
        let d = temp("live");
        let part = d.join("Live [abc] 360p.mp4.part");
        // Four seconds of picture and sound as MPEG-TS, like a recording of a live stream.
        let made = quiet(Command::new(&ffmpeg).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=4:size=320x240:rate=25"]))
            .args(["-f", "lavfi", "-i", "sine=duration=4", "-c:v", "mpeg4", "-c:a", "aac", "-f", "mpegts"])
            .arg(&part)
            .status()
            .unwrap();
        assert!(made.success());
        // Cut off in the middle of a packet, as a killed recording ends.
        let bytes = std::fs::read(&part).unwrap();
        std::fs::write(&part, &bytes[..bytes.len() * 2 / 3 + 77]).unwrap();
        std::fs::write(d.join("Live [abc] 360p.mp4"), b"another file of that name").unwrap();

        let out = save_live(&ffmpeg, &part).unwrap();
        assert_eq!(out, d.join("Live [abc] 360p (1).mp4"), "never over a file that is there");
        assert!(!part.exists(), "the part is gone once saved");
        let probe = quiet(Command::new(&ffprobe).args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"]).arg(&out)).output().unwrap();
        let secs: f64 = String::from_utf8_lossy(&probe.stdout).trim().parse().unwrap();
        assert!(secs > 1.5, "it plays: {secs} s");

        assert_eq!(save_live(&ffmpeg, &d.join("nothing.mp4.part")).unwrap_err(), "Nothing was recorded yet");
        assert!(save_live(&ffmpeg, &d.join("Live [abc] 360p.mp4")).is_err(), "only a .part");
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Windows' tar makes the archive here too, then unpacks it into a new folder beside it; a second unpack gets a
    /// folder of its own, and something that isn't an archive is refused.
    #[cfg(windows)]
    #[test]
    fn unpacks_into_a_new_folder_beside_the_archive() {
        let d = temp("unpack");
        let src = d.join("src");
        std::fs::create_dir_all(src.join("inner")).unwrap();
        std::fs::write(src.join("a.txt"), b"hello").unwrap();
        std::fs::write(src.join("inner").join("b.txt"), b"world").unwrap();
        let zip = d.join("Pack.zip");
        let made = quiet(Command::new(system32("tar.exe")).arg("-a").arg("-cf").arg(&zip).arg("-C").arg(&src).args(["a.txt", "inner"])).status().unwrap();
        assert!(made.success());

        let out = unpack(&zip).unwrap();
        assert_eq!(out, d.join("Pack"));
        assert_eq!(std::fs::read(out.join("a.txt")).unwrap(), b"hello");
        assert_eq!(std::fs::read(out.join("inner").join("b.txt")).unwrap(), b"world");
        assert_eq!(unpack(&zip).unwrap(), d.join("Pack (1)"), "never into a folder that is there");

        let not = d.join("notes.txt");
        std::fs::write(&not, b"x").unwrap();
        assert!(unpack(&not).is_err());
        let broken = d.join("broken.zip");
        std::fs::write(&broken, b"not a zip").unwrap();
        assert!(unpack(&broken).is_err());
        assert!(!d.join("broken").exists(), "a failed unpack leaves no folder");

        // A zip whose only entry is "../escaped.txt" (zip slip): refused, and nothing lands beside the folder.
        const SLIP: [u8; 130] = [
            80, 75, 3, 4, 20, 0, 0, 0, 0, 0, 85, 110, 116, 93, 82, 49, 251, 141, 4, 0, 0, 0, 4, 0, 0, 0, 14, 0, 0, 0, 46, 46, 47, 101, 115, 99, 97,
            112, 101, 100, 46, 116, 120, 116, 101, 118, 105, 108, 80, 75, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 85, 110, 116, 93, 82, 49, 251, 141, 4,
            0, 0, 0, 4, 0, 0, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128, 1, 0, 0, 0, 0, 46, 46, 47, 101, 115, 99, 97, 112, 101, 100, 46, 116,
            120, 116, 80, 75, 5, 6, 0, 0, 0, 0, 1, 0, 1, 0, 60, 0, 0, 0, 48, 0, 0, 0, 0, 0,
        ];
        let slip = d.join("slip.zip");
        std::fs::write(&slip, SLIP).unwrap();
        let err = unpack(&slip).unwrap_err();
        assert!(err.contains(".."), "{err}");
        assert!(!d.join("escaped.txt").exists() && !d.join("slip").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
