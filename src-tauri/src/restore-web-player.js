// Restore a watch page released while idle. Wait for the player to load its new media before seeking.
(url, seconds) => {
  if (window.top !== window || location.href !== url) return;
  const restoredKey = 'bun-downloader:restored-watch-page';
  if (sessionStorage.getItem(restoredKey)) return;
  sessionStorage.setItem(restoredKey, '1');
  const player = '#movie_player video, ytmusic-player video, ytmusic-player audio';
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let restored = false;
  const restore = (event) => {
    if (location.href !== url) return listeners.abort();
    const media = event.target;
    if (!media.matches?.(player)) return;
    if (!restored && media.readyState >= 1) {
      restored = true;
      if (seconds > 0 && seconds < media.duration) media.currentTime = seconds;
    }
    if (event.type === 'play') media.pause();
  };
  for (const type of ['loadedmetadata', 'play']) document.addEventListener(type, restore, options);
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, (event) => {
      if (event.isTrusted) listeners.abort();
    }, options);
  }
}
