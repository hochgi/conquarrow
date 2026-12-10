/**
 * P119 D4 — the frames of a record: built once, in slices, every frame kept.
 *
 * Frame 0 is `makeMatch(config)`; frame k is `rules.apply(frame k−1, move k−1)`.
 * `extendTimeline` is pure and returns a new timeline. An `apply` throw ends the
 * timeline there (the D2 stop). Turn math lives here too.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameEvent, GameState, MatchConfig, Move } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import type { ViewerConfig } from './config';
import { oneLine, type ReplayRecord } from './source';

/** The engine the timeline replays with. Injected so tests can count applies. */
export interface TimelineRules {
  apply(state: GameState, move: Move): GameState;
  legalMoves(state: GameState): readonly Move[];
}

export interface TimelineDeps {
  readonly rules: TimelineRules;
  readonly makeMatch: (config: MatchConfig) => GameState;
}

export interface Frame {
  readonly state: GameState;
  /** The events of the move that produced this frame; none for frame 0. */
  readonly events: readonly GameEvent[];
}

export interface Stop {
  readonly index: number;
  readonly reason: string;
}

export interface Timeline {
  readonly record: ReplayRecord;
  /** Frames built so far: `frames[k]` is the position after `k` moves. */
  readonly frames: readonly Frame[];
  /** Playable moves: the record's moves, or fewer once a stop is found. */
  readonly length: number;
  readonly stop?: Stop;
  /** `turnOf[k]` is the turn label at frame k: 1 plus the `endTurn` moves among the first k. */
  readonly turnOf: readonly number[];
  /** Frame index where each turn starts; `turnStarts[0]` is 0. */
  readonly turnStarts: readonly number[];
}

/** The last frame built. */
export const bufferedOf = (timeline: Timeline): number => timeline.frames.length - 1;

/** Every frame up to `length` is built. */
export const isComplete = (timeline: Timeline): boolean => bufferedOf(timeline) === timeline.length;

/** E28: turn starts within the first `length` moves. */
export const turnStartsOf = (moves: readonly Move[], length: number): readonly number[] => {
  const starts = [0];
  // A turn starts after an endTurn only when a move follows it.
  moves.slice(0, Math.max(0, length - 1)).forEach((move, i) => {
    if (move.kind === 'endTurn') starts.push(i + 1);
  });
  return starts;
};

/** E28: the turn label of every frame 0 … length. */
export const turnLabelsOf = (moves: readonly Move[], length: number): readonly number[] => {
  const labels = [1];
  let turn = 1;
  for (const move of moves.slice(0, length)) {
    if (move.kind === 'endTurn') turn += 1;
    labels.push(turn);
  }
  return labels;
};

export type OpenResult =
  | { readonly ok: true; readonly timeline: Timeline }
  | { readonly ok: false; readonly reason: string };

const messageOf = (e: unknown, config: ViewerConfig): string =>
  oneLine(e instanceof Error ? e.message : String(e), config.limits.reasonChars);

/** Frame 0 only. A `makeMatch` throw is a `bad-config` reason (E8). */
export const openTimeline = (record: ReplayRecord, deps: TimelineDeps, config: ViewerConfig): OpenResult => {
  let state: GameState;
  try {
    state = deps.makeMatch(record.config);
  } catch (e) {
    return { ok: false, reason: messageOf(e, config) };
  }
  const length = record.moves.length;
  return {
    ok: true,
    timeline: {
      record,
      frames: [{ state, events: [] }],
      length,
      turnOf: turnLabelsOf(record.moves, length),
      turnStarts: turnStartsOf(record.moves, length),
    },
  };
};

/** Up to `count` more frames. Stops at `length` or at an `apply` throw. */
export const extendTimeline = (
  timeline: Timeline,
  deps: TimelineDeps,
  config: ViewerConfig,
  count: number,
): Timeline => {
  const { moves } = timeline.record;
  const frames = [...timeline.frames];
  const until = Math.min(timeline.length, bufferedOf(timeline) + count);
  for (let k = frames.length; k <= until; k += 1) {
    const before = (frames[k - 1] as Frame).state;
    const move = moves[k - 1] as Move;
    let after: GameState;
    try {
      after = deps.rules.apply(before, move);
    } catch (e) {
      const length = k - 1;
      return {
        ...timeline,
        frames,
        length,
        stop: { index: length, reason: messageOf(e, config) },
        turnOf: turnLabelsOf(moves, length),
        turnStarts: turnStartsOf(moves, length),
      };
    }
    frames.push({ state: after, events: resolveEvents({ before, after, move }) });
  }
  return frames.length === timeline.frames.length ? timeline : { ...timeline, frames };
};

const named = (value: string | null | undefined): string => value ?? 'none';

/** E18: the recorded fields that differ from the full replay, or none. */
export const divergence = (timeline: Timeline): readonly string[] => {
  const { record, stop } = timeline;
  const last = timeline.frames[timeline.length]?.state;
  // A frame at `length` exists exactly when every frame up to it is built.
  if (last === undefined || stop !== undefined || record.fault !== undefined) return [];
  const { winner, activePlayer, turns } = record.declared;
  const actualTurns = (timeline.turnOf[timeline.length] as number) - 1;
  const out: string[] = [];
  const actualWinner = last.winner === undefined ? undefined : String(last.winner);
  if (winner !== undefined && named(winner) !== named(actualWinner)) {
    out.push(`winner: recorded ${named(winner)}, replay ${named(actualWinner)}`);
  }
  if (activePlayer !== undefined && activePlayer !== String(last.activePlayer)) {
    out.push(`activePlayer: recorded ${activePlayer}, replay ${String(last.activePlayer)}`);
  }
  if (turns !== undefined && turns !== actualTurns) {
    out.push(`turns: recorded ${String(turns)}, replay ${String(actualTurns)}`);
  }
  return out;
};
