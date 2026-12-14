import {
  BRIDGE_CHANNEL,
  type BridgeToControllerMessage,
  type ControllerToBridgeMessage,
} from '../../core/protocol';

interface CachedTimedText {
  videoId: string;
  payload: unknown;
}

let cachedTimedText: CachedTimedText | null = null;
let stealthEnabled = false;
let autoEnabledCc = false;
let programmaticCcClick = false;
let autoCcTimer: number | null = null;

function getCurrentVideoId(): string | null {
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get('v');
    if (v) return v;
    if (url.pathname.startsWith('/shorts/')) {
      return url.pathname.split('/')[2] ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function postToController(msg: BridgeToControllerMessage): void {
  window.postMessage(msg, window.location.origin);
}

function handleTimedTextPayload(requestUrl: string, rawText: string): void {
  if (!rawText || !rawText.trim()) return;
  try {
    const payload: unknown = JSON.parse(rawText);
    let videoId = getCurrentVideoId();
    try {
      const parsedUrl = new URL(requestUrl, window.location.origin);
      videoId = parsedUrl.searchParams.get('v') ?? videoId;
    } catch {
      // Ignore relative/malformed URL parsing errors
    }
    if (!videoId) return;

    cachedTimedText = { videoId, payload };
    postToController({
      channel: BRIDGE_CHANNEL,
      direction: 'to-controller',
      type: 'BRIDGE_TIMEDTEXT',
      videoId,
      payload,
    });
  } catch {
    // Non-JSON timedtext response (e.g., XML/empty); DOM fallback handles this
  }
}

function hookNetworkRequests(): void {
  const originalFetch = window.fetch;
  window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
    const response = await originalFetch.apply(this, args);
    try {
      const reqInput = args[0];
      const url = typeof reqInput === 'string' ? reqInput : reqInput instanceof Request ? reqInput.url : String(reqInput);
      if (url.includes('/api/timedtext')) {
        void response
          .clone()
          .text()
          .then((text) => handleTimedTextPayload(url, text))
          .catch(() => {});
      }
    } catch {
      // Never interfere with YouTube's own fetch lifecycle
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & { __ffUrl?: string },
    method: string,
    url: string | URL,
    async: boolean = true,
    username?: string | null,
    password?: string | null,
  ): void {
    this.__ffUrl = typeof url === 'string' ? url : url.toString();
    originalOpen.call(this, method, url, async, username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & { __ffUrl?: string },
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    if (this.__ffUrl?.includes('/api/timedtext')) {
      const reqUrl = this.__ffUrl;
      this.addEventListener('load', () => {
        if (typeof this.responseText === 'string') {
          handleTimedTextPayload(reqUrl, this.responseText);
        }
      });
    }
    originalSend.call(this, body);
  };
}

function getSubtitlesButton(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
}

function toggleCcButtonProgrammatically(targetPressed: boolean): boolean {
  const btn = getSubtitlesButton();
  if (!btn) return false;
  const isPressed = btn.getAttribute('aria-pressed') === 'true';
  if (isPressed === targetPressed) return false;

  programmaticCcClick = true;
  btn.click();
  window.setTimeout(() => {
    programmaticCcClick = false;
  }, 50);
  return true;
}

function clearAutoCcTimer(): void {
  if (autoCcTimer !== null) {
    window.clearTimeout(autoCcTimer);
    autoCcTimer = null;
  }
}

function scheduleAutoCcCheck(): void {
  clearAutoCcTimer();
  if (!stealthEnabled) return;

  const videoId = getCurrentVideoId();
  if (!videoId) return;
  if (cachedTimedText && cachedTimedText.videoId === videoId) return;

  autoCcTimer = window.setTimeout(() => {
    autoCcTimer = null;
    if (!stealthEnabled) return;
    const currentId = getCurrentVideoId();
    if (!currentId || (cachedTimedText && cachedTimedText.videoId === currentId)) return;

    const btn = getSubtitlesButton();
    if (btn && btn.getAttribute('aria-pressed') === 'false' && btn.offsetParent !== null) {
      if (toggleCcButtonProgrammatically(true)) {
        autoEnabledCc = true;
        postToController({
          channel: BRIDGE_CHANNEL,
          direction: 'to-controller',
          type: 'BRIDGE_CC_STATE',
          autoEnabledCc,
        });
      }
    }
  }, 1500);
}

function emitVideoMeta(): void {
  const videoId = getCurrentVideoId();
  if (!videoId) return;
  postToController({
    channel: BRIDGE_CHANNEL,
    direction: 'to-controller',
    type: 'BRIDGE_VIDEO_META',
    videoId,
    title: document.title,
  });
}

function restoreCcIfAutoEnabled(): void {
  if (!autoEnabledCc) return;
  toggleCcButtonProgrammatically(false);
  autoEnabledCc = false;
  postToController({
    channel: BRIDGE_CHANNEL,
    direction: 'to-controller',
    type: 'BRIDGE_CC_STATE',
    autoEnabledCc: false,
  });
}

function navigateYouTubeSpa(videoId: string): void {
  cachedTimedText = null;
  clearAutoCcTimer();

  const targetPath = `/watch?v=${encodeURIComponent(videoId)}`;
  const ytdApp = document.querySelector('ytd-app') as
    | (HTMLElement & { fire?: (name: string, detail?: unknown) => void })
    | null;

  const endpoint = {
    commandMetadata: {
      webCommandMetadata: {
        url: targetPath,
        webPageType: 'WEB_PAGE_TYPE_WATCH',
        rootVe: 3832,
      },
    },
    watchEndpoint: { videoId },
  };

  let dispatched = false;
  if (ytdApp) {
    try {
      ytdApp.dispatchEvent(
        new CustomEvent('yt-navigate', {
          bubbles: true,
          composed: true,
          detail: { endpoint },
        }),
      );
      dispatched = true;
    } catch {
      dispatched = false;
    }
  }

  // Fallback to internal anchor delegation if URL didn't update
  window.setTimeout(() => {
    if (getCurrentVideoId() === videoId) {
      postToController({
        channel: BRIDGE_CHANNEL,
        direction: 'to-controller',
        type: 'BRIDGE_VIDEO_LOAD_RESULT',
        videoId,
        ok: true,
      });
      return;
    }

    if (ytdApp) {
      const link = document.createElement('a');
      link.className = 'yt-simple-endpoint';
      link.href = targetPath;
      link.style.display = 'none';
      ytdApp.appendChild(link);
      link.click();
      link.remove();
    }

    window.setTimeout(() => {
      const ok = getCurrentVideoId() === videoId;
      if (!ok) {
        window.location.assign(targetPath);
      }
      postToController({
        channel: BRIDGE_CHANNEL,
        direction: 'to-controller',
        type: 'BRIDGE_VIDEO_LOAD_RESULT',
        videoId,
        ok: ok || !dispatched,
      });
    }, 250);
  }, 80);
}

hookNetworkRequests();

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as ControllerToBridgeMessage | undefined;
  if (!data || data.channel !== BRIDGE_CHANNEL || data.direction !== 'to-bridge') {
    return;
  }

  if (data.type === 'BRIDGE_READY') {
    const currentId = getCurrentVideoId();
    if (currentId && cachedTimedText && cachedTimedText.videoId === currentId) {
      postToController({
        channel: BRIDGE_CHANNEL,
        direction: 'to-controller',
        type: 'BRIDGE_TIMEDTEXT',
        videoId: cachedTimedText.videoId,
        payload: cachedTimedText.payload,
      });
    }
    emitVideoMeta();
    postToController({
      channel: BRIDGE_CHANNEL,
      direction: 'to-controller',
      type: 'BRIDGE_CC_STATE',
      autoEnabledCc,
    });
    return;
  }

  if (data.type === 'BRIDGE_SET_STEALTH') {
    stealthEnabled = data.enabled;
    if (stealthEnabled) {
      scheduleAutoCcCheck();
    } else {
      clearAutoCcTimer();
      restoreCcIfAutoEnabled();
    }
    return;
  }

  if (data.type === 'BRIDGE_LOAD_VIDEO') {
    navigateYouTubeSpa(data.videoId);
  }
});

// Track manual CC toggles so we do not turn off captions the user deliberately enabled
document.addEventListener(
  'click',
  (event) => {
    if (programmaticCcClick) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.ytp-subtitles-button')) {
      autoEnabledCc = false;
    }
  },
  { capture: true },
);

window.addEventListener('yt-navigate-finish', () => {
  emitVideoMeta();
  if (stealthEnabled) {
    scheduleAutoCcCheck();
  }
});
