import { describe, expect, it } from 'vitest';
import {
  clampOpacity,
  computeFallbackDuckVolume,
  createStreamSessionId,
  DEFAULT_STEALTH_CONFIG,
  isMatchingSession,
} from '../../src/core/protocol';

describe('protocol helpers', () => {
  it('matches only identical non-empty streamSessionId values', () => {
    expect(isMatchingSession('sess-1', 'sess-1')).toBe(true);
    expect(isMatchingSession('sess-1', 'sess-2')).toBe(false);
    expect(isMatchingSession(null, 'sess-1')).toBe(false);
    expect(isMatchingSession('sess-1', undefined)).toBe(false);
    expect(isMatchingSession('', '')).toBe(false);
  });

  it('creates unique non-empty stream session IDs', () => {
    const a = createStreamSessionId(1000);
    const b = createStreamSessionId(1001);
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });

  it('clamps opacity between 0.1 and 1.0 and handles non-finite inputs', () => {
    expect(clampOpacity(0.01)).toBe(0.1);
    expect(clampOpacity(1.5)).toBe(1);
    expect(clampOpacity(0.456)).toBe(0.46);
    expect(clampOpacity(Number.NaN)).toBe(DEFAULT_STEALTH_CONFIG.opacity);
  });

  it('never increases user volume above baseVolume when applying fallback ducking', () => {
    expect(computeFallbackDuckVolume(0.25, true)).toBe(0.25);
    expect(computeFallbackDuckVolume(0.9, true)).toBe(0.72);
    expect(computeFallbackDuckVolume(0.25, false)).toBe(0.25);
    expect(computeFallbackDuckVolume(1.4, false)).toBe(1);
  });
});

