import type { StealthMode } from './protocol';

export interface EscapeKeyInput {
  key: string;
  repeat: boolean;
  nowMs: number;
}

export type OverlayVisibilityMode = 'PANIC_HIDDEN' | 'IDLE_ANCHOR' | 'ACTIVE_WIDGET';

export interface OverlayVisibilityInput {
  panicked: boolean;
  stealthMode: StealthMode;
  hasActiveYtTab: boolean;
  popupOpen: boolean;
  searchOpen: boolean;
  dimmed: boolean;
  inDesktopPip?: boolean;
}

/**
 * Separates IDLE_ANCHOR (subtle 10px corner dot) from PANIC_HIDDEN (zero visible pixels).
 */
export function resolveOverlayVisibility(input: OverlayVisibilityInput): OverlayVisibilityMode {
  if (input.panicked || input.stealthMode === 'off') {
    return 'PANIC_HIDDEN';
  }
  if (input.inDesktopPip || input.popupOpen || input.searchOpen) {
    return 'ACTIVE_WIDGET';
  }
  if (!input.hasActiveYtTab || input.dimmed) {
    return 'IDLE_ANCHOR';
  }
  return 'ACTIVE_WIDGET';
}

export interface DesktopPipSizeInput {
  stealthMode: StealthMode;
  searchOpen: boolean;
  showUnlock: boolean;
}

export function getDesktopPipDimensions(input: DesktopPipSizeInput): {
  width: number;
  height: number;
} {
  if (input.stealthMode === 'video') {
    return { width: 360, height: input.searchOpen ? 300 : 250 };
  }
  if (input.searchOpen) {
    return { width: 350, height: 250 };
  }
  if (input.showUnlock) {
    return { width: 340, height: 132 };
  }
  return { width: 340, height: 110 };
}

/**
 * Detects a double Escape key press within a configurable window.
 * Ignores key-repeat events so holding Escape never triggers panic.
 */
export class DoubleEscapeDetector {
  private lastEscapeAtMs: number | null = null;
  private readonly thresholdMs: number;

  constructor(thresholdMs = 300) {
    this.thresholdMs = thresholdMs;
  }

  handleKeyDown(input: EscapeKeyInput): boolean {
    if (input.key !== 'Escape' || input.repeat) {
      return false;
    }

    if (
      this.lastEscapeAtMs !== null &&
      input.nowMs >= this.lastEscapeAtMs &&
      input.nowMs - this.lastEscapeAtMs <= this.thresholdMs
    ) {
      this.lastEscapeAtMs = null;
      return true;
    }

    this.lastEscapeAtMs = input.nowMs;
    return false;
  }

  reset(): void {
    this.lastEscapeAtMs = null;
  }
}

export interface PanicTransitionResult {
  panicked: boolean;
  changed: boolean;
}

/**
 * Idempotent Hide-Only state machine for Panic transitions.
 * Repeated panic triggers never toggle visibility back on.
 */
export class PanicStateMachine {
  private panicked: boolean;

  constructor(initialPanicked = false) {
    this.panicked = initialPanicked;
  }

  isPanicked(): boolean {
    return this.panicked;
  }

  triggerPanic(): PanicTransitionResult {
    if (this.panicked) {
      return { panicked: true, changed: false };
    }
    this.panicked = true;
    return { panicked: true, changed: true };
  }

  restore(): PanicTransitionResult {
    if (!this.panicked) {
      return { panicked: false, changed: false };
    }
    this.panicked = false;
    return { panicked: false, changed: true };
  }
}

