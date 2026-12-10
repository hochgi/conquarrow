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

/** Clamp to `0 … length`; a non-finite index is 0. */
export const clampFrame = (at: number, length: number): number =>
  Number.isFinite(at) ? Math.min(length, Math.max(0, Math.trunc(at))) : 0;

export const initialCursor = (pace: Pace, at: number, bounds: CursorBounds): CursorState => ({
  cursor: clampFrame(at, bounds.length),
  playing: false,
  pace,
  follow: true,
});

/** The first turn start after `at`, or `length`. */
export const nextTurnStart = (at: number, bounds: CursorBounds): number =>
  bounds.turnStarts.find((start) => start > at) ?? bounds.length;

/** The last turn start before `at`, or 0. */
export const prevTurnStart = (at: number, bounds: CursorBounds): number =>
  bounds.turnStarts.findLast((start) => start < at) ?? 0;

/** Where a tick moves the cursor at this pace. */
export const tickTarget = (state: CursorState, bounds: CursorBounds): number =>
  state.pace.kind === 'turns'
    ? nextTurnStart(state.cursor, bounds)
    : clampFrame(state.cursor + 1, bounds.length);

const turnStart = (turn: number, bounds: CursorBounds): number => {
  const index = clampFrame(turn, bounds.turnStarts.length) - 1;
  return bounds.turnStarts[Math.max(0, index)] ?? 0;
};

const moveTo = (state: CursorState, at: number, bounds: CursorBounds): CursorState => ({
  ...state,
  cursor: clampFrame(at, bounds.length),
  playing: false,
});

const play = (state: CursorState, bounds: CursorBounds): CursorState => {
  if (bounds.length === 0) return state;
  return { ...state, cursor: state.cursor === bounds.length ? 0 : state.cursor, playing: true };
};

const tick = (state: CursorState, bounds: CursorBounds): CursorState => {
  if (!state.playing) return state;
  const cursor = tickTarget(state, bounds);
  return { ...state, cursor, playing: cursor < bounds.length };
};

export const reduceCursor = (state: CursorState, action: CursorAction, bounds: CursorBounds): CursorState => {
  switch (action.type) {
    case 'play':
      return play(state, bounds);
    case 'pause':
      return { ...state, playing: false };
    case 'toggle':
      return state.playing ? { ...state, playing: false } : play(state, bounds);
    case 'step':
      return moveTo(state, state.cursor + action.by, bounds);
    case 'nextTurn':
      return moveTo(state, nextTurnStart(state.cursor, bounds), bounds);
    case 'prevTurn':
      return moveTo(state, prevTurnStart(state.cursor, bounds), bounds);
    case 'seek':
      return moveTo(state, action.to, bounds);
    case 'jumpTurn':
      return moveTo(state, turnStart(action.turn, bounds), bounds);
    case 'toStart':
      return moveTo(state, 0, bounds);
    case 'toEnd':
      return moveTo(state, bounds.length, bounds);
    case 'setPace':
      return { ...state, pace: action.pace };
    case 'toggleFollow':
      return { ...state, follow: !state.follow };
    case 'tick':
      return tick(state, bounds);
  }
};
