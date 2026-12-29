// The YouTube tabs' ad blocker (web.rs adds it when the app's setting is on). It runs before the page's own scripts
// and takes the ads out of what YouTube tells its player to play; what gets through is skipped.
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
    ytd-ad-slot-renderer, ytd-rich-item-renderer:has(ytd-ad-slot-renderer), ytd-in-feed-ad-layout-renderer, #masthead-ad, #player-ads,
    ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"], ytd-reel-video-renderer:has(ytd-ad-slot-renderer),
    ytd-mealbar-promo-renderer, ytmusic-mealbar-promo-renderer, ytmusic-statement-banner-renderer, .ytp-ad-overlay-container { display: none !important; }`;

  setInterval(() => {
    if (!style.isConnected) document.documentElement?.append(style);
    const player = document.querySelector("#movie_player.ad-showing");
    if (!player) return;
    const ad = player.querySelector("video");
    if (ad && Number.isFinite(ad.duration)) ad.currentTime = ad.duration;
    player.querySelector(".ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button")?.click();
  }, 300);
})();
