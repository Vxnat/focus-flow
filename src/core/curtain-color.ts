const FALLBACK_DARK_COLOR = '#191919';
const FALLBACK_LIGHT_COLOR = '#ffffff';

function parseAlphaToken(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (!clean) return null;
  if (clean.endsWith('%')) {
    const pct = Number(clean.slice(0, -1));
    return Number.isFinite(pct) ? Math.min(1, Math.max(0, pct / 100)) : null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : null;
}

/**
 * Extracts alpha channel (0..1) from common CSS color strings, supporting both
 * comma-separated (`rgba(0, 0, 0, 0)`) and slash-separated (`rgb(0 0 0 / 0)`, `oklch(... / 50%)`) syntax.
 * Returns null for unrecognized color formats so callers fall back safely.
 */
export function parseCssColorAlpha(colorStr: string): number | null {
  const raw = colorStr.trim().toLowerCase();
  if (!raw || raw === 'transparent' || raw === 'none' || raw === 'inherit' || raw === 'initial') {
    return raw === 'transparent' ? 0 : null;
  }

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 6) return 1;
    if (hex.length === 4) {
      const a = Number.parseInt(hex[3]!, 16);
      return Number.isFinite(a) ? (a * 17) / 255 : null;
    }
    if (hex.length === 8) {
      const a = Number.parseInt(hex.slice(6, 8), 16);
      return Number.isFinite(a) ? a / 255 : null;
    }
    return null;
  }

  const fnMatch = /^[a-z-]+\((.+)\)$/.exec(raw);
  if (!fnMatch || !fnMatch[1]) {
    return null;
  }

  const body = fnMatch[1].trim();
  const slashIdx = body.lastIndexOf('/');
  if (slashIdx !== -1) {
    return parseAlphaToken(body.slice(slashIdx + 1));
  }

  if (body.includes(',')) {
    const parts = body.split(',').map((p) => p.trim());
    if (parts.length === 4) {
      return parseAlphaToken(parts[3]!);
    }
    if (parts.length === 3) {
      return 1;
    }
    return null;
  }

  // Space-separated modern syntax without slash (e.g., `rgb(15 23 42)` or `oklch(0.2 0 0)`)
  const spaceParts = body.split(/\s+/).filter(Boolean);
  if (spaceParts.length >= 3) {
    return 1;
  }

  return null;
}

export function isOpaqueCssColor(colorStr: string | null | undefined): boolean {
  if (!colorStr) return false;
  const alpha = parseCssColorAlpha(colorStr);
  return alpha !== null && alpha >= 1;
}

export function resolveOpaqueCurtainColor(
  candidates: readonly (string | null | undefined)[],
  prefersDark: boolean,
): string {
  for (const candidate of candidates) {
    if (candidate && isOpaqueCssColor(candidate)) {
      return candidate.trim();
    }
  }
  return prefersDark ? FALLBACK_DARK_COLOR : FALLBACK_LIGHT_COLOR;
}

