import {
  registerYtTab,
  selectFallbackPrimaryYtTab,
  switchPrimaryYtTab,
  unregisterYtTab,
  updateYtTabPlayback,
} from '../../core/multi-tab';
import { PanicStateMachine } from '../../core/panic-state';
import {
  createStreamSessionId,
  DEFAULT_STEALTH_CONFIG,
  INITIAL_SESSION_STATE,
  isMatchingSession,
  type BgCurtainRecord,
  type CaptionCue,
  type ExtensionMessage,
  type SessionState,
  type StealthConfig,
} from '../../core/protocol';
import { parseDirectVideoInput, parseYouTubeSearchHtml } from '../../core/youtube-search-parser';

const SESSION_KEY = 'ff_session_state';
const CONFIG_KEY = 'ff_stealth_config';
const BG_CURTAIN_LOCAL_KEY = 'ff_bg_curtain';

// Transient per-SW-wake caches; resynced from YouTube tab if SW restarts
let transientCuesByVideo = new Map<string, CaptionCue[]>();
let transientFallbackText = '';
let activeSearchAbort: AbortController | null = null;
let latestSearchRequestId: string | null = null;
let wakeQuickTimer: ReturnType<typeof setTimeout> | null = null;

// Non-poisoning Promise queue for serialized SessionState mutations
let sessionQueue: Promise<void> = Promise.resolve();

async function loadSessionState(): Promise<SessionState> {
  const res = await chrome.storage.session.get(SESSION_KEY);
  const stored = res[SESSION_KEY] as SessionState | undefined;
  return stored
    ? { ...INITIAL_SESSION_STATE, ...stored, knownYtTabs: stored.knownYtTabs ?? {} }
    : { ...INITIAL_SESSION_STATE, knownYtTabs: {} };
}

async function saveSessionState(state: SessionState): Promise<void> {
  await chrome.storage.session.set({ [SESSION_KEY]: state });
}

function mutateSessionState<R extends { state: SessionState; result: unknown }>(
  updater: (state: SessionState) => R | Promise<R>,
): Promise<R['result']> {
  const result = sessionQueue.then(async () => {
    const state = await loadSessionState();
    const { state: nextState, result: out } = await updater(state);
    if (nextState !== state) {
      await saveSessionState(nextState);
    }
    return out;
  });

  // Keep queue alive even if a single mutation rejects
  sessionQueue = result.then(
    () => undefined,
    () => undefined,
  );

  return result;
}

async function getConfig(): Promise<StealthConfig> {
  const res = await chrome.storage.sync.get(CONFIG_KEY);
  const stored = res[CONFIG_KEY] as Partial<StealthConfig> | undefined;
  return { ...DEFAULT_STEALTH_CONFIG, ...stored };
}

async function saveConfig(config: StealthConfig): Promise<void> {
  await chrome.storage.sync.set({ [CONFIG_KEY]: config });
}

async function safeSendTabMessage(tabId: number | null | undefined, msg: ExtensionMessage): Promise<boolean> {
  if (typeof tabId !== 'number') return false;
  try {
    await chrome.tabs.sendMessage(tabId, msg);
    return true;
  } catch {
    return false;
  }
}

async function safeUpdateTab(tabId: number | null | undefined, props: chrome.tabs.UpdateProperties): Promise<boolean> {
  if (typeof tabId !== 'number') return false;
  try {
    await chrome.tabs.update(tabId, props);
    return true;
  } catch {
    return false;
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab ?? null;
  } catch {
    return null;
  }
}

async function getActiveTabId(): Promise<number | null> {
  const tab = await getActiveTab();
  return typeof tab?.id === 'number' ? tab.id : null;
}

function clearWakeQuickTimer(): void {
  if (wakeQuickTimer !== null) {
    clearTimeout(wakeQuickTimer);
    wakeQuickTimer = null;
  }
}

function buildStateSyncMessage(
  state: SessionState,
  config: StealthConfig,
  openSearchOnSync = false,
): ExtensionMessage {
  const videoId = state.playback?.videoId ?? null;
  const cues = videoId ? transientCuesByVideo.get(videoId) : undefined;
  return {
    type: 'STATE_SYNC',
    state,
    config,
    cues,
    liveFallbackText: transientFallbackText || undefined,
    openSearchOnSync: openSearchOnSync || undefined,
  };
}

async function pruneDeadYtTab(deadTabId: number): Promise<void> {
  const [{ state, primaryChanged }, config] = await Promise.all([
    mutateSessionState((prev) => {
      const res = unregisterYtTab(prev, deadTabId);
      return { state: res.state, result: res };
    }),
    getConfig(),
  ]);

  if (!primaryChanged) return;

  if (state.primaryYtTabId === null) {
    transientFallbackText = '';
    if (state.lastWorkTabId !== null) {
      await safeSendTabMessage(state.lastWorkTabId, { type: 'SOURCE_DISCONNECTED' });
    }
  } else if (state.lastWorkTabId !== null) {
    await safeSendTabMessage(state.lastWorkTabId, buildStateSyncMessage(state, config));
    await safeSendToYtTab(state.primaryYtTabId, { type: 'YT_RESYNC_CUES' });
  }
}

async function safeSendToYtTab(tabId: number | null | undefined, msg: ExtensionMessage): Promise<boolean> {
  if (typeof tabId !== 'number') return false;
  const ok = await safeSendTabMessage(tabId, msg);
  if (!ok) {
    void pruneDeadYtTab(tabId);
  }
  return ok;
}

function getOverlayTargetTabId(state: SessionState): number | null {
  return state.pipOwnerTabId ?? state.lastWorkTabId;
}

async function safeSendToOverlayTab(
  tabId: number | null | undefined,
  msg: ExtensionMessage,
): Promise<boolean> {
  if (typeof tabId !== 'number') return false;
  const ok = await safeSendTabMessage(tabId, msg);
  if (!ok) {
    void mutateSessionState((prev) => ({
      state: prev.pipOwnerTabId === tabId ? { ...prev, pipOwnerTabId: null, streamSessionId: null } : prev,
      result: undefined,
    }));
  }
  return ok;
}

async function pauseTabs(tabIds: readonly number[]): Promise<void> {
  await Promise.all(tabIds.map((id) => safeSendToYtTab(id, { type: 'PAUSE_AND_STOP_STREAM' })));
}

async function maybeStartVideoStream(
  targetWorkTabId: number | null,
  config: StealthConfig,
): Promise<void> {
  if (targetWorkTabId === null) return;

  const prep = await mutateSessionState((state) => {
    if (
      state.primaryYtTabId === null ||
      targetWorkTabId === state.primaryYtTabId ||
      state.panicked ||
      config.stealthMode !== 'video'
    ) {
      return { state, result: null };
    }
    const nextSessionId = createStreamSessionId();
    return {
      state: { ...state, streamSessionId: nextSessionId },
      result: {
        ytTabId: state.primaryYtTabId,
        oldSessionId: state.streamSessionId,
        nextSessionId,
      },
    };
  });

  if (!prep) return;

  if (prep.oldSessionId) {
    await safeSendToYtTab(prep.ytTabId, {
      type: 'WEBRTC_STOP',
      streamSessionId: prep.oldSessionId,
      reason: 'tab-switched',
    });
  }

  await safeSendToYtTab(prep.ytTabId, {
    type: 'WEBRTC_REQUEST_START',
    targetWorkTabId,
    streamSessionId: prep.nextSessionId,
  });
}

async function executePanic(reason: 'command' | 'overlay'): Promise<void> {
  clearWakeQuickTimer();

  const snapshot = await mutateSessionState((state) => {
    const machine = new PanicStateMachine(state.panicked);
    machine.triggerPanic();
    const nextState: SessionState = {
      ...state,
      panicked: true,
      streamSessionId: null,
      pendingUnmuteYtTabId: null,
      pendingWakeReturn: null,
      pipOwnerTabId: null,
    };
    return {
      state: nextState,
      result: {
        nextState,
        oldStreamId: state.streamSessionId,
        oldPipOwnerTabId: state.pipOwnerTabId,
      },
    };
  });

  const allYtIds = new Set<number>(Object.keys(snapshot.nextState.knownYtTabs).map(Number));
  if (snapshot.nextState.primaryYtTabId !== null) {
    allYtIds.add(snapshot.nextState.primaryYtTabId);
  }

  // Mute and pause ALL open YouTube tabs so no background tab leaks sound
  await Promise.all(
    Array.from(allYtIds).map(async (ytId) => {
      await safeUpdateTab(ytId, { muted: true });
      await safeSendToYtTab(ytId, { type: 'PAUSE_AND_STOP_STREAM' });
      if (snapshot.oldStreamId) {
        await safeSendToYtTab(ytId, {
          type: 'WEBRTC_STOP',
          streamSessionId: snapshot.oldStreamId,
          reason: 'panic',
        });
      }
    }),
  );

  const panicWorkTargets = new Set<number>();
  if (snapshot.oldPipOwnerTabId !== null && snapshot.oldPipOwnerTabId !== undefined) {
    panicWorkTargets.add(snapshot.oldPipOwnerTabId);
  }
  if (snapshot.nextState.lastWorkTabId !== null) {
    panicWorkTargets.add(snapshot.nextState.lastWorkTabId);
  }
  const activeTabId = await getActiveTabId();
  if (activeTabId !== null && !allYtIds.has(activeTabId)) {
    panicWorkTargets.add(activeTabId);
  }

  await Promise.all(
    Array.from(panicWorkTargets).map((id) => safeSendTabMessage(id, { type: 'PANIC_HIDE' })),
  );

  const returnWorkTabId =
    snapshot.oldPipOwnerTabId ?? snapshot.nextState.lastWorkTabId;
  if (
    reason === 'command' &&
    activeTabId !== null &&
    allYtIds.has(activeTabId) &&
    returnWorkTabId !== null
  ) {
    await safeUpdateTab(returnWorkTabId, { active: true });
  }
}

async function executeRestore(): Promise<void> {
  const [nextState, config] = await Promise.all([
    mutateSessionState((state) => {
      const machine = new PanicStateMachine(state.panicked);
      machine.restore();
      return {
        state: { ...state, panicked: false },
        result: { ...state, panicked: false },
      };
    }),
    getConfig(),
  ]);

  // Restore ONLY unmutes primaryYtTabId and keeps it PAUSED so audio doesn't blast unexpectedly
  if (nextState.primaryYtTabId !== null) {
    await safeUpdateTab(nextState.primaryYtTabId, { muted: false });
    await safeSendToYtTab(nextState.primaryYtTabId, buildStateSyncMessage(nextState, config));
    await safeSendToYtTab(nextState.primaryYtTabId, { type: 'YT_RESYNC_CUES' });
  }

  const activeTabId = await getActiveTabId();
  const isOnYtTab = activeTabId !== null && activeTabId in nextState.knownYtTabs;
  const targetTabId =
    activeTabId && !isOnYtTab ? activeTabId : nextState.lastWorkTabId;

  if (targetTabId !== null) {
    await safeSendTabMessage(targetTabId, { type: 'RESTORE_STEALTH' });
    await safeSendTabMessage(targetTabId, buildStateSyncMessage(nextState, config));
    await maybeStartVideoStream(targetTabId, config);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(CONFIG_KEY);
  if (!existing[CONFIG_KEY]) {
    await saveConfig(DEFAULT_STEALTH_CONFIG);
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  const config = await getConfig();
  const res = await mutateSessionState((state) => {
    const isYtTab = activeInfo.tabId in state.knownYtTabs || activeInfo.tabId === state.primaryYtTabId;
    const pipLocked = state.pipOwnerTabId !== null && state.pipOwnerTabId !== undefined;

    if (isYtTab) {
      return {
        state: !pipLocked && state.streamSessionId ? { ...state, streamSessionId: null } : state,
        result: {
          kind: 'yt' as const,
          pipLocked,
          oldStreamId: state.streamSessionId,
          primaryYtTabId: state.primaryYtTabId,
        },
      };
    }

    const prevWorkTabId = state.lastWorkTabId;
    const nextState: SessionState = { ...state, lastWorkTabId: activeInfo.tabId };
    return {
      state: nextState,
      result: {
        kind: 'work' as const,
        state: nextState,
        pipLocked,
        prevWorkTabId,
        oldStreamId: state.streamSessionId,
      },
    };
  });

  if (res.kind === 'yt') {
    if (!res.pipLocked && res.oldStreamId && res.primaryYtTabId !== null) {
      await safeSendToYtTab(res.primaryYtTabId, {
        type: 'WEBRTC_STOP',
        streamSessionId: res.oldStreamId,
        reason: 'tab-switched',
      });
    }
    return;
  }

  // When Desktop PiP is open, keep WebRTC + primary sync locked onto pipOwnerTabId
  if (res.pipLocked) {
    await safeSendTabMessage(activeInfo.tabId, buildStateSyncMessage(res.state, config));
    return;
  }

  if (res.prevWorkTabId !== null && res.prevWorkTabId !== activeInfo.tabId && res.oldStreamId) {
    await safeSendTabMessage(res.prevWorkTabId, {
      type: 'WEBRTC_STOP',
      streamSessionId: res.oldStreamId,
      reason: 'tab-switched',
    });
  }

  await safeSendTabMessage(activeInfo.tabId, buildStateSyncMessage(res.state, config));
  await maybeStartVideoStream(activeInfo.tabId, config);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const config = await getConfig();
  const outcome = await mutateSessionState((state) => {
    if (tabId in state.knownYtTabs || tabId === state.primaryYtTabId) {
      const removed = unregisterYtTab(state, tabId);
      return {
        state: removed.state,
        result: { kind: 'yt' as const, ...removed },
      };
    }

    const wasPipOwner = tabId === state.pipOwnerTabId;
    const wasLastWork = tabId === state.lastWorkTabId;
    if (wasPipOwner || wasLastWork) {
      return {
        state: {
          ...state,
          pipOwnerTabId: wasPipOwner ? null : state.pipOwnerTabId,
          lastWorkTabId: wasLastWork ? null : state.lastWorkTabId,
          streamSessionId:
            wasPipOwner || state.pipOwnerTabId === null ? null : state.streamSessionId,
        },
        result: {
          kind: 'work' as const,
          shouldStopStream: wasPipOwner || state.pipOwnerTabId === null,
          oldStreamId: state.streamSessionId,
          primaryYtTabId: state.primaryYtTabId,
        },
      };
    }

    return { state, result: { kind: 'other' as const } };
  });

  if (outcome.kind === 'yt' && outcome.primaryChanged) {
    const overlayTargetId = getOverlayTargetTabId(outcome.state);
    if (outcome.state.primaryYtTabId === null) {
      transientFallbackText = '';
      if (overlayTargetId !== null) {
        await safeSendToOverlayTab(overlayTargetId, { type: 'SOURCE_DISCONNECTED' });
      }
      const activeTabId = await getActiveTabId();
      if (activeTabId !== null && activeTabId !== overlayTargetId) {
        await safeSendTabMessage(activeTabId, { type: 'SOURCE_DISCONNECTED' });
      }
    } else if (overlayTargetId !== null) {
      await safeSendToOverlayTab(
        overlayTargetId,
        buildStateSyncMessage(outcome.state, config),
      );
      await safeSendToYtTab(outcome.state.primaryYtTabId, { type: 'YT_RESYNC_CUES' });
      await maybeStartVideoStream(overlayTargetId, config);
    }
    return;
  }

  if (outcome.kind === 'work' && outcome.shouldStopStream && outcome.oldStreamId && outcome.primaryYtTabId !== null) {
    await safeSendToYtTab(outcome.primaryYtTabId, {
      type: 'WEBRTC_STOP',
      streamSessionId: outcome.oldStreamId,
      reason: 'tab-switched',
    });
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'popup') return;

  void (async () => {
    const state = await mutateSessionState((prev) => ({
      state: { ...prev, popupOpen: true },
      result: { ...prev, popupOpen: true },
    }));
    const activeTabId = await getActiveTabId();
    const isOnYt = activeTabId !== null && activeTabId in state.knownYtTabs;
    const targetId = activeTabId && !isOnYt ? activeTabId : state.lastWorkTabId;
    await safeSendTabMessage(targetId, { type: 'POPUP_OPEN' });
  })();

  port.onDisconnect.addListener(() => {
    void (async () => {
      const state = await mutateSessionState((prev) => ({
        state: { ...prev, popupOpen: false },
        result: { ...prev, popupOpen: false },
      }));
      const activeTabId = await getActiveTabId();
      const isOnYt = activeTabId !== null && activeTabId in state.knownYtTabs;
      const targetId = activeTabId && !isOnYt ? activeTabId : state.lastWorkTabId;
      await safeSendTabMessage(targetId, { type: 'POPUP_CLOSED' });
    })();
  });
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'boss-panic' || command === 'boss-panic-global') {
    void executePanic('command');
  } else if (command === 'restore-stealth') {
    void executeRestore();
  }
});

chrome.runtime.onMessage.addListener((msg: ExtensionMessage, sender, sendResponse) => {
  void (async () => {
    const config = await getConfig();

    switch (msg.type) {
      case 'YT_REGISTER': {
        const ytTabId = sender.tab?.id ?? null;
        if (ytTabId === null) break;

        const reg = await mutateSessionState((state) => {
          const r = registerYtTab(state, ytTabId, msg.playback);
          const shouldUnmute =
            !r.state.panicked && r.state.pendingUnmuteYtTabId === ytTabId;
          return {
            state: r.state,
            result: { ...r, shouldUnmute },
          };
        });

        if (reg.state.panicked) {
          await safeUpdateTab(ytTabId, { muted: true });
          await safeSendToYtTab(ytTabId, buildStateSyncMessage(reg.state, config));
          await safeSendToYtTab(ytTabId, { type: 'PAUSE_AND_STOP_STREAM' });
          break;
        }

        if (reg.pauseOtherTabIds.length > 0) {
          await pauseTabs(reg.pauseOtherTabIds);
        }

        if (reg.shouldUnmute) {
          await safeUpdateTab(ytTabId, { muted: false });
        }

        const syncMsg = buildStateSyncMessage(reg.state, config);
        await safeSendToYtTab(ytTabId, syncMsg);

        if (reg.shouldUnmute) {
          await mutateSessionState((prev) => ({
            state: prev.pendingUnmuteYtTabId === ytTabId ? { ...prev, pendingUnmuteYtTabId: null } : prev,
            result: undefined,
          }));
        }

        const overlayTargetId = getOverlayTargetTabId(reg.state);
        if (reg.isPrimary && overlayTargetId !== null) {
          await safeSendToOverlayTab(overlayTargetId, syncMsg);
          await maybeStartVideoStream(overlayTargetId, config);
        }
        break;
      }

      case 'YT_UNREGISTER': {
        const ytTabId = sender.tab?.id ?? null;
        if (ytTabId === null) break;
        await pruneDeadYtTab(ytTabId);
        break;
      }

      case 'YT_PLAYBACK_UPDATE': {
        const ytTabId = sender.tab?.id ?? null;
        if (ytTabId === null) break;

        const res = await mutateSessionState((state) => {
          const upd = updateYtTabPlayback(
            state,
            ytTabId,
            msg.playback,
            msg.isMainPlayer !== false,
          );
          return { state: upd.state, result: upd };
        });

        if (res.pauseOtherTabIds.length > 0) {
          await pauseTabs(res.pauseOtherTabIds);
        }

        const overlayTargetId = getOverlayTargetTabId(res.state);
        if (res.state.primaryYtTabId === ytTabId && overlayTargetId !== null) {
          if (res.promotedNewPrimary) {
            await safeSendToOverlayTab(
              overlayTargetId,
              buildStateSyncMessage(res.state, config),
            );
            await safeSendToYtTab(ytTabId, { type: 'YT_RESYNC_CUES' });
            await maybeStartVideoStream(overlayTargetId, config);
          } else {
            await safeSendToOverlayTab(overlayTargetId, {
              type: 'YT_PLAYBACK_UPDATE',
              playback: msg.playback,
            });
          }
        }
        break;
      }

      case 'YT_TIMEDTEXT_CUES': {
        transientCuesByVideo.set(msg.videoId, msg.cues);
        if (transientCuesByVideo.size > 5) {
          const oldestKey = transientCuesByVideo.keys().next().value;
          if (oldestKey) transientCuesByVideo.delete(oldestKey);
        }
        const state = await loadSessionState();
        const overlayTargetId = getOverlayTargetTabId(state);
        if (sender.tab?.id === state.primaryYtTabId && overlayTargetId !== null) {
          await safeSendToOverlayTab(overlayTargetId, msg);
        }
        break;
      }

      case 'YT_LIVE_CAPTION_FALLBACK': {
        const state = await loadSessionState();
        const overlayTargetId = getOverlayTargetTabId(state);
        if (sender.tab?.id === state.primaryYtTabId) {
          transientFallbackText = msg.text;
          if (overlayTargetId !== null) {
            await safeSendToOverlayTab(overlayTargetId, msg);
          }
        }
        break;
      }

      case 'OVERLAY_READY': {
        const tabId = sender.tab?.id ?? null;
        if (tabId === null) break;

        const readyState = await mutateSessionState((state) => {
          if (tabId in state.knownYtTabs || tabId === state.primaryYtTabId) {
            return { state, result: null };
          }
          const shouldOpenSearch = state.pendingOpenSearchTabId === tabId;
          const nextState: SessionState = {
            ...state,
            lastWorkTabId: tabId,
            pendingOpenSearchTabId: shouldOpenSearch ? null : state.pendingOpenSearchTabId,
          };
          return { state: nextState, result: { nextState, shouldOpenSearch } };
        });

        if (!readyState) break;

        await safeSendTabMessage(
          tabId,
          buildStateSyncMessage(readyState.nextState, config, readyState.shouldOpenSearch),
        );

        const videoId = readyState.nextState.playback?.videoId ?? null;
        if (
          videoId &&
          !transientCuesByVideo.has(videoId) &&
          readyState.nextState.primaryYtTabId !== null
        ) {
          await safeSendToYtTab(readyState.nextState.primaryYtTabId, { type: 'YT_RESYNC_CUES' });
        }
        await maybeStartVideoStream(tabId, config);
        break;
      }

      case 'OVERLAY_CONTROL': {
        const state = await loadSessionState();
        if (state.primaryYtTabId !== null) {
          await safeSendToYtTab(state.primaryYtTabId, msg);
        }
        break;
      }

      case 'OVERLAY_PANIC':
        await executePanic('overlay');
        break;

      case 'YT_PLAYBACK_BLOCKED': {
        const state = await loadSessionState();
        const overlayTargetId = getOverlayTargetTabId(state);
        if (sender.tab?.id === state.primaryYtTabId && overlayTargetId !== null) {
          await safeSendToOverlayTab(overlayTargetId, msg);
        }
        break;
      }

      case 'SEARCH_VIDEOS': {
        const state = await loadSessionState();
        const senderTabId = sender.tab?.id ?? state.lastWorkTabId;
        const directVideoId = parseDirectVideoInput(msg.query);
        if (directVideoId) {
          await safeSendTabMessage(senderTabId, {
            type: 'SEARCH_RESULTS',
            searchRequestId: msg.searchRequestId,
            items: [
              {
                videoId: directVideoId,
                title: `Direct Video (${directVideoId})`,
                author: 'YouTube URL / ID',
                durationText: 'PLAY',
                isLive: false,
              },
            ],
          });
          break;
        }

        const trimmedQuery = msg.query.trim();
        if (!trimmedQuery) {
          await safeSendTabMessage(senderTabId, {
            type: 'SEARCH_RESULTS',
            searchRequestId: msg.searchRequestId,
            items: [],
          });
          break;
        }

        activeSearchAbort?.abort();
        const controller = new AbortController();
        activeSearchAbort = controller;
        latestSearchRequestId = msg.searchRequestId;

        try {
          const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmedQuery)}`;
          const res = await fetch(searchUrl, {
            credentials: 'omit',
            signal: controller.signal,
          });
          const html = await res.text();
          if (latestSearchRequestId !== msg.searchRequestId) break;

          const parsed = parseYouTubeSearchHtml(html, 8);
          if (parsed.blockedByConsent) {
            await safeSendTabMessage(senderTabId, {
              type: 'SEARCH_RESULTS',
              searchRequestId: msg.searchRequestId,
              items: [],
              error: 'YouTube consent page blocked search — paste a YouTube URL or Video ID instead.',
            });
            break;
          }

          await safeSendTabMessage(senderTabId, {
            type: 'SEARCH_RESULTS',
            searchRequestId: msg.searchRequestId,
            items: parsed.items,
            error: parsed.items.length === 0 ? 'No videos found. Try another keyword or paste URL.' : undefined,
          });
        } catch (err: unknown) {
          if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError') {
            break;
          }
          if (latestSearchRequestId !== msg.searchRequestId) break;
          await safeSendTabMessage(senderTabId, {
            type: 'SEARCH_RESULTS',
            searchRequestId: msg.searchRequestId,
            items: [],
            error: 'Search failed. Try pasting a YouTube URL or Video ID.',
          });
        }
        break;
      }

      case 'SELECT_VIDEO': {
        transientFallbackText = '';
        const selection = await mutateSessionState((state) => {
          if (state.panicked) {
            return { state, result: { panicked: true as const, targetYtId: null, pauseIds: [] as number[] } };
          }
          const targetYtId = state.primaryYtTabId ?? selectFallbackPrimaryYtTab(state.knownYtTabs);
          if (targetYtId !== null) {
            const switched = switchPrimaryYtTab(state, targetYtId);
            return {
              state: { ...switched.state, pendingUnmuteYtTabId: targetYtId },
              result: {
                panicked: false as const,
                targetYtId,
                pauseIds: switched.pauseOtherTabIds,
              },
            };
          }
          return {
            state,
            result: { panicked: false as const, targetYtId: null, pauseIds: [] as number[] },
          };
        });

        if (selection.panicked) break;

        if (selection.pauseIds.length > 0) {
          await pauseTabs(selection.pauseIds);
        }

        let delivered = false;
        if (selection.targetYtId !== null) {
          await safeUpdateTab(selection.targetYtId, { muted: false });
          delivered = await safeSendToYtTab(selection.targetYtId, {
            type: 'YT_LOAD_VIDEO',
            videoId: msg.videoId,
            ensureUnmuted: true,
          });
        }

        if (!delivered) {
          const activeTab = sender.tab ?? (await getActiveTab());
          const workWindowId = typeof activeTab?.windowId === 'number' ? activeTab.windowId : undefined;
          const curtainPayload: BgCurtainRecord = {
            videoId: msg.videoId,
            color: msg.curtainColor ?? '#191919',
            expiresAt: Date.now() + 15_000,
          };
          await chrome.storage.local.set({ [BG_CURTAIN_LOCAL_KEY]: curtainPayload });

          try {
            const created = await chrome.tabs.create({
              url: `https://www.youtube.com/watch?v=${encodeURIComponent(msg.videoId)}`,
              active: false,
              windowId: workWindowId,
            });
            if (typeof created.id === 'number') {
              const newTabId = created.id;
              const afterCreate = await mutateSessionState((state) => {
                if (state.panicked) {
                  return {
                    state: { ...state, pendingUnmuteYtTabId: null },
                    result: { panicked: true },
                  };
                }
                const reg = registerYtTab(
                  state,
                  newTabId,
                  {
                    videoId: msg.videoId,
                    title: 'YouTube',
                    isPlaying: false,
                    currentTimeMs: 0,
                    durationMs: 0,
                    playbackRate: 1,
                    updatedAtMs: Date.now(),
                  },
                );
                return {
                  state: {
                    ...reg.state,
                    primaryYtTabId: newTabId,
                    pendingUnmuteYtTabId: newTabId,
                    panicked: false,
                  },
                  result: { panicked: false },
                };
              });

              if (afterCreate.panicked) {
                await safeUpdateTab(newTabId, { muted: true });
                await safeSendToYtTab(newTabId, { type: 'PAUSE_AND_STOP_STREAM' });
              } else {
                await safeUpdateTab(newTabId, { muted: false });
              }
            }
          } catch {
            // Ignore tab creation failures
          }
        }
        break;
      }

      case 'SWITCH_PRIMARY_YT_TAB': {
        const res = await mutateSessionState((state) => {
          const switched = switchPrimaryYtTab(state, msg.tabId);
          return { state: switched.state, result: switched };
        });

        if (!res.changed) break;
        if (res.pauseOtherTabIds.length > 0) {
          await pauseTabs(res.pauseOtherTabIds);
        }
        const overlayTargetId = getOverlayTargetTabId(res.state);
        if (overlayTargetId !== null) {
          await safeSendToOverlayTab(overlayTargetId, buildStateSyncMessage(res.state, config));
          await safeSendToYtTab(msg.tabId, { type: 'YT_RESYNC_CUES' });
          await maybeStartVideoStream(overlayTargetId, config);
        }
        break;
      }

      case 'PIP_OPENED': {
        const tabId = sender.tab?.id ?? null;
        if (tabId === null) break;
        const pipState = await mutateSessionState((state) => ({
          state: { ...state, pipOwnerTabId: tabId, lastWorkTabId: tabId },
          result: { ...state, pipOwnerTabId: tabId, lastWorkTabId: tabId },
        }));
        if (!pipState.panicked && config.stealthMode === 'video' && !pipState.streamSessionId) {
          await maybeStartVideoStream(tabId, config);
        }
        break;
      }

      case 'PIP_CLOSED': {
        const tabId = sender.tab?.id ?? null;
        const outcome = await mutateSessionState((state) => {
          if (state.pipOwnerTabId === null || (tabId !== null && state.pipOwnerTabId !== tabId)) {
            return { state, result: null };
          }
          return {
            state: { ...state, pipOwnerTabId: null },
            result: {
              nextState: { ...state, pipOwnerTabId: null },
              closedOwnerId: state.pipOwnerTabId,
              currentWorkId: state.lastWorkTabId,
            },
          };
        });
        if (outcome && outcome.currentWorkId !== null && outcome.currentWorkId !== outcome.closedOwnerId) {
          await safeSendTabMessage(
            outcome.currentWorkId,
            buildStateSyncMessage(outcome.nextState, config),
          );
          await maybeStartVideoStream(outcome.currentWorkId, config);
        }
        break;
      }

      case 'REQUEST_WAKE_YT_AUDIO': {
        clearWakeQuickTimer();
        const senderTabId = sender.tab?.id ?? (await getActiveTabId());
        const wakeInfo = await mutateSessionState((state) => {
          const returnTabId = state.pipOwnerTabId ?? senderTabId;
          if (state.primaryYtTabId === null || state.panicked || returnTabId === null) {
            return { state, result: null };
          }
          const pending = {
            ytTabId: state.primaryYtTabId,
            workTabId: returnTabId,
            mode: 'quick' as const,
            expiresAt: Date.now() + 2500,
          };
          return {
            state: { ...state, lastWorkTabId: returnTabId, pendingWakeReturn: pending },
            result: pending,
          };
        });

        if (!wakeInfo) break;

        await safeSendToYtTab(wakeInfo.ytTabId, {
          type: 'SHOW_CURTAIN_AND_WAKE',
          curtainColor: msg.curtainColor,
          mode: 'quick',
        });
        await safeUpdateTab(wakeInfo.ytTabId, { active: true });

        wakeQuickTimer = setTimeout(() => {
          wakeQuickTimer = null;
          void (async () => {
            const returnTab = await mutateSessionState((state) => {
              if (!state.pendingWakeReturn || state.pendingWakeReturn.mode !== 'quick') {
                return { state, result: null };
              }
              return {
                state: { ...state, pendingWakeReturn: null },
                result: state.panicked ? null : state.pendingWakeReturn.workTabId,
              };
            });
            if (returnTab !== null) {
              await safeUpdateTab(returnTab, { active: true });
            }
          })();
        }, 2000);
        break;
      }

      case 'YT_WAKE_NEEDS_INTERACTION': {
        // Cancel 2-second quick timeout so user is never stranded on YouTube while clicking Space
        clearWakeQuickTimer();
        await mutateSessionState((state) => {
          if (!state.pendingWakeReturn) {
            return { state, result: undefined };
          }
          return {
            state: {
              ...state,
              pendingWakeReturn: {
                ...state.pendingWakeReturn,
                mode: 'interactive',
                expiresAt: Date.now() + 60_000,
              },
            },
            result: undefined,
          };
        });
        break;
      }

      case 'YT_AUDIO_UNLOCKED': {
        clearWakeQuickTimer();
        const returnInfo = await mutateSessionState((state) => {
          const pending = state.pendingWakeReturn;
          if (!pending) {
            return { state, result: null };
          }
          return {
            state: { ...state, pendingWakeReturn: null },
            result: state.panicked ? null : pending.workTabId,
          };
        });

        // Switch back to Work Tab FIRST; YouTube tab removes curtain after document.hidden becomes true
        if (returnInfo !== null) {
          await safeUpdateTab(returnInfo, { active: true });
        }
        break;
      }

      case 'OPEN_OVERLAY_SEARCH': {
        const activeTabId = msg.targetTabId ?? (await getActiveTabId());
        const latestBeforeOpen = await loadSessionState();
        const isOnYt = activeTabId !== null && activeTabId in latestBeforeOpen.knownYtTabs;
        const targetId =
          activeTabId && !isOnYt ? activeTabId : latestBeforeOpen.lastWorkTabId;

        if (targetId === null || targetId === undefined) {
          sendResponse({ ok: false, error: 'Switch to a normal web tab first.' });
          return;
        }

        let nextConfig = config;
        if (nextConfig.stealthMode === 'off') {
          nextConfig = { ...nextConfig, stealthMode: 'transcript' };
          await saveConfig(nextConfig);
        }

        const nextState = await mutateSessionState((state) => ({
          state: {
            ...state,
            panicked: false,
            lastWorkTabId: targetId,
          },
          result: {
            ...state,
            panicked: false,
            lastWorkTabId: targetId,
          },
        }));

        const sent = await safeSendTabMessage(targetId, buildStateSyncMessage(nextState, nextConfig, true));
        if (!sent) {
          await mutateSessionState((state) => ({
            state: { ...state, pendingOpenSearchTabId: targetId },
            result: undefined,
          }));
          try {
            await chrome.scripting.executeScript({
              target: { tabId: targetId, allFrames: false },
              files: ['content/stealth-overlay.js'],
            });
          } catch {
            await mutateSessionState((state) => ({
              state: { ...state, pendingOpenSearchTabId: null },
              result: undefined,
            }));
            sendResponse({ ok: false, error: 'Cannot inject overlay on this page (e.g. chrome://).' });
            return;
          }
        }
        sendResponse({ ok: true });
        return;
      }

      case 'RESTORE_STEALTH':
        await executeRestore();
        break;

      case 'CONFIG_UPDATED': {
        await saveConfig(msg.config);
        const state = await loadSessionState();
        const updatedSync = buildStateSyncMessage(state, msg.config);
        for (const ytId of Object.keys(state.knownYtTabs).map(Number)) {
          await safeSendToYtTab(ytId, updatedSync);
        }
        const activeTabId = await getActiveTabId();
        const isOnYt = activeTabId !== null && activeTabId in state.knownYtTabs;
        const workTabId =
          state.pipOwnerTabId ?? (activeTabId && !isOnYt ? activeTabId : state.lastWorkTabId);

        if (workTabId !== null) {
          await safeSendToOverlayTab(workTabId, updatedSync);
          if (msg.config.stealthMode === 'video' && !state.panicked) {
            await maybeStartVideoStream(workTabId, msg.config);
          } else if (state.streamSessionId) {
            await safeSendToOverlayTab(workTabId, {
              type: 'WEBRTC_STOP',
              streamSessionId: state.streamSessionId,
              reason: 'mode-off',
            });
            await mutateSessionState((prev) => ({
              state: { ...prev, streamSessionId: null },
              result: undefined,
            }));
          }
        }
        break;
      }

      case 'WEBRTC_OFFER': {
        const state = await loadSessionState();
        if (!isMatchingSession(state.streamSessionId, msg.streamSessionId)) break;
        await safeSendToOverlayTab(msg.targetWorkTabId, msg);
        break;
      }

      case 'WEBRTC_ANSWER': {
        const state = await loadSessionState();
        if (!isMatchingSession(state.streamSessionId, msg.streamSessionId)) break;
        await safeSendToYtTab(state.primaryYtTabId, msg);
        break;
      }

      case 'WEBRTC_ICE': {
        const state = await loadSessionState();
        if (!isMatchingSession(state.streamSessionId, msg.streamSessionId)) break;
        if (msg.from === 'yt') {
          const targetId = msg.targetWorkTabId ?? getOverlayTargetTabId(state);
          await safeSendToOverlayTab(targetId, msg);
        } else {
          await safeSendToYtTab(state.primaryYtTabId, msg);
        }
        break;
      }

      case 'WEBRTC_STOP': {
        const state = await loadSessionState();
        if (!isMatchingSession(state.streamSessionId, msg.streamSessionId)) break;
        await mutateSessionState((prev) => ({
          state: { ...prev, streamSessionId: null },
          result: undefined,
        }));
        await safeSendToYtTab(state.primaryYtTabId, msg);
        await safeSendToOverlayTab(getOverlayTargetTabId(state), msg);
        break;
      }
    }

    sendResponse({ ok: true });
  })();

  return true;
});
