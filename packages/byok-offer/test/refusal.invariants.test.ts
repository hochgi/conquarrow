/**
 * EARS invariants of mcp-batch-refusal that the explainer can answer.
 * Door and seat invariants are the scenario suites.
 *
 * @see docs/spec/mcp-batch-refusal/mcp-batch-refusal.md
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation } from '@conquarrow/contracts';
import type { GameState, StepMove } from '@conquarrow/contracts';
import {
  BATCH_RULE,
  REFUSAL_ID_CAP,
  REFUSAL_TEXT_CAP,
  explainRefusal,
  formatMatchEnded,
  formatRefusal,
} from '../src/index';
import type { RefusalCode, RefusalDetail, RefusalOutcome } from '../src/refusal';
import {
  NEW_BATCH_RULE,
  clipTo,
  echo,
  expectedNote,
  expectedSentence,
  foreignStep,
  hintText,
  lastStepRow,
  opening,
  rules,
  stepsOf,
} from './refusal.support';

const CODES: readonly RefusalCode[] = ['unknown_row', 'end_turn_row', 'rejected', 'not_offered'];
const mcp: RefusalOutcome = { kind: 'mcp' };

const refused = (state: GameState, entry: number | { from: string; exit: string; count: number }, k: number, of: number): RefusalDetail =>
  explainRefusal(rules, rules.legalMoves(state), state, entry, k, of);

describe('invariants of a refusal', () => {
  it('1–3, 12: the first entry is named, the echo is clipped, the code is closed, the hint rule holds', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const last = lastStepRow(offer);
    const cases: readonly { readonly entry: number; readonly k: number; readonly of: number }[] = [
      { entry: 99, k: 0, of: 1 },
      { entry: -1, k: 0, of: 3 },
      { entry: 99, k: 2, of: 4 },
      { entry: offer.length - 1, k: 1, of: 2 },
    ];
    for (const sample of cases) {
      const detail = refused(state, sample.entry, sample.k, sample.of);
      expect(detail.entry).toBe(sample.k);
      expect(detail.of).toBe(sample.of);
      expect(detail.entry).toBeLessThan(detail.of);
      expect(CODES).toContain(detail.code);
      expect(detail.reason).not.toMatch(/[\r\n]/);
      expect(detail.reason.length).toBeLessThanOrEqual(REFUSAL_TEXT_CAP);
      const integer = typeof detail.submitted === 'number';
      const hintWanted = integer && detail.entry >= 1 && detail.code !== 'end_turn_row';
      expect(detail.hint !== undefined).toBe(hintWanted);
      if (hintWanted) expect(detail.hint).toBe(hintText(detail.entry));
      if (detail.code === 'unknown_row') {
        expect(detail.reason).toBe(`row ${String(sample.entry)} is not in the offer (rows 0-${String(last)})`);
        expect(detail).not.toHaveProperty('step');
      }
    }
  });

  it('2: a hostile id is echoed clipped, and the reason is the clipped engine line', () => {
    const state = opening();
    const raw = `id\r${'n'.repeat(REFUSAL_ID_CAP)}\n"`;
    const move = foreignStep(raw, 'exit\r\n');
    const detail = refused(state, { from: raw, exit: 'exit\r\n', count: 1 }, 0, 1);
    expect(detail.code).toBe('rejected');
    if (typeof detail.submitted === 'number') throw new Error('a step object was echoed as an integer');
    expect(detail.submitted.from).toBe(clipTo(raw, REFUSAL_ID_CAP));
    expect(detail.submitted.exit).toBe(clipTo('exit\r\n', REFUSAL_ID_CAP));
    let message = '';
    try {
      rules.apply(state, move);
    } catch (error) {
      if (!(error instanceof ContractViolation)) throw error;
      message = error.message;
    }
    expect(detail.reason).toBe(clipTo(message, REFUSAL_TEXT_CAP));
    expect(detail.step?.from).toBe(clipTo(raw, REFUSAL_ID_CAP));
  });

  it('4–5: one detail and one outcome are one sentence, and the sentence says what was applied', () => {
    const state = opening();
    const detail = refused(state, 99, 1, 3);
    const outcomes: readonly RefusalOutcome[] = [
      mcp,
      { kind: 'byok', endTurnIgnored: false },
      { kind: 'byok', endTurnIgnored: true },
    ];
    for (const outcome of outcomes) {
      expect(formatRefusal(detail, outcome)).toBe(formatRefusal(detail, outcome));
      expect(formatRefusal(detail, outcome)).toBe(expectedSentence(detail, outcome));
    }
    expect(formatRefusal(detail, mcp)).toContain('Nothing was applied; state and version are unchanged.');
    expect(formatRefusal(detail, { kind: 'byok', endTurnIgnored: true })).toContain('endTurn was not honoured.');
  });

  it('11: apply throws iff the step is not offered', () => {
    const state = opening();
    const offered = stepsOf(state);
    const extra: StepMove[] = offered.map((move) => ({ ...move, count: move.count + 8 }));
    for (const move of [...offered, ...extra]) {
      const listed = rules.legalMoves(state).some(
        (row) => row.kind === move.kind && row.from === move.from && row.exit === move.exit && row.count === move.count,
      );
      let threw = false;
      try {
        rules.apply(state, move);
      } catch (error) {
        if (!(error instanceof ContractViolation)) throw error;
        threw = true;
      }
      expect(threw).toBe(!listed);
      if (!listed) {
        const detail = explainRefusal(rules, rules.legalMoves(state), state, echo(move), 0, 1);
        expect(detail.code === 'rejected' || detail.code === 'not_offered').toBe(true);
      }
    }
  });

  it('13: BATCH_RULE is the one shared sentence and no longer says the reply is spoiled', () => {
    expect(BATCH_RULE).toBe(NEW_BATCH_RULE);
    expect(BATCH_RULE).not.toContain('spoils the reply');
    expect(BATCH_RULE).toContain('the answer names it, says why, and says what was applied');
  });

  it('16: the match-ended note names the entry, the winner, and the ignored entries, and an empty range is silent', () => {
    const winner = opening().players[1];
    if (winner === undefined) throw new Error('setup: no second seat');
    expect(formatMatchEnded(1, winner, [2, 3])).toBe(expectedNote(1, winner, [2, 3]));
    expect(formatMatchEnded(0, winner, [1, 1])).toBe(expectedNote(0, winner, [1, 1]));
    expect(formatMatchEnded(2, winner, [3, 2])).toBe('');
  });
});
