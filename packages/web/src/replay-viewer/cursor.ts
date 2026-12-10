/**
 * P119 D6 — the cursor: a pure reducer over transport actions.
 *
 * Every action clamps the cursor to `0 … length`. A new control is a new
 * `CursorAction` and one case here.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { Pace } from './config';

export interface CursorState {
  readonly cursor: number;
  readonly playing: boolean;
  readonly pace: Pace;
  readonly follow: boolean;
}

/** What the reducer needs to know about the timeline. */
export interface CursorBounds {
  readonly length: number;
  readonly turnStarts: readonly number[];
}

export type CursorAction =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'toggle' }
  | { readonly type: 'step'; readonly by: 1 | -1 }
  | { readonly type: 'nextTurn' }
  | { readonly type: 'prevTurn' }
  | { readonly type: 'seek'; readonly to: number }
  | { readonly type: 'jumpTurn'; readonly turn: number }
  | { readonly type: 'toStart' }
  | { readonly type: 'toEnd' }
  | { readonly type: 'setPace'; readonly pace: Pace }
  | { readonly type: 'toggleFollow' }
  | { readonly type: 'tick' };

export const initialCursor = (_pace: Pace, _at: number, _bounds: CursorBounds): CursorState => {
  throw new Error('P119: not implemented');
};

/** Clamp to `0 … length`; a non-finite index is 0. */
export const clampFrame = (_at: number, _length: number): number => {
  throw new Error('P119: not implemented');
};

/** The first turn start after `at`, or `length`. */
export const nextTurnStart = (_at: number, _bounds: CursorBounds): number => {
  throw new Error('P119: not implemented');
};

/** The last turn start before `at`, or 0. */
export const prevTurnStart = (_at: number, _bounds: CursorBounds): number => {
  throw new Error('P119: not implemented');
};

/** Where a tick moves the cursor at this pace. */
export const tickTarget = (_state: CursorState, _bounds: CursorBounds): number => {
  throw new Error('P119: not implemented');
};

export const reduceCursor = (
  _state: CursorState,
  _action: CursorAction,
  _bounds: CursorBounds,
): CursorState => {
  throw new Error('P119: not implemented');
};
