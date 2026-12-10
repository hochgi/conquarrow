/**
 * P119 D7 — how long a frame holds before the next tick. Presentation only.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { Move } from '@conquarrow/contracts';
import type { Pace, ViewerConfig } from './config';
import type { Frame } from './timeline';

/**
 * The hold after showing `frame`, whose next move is `next` (absent at the end).
 * A base per move kind, plus a hold when the frame's events include one of
 * `holdEvents`, divided by the rate, never below the floor. `turns` pace holds
 * a fixed turn interval.
 */
export const tickDelayMs = (
  _frame: Frame,
  _next: Move | undefined,
  _pace: Pace,
  _config: ViewerConfig,
): number => {
  throw new Error('P119: not implemented');
};

/** `0.5×`, `1×`, `8×`, `Turns`. */
export const paceLabel = (_pace: Pace): string => {
  throw new Error('P119: not implemented');
};

export const samePace = (_a: Pace, _b: Pace): boolean => {
  throw new Error('P119: not implemented');
};
