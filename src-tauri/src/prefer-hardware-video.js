(() => {
  if (window !== window.top || !["www.youtube.com", "youtube.com"].includes(location.hostname)) return;

  const capabilities = navigator.mediaCapabilities;
  if (!capabilities?.decodingInfo || !window.MediaSource?.isTypeSupported) return;

  const decodingInfo = capabilities.decodingInfo.bind(capabilities);
  const isTypeSupported = MediaSource.isTypeSupported;
  const isAv1 = (type) => typeof type === "string" && /\bav01\b/i.test(type);
  const probe = (contentType) => decodingInfo({
    type: "media-source",
    video: { contentType, width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30 },
  });

  // YouTube can choose AV1 even when WebView2 decodes it on the CPU. Keep native
  // support on devices with efficient AV1 or without an efficient alternative.
  let preferHardware = false;
  const tested = Promise.all([
    probe('video/mp4; codecs="av01.0.08M.08"'),
    probe('video/webm; codecs="vp09.00.40.08"'),
    probe('video/mp4; codecs="avc1.640028"'),
  ]).then(([av1, ...alternatives]) => {
    preferHardware = av1.supported && !av1.powerEfficient &&
      alternatives.some((codec) => codec.supported && codec.powerEfficient);
  }).catch(() => {});

  // Limit the preference to adaptive streams. Direct media playback, audio
  // codec queries, and the separate offline player use the native capabilities.
  MediaSource.isTypeSupported = function (type) {
    return preferHardware && isAv1(type) ? false : isTypeSupported.call(this, type);
  };
  capabilities.decodingInfo = async function (config) {
    if (config?.type === "media-source" && !config.keySystemConfiguration && isAv1(config.video?.contentType)) {
      await tested;
      if (preferHardware) return { supported: false, smooth: false, powerEfficient: false, keySystemAccess: null };
    }
    return decodingInfo(config);
  };
})();
