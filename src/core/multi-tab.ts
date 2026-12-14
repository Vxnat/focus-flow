import type { PlaybackSnapshot, SessionState, YtTabMeta } from './protocol';

function toYtTabMeta(tabId: number, playback: PlaybackSnapshot): YtTabMeta {
  return {
    tabId,
    videoId: playback.videoId,
    title: playback.title,
    isPlaying: playback.isPlaying,
    updatedAtMs: playback.updatedAtMs,
  };
}

export function selectFallbackPrimaryYtTab(knownYtTabs: Record<number, YtTabMeta>): number | null {
  const entries = Object.values(knownYtTabs);
  if (entries.length === 0) return null;

  const playing = entries.find((t) => t.isPlaying);
  if (playing) return playing.tabId;

  const withVideo = entries.find((t) => Boolean(t.videoId));
  if (withVideo) return withVideo.tabId;

  return entries[0]?.tabId ?? null;
}

export function registerYtTab(
  state: SessionState,
  tabId: number,
  playback: PlaybackSnapshot,
): { state: SessionState; isPrimary: boolean; pauseOtherTabIds: number[] } {
  const meta = toYtTabMeta(tabId, playback);
  const nextKnown = { ...state.knownYtTabs, [tabId]: meta };

  // A newly opened paused tab must NOT steal primaryYtTabId from an existing primary tab
  const shouldPromote =
    state.primaryYtTabId === null ||
    state.primaryYtTabId === tabId ||
    playback.isPlaying;

  const nextPrimary = shouldPromote ? tabId : state.primaryYtTabId;
  const pauseOtherTabIds =
    shouldPromote && playback.isPlaying
      ? Object.keys(nextKnown)
          .map(Number)
          .filter((id) => id !== tabId)
      : [];

  return {
    state: {
      ...state,
      knownYtTabs: nextKnown,
      primaryYtTabId: nextPrimary,
      lastWorkTabId: state.lastWorkTabId === tabId ? null : state.lastWorkTabId,
      playback: nextPrimary === tabId ? playback : state.playback,
    },
    isPrimary: nextPrimary === tabId,
    pauseOtherTabIds,
  };
}

export function updateYtTabPlayback(
  state: SessionState,
  tabId: number,
  playback: PlaybackSnapshot,
  isMainPlayer: boolean,
): { state: SessionState; promotedNewPrimary: boolean; pauseOtherTabIds: number[] } {
  const meta = toYtTabMeta(tabId, playback);
  const nextKnown = { ...state.knownYtTabs, [tabId]: meta };

  let nextPrimary = state.primaryYtTabId;
  let promotedNewPrimary = false;

  if (isMainPlayer && playback.isPlaying && state.primaryYtTabId !== tabId) {
    nextPrimary = tabId;
    promotedNewPrimary = true;
  } else if (state.primaryYtTabId === null && isMainPlayer) {
    nextPrimary = tabId;
    promotedNewPrimary = true;
  }

  const pauseOtherTabIds = promotedNewPrimary
    ? Object.keys(nextKnown)
        .map(Number)
        .filter((id) => id !== tabId)
    : [];

  return {
    state: {
      ...state,
      knownYtTabs: nextKnown,
      primaryYtTabId: nextPrimary,
      playback: nextPrimary === tabId ? playback : state.playback,
    },
    promotedNewPrimary,
    pauseOtherTabIds,
  };
}

export function unregisterYtTab(
  state: SessionState,
  tabId: number,
): { state: SessionState; primaryChanged: boolean } {
  if (!(tabId in state.knownYtTabs) && state.primaryYtTabId !== tabId) {
    return { state, primaryChanged: false };
  }

  const nextKnown = { ...state.knownYtTabs };
  delete nextKnown[tabId];

  const wasPrimary = state.primaryYtTabId === tabId;
  const nextPrimary = wasPrimary ? selectFallbackPrimaryYtTab(nextKnown) : state.primaryYtTabId;
  const fallbackMeta = nextPrimary !== null ? nextKnown[nextPrimary] : undefined;

  const nextPlayback: PlaybackSnapshot | null = wasPrimary
    ? fallbackMeta
      ? {
          videoId: fallbackMeta.videoId,
          title: fallbackMeta.title,
          isPlaying: fallbackMeta.isPlaying,
          currentTimeMs: 0,
          durationMs: 0,
          playbackRate: 1,
          updatedAtMs: fallbackMeta.updatedAtMs,
        }
      : null
    : state.playback;

  return {
    state: {
      ...state,
      knownYtTabs: nextKnown,
      primaryYtTabId: nextPrimary,
      streamSessionId: wasPrimary ? null : state.streamSessionId,
      playback: nextPlayback,
      pendingUnmuteYtTabId: state.pendingUnmuteYtTabId === tabId ? null : state.pendingUnmuteYtTabId,
      pendingWakeReturn: state.pendingWakeReturn?.ytTabId === tabId ? null : state.pendingWakeReturn,
    },
    primaryChanged: wasPrimary,
  };
}

export function switchPrimaryYtTab(
  state: SessionState,
  tabId: number,
): { state: SessionState; pauseOtherTabIds: number[]; changed: boolean } {
  const targetMeta = state.knownYtTabs[tabId];
  if (!targetMeta) {
    return { state, pauseOtherTabIds: [], changed: false };
  }

  const pauseOtherTabIds = Object.keys(state.knownYtTabs)
    .map(Number)
    .filter((id) => id !== tabId);

  return {
    state: {
      ...state,
      primaryYtTabId: tabId,
      playback: {
        videoId: targetMeta.videoId,
        title: targetMeta.title,
        isPlaying: targetMeta.isPlaying,
        currentTimeMs: 0,
        durationMs: 0,
        playbackRate: 1,
        updatedAtMs: targetMeta.updatedAtMs,
      },
    },
    pauseOtherTabIds,
    changed: state.primaryYtTabId !== tabId,
  };
}

