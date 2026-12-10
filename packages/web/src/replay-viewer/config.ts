/**
 * P119 — every tunable of the replay viewer, in one typed module.
 *
 * Gilad will play with the viewer and may ask for changes. A speed, a timing,
 * a key, an entry point or a limit is a value here, not a number in a module.
 * Nothing here is a rule value: these are screen timing and safety bounds,
 * like `fx/timing.ts`. The match-config bound is derived from
 * `DEFAULT_MATCH_CONFIG`, so a balance change moves it and no balance number
 * is restated.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameEvent } from '@conquarrow/contracts';
import { DEFAULT_MATCH_CONFIG, MAX_PLAYERS, MIN_PLAYERS } from '@conquarrow/contracts';
import { OFFSCREEN_MARGIN_FRACTION } from '../spectate';

/** A playback speed: a multiplier of the per-move delay, or one turn per tick. */
export type Pace = { readonly kind: 'rate'; readonly rate: number } | { readonly kind: 'turns' };

/** Where a *Watch* button may appear. One entry of `entryPoints` per surface. */
export type EntryPointId = 'lobby-row' | 'hud-game-over' | 'open-file' | 'last-match';

/** What a key does. The reducer and the camera read these, never raw keys. */
export type KeyCommand =
  | 'toggle'
  | 'stepForward'
  | 'stepBack'
  | 'nextTurn'
  | 'prevTurn'
  | 'toStart'
  | 'toEnd'
  | 'zoomIn'
  | 'zoomOut'
  | 'leave';

/** One key binding. `shift` absent means Shift must be up. */
export interface KeyBinding {
  readonly key: string;
  readonly shift?: boolean;
  readonly command: KeyCommand;
}

/** Hold times per tick, in ms at 1x. Screen timing, not rules. */
export interface PaceTiming {
  /** A `step` move. */
  readonly stepMs: number;
  /** An `endTurn` move. */
  readonly endTurnMs: number;
  /** Added when the frame's events include a kind in `holdEvents`. */
  readonly eventHoldMs: number;
  /** One tick in `turns` pace. */
  readonly turnMs: number;
  /** No delay is ever shorter. */
  readonly floorMs: number;
}

/** Safety bounds on what the viewer opens. Not balance. */
export interface ViewerLimits {
  readonly maxBytes: number;
  readonly maxMoves: number;
  /** An engine or parser message is cut to this many characters. */
  readonly reasonChars: number;
}

/** Bounds on a log's match setup, checked before `makeMatch` runs. */
export interface ViewerConfigLimits {
  readonly maxR: number;
  readonly maxHomeOffset: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

export interface ViewerConfig {
  /** The speed control's choices, in order. */
  readonly paces: readonly Pace[];
  /** The pace a viewer opens with. Must be one of `paces`. */
  readonly defaultPace: Pace;
  /** A build slice runs until this many ms of the injected clock are spent. */
  readonly sliceMs: number;
  readonly timing: PaceTiming;
  /** Event kinds that lengthen a frame's hold by `timing.eventHoldMs`. */
  readonly holdEvents: readonly GameEvent['kind'][];
  readonly keys: readonly KeyBinding[];
  /** Which entry points are offered. Remove one to hide its button. */
  readonly entryPoints: readonly EntryPointId[];
  /** O2: may a log with no winner be opened? */
  readonly allowUnfinished: boolean;
  readonly limits: ViewerLimits;
  readonly configLimits: ViewerConfigLimits;
  /** Feed rows shown on each side of the current turn. */
  readonly feedWindow: number;
  /** Follow recentres when a move is closer than this fraction of the short side to an edge. */
  readonly followMargin: number;
  /** One zoom button press or wheel notch multiplies the scale by this. */
  readonly zoomStep: number;
  /** Screen pixels of padding around the board when the view is fitted. */
  readonly fitPaddingPx: number;
  /** The board's share of the window height, and its least height in pixels. */
  readonly boardHeightFraction: number;
  readonly minBoardHeightPx: number;
}

/** Multiples of the default board size a log may ask for. Safety, not balance. */
const BOARD_SIZE_FACTOR = 4;

export const VIEWER_CONFIG: ViewerConfig = {
  paces: [
    { kind: 'rate', rate: 0.5 },
    { kind: 'rate', rate: 1 },
    { kind: 'rate', rate: 2 },
    { kind: 'rate', rate: 4 },
    { kind: 'rate', rate: 8 },
    { kind: 'turns' },
  ],
  defaultPace: { kind: 'rate', rate: 1 },
  sliceMs: 12,
  timing: { stepMs: 450, endTurnMs: 250, eventHoldMs: 600, turnMs: 1200, floorMs: 40 },
  holdEvents: ['combat', 'trailCut', 'enclosureClosed', 'unitsConverted', 'seatVanished', 'matchWon'],
  keys: [
    { key: ' ', command: 'toggle' },
    { key: 'ArrowRight', command: 'stepForward' },
    { key: 'ArrowLeft', command: 'stepBack' },
    { key: 'ArrowRight', shift: true, command: 'nextTurn' },
    { key: 'ArrowLeft', shift: true, command: 'prevTurn' },
    { key: 'Home', command: 'toStart' },
    { key: 'End', command: 'toEnd' },
    { key: '+', command: 'zoomIn' },
    { key: '=', command: 'zoomIn' },
    { key: '-', command: 'zoomOut' },
    { key: 'Escape', command: 'leave' },
  ],
  entryPoints: ['lobby-row', 'hud-game-over', 'open-file', 'last-match'],
  allowUnfinished: true,
  // The largest log in the repo is 895 moves and 94 KB; these are generous multiples.
  limits: { maxBytes: 8 * 1024 * 1024, maxMoves: 20_000, reasonChars: 160 },
  configLimits: {
    maxR: DEFAULT_MATCH_CONFIG.R * BOARD_SIZE_FACTOR,
    maxHomeOffset: DEFAULT_MATCH_CONFIG.homeOffset * BOARD_SIZE_FACTOR,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
  },
  feedWindow: 3,
  followMargin: OFFSCREEN_MARGIN_FRACTION,
  zoomStep: 1.25,
  fitPaddingPx: 24,
  boardHeightFraction: 0.6,
  minBoardHeightPx: 240,
};
