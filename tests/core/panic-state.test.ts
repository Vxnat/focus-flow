import { describe, expect, it } from 'vitest';
import {
  DoubleEscapeDetector,
  getDesktopPipDimensions,
  PanicStateMachine,
  resolveOverlayVisibility,
} from '../../src/core/panic-state';

describe('DoubleEscapeDetector', () => {
  it('triggers on two Escape presses within 300ms', () => {
    const detector = new DoubleEscapeDetector(300);

    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1000 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1250 })).toBe(true);
  });

  it('does not trigger when gap exceeds 300ms and resets window cleanly', () => {
    const detector = new DoubleEscapeDetector(300);

    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1000 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1350 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1550 })).toBe(true);
  });

  it('ignores key repeat events when holding Escape', () => {
    const detector = new DoubleEscapeDetector(300);

    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1000 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: true, nowMs: 1050 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: true, nowMs: 1100 })).toBe(false);
  });

  it('ignores non-Escape keys', () => {
    const detector = new DoubleEscapeDetector(300);

    expect(detector.handleKeyDown({ key: 'a', repeat: false, nowMs: 1000 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1100 })).toBe(false);
  });

  it('requires fresh double tap after already triggering once', () => {
    const detector = new DoubleEscapeDetector(300);

    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1000 })).toBe(false);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1150 })).toBe(true);
    expect(detector.handleKeyDown({ key: 'Escape', repeat: false, nowMs: 1250 })).toBe(false);
  });
});

describe('PanicStateMachine', () => {
  it('is idempotent (Hide-Only) across repeated panic triggers', () => {
    const machine = new PanicStateMachine(false);

    expect(machine.triggerPanic()).toEqual({ panicked: true, changed: true });
    expect(machine.triggerPanic()).toEqual({ panicked: true, changed: false });
    expect(machine.isPanicked()).toBe(true);
  });

  it('restores only via explicit restore()', () => {
    const machine = new PanicStateMachine(true);

    expect(machine.restore()).toEqual({ panicked: false, changed: true });
    expect(machine.restore()).toEqual({ panicked: false, changed: false });
    expect(machine.isPanicked()).toBe(false);
  });
});

describe('resolveOverlayVisibility', () => {
  it('hides everything including 10px anchor when panicked or mode is off', () => {
    expect(
      resolveOverlayVisibility({
        panicked: true,
        stealthMode: 'transcript',
        hasActiveYtTab: true,
        popupOpen: true,
        searchOpen: true,
        dimmed: false,
      }),
    ).toBe('PANIC_HIDDEN');

    expect(
      resolveOverlayVisibility({
        panicked: false,
        stealthMode: 'off',
        hasActiveYtTab: false,
        popupOpen: false,
        searchOpen: true,
        dimmed: false,
      }),
    ).toBe('PANIC_HIDDEN');
  });

  it('shows IDLE_ANCHOR when no YT tab is active or widget is dimmed', () => {
    expect(
      resolveOverlayVisibility({
        panicked: false,
        stealthMode: 'transcript',
        hasActiveYtTab: false,
        popupOpen: false,
        searchOpen: false,
        dimmed: false,
      }),
    ).toBe('IDLE_ANCHOR');

    expect(
      resolveOverlayVisibility({
        panicked: false,
        stealthMode: 'transcript',
        hasActiveYtTab: true,
        popupOpen: false,
        searchOpen: false,
        dimmed: true,
      }),
    ).toBe('IDLE_ANCHOR');
  });

  it('shows ACTIVE_WIDGET while search or popup is open even without active YT tab', () => {
    expect(
      resolveOverlayVisibility({
        panicked: false,
        stealthMode: 'transcript',
        hasActiveYtTab: false,
        popupOpen: false,
        searchOpen: true,
        dimmed: true,
      }),
    ).toBe('ACTIVE_WIDGET');
  });

  it('keeps ACTIVE_WIDGET inside desktop PiP even when dimmed or without active YT tab, unless panicked/off', () => {
    expect(
      resolveOverlayVisibility({
        panicked: false,
        stealthMode: 'transcript',
        hasActiveYtTab: false,
        popupOpen: false,
        searchOpen: false,
        dimmed: true,
        inDesktopPip: true,
      }),
    ).toBe('ACTIVE_WIDGET');

    expect(
      resolveOverlayVisibility({
        panicked: true,
        stealthMode: 'transcript',
        hasActiveYtTab: true,
        popupOpen: false,
        searchOpen: false,
        dimmed: false,
        inDesktopPip: true,
      }),
    ).toBe('PANIC_HIDDEN');
  });
});

describe('getDesktopPipDimensions', () => {
  it('uses compact strip height in transcript mode and expands for video or search', () => {
    expect(
      getDesktopPipDimensions({ stealthMode: 'transcript', searchOpen: false, showUnlock: false }),
    ).toEqual({ width: 340, height: 110 });

    expect(
      getDesktopPipDimensions({ stealthMode: 'transcript', searchOpen: false, showUnlock: true }),
    ).toEqual({ width: 340, height: 132 });

    expect(
      getDesktopPipDimensions({ stealthMode: 'transcript', searchOpen: true, showUnlock: false }),
    ).toEqual({ width: 350, height: 250 });

    expect(
      getDesktopPipDimensions({ stealthMode: 'video', searchOpen: false, showUnlock: false }),
    ).toEqual({ width: 360, height: 250 });
  });
});

