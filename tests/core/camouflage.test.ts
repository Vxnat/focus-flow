import { describe, expect, it } from 'vitest';
import { CAMOUFLAGE_PRESETS, getCamouflagePreset } from '../../src/core/camouflage';

describe('camouflage presets', () => {
  it('provides audio-safe and workspace presets with offline SVG favicons', () => {
    expect(CAMOUFLAGE_PRESETS.some((p) => p.group === 'audio-safe')).toBe(true);
    expect(CAMOUFLAGE_PRESETS.some((p) => p.group === 'workspace')).toBe(true);

    for (const preset of CAMOUFLAGE_PRESETS) {
      expect(preset.title.length).toBeGreaterThan(0);
      expect(preset.faviconSvgDataUri.startsWith('data:image/svg+xml,')).toBe(true);
    }
  });

  it('falls back safely to the first preset for unknown IDs', () => {
    const fallback = getCamouflagePreset('non-existent-id');
    expect(fallback.id).toBe(CAMOUFLAGE_PRESETS[0]!.id);
  });
});

