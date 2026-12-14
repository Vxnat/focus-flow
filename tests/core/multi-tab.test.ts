import { describe, expect, it } from 'vitest';
import {
  registerYtTab,
  switchPrimaryYtTab,
  unregisterYtTab,
  updateYtTabPlayback,
} from '../../src/core/multi-tab';
import { INITIAL_SESSION_STATE, type PlaybackSnapshot } from '../../src/core/protocol';

function makePlayback(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  return {
    videoId: 'dQw4w9WgXcQ',
    title: 'Sample Video',
    isPlaying: false,
    currentTimeMs: 0,
    durationMs: 60000,
    playbackRate: 1,
    updatedAtMs: 1000,
    ...overrides,
  };
}

describe('multi-tab YouTube state reducers', () => {
  it('does not let a newly opened paused tab steal primaryYtTabId', () => {
    const first = registerYtTab(
      INITIAL_SESSION_STATE,
      10,
      makePlayback({ videoId: 'vid11111111', isPlaying: true }),
    );
    expect(first.state.primaryYtTabId).toBe(10);

    const second = registerYtTab(
      first.state,
      20,
      makePlayback({ videoId: null, title: 'YouTube', isPlaying: false }),
    );
    expect(second.state.primaryYtTabId).toBe(10);
    expect(second.isPrimary).toBe(false);
    expect(Object.keys(second.state.knownYtTabs)).toEqual(['10', '20']);
  });

  it('ignores homepage hover preview play events (isMainPlayer = false)', () => {
    const first = registerYtTab(
      INITIAL_SESSION_STATE,
      10,
      makePlayback({ videoId: 'vid11111111', isPlaying: true }),
    );
    const second = registerYtTab(first.state, 20, makePlayback({ videoId: null, isPlaying: false }));

    const hoverResult = updateYtTabPlayback(
      second.state,
      20,
      makePlayback({ videoId: 'hoverPreview', isPlaying: true }),
      false,
    );
    expect(hoverResult.state.primaryYtTabId).toBe(10);
    expect(hoverResult.promotedNewPrimary).toBe(false);
    expect(hoverResult.pauseOtherTabIds).toEqual([]);
  });

  it('promotes a real main player play event and asks to pause secondary tabs', () => {
    const s1 = registerYtTab(
      INITIAL_SESSION_STATE,
      10,
      makePlayback({ videoId: 'vid11111111', isPlaying: true }),
    ).state;
    const s2 = registerYtTab(s1, 20, makePlayback({ videoId: 'vid22222222', isPlaying: false })).state;

    const promoted = updateYtTabPlayback(
      s2,
      20,
      makePlayback({ videoId: 'vid22222222', isPlaying: true }),
      true,
    );
    expect(promoted.state.primaryYtTabId).toBe(20);
    expect(promoted.promotedNewPrimary).toBe(true);
    expect(promoted.pauseOtherTabIds).toEqual([10]);
  });

  it('falls back cleanly when primaryYtTabId is unregistered', () => {
    const s1 = registerYtTab(
      INITIAL_SESSION_STATE,
      10,
      makePlayback({ videoId: 'vid11111111', isPlaying: true }),
    ).state;
    const s2 = registerYtTab(s1, 20, makePlayback({ videoId: 'vid22222222', isPlaying: false })).state;

    const afterClose = unregisterYtTab(s2, 10);
    expect(afterClose.primaryChanged).toBe(true);
    expect(afterClose.state.primaryYtTabId).toBe(20);
    expect(afterClose.state.knownYtTabs[10]).toBeUndefined();

    const afterLastClose = unregisterYtTab(afterClose.state, 20);
    expect(afterLastClose.state.primaryYtTabId).toBeNull();
    expect(afterLastClose.state.playback).toBeNull();
  });

  it('switches primary tab manually and lists other tabs to pause', () => {
    const s1 = registerYtTab(
      INITIAL_SESSION_STATE,
      10,
      makePlayback({ videoId: 'vid11111111', isPlaying: true }),
    ).state;
    const s2 = registerYtTab(s1, 20, makePlayback({ videoId: 'vid22222222', isPlaying: false })).state;

    const switched = switchPrimaryYtTab(s2, 20);
    expect(switched.changed).toBe(true);
    expect(switched.state.primaryYtTabId).toBe(20);
    expect(switched.pauseOtherTabIds).toEqual([10]);
  });
});

