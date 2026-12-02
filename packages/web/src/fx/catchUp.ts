/**
 * Catch-up (P111): when a returning player's pending replay would take longer
 * than {@link CATCH_UP_THRESHOLD_MS} at their chosen speed, it plays at
 * {@link CATCH_UP_SPEED} or their speed, whichever is faster. Skip stays
 * available either way.
 *
 * Pure: the estimate replays the moves through the injected rules, adding the
 * gap each step would take. Nothing is committed here.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { GameState, GeometryPort, Move, RulesPort } from '@conquarrow/contracts';
import { spectatedStepGapMs } from '../conversionPlayback';
import { clampSpeed } from '../spectate';

/** A pending replay estimated longer than this (strictly) catches up (ms). */
export const CATCH_UP_THRESHOLD_MS = 8000;
/** The floor on playback speed while catching up. */
export const CATCH_UP_SPEED = 2;

export interface CatchUp {
  readonly active: boolean;
}

export const NO_CATCH_UP: CatchUp = { active: false };
const CATCHING_UP: CatchUp = { active: true };

/** The speed playback runs at: the chosen one, raised to the floor while catching up. */
export const effectiveSpeed = (speed: number, catchUp: CatchUp): number =>
  catchUp.active ? Math.max(clampSpeed(speed), CATCH_UP_SPEED) : clampSpeed(speed);

export interface CatchUpArgs {
  readonly rules: RulesPort;
  readonly start: GameState | undefined;
  readonly moves: readonly Move[];
  readonly geometry?: GeometryPort | undefined;
  readonly speed: number;
  readonly reducedMotion: boolean;
}

/**
 * Whether a pending replay catches up: the sum of its spectated step gaps at
 * the chosen speed, stopping as soon as it passes the threshold. No start
 * state, or a move the rules refuse, never catches up — the replay then runs
 * exactly as before.
 */
/** One estimated apply; a move the rules refuse ends the estimate. */
const tryApply = (rules: RulesPort, at: GameState, move: Move): GameState | undefined => {
  try {
    return rules.apply(at, move);
  } catch {
    return undefined;
  }
};

export const catchUpFor = (args: CatchUpArgs): CatchUp => {
  if (args.start === undefined) return NO_CATCH_UP;
  let at = args.start;
  let total = 0;
  for (const move of args.moves) {
    const after = tryApply(args.rules, at, move);
    if (after === undefined) return NO_CATCH_UP;
    total += spectatedStepGapMs({
      step: { before: at, after, move },
      geometry: args.geometry,
      speed: args.speed,
      reducedMotion: args.reducedMotion,
    });
    if (total > CATCH_UP_THRESHOLD_MS) return CATCHING_UP;
    at = after;
  }
  return NO_CATCH_UP;
};
