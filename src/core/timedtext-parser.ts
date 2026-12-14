import type { CaptionCue } from './protocol';

interface Json3Segment {
  utf8?: unknown;
}

interface Json3Event {
  tStartMs?: unknown;
  dDurationMs?: unknown;
  segs?: unknown;
}

interface Json3Payload {
  events?: unknown;
}

const DEFAULT_CUE_DURATION_MS = 2500;

export function parseJson3TimedText(raw: unknown): CaptionCue[] {
  if (!raw || typeof raw !== 'object') {
    return [];
  }

  const events = (raw as Json3Payload).events;
  if (!Array.isArray(events)) {
    return [];
  }

  const cues: CaptionCue[] = [];

  for (const item of events) {
    if (!item || typeof item !== 'object') continue;
    const ev = item as Json3Event;

    if (typeof ev.tStartMs !== 'number' || !Number.isFinite(ev.tStartMs) || ev.tStartMs < 0) {
      continue;
    }

    if (!Array.isArray(ev.segs) || ev.segs.length === 0) {
      continue;
    }

    const text = ev.segs
      .map((seg) => (seg && typeof seg === 'object' && typeof (seg as Json3Segment).utf8 === 'string' ? (seg as Json3Segment).utf8 : ''))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) {
      continue;
    }

    const durationMs =
      typeof ev.dDurationMs === 'number' && Number.isFinite(ev.dDurationMs) && ev.dDurationMs > 0
        ? ev.dDurationMs
        : DEFAULT_CUE_DURATION_MS;

    cues.push({
      startMs: ev.tStartMs,
      durationMs,
      endMs: ev.tStartMs + durationMs,
      text,
    });
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

/**
 * Binary search for the active cue at `currentTimeMs`.
 * Returns -1 when no cue spans `currentTimeMs`.
 */
export function findActiveCueIndex(cues: readonly CaptionCue[], currentTimeMs: number): number {
  if (cues.length === 0 || !Number.isFinite(currentTimeMs) || currentTimeMs < 0) {
    return -1;
  }

  let low = 0;
  let high = cues.length - 1;
  let candidate = -1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const cue = cues[mid];
    if (!cue) break;

    if (cue.startMs <= currentTimeMs) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (candidate === -1) {
    return -1;
  }

  const active = cues[candidate];
  if (!active || currentTimeMs >= active.endMs) {
    return -1;
  }

  return candidate;
}

export interface CueWindow {
  activeIndex: number;
  prev: CaptionCue | null;
  current: CaptionCue | null;
  next: CaptionCue | null;
}

export function getCueWindow(cues: readonly CaptionCue[], currentTimeMs: number): CueWindow {
  if (cues.length === 0) {
    return { activeIndex: -1, prev: null, current: null, next: null };
  }

  const activeIndex = findActiveCueIndex(cues, currentTimeMs);
  if (activeIndex !== -1) {
    return {
      activeIndex,
      prev: activeIndex > 0 ? (cues[activeIndex - 1] ?? null) : null,
      current: cues[activeIndex] ?? null,
      next: activeIndex + 1 < cues.length ? (cues[activeIndex + 1] ?? null) : null,
    };
  }

  // When in a silent gap between cues, surface the last spoken cue as prev and upcoming cue as next.
  let nextIdx = cues.findIndex((c) => c.startMs > currentTimeMs);
  if (nextIdx === -1) {
    return {
      activeIndex: -1,
      prev: cues[cues.length - 1] ?? null,
      current: null,
      next: null,
    };
  }

  return {
    activeIndex: -1,
    prev: nextIdx > 0 ? (cues[nextIdx - 1] ?? null) : null,
    current: null,
    next: cues[nextIdx] ?? null,
  };
}

