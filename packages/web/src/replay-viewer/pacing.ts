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
export const tickDelayMs = (frame: Frame, next: Move | undefined, pace: Pace, config: ViewerConfig): number => {
  const { timing, holdEvents } = config;
  if (pace.kind === 'turns') return Math.max(timing.floorMs, timing.turnMs);
  const base = next?.kind === 'endTurn' ? timing.endTurnMs : timing.stepMs;
  const hold = frame.events.some((e) => holdEvents.includes(e.kind)) ? timing.eventHoldMs : 0;
  return Math.max(timing.floorMs, Math.round((base + hold) / pace.rate));
};

/** `0.5×`, `1×`, `8×`, `Turns`. */
export const paceLabel = (pace: Pace): string => (pace.kind === 'turns' ? 'Turns' : `${String(pace.rate)}×`);

export const samePace = (a: Pace, b: Pace): boolean =>
  a.kind === 'turns' ? b.kind === 'turns' : b.kind === 'rate' && a.rate === b.rate;
