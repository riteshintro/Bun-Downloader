// The YouTube tabs' ad blocker (WebTab.kt adds it when the app's setting is on): the Windows app's
// src-tauri/src/ad-blocker.js, with the names YouTube's phone pages use. It runs before the page's own scripts and
// takes the ads out of what YouTube tells its player to play; what gets through is skipped.
// ponytail: knows YouTube's names for its ads as of December 2026. When ads come back, a name here changed.
(() => {
  if (!/(^|\.)youtube\.com$/.test(location.hostname)) return;
  const ADS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams"];

  const clean = (data) => {
    if (!data || typeof data !== "object") return data;
    // A player's answer comes alone, inside another answer, or in a list of answers.
    for (const answer of Array.isArray(data) ? data : [data]) {
      for (const part of [answer, answer?.playerResponse]) {
        if (part && typeof part === "object") for (const name of ADS) if (name in part) delete part[name];
      }
    }
    // Ads between Shorts.
    if (Array.isArray(data.entries)) data.entries = data.entries.filter((e) => !e?.command?.reelWatchEndpoint?.adClientParams?.isAd);
    return data;
  };

  // The first video's answer is written into the page, later ones are fetched.
  let first;
  Object.defineProperty(window, "ytInitialPlayerResponse", { configurable: true, enumerable: true, get: () => first, set: (v) => (first = clean(v)) });
  JSON.parse = new Proxy(JSON.parse, { apply: (parse, self, args) => clean(Reflect.apply(parse, self, args)) });
  Response.prototype.json = new Proxy(Response.prototype.json, { apply: (json, self, args) => Reflect.apply(json, self, args).then(clean) });

  // Ads among the videos, and the offers to pay instead.
  const style = document.createElement("style");
  style.textContent = `
    ad-slot-renderer, ytm-rich-item-renderer:has(ad-slot-renderer), ytm-promoted-sparkles-web-renderer, ytm-promoted-video-renderer,
    ytm-companion-slot, ytm-companion-ad-renderer, ytm-mealbar-promo-renderer, ytmusic-mealbar-promo-renderer,
    ytmusic-statement-banner-renderer, .ytp-ad-overlay-container { display: none !important; }`;

  setInterval(() => {
    if (!style.isConnected) document.documentElement?.append(style);
    const player = document.querySelector("#movie_player.ad-showing");
    if (!player) return;
    const ad = player.querySelector("video");
    if (ad && Number.isFinite(ad.duration)) ad.currentTime = ad.duration;
    player.querySelector(".ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button")?.click();
  }, 300);
})();
