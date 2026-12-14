import { describe, expect, it } from 'vitest';
import {
  isOpaqueCssColor,
  parseCssColorAlpha,
  resolveOpaqueCurtainColor,
} from '../../src/core/curtain-color';

describe('curtain-color', () => {
  it('detects alpha across comma and modern slash CSS syntaxes', () => {
    expect(parseCssColorAlpha('transparent')).toBe(0);
    expect(parseCssColorAlpha('rgba(0, 0, 0, 0)')).toBe(0);
    expect(parseCssColorAlpha('rgba(15, 23, 42, 0.5)')).toBe(0.5);
    expect(parseCssColorAlpha('rgb(0 0 0 / 0)')).toBe(0);
    expect(parseCssColorAlpha('rgb(0 0 0 / 0%)')).toBe(0);
    expect(parseCssColorAlpha('oklch(0.2 0 0 / 0.5)')).toBe(0.5);
    expect(parseCssColorAlpha('oklch(0.2 0 0 / 100%)')).toBe(1);
    expect(parseCssColorAlpha('rgb(25, 25, 25)')).toBe(1);
    expect(parseCssColorAlpha('#1e293b')).toBe(1);
    expect(parseCssColorAlpha('#1e293b00')).toBe(0);
  });

  it('rejects transparent or semi-transparent candidates and picks first opaque or theme fallback', () => {
    expect(isOpaqueCssColor('rgba(0, 0, 0, 0)')).toBe(false);
    expect(isOpaqueCssColor('rgb(0 0 0 / 0)')).toBe(false);
    expect(isOpaqueCssColor('rgb(255, 255, 255)')).toBe(true);

    expect(
      resolveOpaqueCurtainColor(['rgba(0, 0, 0, 0)', 'rgb(0 0 0 / 0%)', 'rgb(25, 25, 25)'], false),
    ).toBe('rgb(25, 25, 25)');

    expect(resolveOpaqueCurtainColor(['transparent', 'oklch(0.2 0 0 / 0.8)'], true)).toBe('#191919');
    expect(resolveOpaqueCurtainColor(['transparent', 'unknown-color-fn(1 2)'], false)).toBe('#ffffff');
  });
});

