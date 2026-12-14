import { getCamouflagePreset } from '../../core/camouflage';
import {
  BRIDGE_CHANNEL,
  computeFallbackDuckVolume,
  DEFAULT_STEALTH_CONFIG,
  isMatchingSession,
  type BridgeToControllerMessage,
  type CaptionCue,
  type ControllerToBridgeMessage,
  type ExtensionMessage,
  type PlaybackSnapshot,
  type StealthConfig,
} from '../../core/protocol';
import { parseJson3TimedText } from '../../core/timedtext-parser';
import { extractVideoId } from '../../core/youtube-search-parser';

const NATIVE_CC_STYLE_ID = 'ff-native-cc-style';
const NATIVE_CC_HIDE_CLASS = 'ff-hide-native-cc';
const CONFIG_KEY = 'ff_stealth_config';
const BG_CURTAIN_LOCAL_KEY = 'ff_bg_curtain';
const CURTAIN_ELEMENT_ID = 'ff-wake-curtain';
const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

let config: StealthConfig = { ...DEFAULT_STEALTH_CONFIG };
let configLoaded = false;
let panicked = false;
let currentVideoId: string | null = getVideoIdFromLocation();
let currentCues: CaptionCue[] = [];
let currentCuesVideoId: string | null = null;

// Real YouTube title/favicon tracking across SPA navigations
let lastRealYtTitle = document.title;
let lastRealFaviconHref: string | null = null;
let activeMaskTitle: string | null = null;
let applyingTitleMask = false;
let applyingFaviconMask = false;
let docObserver: MutationObserver | null = null;

// AudioContext lazy ducking (never attach createMediaElementSource while suspended)
const compressedVideos = new WeakSet<HTMLVideoElement>();
let audioCtx: AudioContext | null = null;
let compressorNode: DynamicsCompressorNode | null = null;
let gainNode: GainNode | null = null;
let baseVideoVolume: number | null = null;
let applyingFallbackDuckVolume = false;
let audioContextListenersBound = false;
let userGestureUpgradeBound = false;
let audioUnlockArmed = false;
const boundVideos = new WeakSet<HTMLVideoElement>();

// Visibility-Wake curtain state
let curtainEl: HTMLDivElement | null = null;
let curtainMsgEl: HTMLSpanElement | null = null;
let curtainKeyListenerBound = false;
let wakeModeActive = false;
let wakeInFlight = false;
let hasEverBeenVisible = document.visibilityState === 'visible';
let wakeSettleTimer: number | null = null;
let wakeSettleRaf1: number | null = null;
let wakeSettleRaf2: number | null = null;
let bgDeferredCheckTimer: number | null = null;

// DOM caption fallback
let fallbackObserver: MutationObserver | null = null;
let lastFallbackText = '';
let lastPlaybackPushAt = 0;

// WebRTC Video-Only Sender
let activeCaptureStream: MediaStream | null = null;
let activePc: RTCPeerConnection | null = null;
let activeStreamSessionId: string | null = null;
let activeTargetWorkTabId: number | null = null;

function getVideoIdFromLocation(): string | null {
  return extractVideoId(window.location.href);
}

function isWatchLikeRoute(): boolean {
  const path = window.location.pathname;
  return path === '/watch' || path.startsWith('/shorts/') || path.startsWith('/live/');
}

function isMainPlayerVideo(video: HTMLVideoElement): boolean {
  if (video.closest('ytd-video-preview')) return false;
  return Boolean(video.closest('#movie_player, #shorts-player'));
}

function getVideoElement(): HTMLVideoElement | null {
  const candidates = document.querySelectorAll<HTMLVideoElement>(
    '#movie_player video.html5-main-video, #shorts-player video',
  );
  for (const el of candidates) {
    if (!el.closest('ytd-video-preview')) {
      return el;
    }
  }
  return null;
}

function safeRuntimeSend(msg: ExtensionMessage): void {
  try {
    void chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    // Extension context invalidated on reload
  }
}

function postToBridge(msg: ControllerToBridgeMessage): void {
  window.postMessage(msg, window.location.origin);
}

function isStealthActive(): boolean {
  return config.stealthMode !== 'off';
}

function ensureNativeCcStyleTag(): void {
  const root = document.head ?? document.documentElement;
  if (!root || document.getElementById(NATIVE_CC_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = NATIVE_CC_STYLE_ID;
  style.textContent = `html.${NATIVE_CC_HIDE_CLASS} .ytp-caption-window-container { opacity: 0 !important; pointer-events: none !important; }`;
  root.appendChild(style);
}

function syncNativeCcVisibility(): void {
  if (!configLoaded) return;
  ensureNativeCcStyleTag();
  const shouldHide = isStealthActive();
  document.documentElement?.classList.toggle(NATIVE_CC_HIDE_CLASS, shouldHide);
  postToBridge({
    channel: BRIDGE_CHANNEL,
    direction: 'to-bridge',
    type: 'BRIDGE_SET_STEALTH',
    enabled: shouldHide,
  });
}

function captureRealFaviconIfNeeded(): void {
  if (lastRealFaviconHref !== null || !document.head) return;
  const iconEl = document.head.querySelector<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]');
  if (iconEl?.href && !iconEl.href.startsWith('data:image/svg+xml')) {
    lastRealFaviconHref = iconEl.href;
  }
}

function applyFavicon(href: string): void {
  // document.head may be null at document_start; MutationObserver will re-apply once <head> exists
  if (!document.head) return;
  applyingFaviconMask = true;
  try {
    const existing = document.head.querySelectorAll<HTMLLinkElement>('link[rel*="icon"]');
    if (existing.length === 0) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = href;
      document.head.appendChild(link);
    } else {
      existing.forEach((link) => {
        link.href = href;
      });
    }
  } finally {
    applyingFaviconMask = false;
  }
}

function applyTabCamouflage(): void {
  if (!configLoaded) return;

  if (!isStealthActive()) {
    activeMaskTitle = null;
    if (lastRealYtTitle && document.title !== lastRealYtTitle) {
      applyingTitleMask = true;
      document.title = lastRealYtTitle;
      applyingTitleMask = false;
    }
    if (lastRealFaviconHref) {
      applyFavicon(lastRealFaviconHref);
    }
    return;
  }

  captureRealFaviconIfNeeded();
  const preset = getCamouflagePreset(config.camouflagePresetId);

  if (document.title && document.title !== preset.title) {
    lastRealYtTitle = document.title;
  }
  activeMaskTitle = preset.title;
  if (document.title !== preset.title) {
    applyingTitleMask = true;
    document.title = preset.title;
    applyingTitleMask = false;
  }

  applyFavicon(preset.faviconSvgDataUri);
}

function initCamouflageObservers(): void {
  if (docObserver || !document.documentElement) return;

  // Observe from document_start so <head>, <title>, and <link rel="icon"> are masked before red icon flash
  docObserver = new MutationObserver(() => {
    if (!configLoaded) return;

    if (!applyingTitleMask) {
      const currentTitle = document.title;
      if (currentTitle && (!activeMaskTitle || currentTitle !== activeMaskTitle)) {
        lastRealYtTitle = currentTitle;
      }
      if (activeMaskTitle && currentTitle !== activeMaskTitle) {
        applyingTitleMask = true;
        document.title = activeMaskTitle;
        applyingTitleMask = false;
      }
    }

    if (!applyingFaviconMask && isStealthActive() && document.head) {
      const preset = getCamouflagePreset(config.camouflagePresetId);
      const icons = document.head.querySelectorAll<HTMLLinkElement>('link[rel*="icon"]');
      if (icons.length === 0) {
        applyFavicon(preset.faviconSvgDataUri);
      } else {
        for (const icon of icons) {
          if (icon.href !== preset.faviconSvgDataUri) {
            if (icon.href && !icon.href.startsWith('data:image/svg+xml')) {
              lastRealFaviconHref = icon.href;
            }
            applyFavicon(preset.faviconSvgDataUri);
            break;
          }
        }
      }
    }
  });

  docObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href'],
  });
}

function applyDuckingSettings(video: HTMLVideoElement): void {
  const shouldDuck = config.autoDucking && isStealthActive();

  if (compressedVideos.has(video) && gainNode && compressorNode) {
    gainNode.gain.value = shouldDuck ? 0.72 : 1.0;
    compressorNode.ratio.value = shouldDuck ? 8 : 1;
    return;
  }

  if (baseVideoVolume === null) {
    baseVideoVolume = video.volume;
  }
  const targetVol = computeFallbackDuckVolume(baseVideoVolume, shouldDuck);
  if (Math.abs(video.volume - targetVol) > 0.001) {
    applyingFallbackDuckVolume = true;
    video.volume = targetVol;
    applyingFallbackDuckVolume = false;
  }
}

function attachWebAudioCompressor(video: HTMLVideoElement): void {
  if (!audioCtx || audioCtx.state !== 'running') return;

  if (!compressedVideos.has(video)) {
    try {
      // Restore base volume before routing through Web Audio to avoid double attenuation
      if (baseVideoVolume !== null && Math.abs(video.volume - baseVideoVolume) > 0.001) {
        applyingFallbackDuckVolume = true;
        video.volume = baseVideoVolume;
        applyingFallbackDuckVolume = false;
      }

      const source = audioCtx.createMediaElementSource(video);
      compressorNode = audioCtx.createDynamicsCompressor();
      compressorNode.threshold.value = -24;
      compressorNode.knee.value = 18;
      compressorNode.ratio.value = 8;
      compressorNode.attack.value = 0.003;
      compressorNode.release.value = 0.25;

      gainNode = audioCtx.createGain();
      source.connect(compressorNode);
      compressorNode.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      compressedVideos.add(video);
    } catch {
      // Ignore if media element already attached
    }
  }

  applyDuckingSettings(video);
}

function bindUserGestureAudioUpgrade(): void {
  if (userGestureUpgradeBound) return;
  userGestureUpgradeBound = true;

  const onUserGesture = (): void => {
    const video = getVideoElement();
    if (audioCtx && audioCtx.state !== 'running') {
      void audioCtx.resume().catch(() => {});
    }

    if (audioUnlockArmed) {
      audioUnlockArmed = false;
      if (video && !panicked) {
        video.muted = false;
        if (video.paused) {
          attemptPlay(video);
        }
      }
      safeRuntimeSend({ type: 'YT_AUDIO_UNLOCKED' });
    }
  };

  window.addEventListener('pointerdown', onUserGesture, { capture: true });
  window.addEventListener('keydown', onUserGesture, { capture: true });
}

function setupLazyAudioDucking(video: HTMLVideoElement): void {
  if (baseVideoVolume === null) {
    baseVideoVolume = video.volume;
  }

  try {
    audioCtx = audioCtx ?? new AudioContext();
  } catch {
    applyDuckingSettings(video);
    return;
  }

  if (!audioContextListenersBound) {
    audioContextListenersBound = true;
    audioCtx.addEventListener('statechange', () => {
      const currentVideo = getVideoElement();
      if (currentVideo && audioCtx?.state === 'running') {
        attachWebAudioCompressor(currentVideo);
      }
    });
  }

  bindUserGestureAudioUpgrade();

  if (audioCtx.state !== 'running') {
    // Non-blocking resume; never hijack <video> output while AudioContext is suspended
    void audioCtx.resume().catch(() => {});
    applyDuckingSettings(video);
    return;
  }

  attachWebAudioCompressor(video);
}

function buildPlaybackSnapshot(video: HTMLVideoElement | null): PlaybackSnapshot {
  const vId = getVideoIdFromLocation();
  return {
    videoId: vId,
    title: lastRealYtTitle || document.title,
    isPlaying: video ? !video.paused && !video.ended : false,
    hasEverBeenVisible,
    currentTimeMs: video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime * 1000) : 0,
    durationMs: video && Number.isFinite(video.duration) ? Math.floor(video.duration * 1000) : 0,
    playbackRate: video && Number.isFinite(video.playbackRate) ? video.playbackRate : 1,
    updatedAtMs: Date.now(),
  };
}

function onCurtainWindowKeyDown(e: KeyboardEvent): void {
  if (!curtainEl || e.repeat || e.key === 'Escape') return;
  if (e.key === ' ' || e.code === 'Space' || e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    completeInteractiveAudioUnlock();
  }
}

function clearWakeSettleTimers(): void {
  if (wakeSettleRaf1 !== null) {
    window.cancelAnimationFrame(wakeSettleRaf1);
    wakeSettleRaf1 = null;
  }
  if (wakeSettleRaf2 !== null) {
    window.cancelAnimationFrame(wakeSettleRaf2);
    wakeSettleRaf2 = null;
  }
  if (wakeSettleTimer !== null) {
    window.clearTimeout(wakeSettleTimer);
    wakeSettleTimer = null;
  }
}

function removeCurtain(): void {
  clearWakeSettleTimers();
  if (curtainKeyListenerBound) {
    window.removeEventListener('keydown', onCurtainWindowKeyDown, { capture: true });
    curtainKeyListenerBound = false;
  }
  if (curtainEl) {
    curtainEl.remove();
    curtainEl = null;
    curtainMsgEl = null;
  }
  wakeModeActive = false;
  wakeInFlight = false;
}

function scheduleUnlockedReturn(): void {
  clearWakeSettleTimers();
  // Wait 2 animation frames + 150ms after tab becomes visible so Chrome finishes releasing audio deferral
  wakeSettleRaf1 = window.requestAnimationFrame(() => {
    wakeSettleRaf1 = null;
    wakeSettleRaf2 = window.requestAnimationFrame(() => {
      wakeSettleRaf2 = null;
      wakeSettleTimer = window.setTimeout(() => {
        wakeSettleTimer = null;
        wakeInFlight = false;
        if (!wakeModeActive || panicked || document.visibilityState !== 'visible') {
          return;
        }
        emitPlaybackUpdate(true);
        safeRuntimeSend({ type: 'YT_AUDIO_UNLOCKED' });
      }, 150);
    });
  });
}

function completeInteractiveAudioUnlock(): void {
  const video = getVideoElement();
  if (audioCtx && audioCtx.state !== 'running') {
    void audioCtx.resume().catch(() => {});
  }
  if (video && !panicked) {
    video.muted = false;
    if (video.paused) {
      void video.play().catch(() => {});
    }
  }
  audioUnlockArmed = false;
  if (wakeModeActive) {
    if (curtainMsgEl) {
      curtainMsgEl.textContent = 'Returning to workspace...';
    }
    safeRuntimeSend({ type: 'YT_AUDIO_UNLOCKED' });
  } else {
    removeCurtain();
  }
}

function showCurtain(color: string, interactiveOnClick: boolean): void {
  const hostRoot = document.body ?? document.documentElement;
  if (!hostRoot) return;

  if (!curtainEl) {
    const el = document.createElement('div');
    el.id = CURTAIN_ELEMENT_ID;
    el.tabIndex = -1;
    el.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;outline:none;';

    const msgSpan = document.createElement('span');
    msgSpan.style.cssText =
      'font-size:12px;opacity:0.6;padding:8px 12px;border-radius:8px;background:rgba(148,163,184,0.14);color:#94a3b8;';
    msgSpan.textContent = 'Syncing audio...';

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.textContent = '×';
    dismissBtn.title = 'Close overlay cover';
    dismissBtn.style.cssText =
      'position:fixed;top:14px;right:16px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#94a3b8;border-radius:6px;padding:4px 9px;font-size:13px;cursor:pointer;';
    dismissBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    dismissBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeCurtain();
    });

    el.addEventListener('pointerdown', () => {
      if (wakeModeActive || audioUnlockArmed) {
        completeInteractiveAudioUnlock();
      }
    });

    el.append(msgSpan, dismissBtn);
    hostRoot.appendChild(el);
    curtainEl = el;
    curtainMsgEl = msgSpan;
  }

  curtainEl.style.backgroundColor = color;
  if (curtainMsgEl) {
    curtainMsgEl.textContent = interactiveOnClick
      ? 'Nhấn Space / Enter hoặc click 1× để mở tiếng & quay lại'
      : 'Syncing audio...';
  }

  if (!curtainKeyListenerBound) {
    window.addEventListener('keydown', onCurtainWindowKeyDown, { capture: true });
    curtainKeyListenerBound = true;
  }

  if (interactiveOnClick) {
    curtainEl.focus();
  }
}

function runVisibilityWakePlayAttempt(): void {
  if (!wakeModeActive || wakeInFlight || document.visibilityState !== 'visible') {
    return;
  }

  const video = getVideoElement();
  if (!video) return;

  wakeInFlight = true;
  if (!panicked) {
    video.muted = false;
  }

  if (!video.paused && !video.ended) {
    scheduleUnlockedReturn();
    return;
  }

  void video
    .play()
    .then(() => {
      scheduleUnlockedReturn();
    })
    .catch((err: unknown) => {
      wakeInFlight = false;
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
      if (name === 'NotAllowedError') {
        audioUnlockArmed = true;
        if (curtainEl) {
          showCurtain(curtainEl.style.backgroundColor || '#191919', true);
        }
        safeRuntimeSend({ type: 'YT_WAKE_NEEDS_INTERACTION' });
      }
    });
}

function scheduleBackgroundDeferralCheck(): void {
  if (bgDeferredCheckTimer !== null) {
    window.clearTimeout(bgDeferredCheckTimer);
  }
  bgDeferredCheckTimer = window.setTimeout(() => {
    bgDeferredCheckTimer = null;
    if (hasEverBeenVisible || !isStealthActive() || panicked) return;
    if (isWatchLikeRoute()) {
      safeRuntimeSend({ type: 'YT_PLAYBACK_BLOCKED', reason: 'autoplay-blocked' });
    }
  }, 850);
}

function emitPlaybackUpdate(force = false): void {
  const now = Date.now();
  if (!force && now - lastPlaybackPushAt < 900) {
    return;
  }
  lastPlaybackPushAt = now;
  const video = getVideoElement();
  const isMain = isWatchLikeRoute() && video !== null && isMainPlayerVideo(video);
  safeRuntimeSend({
    type: 'YT_PLAYBACK_UPDATE',
    playback: buildPlaybackSnapshot(video),
    isMainPlayer: isMain,
  });
}

function ensureDomFallbackObserver(): void {
  if (fallbackObserver) return;
  const container = document.querySelector('.ytp-caption-window-container');
  if (!container) return;

  fallbackObserver = new MutationObserver(() => {
    const vId = getVideoIdFromLocation();
    if (!vId || (currentCuesVideoId === vId && currentCues.length > 0)) return;
    const segments = Array.from(container.querySelectorAll('.ytp-caption-segment'))
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean);
    const text = segments.join(' ').replace(/\s+/g, ' ').trim();
    if (text && text !== lastFallbackText) {
      lastFallbackText = text;
      safeRuntimeSend({
        type: 'YT_LIVE_CAPTION_FALLBACK',
        videoId: vId,
        text,
      });
    }
  });
  fallbackObserver.observe(container, { childList: true, subtree: true, characterData: true });
}

function stopWebRtcSender(reason: 'panic' | 'mode-off' | 'tab-switched'): void {
  if (activePc) {
    try {
      activePc.close();
    } catch {
      // Ignore close errors
    }
    activePc = null;
  }
  activeStreamSessionId = null;
  activeTargetWorkTabId = null;

  if ((reason === 'panic' || reason === 'mode-off') && activeCaptureStream) {
    for (const track of activeCaptureStream.getTracks()) {
      track.stop();
    }
    activeCaptureStream = null;
  }
}

function getOrCreateVideoTrack(video: HTMLVideoElement): { stream: MediaStream; track: MediaStreamTrack } | null {
  if (activeCaptureStream) {
    const liveTrack = activeCaptureStream.getVideoTracks().find((t) => t.readyState === 'live');
    if (liveTrack) {
      return { stream: activeCaptureStream, track: liveTrack };
    }
  }

  const captured = video.captureStream?.(15) ?? video.mozCaptureStream?.(15);
  if (!captured) return null;

  // Never include audio tracks in loopback stream
  for (const audioTrack of captured.getAudioTracks()) {
    audioTrack.stop();
    captured.removeTrack(audioTrack);
  }

  const videoTrack = captured.getVideoTracks()[0];
  if (!videoTrack) return null;

  activeCaptureStream = captured;
  return { stream: captured, track: videoTrack };
}

async function startWebRtcOffer(targetWorkTabId: number, streamSessionId: string): Promise<void> {
  const video = getVideoElement();
  if (!video) return;

  stopWebRtcSender('tab-switched');

  const media = getOrCreateVideoTrack(video);
  if (!media) return;

  activeStreamSessionId = streamSessionId;
  activeTargetWorkTabId = targetWorkTabId;

  const pc = new RTCPeerConnection(RTC_CONFIG);
  activePc = pc;
  pc.addTrack(media.track, media.stream);

  pc.onicecandidate = (event) => {
    if (!event.candidate || !isMatchingSession(activeStreamSessionId, streamSessionId)) {
      return;
    }
    safeRuntimeSend({
      type: 'WEBRTC_ICE',
      streamSessionId,
      candidate: event.candidate.toJSON(),
      from: 'yt',
      targetWorkTabId,
    });
  };

  try {
    const offer = await pc.createOffer();
    if (!isMatchingSession(activeStreamSessionId, streamSessionId)) return;
    await pc.setLocalDescription(offer);
    if (!isMatchingSession(activeStreamSessionId, streamSessionId) || !pc.localDescription) return;

    safeRuntimeSend({
      type: 'WEBRTC_OFFER',
      streamSessionId,
      sdp: pc.localDescription.toJSON(),
      targetWorkTabId,
    });
  } catch {
    stopWebRtcSender('tab-switched');
  }
}

function bindVideoEvents(): void {
  const video = getVideoElement();
  if (!video || boundVideos.has(video)) return;
  boundVideos.add(video);

  video.addEventListener('volumechange', () => {
    if (!applyingFallbackDuckVolume) {
      baseVideoVolume = video.volume;
    }
  });
  video.addEventListener('play', () => {
    setupLazyAudioDucking(video);
    emitPlaybackUpdate(true);
  });
  video.addEventListener('pause', () => emitPlaybackUpdate(true));
  video.addEventListener('seeked', () => emitPlaybackUpdate(true));
  video.addEventListener('ratechange', () => emitPlaybackUpdate(true));
  video.addEventListener('loadedmetadata', () => emitPlaybackUpdate(true));
  video.addEventListener('timeupdate', () => emitPlaybackUpdate(false));
}

function attemptPlay(video: HTMLVideoElement): void {
  void video.play().catch((err: unknown) => {
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
    if (name === 'NotAllowedError') {
      safeRuntimeSend({ type: 'YT_PLAYBACK_BLOCKED', reason: 'autoplay-blocked' });
    }
    emitPlaybackUpdate(true);
  });
}

function handleOverlayControl(action: ExtensionMessage & { type: 'OVERLAY_CONTROL' }): void {
  const video = getVideoElement();
  if (!video) return;

  switch (action.action) {
    case 'play':
      attemptPlay(video);
      break;
    case 'pause':
      video.pause();
      break;
    case 'toggle':
      if (video.paused) {
        attemptPlay(video);
      } else {
        video.pause();
      }
      break;
    case 'seekBack':
      video.currentTime = Math.max(0, video.currentTime - 10);
      break;
    case 'seekForward':
      video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
      break;
  }
  emitPlaybackUpdate(true);
}

// 1. Attach bridge listener FIRST, then send BRIDGE_READY
window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as BridgeToControllerMessage | undefined;
  if (!data || data.channel !== BRIDGE_CHANNEL || data.direction !== 'to-controller') {
    return;
  }

  if (data.type === 'BRIDGE_TIMEDTEXT') {
    const parsed = parseJson3TimedText(data.payload);
    if (parsed.length > 0) {
      currentCues = parsed;
      currentCuesVideoId = data.videoId;
      safeRuntimeSend({
        type: 'YT_TIMEDTEXT_CUES',
        videoId: data.videoId,
        cues: parsed,
      });
    }
    return;
  }

  if (data.type === 'BRIDGE_VIDEO_META') {
    currentVideoId = data.videoId;
    if (!activeMaskTitle || data.title !== activeMaskTitle) {
      lastRealYtTitle = data.title;
    }
    if (currentCuesVideoId !== data.videoId) {
      currentCues = [];
      lastFallbackText = '';
    }
    bindVideoEvents();
    ensureDomFallbackObserver();
    applyTabCamouflage();
    emitPlaybackUpdate(true);
  }
});

chrome.runtime.onMessage.addListener((msg: ExtensionMessage) => {
  switch (msg.type) {
    case 'CONFIG_UPDATED':
    case 'STATE_SYNC': {
      config = msg.config;
      configLoaded = true;
      if (msg.type === 'STATE_SYNC') {
        panicked = msg.state.panicked;
      }
      syncNativeCcVisibility();
      applyTabCamouflage();
      const video = getVideoElement();
      if (video) {
        if (
          msg.type === 'STATE_SYNC' &&
          !panicked &&
          msg.state.pendingUnmuteYtTabId !== null &&
          msg.state.pendingUnmuteYtTabId === msg.state.primaryYtTabId
        ) {
          video.muted = false;
        }
        applyDuckingSettings(video);
      }
      if (config.stealthMode !== 'video' || panicked) {
        stopWebRtcSender(panicked ? 'panic' : 'mode-off');
      }
      break;
    }
    case 'SHOW_CURTAIN_AND_WAKE': {
      wakeModeActive = true;
      audioUnlockArmed = true;
      showCurtain(msg.curtainColor, false);
      runVisibilityWakePlayAttempt();
      break;
    }
    case 'OVERLAY_CONTROL':
      handleOverlayControl(msg);
      break;
    case 'YT_LOAD_VIDEO': {
      currentCues = [];
      currentCuesVideoId = msg.videoId;
      lastFallbackText = '';
      if (msg.ensureUnmuted && !panicked) {
        const video = getVideoElement();
        if (video) {
          video.muted = false;
        }
      }
      postToBridge({
        channel: BRIDGE_CHANNEL,
        direction: 'to-bridge',
        type: 'BRIDGE_LOAD_VIDEO',
        videoId: msg.videoId,
      });
      break;
    }
    case 'PAUSE_AND_STOP_STREAM': {
      panicked = true;
      audioUnlockArmed = false;
      removeCurtain();
      const video = getVideoElement();
      if (video) {
        video.pause();
      }
      stopWebRtcSender('panic');
      emitPlaybackUpdate(true);
      break;
    }
    case 'YT_RESYNC_CUES':
      if (currentCuesVideoId && currentCues.length > 0) {
        safeRuntimeSend({
          type: 'YT_TIMEDTEXT_CUES',
          videoId: currentCuesVideoId,
          cues: currentCues,
        });
      }
      emitPlaybackUpdate(true);
      break;
    case 'WEBRTC_REQUEST_START':
      if (!panicked && config.stealthMode === 'video') {
        void startWebRtcOffer(msg.targetWorkTabId, msg.streamSessionId);
      }
      break;
    case 'WEBRTC_ANSWER':
      if (activePc && isMatchingSession(activeStreamSessionId, msg.streamSessionId)) {
        void activePc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).catch(() => {});
      }
      break;
    case 'WEBRTC_ICE':
      if (
        msg.from === 'overlay' &&
        activePc &&
        isMatchingSession(activeStreamSessionId, msg.streamSessionId)
      ) {
        void activePc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      }
      break;
    case 'WEBRTC_STOP':
      if (isMatchingSession(activeStreamSessionId, msg.streamSessionId) || msg.reason !== 'tab-switched') {
        stopWebRtcSender(msg.reason);
      }
      break;
  }
});

// Check bgCurtain at document_start matched strictly by extractVideoId(location.href)
void chrome.storage.local
  .get(BG_CURTAIN_LOCAL_KEY)
  .then((res) => {
    const rec = res[BG_CURTAIN_LOCAL_KEY] as { videoId?: string; color?: string; expiresAt?: number } | undefined;
    if (!rec) return;

    if (typeof rec.expiresAt === 'number' && Date.now() > rec.expiresAt) {
      void chrome.storage.local.remove(BG_CURTAIN_LOCAL_KEY);
      return;
    }

    const locVideoId = extractVideoId(window.location.href);
    if (locVideoId && rec.videoId === locVideoId) {
      void chrome.storage.local.remove(BG_CURTAIN_LOCAL_KEY);
      if (document.hidden && rec.color) {
        showCurtain(rec.color, false);
      }
    }
  })
  .catch(() => {});

// Remove curtain ONLY AFTER the browser has switched away from the YouTube tab (document.hidden === true)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    const firstTimeVisible = !hasEverBeenVisible;
    hasEverBeenVisible = true;
    if (wakeModeActive) {
      runVisibilityWakePlayAttempt();
    } else if (firstTimeVisible) {
      emitPlaybackUpdate(true);
    }
  } else if (document.hidden && curtainEl) {
    removeCurtain();
  }
});

window.addEventListener('pagehide', () => {
  safeRuntimeSend({ type: 'YT_UNREGISTER' });
});

window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    safeRuntimeSend({ type: 'YT_REGISTER', playback: buildPlaybackSnapshot(getVideoElement()) });
  }
});

// Initialize early at document_start to apply Tab Camouflage before red favicon flash
initCamouflageObservers();
void chrome.storage.sync
  .get(CONFIG_KEY)
  .then((res) => {
    const stored = res[CONFIG_KEY] as Partial<StealthConfig> | undefined;
    config = { ...DEFAULT_STEALTH_CONFIG, ...stored };
    configLoaded = true;
    syncNativeCcVisibility();
    applyTabCamouflage();
  })
  .catch(() => {
    configLoaded = true;
  });

function onDomReady(): void {
  initCamouflageObservers();
  bindVideoEvents();
  ensureDomFallbackObserver();
  syncNativeCcVisibility();
  applyTabCamouflage();
  postToBridge({ channel: BRIDGE_CHANNEL, direction: 'to-bridge', type: 'BRIDGE_READY' });
  safeRuntimeSend({ type: 'YT_REGISTER', playback: buildPlaybackSnapshot(getVideoElement()) });
  scheduleBackgroundDeferralCheck();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
} else {
  onDomReady();
}

window.addEventListener('yt-navigate-finish', () => {
  initCamouflageObservers();
  bindVideoEvents();
  ensureDomFallbackObserver();
  emitPlaybackUpdate(true);
});

window.setInterval(() => {
  bindVideoEvents();
  ensureDomFallbackObserver();
}, 2000);
