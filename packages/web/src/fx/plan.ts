/**
 * Playback speed applied to a presented set (P111).
 *
 * The speed slider used to scale the camera and the gaps but not the effects,
 * so at 2× a fight was cut off by the next step and at 0.5× it was over long
 * before the camera moved on. Scaling the overlay timing by the same clamped
 * speed keeps the two in step. Pure; rounding is per field, like `groupTiming`.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import { clampSpeed } from '../spectate';
import type { FxOverlay } from './present';

export { tier1SettleMs } from './present';

/** One duration at a playback speed, clamped to the slider's range. */
export const scaleMs = (ms: number, speed: number): number => Math.round(ms / clampSpeed(speed));

/** Offset, duration and every cell delay of one overlay at a playback speed. */
export const scaleOverlay = (overlay: FxOverlay, speed: number): FxOverlay => {
  const timed = {
    ...overlay,
    offsetMs: scaleMs(overlay.offsetMs, speed),
    durationMs: scaleMs(overlay.durationMs, speed),
  };
  if (!('cells' in overlay)) return timed;
  return {
    ...timed,
    cells: overlay.cells.map((cell) => ({ ...cell, delayMs: scaleMs(cell.delayMs, speed) })),
  } as FxOverlay;
};

/** A presented set at a playback speed. Order, ids and kinds are unchanged. */
export const scaleOverlays = (
  overlays: readonly FxOverlay[],
  speed: number,
): readonly FxOverlay[] => overlays.map((overlay) => scaleOverlay(overlay, speed));
