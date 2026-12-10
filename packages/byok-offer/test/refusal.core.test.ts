/**
 * One component test per core scenario of mcp-batch-refusal, against the
 * explainer. The door and the BYOK seat are probed in their own suites.
 *
 * @see docs/spec/mcp-batch-refusal/mcp-batch-refusal.core.feature
 */

import { describe, expect, it } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import type { Move, StepMove } from '@conquarrow/contracts';
import { aboutHeadLines, explainRefusal, formatMatchEnded, formatRefusal } from '../src/index';
import type { RefusalDetail, RefusalOutcome } from '../src/refusal';
import {
  BYOK_EMPTY,
  MCP_OUTCOME,
  echo,
  endTurnRow,
  expectedNote,
  expectedSentence,
  geometry,
  hintText,
  lastStepRow,
  loneAttack,
  opening,
  rules,
  spentLanding,
  stalePair,
  stepsOf,
} from './refusal.support';

const mcp: RefusalOutcome = { kind: 'mcp' };

const detailOf = (
  offer: readonly Move[],
  position: ReturnType<typeof opening>,
  entry: number | { from: string; exit: string; count: number },
  k: number,
  of: number,
): RefusalDetail => explainRefusal(rules, offer, position, entry, k, of);

describe('the first entry that does not apply is named', () => {
  it('C1 an integer that is not a row of the offer is unknown_row', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const last = lastStepRow(offer);
    expect(last).toBeGreaterThanOrEqual(0);
    expect(endTurnRow(offer)).toBe(offer.length - 1);

    const detail = detailOf(offer, state, 99, 0, 1);

    expect(detail).toEqual({
      entry: 0,
      of: 1,
      submitted: 99,
      code: 'unknown_row',
      reason: `row 99 is not in the offer (rows 0-${String(last)})`,
    });
    expect(detail).not.toHaveProperty('step');
    expect(detail).not.toHaveProperty('hint');
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
    expect(formatRefusal(detail, mcp)).toContain(MCP_OUTCOME);
  });

  it('C2 a stale row after an earlier step is rejected with the engine reason and a hint', () => {
    const spent = spentLanding();
    expect(spent.reason).toContain('has spent 1 of its 1');
    const pair = stalePair();
    const at = rules.apply(pair.state, pair.offer[pair.first] as StepMove);

    const detail = detailOf(pair.offer, at, pair.second, 1, 2);

    expect(detail.entry).toBe(1);
    expect(detail.of).toBe(2);
    expect(detail.code).toBe('rejected');
    expect(detail.reason).toBe(pair.reason);
    expect(detail.step).toEqual(echo(pair.step));
    expect(detail.submitted).toBe(pair.second);
    expect(detail.hint).toBe(hintText(1));
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
    expect(formatRefusal(detail, mcp)).toContain('entries 0-0 did not renumber them.');
    const echoed = explainRefusal(
      rules,
      pair.offer,
      spent.state,
      { from: String(spent.move.from), exit: String(spent.move.exit), count: spent.move.count },
      1,
      2,
    );
    expect(echoed.code).toBe('rejected');
    expect(echoed.reason).toBe(spent.reason);
    expect(echoed.reason).toContain('has spent 1 of its 1');
  });

  it('C3 a step object over the landed stack allowance is rejected and has no hint', () => {
    const pair = stalePair();
    const first = pair.offer[pair.first] as StepMove;
    const at = rules.apply(pair.state, first);
    const exit = geometry.outArrows(geometry.target(first.exit))[0];
    if (exit === undefined) throw new Error('setup: the landing has no exit');
    const over = { from: String(first.exit), exit: String(exit), count: 1 };

    const detail = detailOf(pair.offer, at, over, 1, 2);

    expect(detail).toMatchObject({ entry: 1, of: 2, code: 'rejected', submitted: over });
    expect(detail).not.toHaveProperty('hint');
    expect(detail.step).toEqual({ from: over.from, exit: over.exit, count: over.count });
    expect(formatRefusal(detail, mcp)).toContain(`step from=${over.from} exit=${over.exit} count=${String(over.count)}`);
  });

  it('C4 the endTurn row is not a step', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const row = endTurnRow(offer);

    const detail = detailOf(offer, state, row, 0, 1);

    expect(detail).toEqual({
      entry: 0,
      of: 1,
      submitted: row,
      code: 'end_turn_row',
      reason: `row ${String(row)} is endTurn; send endTurn:true instead of a row`,
    });
    expect(detail).not.toHaveProperty('hint');
    expect(detail).not.toHaveProperty('step');
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
  });

  it('C5 the first entry itself is refused, and the later entry is not part of the detail', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const row = endTurnRow(offer);

    const detail = detailOf(offer, state, row, 0, 2);

    expect(detail.entry).toBe(0);
    expect(detail.of).toBe(2);
    expect(detail).not.toHaveProperty('hint');
    expect(JSON.stringify(detail)).not.toContain('"entry":1');
    expect(formatRefusal(detail, mcp)).not.toContain('entry 1 of');
  });

  it('C6 a lone head that attacks gets the engine stay-behind reason', () => {
    const attack = loneAttack();
    const offer = rules.legalMoves(opening());
    const submitted = { from: String(attack.move.from), exit: String(attack.move.exit), count: 1 };

    const detail = explainRefusal(rules, offer, attack.state, submitted, 0, 1);

    expect(detail.code).toBe('rejected');
    expect(detail.reason).toBe(attack.reason);
    expect(detail.reason).toContain('must leave at least one head behind (heads=1, count=1)');
    expect(detail).not.toHaveProperty('hint');
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
  });
});

describe('one builder, one sentence', () => {
  it('C7 the same detail and the same outcome are one sentence; the seats differ only in the outcome clause', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const detail = detailOf(offer, state, 99, 0, 1);
    const byok: RefusalOutcome = { kind: 'byok', endTurnIgnored: false };

    expect(formatRefusal(detail, mcp)).toBe(formatRefusal(detail, mcp));
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
    expect(formatRefusal(detail, byok)).toBe(expectedSentence(detail, byok));
    expect(formatRefusal(detail, mcp).endsWith(MCP_OUTCOME)).toBe(true);
    expect(formatRefusal(detail, byok).endsWith(BYOK_EMPTY)).toBe(true);
    expect(formatRefusal(detail, byok)).not.toContain('version');
    const head = aboutHeadLines(state, { refusal: formatRefusal(detail, byok) });
    expect(head[0]).toBe(`Your last reply: ${formatRefusal(detail, byok)}`);
  });
});

describe('entries after an entry that ends the match', () => {
  it('C14 the note names the ending entry, the winner, and the ignored range', () => {
    const winner = opening().players[1];
    if (winner === undefined) throw new Error('setup: no seat B');
    expect(formatMatchEnded(1, winner, [2, 3])).toBe(expectedNote(1, winner, [2, 3]));
    expect(formatMatchEnded(1, winner, [2, 3])).toBe(
      `The match ended at entry 1 (${String(winner)} won). Entries 2-3 were ignored.`,
    );
  });

  it('C15 the note names the other seat that won', () => {
    const other = opening().players[0];
    if (other === undefined) throw new Error('setup: no other seat');
    expect(formatMatchEnded(0, other, [1, 2])).toBe(
      `The match ended at entry 0 (${String(other)} won). Entries 1-2 were ignored.`,
    );
  });

  it('C16 the match ends at the first entry', () => {
    const winner = opening().activePlayer;
    expect(formatMatchEnded(0, winner, [1, 2])).toBe(expectedNote(0, winner, [1, 2]));
  });

  it('C17 the ending entry is the last entry: no note', () => {
    expect(formatMatchEnded(2, opening().activePlayer, [3, 2])).toBe('');
  });
});

describe('success does not invent a refusal', () => {
  it('C12 a legal step is not a refusal the formatter is asked to name', () => {
    const state = opening();
    const step = stepsOf(state)[0];
    if (step === undefined) throw new Error('setup: no step');
    expect(() => rules.apply(state, step)).not.toThrow();
    expect(endTurn().kind).toBe('endTurn');
    expect(aboutHeadLines(state, { seats: [] })).not.toContain('Your last reply:');
  });
});
