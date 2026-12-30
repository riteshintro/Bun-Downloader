// Runs in the pages of the YouTube and YouTube Music tabs (web.rs) and puts a Download button in every player:
// videos, Shorts and the Music bar. The page can't call the app. A pick opens a private address, which web.rs takes
// (it checks the id again) and never loads.
(() => {
  if (window.top !== window || !/(^|\.)youtube\.com$/.test(location.hostname)) return;
  const open = window.open.bind(window);
  const music = location.hostname === "music.youtube.com";
  // The app's own formats (src/lib/ytdlp.ts, PRESETS); "more" opens the video on the Downloads tab.
  const video = [["best", "Best quality (MP4)"], ["1080p", "Up to 1080p (MP4)"], ["720p", "Up to 720p (MP4)"]];
  const sound = [["mp3", "MP3"], ["m4a", "M4A"], ["audio", "Original sound"]];
  const formats = [...(music ? [...sound, video[0]] : [...video, ...sound.slice(0, 1), sound[2]]), ["more", "More options…"]];

  // The address names the video on a video's own page; elsewhere (Music while browsing) the player knows.
  const playing = () => {
    const id =
      (location.pathname === "/watch" && new URLSearchParams(location.search).get("v")) ||
      (location.pathname.match(/^\/(?:shorts|live)\/([^/]+)/) ?? [])[1] ||
      document.querySelector("#movie_player")?.getVideoData?.()?.video_id;
    return /^[\w-]{11}$/.test(id ?? "") ? id : undefined;
  };

  // YouTube allows no HTML from text (Trusted Types), so everything is built piece by piece.
  const SVG = "http://www.w3.org/2000/svg";
  const icon = () => {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", "M12 4v11m-5-5 5 5 5-5M5 20h14");
    svg.append(path);
    return svg;
  };

  const style = document.createElement("style");
  style.textContent = `
    .bun-dl { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; flex: none;
      width: 40px; height: 40px; border-radius: 20px; cursor: pointer; color: #2b1a12; background: #ff8a3d; vertical-align: middle; }
    .bun-dl:hover { background: #ffa05f; }
    .bun-dl:focus-visible, .bun-menu button:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
    .bun-dl svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
    .bun-dl[data-at=video] { width: 36px; height: 36px; margin: 0 6px; align-self: center; }
    .bun-dl[data-at=shorts] { width: 48px; height: 48px; border-radius: 24px; margin-bottom: 16px; }
    .bun-dl[data-at=music] { margin: 0 8px; }
    .bun-menu { box-sizing: border-box; position: fixed; inset: auto; margin: 0; padding: 6px; width: 220px; border: 2px solid #050302;
      border-radius: 14px; background: #231915; color: #fff1e3; font: 500 14px/1.3 Roboto, Arial, sans-serif; }
    .bun-menu p { margin: 0; padding: 8px 10px 6px; font-size: 12px; font-weight: 700; color: #d2bca8; }
    .bun-menu button { all: unset; box-sizing: border-box; display: block; width: 100%; padding: 9px 10px; border-radius: 9px; cursor: pointer; }
    .bun-menu button:hover { background: #3a2b24; }`;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "bun-dl";
  button.title = "Download with Bun Downloader";
  button.setAttribute("aria-label", button.title);
  button.append(icon());

  // The browser closes a popover on Esc and on a click elsewhere, and shows it above a full-screen video.
  const menu = document.createElement("div");
  menu.className = "bun-menu";
  menu.popover = "auto";
  const heading = document.createElement("p");
  heading.setAttribute("role", "status");
  menu.append(heading);
  let id, mouse;
  for (const [format, label] of formats) {
    const pick = document.createElement("button");
    pick.type = "button";
    pick.textContent = label;
    pick.addEventListener("click", () => {
      open(`https://bundownloader.invalid/add?v=${id}&f=${format}`);
      if (format === "more") return menu.hidePopover();
      heading.textContent = "Sent to your downloads ✓";
      setTimeout(() => menu.hidePopover(), 1200);
    });
    menu.append(pick);
  }

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation(); // or the player pauses
    id = playing();
    mouse = e.detail > 0;
    heading.textContent = id ? "Download" : "Nothing is playing yet";
    for (const b of menu.querySelectorAll("button")) b.hidden = !id;
    menu.showPopover();
    const at = button.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(at.right - box.width, innerWidth - box.width - 8))}px`;
    menu.style.top = `${at.top - box.height - 8 >= 8 ? at.top - box.height - 8 : Math.min(at.bottom + 8, innerHeight - box.height - 8)}px`;
    menu.querySelector("button:not([hidden])")?.focus();
  });
  // Letters, arrows and Space are the player's shortcuts. The menu keeps them from it; the button only the two that
  // press it.
  for (const type of ["keydown", "keyup", "keypress", "dblclick"]) {
    menu.addEventListener(type, (e) => e.stopPropagation());
    button.addEventListener(type, (e) => (!e.key || e.key === " " || e.key === "Enter") && e.stopPropagation());
  }
  // After a mouse click the player takes its keys back (Space pauses again); a keyboard stays on the button.
  menu.addEventListener("toggle", (e) => e.newState === "closed" && mouse && document.querySelector("#shorts-player, #movie_player")?.focus({ preventScroll: true }));

  const place = () => {
    const [at, host] = music
      ? ["music", document.querySelector("ytmusic-player-bar .right-controls-buttons")]
      : location.pathname.startsWith("/shorts/")
        ? ["shorts", document.querySelector("ytd-reel-video-renderer[is-active] reel-action-bar-view-model") ?? document.querySelector("reel-action-bar-view-model")]
        : ["video", document.querySelector("#movie_player .ytp-right-controls")];
    if (!host || button.parentElement === host) return;
    button.dataset.at = at;
    host.prepend(button);
    if (!menu.isConnected) document.documentElement.append(style, menu);
  };
  // YouTube replaces player controls during navigation without reloading the page.
  let timer;
  const update = () => {
    clearInterval(timer);
    if (document.hidden) return;
    place();
    timer = setInterval(place, 1000);
  };
  document.addEventListener("visibilitychange", update);
  update();
})();
