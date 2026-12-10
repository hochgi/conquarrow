/**
 * docs/spec/agent-context-v2 D8 / E7 — a reply entry is an offer row or a
 * step object; `resolveEntry` turns either into a step (P109).
 *
 * @see docs/spec/agent-context-v2/agent-context-v2.md
 */

import { describe, expect, it } from 'vitest';
import type { GameState, Move, StepMove } from '@conquarrow/contracts';
import { endTurn } from '@conquarrow/contracts';
import { BATCH_RULE, asUsableBatch, parseReply, resolveEntry } from '../src/index';
import { rules } from './agent-board-map.support';
import { seatBTurn } from './agent-context-v2.support';

const isStep = (m: Move): m is StepMove => m.kind === 'step';

/** A step row whose landed stack can step again, and one such second step. */
export const chainOf = (state: GameState): { readonly index: number; readonly first: StepMove; readonly second: StepMove } => {
  const offer = rules.legalMoves(state);
  for (const [index, first] of offer.entries()) {
    if (!isStep(first)) continue;
    const after = rules.apply(state, first);
    if (after.activePlayer !== state.activePlayer) continue;
    const second = rules.legalMoves(after).find((m): m is StepMove => isStep(m) && m.from === first.exit);
    if (second !== undefined) return { index, first, second };
  }
  throw new Error('setup: no stack can step twice');
};

describe('D8 — the reply parser takes rows and step objects', () => {
  it('a mix of integers and step objects is usable, in order', () => {
    const step = { from: 'a', exit: 'b', count: 2 };
    expect(asUsableBatch({ moves: [0, step, 3], endTurn: false })).toEqual({ entries: [0, step, 3], endTurn: false });
    expect(parseReply(JSON.stringify({ moves: [step], endTurn: true, why: 'w' }))).toMatchObject({ moves: [step], endTurn: true });
  });

  it.each([
    ['a missing exit', { from: 'a', count: 1 }],
    ['a numeric from', { from: 1, exit: 'b', count: 1 }],
    ['a numeric exit', { from: 'a', exit: 2, count: 1 }],
    ['a zero count', { from: 'a', exit: 'b', count: 0 }],
    ['a fractional count', { from: 'a', exit: 'b', count: 1.5 }],
    ['a string count', { from: 'a', exit: 'b', count: '1' }],
    ['null', null],
    ['an array', ['a', 'b', 1]],
    ['a fractional index', 1.5],
    // D8: a step is an object {from, exit, count}, not an array and not a non-object, even when those carry the three fields.
    ['an array carrying from, exit, and count', Object.assign([], { from: 'a', exit: 'b', count: 1 })],
    ['a function carrying from, exit, and count', Object.assign(() => undefined, { from: 'a', exit: 'b', count: 1 })],
  ])('alt %s makes the whole reply unusable', (_name, bad) => {
    expect(asUsableBatch({ moves: [0, bad], endTurn: false })).toBeUndefined();
  });

  it('extra keys on a step object are ignored, not carried', () => {
    expect(asUsableBatch({ moves: [{ from: 'a', exit: 'b', count: 1, note: 'x' }], endTurn: true })).toEqual({
      entries: [{ from: 'a', exit: 'b', count: 1 }],
      endTurn: true,
    });
  });
});

describe('E7 — resolveEntry', () => {
  const { state } = seatBTurn();
  const offer = rules.legalMoves(state);

  it('an integer is its offer row when that row is a step', () => {
    const index = offer.findIndex(isStep);
    expect(resolveEntry(offer, index)).toEqual(offer[index]);
  });

  it.each([-1, offer.length, 10_000])('alt row %i does not exist: nothing', (index) => {
    expect(resolveEntry(offer, index)).toBeUndefined();
  });

  it('alt a row that is not a step (endTurn) resolves to nothing', () => {
    expect(resolveEntry([endTurn()], 0)).toBeUndefined();
  });

  it('a step object is that step', () => {
    expect(resolveEntry(offer, { from: 'x', exit: 'y', count: 3 })).toEqual({ kind: 'step', from: 'x', exit: 'y', count: 3 });
  });

  it('chained: the second entry names the arrow the first one landed on, and is legal there', () => {
    const { index, first, second } = chainOf(state);
    const after = rules.apply(state, resolveEntry(offer, index) as Move);
    const next = resolveEntry(offer, { from: String(second.from), exit: String(second.exit), count: second.count });
    expect(next).toEqual(second);
    expect(rules.legalMoves(after).some((m) => JSON.stringify(m) === JSON.stringify(next))).toBe(true);
    expect(first.exit).toBe(second.from);
  });
});

describe('D8 — the batch rule says how', () => {
  it('names the step object and when entries are checked', () => {
    expect(BATCH_RULE).toBe(
      'Batch rule: an integer is a row of this offer; rows start where stacks stand now, and earlier steps in the reply do not update them. To walk a stack on from where it landed, give the step itself: {"from":"<arrow>","exit":"<arrow>","count":n}. Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.',
    );
  });
});
