/**
 * Move construction guards, structural equality and turn comparison.
 */

import { describe, expect, it } from 'vitest';
import {
  ContractViolation,
  endTurn,
  isSatisfiableBy,
  mintArrowId,
  movesEqual,
  step,
  turnsEqual,
} from '../src/index';
import type { ArrowId, Move, Turn } from '../src/index';

const A = mintArrowId('a');
const B = mintArrowId('b');
const C = mintArrowId('c');

describe('step construction', () => {
  it('refuses an empty source or exit arrow id', () => {
    expect(() => step('' as ArrowId, B, 1)).toThrow(ContractViolation);
    expect(() => step(A, '' as ArrowId, 1)).toThrow(ContractViolation);
  });

  it('refuses a missing arrow id from outside the type system (replay file, adapter)', () => {
    expect(() => step(undefined as unknown as ArrowId, B, 1)).toThrow(ContractViolation);
    expect(() => step(A, 7 as unknown as ArrowId, 1)).toThrow(ContractViolation);
  });

  it('names the offending field', () => {
    expect(() => step('' as ArrowId, B, 1)).toThrow(/source/);
    expect(() => step(A, '' as ArrowId, 1)).toThrow(/exit/);
  });
});

describe('isSatisfiableBy', () => {
  it('lets an end-turn through whatever the board holds', () => {
    for (const heads of [0, 1, 5, -1, Number.NaN]) {
      expect(isSatisfiableBy(endTurn(), heads)).toBe(true);
    }
  });

  it('needs a step\'s portion to fit in the heads on its source', () => {
    expect(isSatisfiableBy(step(A, B, 3), 3)).toBe(true);
    expect(isSatisfiableBy(step(A, B, 3), 2)).toBe(false);
    expect(isSatisfiableBy(step(A, B, 3), 4)).toBe(true);
    expect(isSatisfiableBy(step(A, B, 3), 2.5)).toBe(false);
    expect(isSatisfiableBy(step(A, B, 1), 1.5)).toBe(false);
  });
});

describe('movesEqual', () => {
  it('is true for the same step built twice and for two end-turns', () => {
    expect(movesEqual(step(A, B, 2), step(A, B, 2))).toBe(true);
    expect(movesEqual(endTurn(), endTurn())).toBe(true);
  });

  it('tells steps apart by each of source, exit and count', () => {
    const base = step(A, B, 2);
    expect(movesEqual(base, step(C, B, 2))).toBe(false);
    expect(movesEqual(base, step(A, C, 2))).toBe(false);
    expect(movesEqual(base, step(A, B, 3))).toBe(false);
    expect(movesEqual(step(A, B, 2), step(A, B, 1))).toBe(false);
  });

  it('never equates a step with an end-turn, in either order', () => {
    expect(movesEqual(step(A, B, 1), endTurn())).toBe(false);
    expect(movesEqual(endTurn(), step(A, B, 1))).toBe(false);
  });
});

describe('turnsEqual', () => {
  const turn = (...moves: Move[]): Turn => moves;

  it('is true for equal turns, including two empty ones', () => {
    expect(turnsEqual(turn(), turn())).toBe(true);
    expect(turnsEqual(turn(step(A, B, 1), endTurn()), turn(step(A, B, 1), endTurn()))).toBe(true);
  });

  it('treats order as data', () => {
    expect(turnsEqual(turn(step(A, B, 1), step(B, C, 1)), turn(step(B, C, 1), step(A, B, 1)))).toBe(false);
  });

  it('differs when either turn is longer, whichever side the extra move is on', () => {
    const one = turn(step(A, B, 1));
    const two = turn(step(A, B, 1), endTurn());
    expect(turnsEqual(one, two)).toBe(false);
    expect(turnsEqual(two, one)).toBe(false);
    expect(turnsEqual(turn(), one)).toBe(false);
    expect(turnsEqual(one, turn())).toBe(false);
  });

  it('differs on any single move', () => {
    expect(turnsEqual(turn(step(A, B, 1), endTurn()), turn(step(A, B, 1), step(B, C, 1)))).toBe(false);
  });

  it('is false, not a crash, for a hole where a move should be (data from outside)', () => {
    const holey = new Array<Move>(1);
    expect(turnsEqual(holey, holey)).toBe(false);
    expect(turnsEqual(holey, turn(endTurn()))).toBe(false);
    expect(turnsEqual(turn(endTurn()), holey)).toBe(false);
  });
});
