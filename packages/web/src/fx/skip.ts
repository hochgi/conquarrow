/**
 * Skip (P111): the in-replay control that applies the rest of a spectated
 * burst at once. Every move is still applied and committed in order — Skip
 * drops the waiting, the camera and the effects, never a move.
 *
 * `burst` ends with the burst it was pressed in. `toMyTurn` (offered while
 * catching up) carries across bursts while the seat to move is still
 * spectated and the match is not over.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { GameState } from '@conquarrow/contracts';
import type { CatchUp } from './catchUp';

export type SkipMode = 'burst' | 'toMyTurn';

export interface SkipControl {
  readonly request: (mode: SkipMode) => void;
  readonly active: () => boolean;
  /** A burst ended at `state`. Clears the skip unless `toMyTurn` still applies. */
  readonly settle: (
    state: GameState | undefined,
    refs: { readonly spectated: (state: GameState) => boolean } | undefined,
  ) => void;
}

export const createSkipControl = (): SkipControl => {
  let mode: SkipMode | undefined;
  return {
    request: (next) => {
      mode = next;
    },
    active: () => mode !== undefined,
    settle: (state, refs) => {
      const carries =
        mode === 'toMyTurn' &&
        state !== undefined &&
        state.winner === undefined &&
        refs !== undefined &&
        refs.spectated(state);
      if (!carries) mode = undefined;
    },
  };
};

export interface SkipOffer {
  readonly label: string;
  readonly mode: SkipMode;
}

/** What the Skip control offers right now, or nothing while no burst plays. */
export const skipOffer = (args: {
  readonly replaying: boolean;
  readonly localPlayback: boolean;
  readonly catchUp: CatchUp;
}): SkipOffer | undefined => {
  if (!args.replaying && !args.localPlayback) return undefined;
  return args.catchUp.active
    ? { label: 'Skip to my turn', mode: 'toMyTurn' }
    : { label: 'Skip', mode: 'burst' };
};
