/**
 * Edge cases of the explainer: caps, codes, the hint rule, E16 and E17.
 *
 * @see docs/spec/mcp-batch-refusal/mcp-batch-refusal.edge-cases.feature
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ContractViolation, endTurn, movesEqual, step } from '@conquarrow/contracts';
import type { GameState, StepMove } from '@conquarrow/contracts';
import {
  REFUSAL_ID_CAP,
  REFUSAL_TEXT_CAP,
  aboutHeadLines,
  explainRefusal,
  formatMatchEnded,
  formatRefusal,
} from '../src/index';
import type { RefusalOutcome } from '../src/refusal';
import {
  acceptingRules,
  clipTo,
  echo,
  endTurnRow,
  engineMessage,
  expectedNote,
  expectedSentence,
  foreignStep,
  geometry,
  hintText,
  lastStepRow,
  loneAttack,
  opening,
  rules,
  stalePair,
  stepsOf,
} from './refusal.support';

const here = dirname(fileURLToPath(import.meta.url));
const mcp: RefusalOutcome = { kind: 'mcp' };
const byok = (endTurnIgnored: boolean): RefusalOutcome => ({ kind: 'byok', endTurnIgnored });

const snapshot = (state: GameState): string =>
  JSON.stringify({
    active: String(state.activePlayer),
    winner: state.winner === undefined ? null : String(state.winner),
    groups: [...state.groups.keys()].map(String).toSorted(),
    territory: [...state.territory.keys()].map(String).toSorted(),
  });

describe('naming is exact at the edges', () => {
  it('E1 the last entry is the refused one, and the outcome sentence is the seat\'s', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const detail = explainRefusal(rules, offer, state, 99, 3, 4);

    expect(detail).toMatchObject({ entry: 3, of: 4, submitted: 99, code: 'unknown_row' });
    expect(formatRefusal(detail, mcp)).toContain('entry 3 of 4');
    expect(formatRefusal(detail, mcp)).toContain('Nothing was applied; state and version are unchanged.');
    expect(formatRefusal(detail, byok(false))).toContain('Entries 0-2 were applied; entry 3 and any after it were not.');
    expect(formatRefusal(detail, byok(false))).not.toContain('version');
  });

  it('E2 hostile or very long ids are clipped and stay on one line', () => {
    const raw = `${'z'.repeat(REFUSAL_ID_CAP)}x\r\n"`;
    const attack = foreignStep(raw, `e\n${'q'.repeat(REFUSAL_ID_CAP)}`);
    const state = opening();
    const offer = rules.legalMoves(state);

    const detail = explainRefusal(rules, offer, state, { from: attack.from, exit: attack.exit, count: 1 }, 0, 1);
    const encoded = JSON.stringify(detail);

    expect(JSON.parse(encoded)).toEqual(detail);
    expect(typeof detail.submitted).toBe('object');
    if (typeof detail.submitted === 'number') throw new Error('unreachable');
    expect(detail.submitted.from).toBe(clipTo(raw, REFUSAL_ID_CAP));
    expect(detail.submitted.from.endsWith('…')).toBe(true);
    expect(detail.submitted.from.length).toBeLessThanOrEqual(REFUSAL_ID_CAP);
    expect(detail.submitted.exit.endsWith('…')).toBe(true);
    expect(detail.reason.length).toBeLessThanOrEqual(REFUSAL_TEXT_CAP);
    expect(detail.reason).not.toMatch(/[\r\n]/);
    expect(detail.code).toBe('rejected');
    expect(detail.reason).toBe(clipTo(engineMessage(state, attack), REFUSAL_TEXT_CAP));
  });

  it('E3 a negative row is unknown and the reason names it', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const last = lastStepRow(offer);

    const detail = explainRefusal(rules, offer, state, -1, 0, 1);

    expect(detail.code).toBe('unknown_row');
    expect(detail.reason).toBe(`row -1 is not in the offer (rows 0-${String(last)})`);
    expect(detail.submitted).toBe(-1);
  });

  it('E4 a foreign arrow id is rejected with the engine text, clipped', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const id = 'not-a-tile';
    const move = foreignStep(id, 'also-not');

    const detail = explainRefusal(rules, offer, state, { from: id, exit: 'also-not', count: 1 }, 0, 1);

    expect(detail.code).toBe('rejected');
    expect(detail.reason).toBe(clipTo(engineMessage(state, move), REFUSAL_TEXT_CAP));
    expect(detail.reason).toContain(`not an arrow of this tiling: ${id}`);
  });

  it('E5 only the first refusal is what the explainer is asked; a later entry is not in the sentence', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const detail = explainRefusal(rules, offer, state, 99, 2, 5);

    expect(detail.entry).toBe(2);
    expect(formatRefusal(detail, mcp)).not.toContain('entry 4');
  });

  it('E6 a step object never gets the row hint', () => {
    const attack = loneAttack();
    const submitted = { from: String(attack.move.from), exit: String(attack.move.exit), count: 1 };
    const detail = explainRefusal(rules, rules.legalMoves(opening()), attack.state, submitted, 1, 2);

    expect(detail).not.toHaveProperty('hint');
    expect(formatRefusal(detail, mcp)).not.toContain('did not renumber');
  });
});

describe('the match-ended note', () => {
  it('E7b exactly one trailing entry uses the singular', () => {
    const winner = opening().activePlayer;
    expect(formatMatchEnded(0, winner, [1, 1])).toBe(expectedNote(0, winner, [1, 1]));
    expect(formatMatchEnded(0, winner, [1, 1]).endsWith('Entry 1 was ignored.')).toBe(true);
  });
});

describe('the explainer is a pure read', () => {
  it('E16 a step is reported refused iff it is not offered, and apply throws iff it is not offered', () => {
    const ask = (at: GameState, move: StepMove): void => {
      const offered = rules.legalMoves(at).some((row) => movesEqual(row, move));
      let threw = false;
      try {
        rules.apply(at, move);
      } catch (error) {
        if (!(error instanceof ContractViolation)) throw error;
        threw = true;
      }
      expect(threw).toBe(!offered);
      if (!offered) {
        const detail = explainRefusal(rules, rules.legalMoves(at), at, echo(move), 0, 1);
        expect(detail.code === 'rejected' || detail.code === 'not_offered').toBe(!offered);
      }
    };

    const state = opening();
    const offered = stepsOf(state);
    expect(offered.length).toBeGreaterThan(0);
    for (const move of offered) ask(state, move);
    for (const move of offered) ask(state, { ...move, count: move.count + 1 });
    for (const move of offered) {
      for (const count of [1, 2, 3, 4]) ask(state, step(move.from, move.exit, count));
    }
    const spent = stalePair();
    const afterSpent = rules.apply(spent.state, spent.offer[spent.first] as StepMove);
    ask(afterSpent, spent.step);
    const attack = loneAttack();
    ask(attack.state, attack.move);
    expect(endTurn().kind).toBe('endTurn');
  });

  it('E16 a self-converting step onto enemy territory is rejected with the engine self-convert message', () => {
    const base = opening();
    const me = base.activePlayer;
    const home = [...base.groups.entries()].find(([, group]) => group.owner === me);
    if (home === undefined) throw new Error('setup: no home');
    const [from] = home;
    const exit = geometry.outArrows(geometry.target(from)).find((arrow) => arrow !== from);
    const other = base.players.find((player) => player !== me);
    if (exit === undefined || other === undefined) throw new Error('setup: no exit or other seat');
    const groups = new Map(base.groups);
    groups.delete(exit);
    const territory = new Map(base.territory);
    territory.delete(from);
    territory.set(exit, other);
    const trails = new Map(base.trails);
    trails.set(me, new Set());
    const state = { ...base, groups, territory, trails };
    const move: StepMove = { kind: 'step', from, exit, count: 1 };
    const offered = rules.legalMoves(state);

    expect(offered.some((row) => movesEqual(row, move))).toBe(false);
    expect(() => rules.apply(state, move)).toThrow(ContractViolation);
    expect(() => rules.apply(state, move)).toThrow(/would convert/);

    const detail = explainRefusal(
      rules,
      offered,
      state,
      { from: String(move.from), exit: String(move.exit), count: move.count },
      0,
      1,
    );
    expect(detail.code).toBe('rejected');
    expect(detail.reason).toContain('would convert');
    expect(detail.reason).toContain('territory-grade trail');
  });

  it('E17 building a refusal writes nothing and leaves the input state unchanged', () => {
    const state = opening();
    const before = snapshot(state);
    const source = readFileSync(join(here, '../src/refusal.ts'), 'utf8');

    const detail = explainRefusal(rules, rules.legalMoves(state), state, 99, 0, 1);

    expect(detail.code).toBe('unknown_row');
    expect(snapshot(state)).toBe(before);
    expect(source).not.toMatch(/fetch|ObjectStore|CloudWatch|game-log|putObject/);
    expect(formatRefusal(detail, mcp)).toBe(expectedSentence(detail, mcp));
  });
});

describe('the hint rule and the defensive code', () => {
  it('an endTurn row at entry 1 has no hint, and a fake accept is not_offered', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const row = endTurnRow(offer);
    const hinted = explainRefusal(rules, offer, state, row, 1, 2);
    expect(hinted.code).toBe('end_turn_row');
    expect(hinted).not.toHaveProperty('hint');

    const stepRow = stepsOf(state)[0];
    if (stepRow === undefined) throw new Error('setup: no step');
    const stub = acceptingRules(state);
    const accepted = explainRefusal(stub, [stepRow, endTurn()], state, 0, 1, 2);
    expect(accepted.code).toBe('not_offered');
    expect(accepted.reason).toBe('not one of the legal steps at this point');
    expect(accepted.hint).toBe(hintText(1));
    expect(accepted.step).toEqual(echo(stepRow));
  });

  it('Your last reply is the first about line, and only when a refusal was passed', () => {
    const state = opening();
    const sentence = 'entry 1 of 2 (row 7) is refused: row 7 is not in the offer (rows 0-6). Nothing was applied.';
    const withIt = aboutHeadLines(state, {
      seats: [{ player: 'B', kind: 'agent', name: 'Agent', relation: 'you' }],
      refusal: sentence,
    });
    expect(withIt[0]).toBe(`Your last reply: ${sentence}`);
    expect(withIt[1]).toBe('Seats in turn order:');
    expect(aboutHeadLines(state, { seats: [{ player: 'B', kind: 'agent', name: 'Agent' }] }).join('\n')).not.toContain(
      'Your last reply:',
    );
  });
});

describe('mutation-pinned boundaries (P118)', () => {
  it('a string exactly at the cap is not clipped; a too-long one ends with … inside the cap', () => {
    const state = opening();
    const offer = rules.legalMoves(state);
    const atCap = 'x'.repeat(REFUSAL_ID_CAP);

    const kept = explainRefusal(rules, offer, state, { from: atCap, exit: 'nope', count: 1 }, 0, 1);
    if (typeof kept.submitted === 'number') throw new Error('unreachable');
    expect(kept.submitted.from).toBe(atCap);
    expect(kept.submitted.from.endsWith('…')).toBe(false);

    const over = explainRefusal(rules, offer, state, { from: `${atCap}x`, exit: 'nope', count: 1 }, 0, 1);
    if (typeof over.submitted === 'number') throw new Error('unreachable');
    expect(over.submitted.from.length).toBe(REFUSAL_ID_CAP);
    expect(over.submitted.from.endsWith('…')).toBe(true);
  });

  it('an offer with no step row names an empty valid range', () => {
    const state = opening();
    const detail = explainRefusal(rules, [endTurn()], state, 1, 0, 1);

    expect(detail.code).toBe('unknown_row');
    expect(detail.reason).toBe('row 1 is not in the offer (rows 0--1)');
  });

  it('a non-ContractViolation from apply is not swallowed as a refusal', () => {
    const state = opening();
    const stepRow = stepsOf(state)[0];
    if (stepRow === undefined) throw new Error('setup: no step');
    const broken = { ...rules, apply: (): GameState => { throw new Error('boom'); } };

    expect(() => explainRefusal(broken, [stepRow, endTurn()], state, 0, 0, 1)).toThrow('boom');
  });
});
