/**
 * P95 D2 — the advance: the server plays every turn no client will.
 *
 * A seat whose only legal move is the pass is passed, whatever its kind (SPEC
 * §9: a lost seat "is offered only the pass; that pass is a move in the log").
 * A heuristic seat is played. The advance stops at the first seat with a step
 * that a human or an agent must choose, at a winner, at its wall-clock budget,
 * or at its move cap. A stop mid-turn leaves a legal position; the next advance
 * carries on from it. advance-progress: before a heuristic choice the
 * remaining-time gate may end that seat's turn instead, and each completed
 * heuristic turn is checkpointed through the caller's callback.
 *
 * @see docs/spec/online-reliability/online-reliability.md
 * @see docs/adr/0011-server-is-source-of-truth.md
 */

import type { GameState, InviteSeat, Move } from '@conquarrow/contracts';
import { endTurn } from '@conquarrow/contracts';
import { makeTiling } from '@conquarrow/geometry-tiling';
import { logEventsOf, makeRules } from '@conquarrow/rules-core';
import type { HeuristicChooser } from './api-types';
import type { LoggedMove } from './game-log';

/** Wall-clock budget of one advance, in ms (a transport limit, not balance). */
export const ADVANCE_BUDGET_MS = 20_000;
/** Moves one advance may apply, against a position that passes forever. */
export const ADVANCE_MAX_MOVES = 4096;
/** Heuristic choices per turn before the server ends that turn for it. */
export const MAX_MOVES_PER_TURN = 64;

export const geometry = makeTiling();
export const rules = makeRules(geometry);

export const applyMove = (game: GameState, move: Move): GameState => rules.apply(game, move);

/**
 * P107 D3: apply `move` and say what its log line records — the mover, the
 * clock read right after it applied, the events (`logEventsOf`, the web's
 * resolver), and `by: 'server'` when the advance chose it.
 */
export const applyLogged = (
  game: GameState,
  move: Move,
  clock: () => number,
  by?: 'server',
): { readonly game: GameState; readonly entry: LoggedMove } => {
  const after = applyMove(game, move);
  return {
    game: after,
    entry: {
      move,
      at: new Date(clock()).toISOString(),
      seat: String(game.activePlayer),
      by,
      events: logEventsOf(geometry, { before: game, after, move }),
    },
  };
};

export const hasStep = (game: GameState): boolean =>
  rules.legalMoves(game).some((move) => move.kind === 'step');

export const activeSeatIndex = (game: GameState): number => {
  const active = String(game.activePlayer);
  return game.players.findIndex((player) => String(player) === active);
};

export const activeSeat = (
  seats: readonly InviteSeat[],
  game: GameState,
): InviteSeat | undefined => seats[activeSeatIndex(game)];

export interface Advanced {
  readonly game: GameState;
  /** The server's moves, each with its P107 log line data. */
  readonly logged: readonly LoggedMove[];
}

/**
 * advance-progress D1–D3: the advance's per-invocation leaves. `remainingMs`
 * is sampled only before a heuristic choice; `checkpoint` is awaited after
 * each completed heuristic turn with every move this call has applied.
 */
export interface AdvanceOptions {
  readonly remainingMs?: () => number;
  readonly checkpoint?: (progress: Advanced) => Promise<void>;
}

type ServerStep =
  | { readonly kind: 'stop' }
  | { readonly kind: 'gate' }
  | { readonly kind: 'move'; readonly move: Move; readonly checkpointOnSeatChange: boolean };

/**
 * The server's next step for the active seat. A seat with no step is passed
 * whatever its kind (never the gate); it checkpoints on the seat change iff
 * `choices > 0` — ⟺ this heuristic seat already made choices in this advance
 * call (any seat change resets `choices` to 0), so a turn-start pass-only
 * seat checkpoints nothing. A heuristic seat with a step is gated at the
 * per-turn limit first, then on remaining time: below the reserve the gate
 * refuses the choice and the caller ends the turn itself.
 */
const serverStep = (
  game: GameState,
  seats: readonly InviteSeat[],
  heuristic: HeuristicChooser | undefined,
  choices: number,
  remainingMs: (() => number) | undefined,
): ServerStep => {
  if (!hasStep(game)) {
    return {
      kind: 'move',
      move: endTurn(),
      checkpointOnSeatChange: choices > 0,
    };
  }
  if (activeSeat(seats, game)?.kind !== 'heuristic' || heuristic === undefined) return { kind: 'stop' };
  if (choices >= MAX_MOVES_PER_TURN) {
    return { kind: 'move', move: endTurn(), checkpointOnSeatChange: true };
  }
  if (remainingMs !== undefined && remainingMs() < ADVANCE_BUDGET_MS) return { kind: 'gate' };
  return { kind: 'move', move: heuristic(game), checkpointOnSeatChange: true };
};

export const advance = async (
  game: GameState,
  seats: readonly InviteSeat[],
  heuristic: HeuristicChooser | undefined,
  clock: () => number,
  options?: AdvanceOptions,
): Promise<Advanced> => {
  const started = clock();
  const logged: LoggedMove[] = [];
  let at = game;
  let seat = at.activePlayer;
  let choices = 0;
  while (at.winner === undefined && logged.length < ADVANCE_MAX_MOVES) {
    if (clock() - started >= ADVANCE_BUDGET_MS) break;
    const step = serverStep(at, seats, heuristic, choices, options?.remainingMs);
    if (step.kind === 'stop') break;
    const gated = step.kind === 'gate';
    const before = at.activePlayer;
    const applied = applyLogged(at, gated ? endTurn() : step.move, clock, 'server');
    at = applied.game;
    logged.push(applied.entry);
    choices = at.activePlayer === seat ? choices + 1 : 0;
    seat = at.activePlayer;
    if (gated) break;
    const completedTurn =
      step.checkpointOnSeatChange && String(at.activePlayer) !== String(before);
    if (completedTurn && options?.checkpoint !== undefined) {
      await options.checkpoint({ game: at, logged: [...logged] });
    }
  }
  return { game: at, logged };
};
