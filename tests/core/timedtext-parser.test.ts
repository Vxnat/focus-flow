import { describe, expect, it } from 'vitest';
import {
  findActiveCueIndex,
  getCueWindow,
  parseJson3TimedText,
} from '../../src/core/timedtext-parser';

describe('parseJson3TimedText', () => {
  it('parses valid YouTube JSON3 events, merges segments, and sorts by startMs', () => {
    const payload = {
      events: [
        { tStartMs: 5000, dDurationMs: 2000, segs: [{ utf8: 'Second' }, { utf8: ' line\n' }] },
        { tStartMs: 1000, dDurationMs: 1500, segs: [{ utf8: 'First   cue' }] },
        { tStartMs: 3000, segs: [{ utf8: '   ' }] }, // empty whitespace should be ignored
        { tStartMs: -10, dDurationMs: 500, segs: [{ utf8: 'Invalid negative' }] },
      ],
    };

    const cues = parseJson3TimedText(payload);
    expect(cues).toEqual([
      { startMs: 1000, durationMs: 1500, endMs: 2500, text: 'First cue' },
      { startMs: 5000, durationMs: 2000, endMs: 7000, text: 'Second line' },
    ]);
  });

  it('handles empty or malformed payloads gracefully', () => {
    expect(parseJson3TimedText(null)).toEqual([]);
    expect(parseJson3TimedText({})).toEqual([]);
    expect(parseJson3TimedText({ events: 'bad' })).toEqual([]);
  });

  it('uses fallback duration when dDurationMs is missing', () => {
    const cues = parseJson3TimedText({
      events: [{ tStartMs: 2000, segs: [{ utf8: 'Hello' }] }],
    });
    expect(cues[0]).toEqual({ startMs: 2000, durationMs: 2500, endMs: 4500, text: 'Hello' });
  });
});

describe('findActiveCueIndex & getCueWindow', () => {
  const cues = parseJson3TimedText({
    events: [
      { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: 'Cue 1' }] },
      { tStartMs: 3000, dDurationMs: 1500, segs: [{ utf8: 'Cue 2' }] },
      { tStartMs: 6000, dDurationMs: 1000, segs: [{ utf8: 'Cue 3' }] },
    ],
  });

  it('finds exact active cue via binary search including seeking backwards', () => {
    expect(findActiveCueIndex(cues, 500)).toBe(-1);
    expect(findActiveCueIndex(cues, 1000)).toBe(0);
    expect(findActiveCueIndex(cues, 1999)).toBe(0);
    expect(findActiveCueIndex(cues, 2000)).toBe(-1);
    expect(findActiveCueIndex(cues, 6500)).toBe(2);
    expect(findActiveCueIndex(cues, 1200)).toBe(0); // seek backwards
  });

  it('returns surrounding prev/current/next window', () => {
    const activeWindow = getCueWindow(cues, 3200);
    expect(activeWindow.activeIndex).toBe(1);
    expect(activeWindow.prev?.text).toBe('Cue 1');
    expect(activeWindow.current?.text).toBe('Cue 2');
    expect(activeWindow.next?.text).toBe('Cue 3');

    const gapWindow = getCueWindow(cues, 2500);
    expect(gapWindow.activeIndex).toBe(-1);
    expect(gapWindow.prev?.text).toBe('Cue 1');
    expect(gapWindow.current).toBeNull();
    expect(gapWindow.next?.text).toBe('Cue 2');
  });
});

