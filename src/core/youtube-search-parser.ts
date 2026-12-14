export interface SearchResultItem {
  videoId: string;
  title: string;
  author: string;
  durationText: string;
  isLive: boolean;
}

export interface YouTubeSearchParseResult {
  items: SearchResultItem[];
  blockedByConsent: boolean;
}

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

/**
 * Recognizes raw 11-char YouTube video IDs and standard URL formats
 * (`watch?v=`, `youtu.be/`, `shorts/`, `live/`, `embed/`).
 */
export function parseDirectVideoInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (VIDEO_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  let candidate = trimmed;
  if (/^(?:www\.|m\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }

    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = url.pathname.split('/').filter(Boolean)[0] ?? '';
      return VIDEO_ID_REGEX.test(seg) ? seg : null;
    }

    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      const vParam = url.searchParams.get('v');
      if (vParam && VIDEO_ID_REGEX.test(vParam)) {
        return vParam;
      }

      const segments = url.pathname.split('/').filter(Boolean);
      const kind = segments[0]?.toLowerCase();
      const maybeId = segments[1] ?? '';
      if ((kind === 'shorts' || kind === 'live' || kind === 'embed') && VIDEO_ID_REGEX.test(maybeId)) {
        return maybeId;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export const extractVideoId = parseDirectVideoInput;

function readTextField(field: unknown): string {
  if (!field || typeof field !== 'object') return '';
  const obj = field as { simpleText?: unknown; runs?: unknown };
  if (typeof obj.simpleText === 'string') {
    return obj.simpleText.trim();
  }
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (r && typeof r === 'object' && typeof (r as { text?: unknown }).text === 'string' ? (r as { text: string }).text : ''))
      .join('')
      .trim();
  }
  return '';
}

function extractBalancedJsonObject(source: string, startBraceIdx: number): string | null {
  if (startBraceIdx < 0 || source[startBraceIdx] !== '{') return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBraceIdx; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBraceIdx, i + 1);
      }
    }
  }

  return null;
}

export function extractYtInitialData(html: string): unknown | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const markerIdx = html.indexOf(marker);
    if (markerIdx === -1) continue;
    const braceIdx = html.indexOf('{', markerIdx + marker.length);
    if (braceIdx === -1) continue;
    const jsonSlice = extractBalancedJsonObject(html, braceIdx);
    if (!jsonSlice) continue;
    try {
      return JSON.parse(jsonSlice) as unknown;
    } catch {
      continue;
    }
  }
  return null;
}

function isLiveVideoRenderer(vr: Record<string, unknown>, durationText: string): boolean {
  if (durationText) return false;
  const badges = vr.badges;
  if (Array.isArray(badges)) {
    for (const badge of badges) {
      const label = (badge as { metadataBadgeRenderer?: { style?: unknown; label?: unknown } })?.metadataBadgeRenderer;
      if (
        label?.style === 'BADGE_STYLE_TYPE_LIVE_NOW' ||
        (typeof label?.label === 'string' && label.label.toUpperCase().includes('LIVE'))
      ) {
        return true;
      }
    }
  }
  const viewText = readTextField(vr.viewCountText).toLowerCase();
  if (viewText.includes('watching')) {
    return true;
  }
  return !durationText;
}

function parseVideoRenderer(vr: unknown): SearchResultItem | null {
  if (!vr || typeof vr !== 'object') return null;
  const obj = vr as Record<string, unknown>;

  const videoId = typeof obj.videoId === 'string' ? obj.videoId.trim() : '';
  if (!VIDEO_ID_REGEX.test(videoId)) return null;

  const title = readTextField(obj.title);
  if (!title) return null;

  const author = readTextField(obj.ownerText) || readTextField(obj.longBylineText) || 'YouTube';
  const rawDuration = readTextField(obj.lengthText);
  const isLive = isLiveVideoRenderer(obj, rawDuration);
  const durationText = rawDuration || (isLive ? 'LIVE' : '');

  return {
    videoId,
    title,
    author,
    durationText,
    isLive,
  };
}

function collectVideoRenderers(node: unknown, out: SearchResultItem[], seenIds: Set<string>, limit: number): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;

  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectVideoRenderers(item, out, seenIds, limit);
    }
    return;
  }

  const record = node as Record<string, unknown>;

  // Strictly skip ads, Shorts shelves, channels, and mixes
  if ('adSlotRenderer' in record || 'reelShelfRenderer' in record || 'channelRenderer' in record || 'radioRenderer' in record) {
    return;
  }

  if ('videoRenderer' in record) {
    const parsed = parseVideoRenderer(record.videoRenderer);
    if (parsed && !seenIds.has(parsed.videoId)) {
      seenIds.add(parsed.videoId);
      out.push(parsed);
    }
    return;
  }

  for (const value of Object.values(record)) {
    if (out.length >= limit) break;
    if (value && typeof value === 'object') {
      collectVideoRenderers(value, out, seenIds, limit);
    }
  }
}

export function parseYouTubeSearchHtml(html: string, limit = 8): YouTubeSearchParseResult {
  if (!html) {
    return { items: [], blockedByConsent: false };
  }

  if (
    html.includes('consent.youtube.com') &&
    !html.includes('var ytInitialData') &&
    !html.includes('window["ytInitialData"]')
  ) {
    return { items: [], blockedByConsent: true };
  }

  const initialData = extractYtInitialData(html);
  if (!initialData) {
    return { items: [], blockedByConsent: false };
  }

  const items: SearchResultItem[] = [];
  const seenIds = new Set<string>();
  collectVideoRenderers(initialData, items, seenIds, limit);

  return { items, blockedByConsent: false };
}

