import type { SearchResultItem } from './youtube-search-parser';

export type StealthMode = 'off' | 'transcript' | 'video';
export type OverlaySkin = 'ticker' | 'comment' | 'terminal';
export type { SearchResultItem };

export interface StealthConfig {
  stealthMode: StealthMode;
  skin: OverlaySkin;
  opacity: number;
  monochrome: boolean;
  autoDucking: boolean;
  autoHideOnBlur: boolean;
  camouflagePresetId: string;
}

export const DEFAULT_STEALTH_CONFIG: StealthConfig = {
  stealthMode: 'transcript',
  skin: 'ticker',
  opacity: 0.72,
  monochrome: true,
  autoDucking: true,
  autoHideOnBlur: true,
  camouflagePresetId: 'meet',
};

export interface CaptionCue {
  startMs: number;
  durationMs: number;
  endMs: number;
  text: string;
}

export interface PlaybackSnapshot {
  videoId: string | null;
  title: string;
  isPlaying: boolean;
  hasEverBeenVisible?: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: number;
  updatedAtMs: number;
}

export interface YtTabMeta {
  tabId: number;
  videoId: string | null;
  title: string;
  isPlaying: boolean;
  updatedAtMs: number;
}

export interface BgCurtainRecord {
  videoId: string;
  color: string;
  expiresAt: number;
}

export interface PendingWakeReturn {
  ytTabId: number;
  workTabId: number;
  mode: 'quick' | 'interactive';
  expiresAt: number;
}

export interface SessionState {
  primaryYtTabId: number | null;
  knownYtTabs: Record<number, YtTabMeta>;
  lastWorkTabId: number | null;
  panicked: boolean;
  popupOpen: boolean;
  streamSessionId: string | null;
  playback: PlaybackSnapshot | null;
  pendingUnmuteYtTabId?: number | null;
  pendingWakeReturn?: PendingWakeReturn | null;
  pendingOpenSearchTabId?: number | null;
  pipOwnerTabId?: number | null;
}

export const INITIAL_SESSION_STATE: SessionState = {
  primaryYtTabId: null,
  knownYtTabs: {},
  lastWorkTabId: null,
  panicked: false,
  popupOpen: false,
  streamSessionId: null,
  playback: null,
  pendingUnmuteYtTabId: null,
  pendingWakeReturn: null,
  pendingOpenSearchTabId: null,
  pipOwnerTabId: null,
};

export const BRIDGE_CHANNEL = 'focusflow-yt-bridge';

export type BridgeToControllerMessage =
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-controller';
      type: 'BRIDGE_TIMEDTEXT';
      videoId: string;
      payload: unknown;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-controller';
      type: 'BRIDGE_VIDEO_META';
      videoId: string;
      title: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-controller';
      type: 'BRIDGE_CC_STATE';
      autoEnabledCc: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-controller';
      type: 'BRIDGE_VIDEO_LOAD_RESULT';
      videoId: string;
      ok: boolean;
    };

export type ControllerToBridgeMessage =
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-bridge';
      type: 'BRIDGE_READY';
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-bridge';
      type: 'BRIDGE_SET_STEALTH';
      enabled: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      direction: 'to-bridge';
      type: 'BRIDGE_LOAD_VIDEO';
      videoId: string;
    };

export type OverlayControlAction = 'play' | 'pause' | 'toggle' | 'seekBack' | 'seekForward';

export interface WebRtcSessionEnvelope {
  streamSessionId: string;
}

export type ExtensionMessage =
  | { type: 'YT_REGISTER'; playback: PlaybackSnapshot }
  | { type: 'YT_UNREGISTER' }
  | { type: 'YT_PLAYBACK_UPDATE'; playback: PlaybackSnapshot; isMainPlayer?: boolean }
  | { type: 'YT_TIMEDTEXT_CUES'; videoId: string; cues: CaptionCue[] }
  | { type: 'YT_LIVE_CAPTION_FALLBACK'; videoId: string; text: string }
  | { type: 'OVERLAY_READY' }
  | { type: 'OVERLAY_CONTROL'; action: OverlayControlAction }
  | { type: 'OVERLAY_PANIC'; source: 'double-escape' | 'overlay-button' }
  | { type: 'PANIC_HIDE' }
  | { type: 'RESTORE_STEALTH' }
  | { type: 'PAUSE_AND_STOP_STREAM' }
  | { type: 'YT_RESYNC_CUES' }
  | { type: 'YT_LOAD_VIDEO'; videoId: string; ensureUnmuted?: boolean }
  | { type: 'YT_PLAYBACK_BLOCKED'; reason: 'autoplay-blocked' }
  | { type: 'SHOW_CURTAIN_AND_WAKE'; curtainColor: string; mode: 'quick' | 'interactive' }
  | { type: 'YT_WAKE_NEEDS_INTERACTION' }
  | { type: 'YT_AUDIO_UNLOCKED' }
  | { type: 'REQUEST_WAKE_YT_AUDIO'; curtainColor: string }
  | { type: 'SWITCH_PRIMARY_YT_TAB'; tabId: number }
  | { type: 'SOURCE_DISCONNECTED' }
  | { type: 'SEARCH_VIDEOS'; query: string; searchRequestId: string }
  | { type: 'SEARCH_RESULTS'; searchRequestId: string; items: SearchResultItem[]; error?: string }
  | { type: 'SELECT_VIDEO'; videoId: string; curtainColor?: string }
  | { type: 'OPEN_OVERLAY_SEARCH'; targetTabId?: number }
  | { type: 'PIP_OPENED' }
  | { type: 'PIP_CLOSED' }
  | { type: 'POPUP_OPEN' }
  | { type: 'POPUP_CLOSED' }
  | { type: 'CONFIG_UPDATED'; config: StealthConfig }
  | {
      type: 'STATE_SYNC';
      state: SessionState;
      config: StealthConfig;
      cues?: CaptionCue[];
      liveFallbackText?: string;
      openSearchOnSync?: boolean;
    }
  | ({ type: 'WEBRTC_REQUEST_START'; targetWorkTabId: number } & WebRtcSessionEnvelope)
  | ({ type: 'WEBRTC_OFFER'; sdp: RTCSessionDescriptionInit; targetWorkTabId: number } & WebRtcSessionEnvelope)
  | ({ type: 'WEBRTC_ANSWER'; sdp: RTCSessionDescriptionInit; sourceWorkTabId?: number } & WebRtcSessionEnvelope)
  | ({ type: 'WEBRTC_ICE'; candidate: RTCIceCandidateInit; from: 'yt' | 'overlay'; targetWorkTabId?: number } & WebRtcSessionEnvelope)
  | ({ type: 'WEBRTC_STOP'; reason: 'panic' | 'mode-off' | 'tab-switched' } & WebRtcSessionEnvelope);

export function isMatchingSession(
  expectedSessionId: string | null | undefined,
  incomingSessionId: string | null | undefined,
): boolean {
  if (!expectedSessionId || !incomingSessionId) {
    return false;
  }
  return expectedSessionId === incomingSessionId;
}

let sessionCounter = 0;

export function createStreamSessionId(nowMs = Date.now()): string {
  sessionCounter += 1;
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ff-${nowMs.toString(36)}-${sessionCounter.toString(36)}`;
}

export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_STEALTH_CONFIG.opacity;
  return Math.min(1, Math.max(0.1, Number(value.toFixed(2))));
}

export function computeFallbackDuckVolume(baseVolume: number, shouldDuck: boolean, maxDuckVolume = 0.72): number {
  const safeBase = Number.isFinite(baseVolume) ? Math.min(1, Math.max(0, baseVolume)) : 1;
  return shouldDuck ? Math.min(safeBase, maxDuckVolume) : safeBase;
}
