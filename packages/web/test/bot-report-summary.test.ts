/**
 * Kills the self-play fold's no-coverage mutant: `foldMatchSummary` must see
 * each applied move, or a territory gain never becomes a close.
 */
import { describe, expect, it } from 'vitest';
import {
  endTurn,
  mintArrowId,
  mintPlayerId,
  step,
  type GameState,
  type GeometryPort,
  type Move,
  type PlayerId,
  type RulesPort,
} from '@conquarrow/contracts';
import type { ChooseTurn } from '../src/botSearch';
import { selfPlayMetrics } from '../src/botReport';

const A: PlayerId = mintPlayerId('A');
const B: PlayerId = mintPlayerId('B');
const FROM = mintArrowId('from');
const EXIT = mintArrowId('exit');
const CLAIMED = mintArrowId('claimed');

const opening = (): GameState => ({
  players: [A, B],
  activePlayer: A,
  groups: new Map(),
  trails: new Map(),
  territory: new Map(),
  accumulators: new Map(),
  spawners: new Map(),
  starvationStreaks: new Map(),
  dominationN: 5,
  winner: undefined,
});

/** A step claims one arrow for the active player. An end-turn leaves the board. */
const growingRules = (): RulesPort =>
  ({
    apply(state: GameState, move: Move): GameState {
      if (move.kind !== 'step') return state;
      const territory = new Map(state.territory);
      territory.set(CLAIMED, state.activePlayer);
      return { ...state, territory };
    },
  }) as unknown as RulesPort;

const chooseClosingStep: ChooseTurn = () => [step(FROM, EXIT, 1), endTurn()];

describe('selfPlayMetrics close fold', () => {
  it('records a close when a step grows territory', () => {
    const metrics = selfPlayMetrics(chooseClosingStep, {
      geometry: {} as GeometryPort,
      rules: growingRules(),
      opening: opening(),
      endTurns: 1,
    });

    expect(metrics.firstCloseAt).toBe(0);
  });
});
