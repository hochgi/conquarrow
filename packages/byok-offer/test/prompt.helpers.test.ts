/**
 * Pure helpers behind the BYOK offer text: the tag-row predicates, the one-line threat
 * header, the plan echo budget, and the structure of the prompt itself. Assertions are on
 * meaning (which row, which clause, which line) — not on whole prompt strings.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { endTurn, mintArrowId, step } from '@conquarrow/contracts';
import type { PlayerId } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import {
  BATCH_RULE,
  PLAN_CAP,
  baselineIndexFromTags,
  buildUserPrompt,
  clearByokPlans,
  dirtClosesFromRows,
  isDirtClose,
  isFullStackClose,
  isTagChasePlan,
  millOmit,
  movesForLlm,
  offerText,
  rememberByokPlan,
  snapshotForPrompt,
  threatLineFromCounts,
} from '../src/index';
import type { OfferTagRow, ThreatLineInput } from '../src/index';

const row = (index: number, count: number, ...tags: string[]): OfferTagRow => ({ index, count, tags });

describe('movesForLlm', () => {
  it('keeps the steps in order and drops end-turn', () => {
    const a = step(mintArrowId('a'), mintArrowId('b'), 1);
    const b = step(mintArrowId('c'), mintArrowId('d'), 2);
    expect(movesForLlm([endTurn(), a, endTurn(), b])).toEqual([a, b]);
    expect(movesForLlm([endTurn()])).toEqual([]);
    expect(movesForLlm([])).toEqual([]);
  });
});

describe('millOmit', () => {
  it('is false with no rows', () => {
    expect(millOmit([])).toBe(false);
  });

  it('is true when every row is a home mill or onto-home step that does not expand', () => {
    expect(millOmit([row(0, 1, 'home_mill')])).toBe(true);
    expect(millOmit([row(0, 1, 'onto_home')])).toBe(true);
    expect(millOmit([row(0, 1, 'home_mill'), row(1, 2, 'onto_home', 'other')])).toBe(true);
  });

  it('is false as soon as one row is not a mill', () => {
    expect(millOmit([row(0, 1, 'home_mill'), row(1, 1)])).toBe(false);
    expect(millOmit([row(0, 1), row(1, 1, 'home_mill')])).toBe(false);
    expect(millOmit([row(0, 1, 'to_edge')])).toBe(false);
  });

  it('is false for a mill that reaches the edge', () => {
    expect(millOmit([row(0, 1, 'home_mill', 'to_edge')])).toBe(false);
    expect(millOmit([row(0, 1, 'onto_home', 'to_edge')])).toBe(false);
  });

  it('is false for a mill that also closes, cuts or leaves home', () => {
    for (const tag of ['closes', 'cut', 'leave_home']) {
      expect(millOmit([row(0, 1, 'home_mill', tag)])).toBe(false);
      expect(millOmit([row(0, 1, 'home_mill'), row(1, 1, 'onto_home', tag)])).toBe(false);
    }
  });
});

describe('baselineIndexFromTags', () => {
  it('is undefined when no row cuts or closes', () => {
    expect(baselineIndexFromTags([])).toBeUndefined();
    expect(baselineIndexFromTags([row(0, 5, 'home_mill'), row(1, 3)])).toBeUndefined();
  });

  it('prefers the largest portion among cutting and closing rows', () => {
    expect(baselineIndexFromTags([row(0, 1, 'cut'), row(1, 3, 'closes'), row(2, 2, 'cut')])).toBe(1);
    expect(baselineIndexFromTags([row(0, 9), row(1, 2, 'closes')])).toBe(1);
    expect(baselineIndexFromTags([row(0, 2, 'cut'), row(1, 1, 'closes')])).toBe(0);
    expect(baselineIndexFromTags([row(5, 9, 'cut'), row(1, 2, 'closes')])).toBe(5);
  });

  it('breaks a tie on the lowest index, whatever order the rows come in', () => {
    expect(baselineIndexFromTags([row(4, 2, 'cut'), row(1, 2, 'closes'), row(7, 2, 'cut')])).toBe(1);
    expect(baselineIndexFromTags([row(1, 2, 'cut'), row(4, 2, 'cut')])).toBe(1);
  });
});

describe('threatLineFromCounts', () => {
  const base: ThreatLineInput = {
    me: 'A',
    players: ['A', 'B', 'C'],
    shares: { A: 2, B: 5, C: 5 },
    territory: { A: 9, B: 4, C: 7 },
    trailLen: { A: 8, B: 3, C: 3 },
    offerTags: [],
    nearTrail: true,
  };

  it('writes the whole header for a plain position', () => {
    expect(threatLineFromCounts(base)).toBe(
      'Lead: C 5 shares / 7 terr; B 5 / 4; A 2 / 9. Longest enemy trail: B 3. No cut/contest/deny row',
    );
  });

  it('orders the lead by shares, then territory, then seat order', () => {
    const line = (input: Partial<ThreatLineInput>): string =>
      threatLineFromCounts({ ...base, ...input }).split('. ')[0] ?? '';
    expect(line({ shares: { A: 1, B: 3, C: 2 } })).toBe('Lead: B 3 shares / 4 terr; C 2 / 7; A 1 / 9');
    expect(line({ shares: { A: 4, B: 4, C: 4 }, territory: { A: 1, B: 2, C: 3 } })).toBe(
      'Lead: C 4 shares / 3 terr; B 4 / 2; A 4 / 1',
    );
    expect(line({ shares: { A: 1, B: 1, C: 1 }, territory: { A: 1, B: 1, C: 1 } })).toBe(
      'Lead: A 1 shares / 1 terr; B 1 / 1; C 1 / 1',
    );
    expect(line({ players: ['C', 'B', 'A'], shares: { A: 1, B: 1, C: 1 }, territory: { A: 1, B: 1, C: 1 } })).toBe(
      'Lead: C 1 shares / 1 terr; B 1 / 1; A 1 / 1',
    );
  });

  it('counts a seat missing from the tables as zero', () => {
    expect(
      threatLineFromCounts({ ...base, shares: {}, territory: {}, trailLen: {}, nearTrail: true }),
    ).toContain('Lead: A 0 shares / 0 terr; B 0 / 0; C 0 / 0. Longest enemy trail: none');
  });

  it('names the longest enemy trail, never your own, first seat on a tie', () => {
    expect(threatLineFromCounts({ ...base, trailLen: { A: 20, B: 3, C: 4 } })).toContain(
      'Longest enemy trail: C 4',
    );
    expect(threatLineFromCounts({ ...base, trailLen: { A: 20, B: 4, C: 4 } })).toContain(
      'Longest enemy trail: B 4',
    );
    expect(threatLineFromCounts({ ...base, trailLen: { A: 20, B: 0, C: 0 } })).toContain(
      'Longest enemy trail: none',
    );
    expect(threatLineFromCounts({ ...base, players: ['A'], trailLen: { A: 9 } })).toContain(
      'Longest enemy trail: none',
    );
  });

  it('lists the named offer tags in a fixed order, and only those present', () => {
    const tags = ['completes_spawner', 'other', 'closes', 'cut'];
    expect(threatLineFromCounts({ ...base, offerTags: tags })).toContain(
      'Offer tags: cut, closes, completes_spawner',
    );
    expect(threatLineFromCounts({ ...base, offerTags: ['closes'] })).toContain('Offer tags: closes');
    expect(threatLineFromCounts({ ...base, offerTags: ['other'] })).not.toContain('Offer tags');
  });

  it('says there is no cut/contest/deny row unless some row cuts or closes', () => {
    const none = 'No cut/contest/deny row';
    expect(threatLineFromCounts({ ...base, offerTags: [] })).toContain(none);
    expect(threatLineFromCounts({ ...base, offerTags: ['completes_spawner'] })).toContain(none);
    expect(threatLineFromCounts({ ...base, offerTags: ['cut'] })).not.toContain(none);
    expect(threatLineFromCounts({ ...base, offerTags: ['closes'] })).not.toContain(none);
  });

  it('adds the dirt clause only when dirtCloses is true', () => {
    const dirt = 'closes without share+N (dirt)';
    expect(threatLineFromCounts({ ...base, dirtCloses: true })).toContain(dirt);
    expect(threatLineFromCounts({ ...base, dirtCloses: false })).not.toContain(dirt);
    expect(threatLineFromCounts(base)).not.toContain(dirt);
  });

  it('adds the no-trail clause only when no enemy trail is near a legal vertex', () => {
    const clause = 'no enemy trail on a legal vertex';
    expect(threatLineFromCounts({ ...base, nearTrail: false })).toContain(clause);
    expect(threatLineFromCounts({ ...base, nearTrail: true })).not.toContain(clause);
  });

  it('keeps the clauses in a fixed order, joined by a full stop', () => {
    expect(
      threatLineFromCounts({ ...base, offerTags: ['closes'], dirtCloses: true, nearTrail: false }),
    ).toBe(
      'Lead: C 5 shares / 7 terr; B 5 / 4; A 2 / 9. Longest enemy trail: B 3. Offer tags: closes. closes without share+N (dirt). no enemy trail on a legal vertex',
    );
  });
});

describe('isFullStackClose', () => {
  const rows = [row(0, 2, 'closes'), row(1, 3, 'closes'), row(2, 5, 'cut'), row(3, 3, 'closes', 'share+1')];

  it('is true when the first index is a closing row of the largest closing portion', () => {
    expect(isFullStackClose({ moves: [1] }, rows)).toBe(true);
    expect(isFullStackClose({ moves: [0] }, [row(0, 5, 'closes'), row(1, 2, 'closes')])).toBe(true);
    expect(isFullStackClose({ moves: [3, 0] }, rows)).toBe(true);
  });

  it('is false for a smaller closing portion, a non-closing row, or an unknown row', () => {
    expect(isFullStackClose({ moves: [0] }, rows)).toBe(false);
    expect(isFullStackClose({ moves: [2] }, rows)).toBe(false);
    expect(isFullStackClose({ moves: [9] }, rows)).toBe(false);
  });

  it('is false for an empty reply, or when no row closes', () => {
    expect(isFullStackClose({ moves: [] }, rows)).toBe(false);
    expect(isFullStackClose({ moves: [0] }, [row(0, 4, 'cut')])).toBe(false);
    expect(isFullStackClose({ moves: [0] })).toBe(false);
  });

  it('looks only at the first entry, and ignores endTurn', () => {
    expect(isFullStackClose({ moves: [0, 1], endTurn: true }, rows)).toBe(false);
    expect(isFullStackClose({ moves: [1, 0], endTurn: false }, rows)).toBe(true);
  });

  it('ignores a step object as the first entry (it names no row)', () => {
    expect(isFullStackClose({ moves: [{ from: 'a', exit: 'b', count: 3 }] }, rows)).toBe(false);
  });
});

describe('isDirtClose and dirtClosesFromRows', () => {
  const rows = [row(0, 2, 'closes'), row(1, 2, 'closes', 'share+2'), row(2, 1, 'cut'), row(3, 1, 'closes', 'share+')];

  it('calls a reply dirt when its first row closes with no share+N', () => {
    expect(isDirtClose({ moves: [0] }, rows)).toBe(true);
    expect(isDirtClose({ moves: [3] }, rows)).toBe(true);
  });

  it('is not dirt when the closing row carries share+N, or the row does not close', () => {
    expect(isDirtClose({ moves: [1] }, rows)).toBe(false);
    expect(isDirtClose({ moves: [2] }, rows)).toBe(false);
  });

  it('is false for an empty reply or an unknown row', () => {
    expect(isDirtClose({ moves: [] }, rows)).toBe(false);
    expect(isDirtClose({ moves: [7] }, rows)).toBe(false);
    expect(isDirtClose({ moves: [0] })).toBe(false);
  });

  it('flags an offer as dirt-closing only when it closes and no closing row carries share+N', () => {
    expect(dirtClosesFromRows([])).toBe(false);
    expect(dirtClosesFromRows([row(0, 1, 'cut')])).toBe(false);
    expect(dirtClosesFromRows([row(0, 1, 'closes')])).toBe(true);
    expect(dirtClosesFromRows([row(0, 1, 'closes'), row(1, 1, 'closes', 'share+3')])).toBe(false);
    expect(dirtClosesFromRows([row(0, 1, 'closes'), row(1, 1, 'cut', 'share+3')])).toBe(true);
    expect(dirtClosesFromRows([row(0, 1, 'closes', 'share+10')])).toBe(false);
    expect(dirtClosesFromRows([row(0, 1, 'closes', 'share+x')])).toBe(true);
    expect(dirtClosesFromRows([row(0, 1, 'closes', 'xshare+1')])).toBe(true);
    expect(dirtClosesFromRows([row(0, 1, 'closes', 'share+1x')])).toBe(true);
  });
});

describe('isTagChasePlan', () => {
  it('is true when the plan names on_target, closes or cut as whole words, any case', () => {
    for (const plan of ['cut the trail', 'go for CLOSES now', 'stay on_target', 'a cut.', '(closes)', 'Cut']) {
      expect(isTagChasePlan(plan)).toBe(true);
    }
  });

  it('is false for look-alike words and for anything that is not a string', () => {
    for (const plan of ['cutoff', 'recut', 'closed', 'close', 'on target', 'ontarget', 'holdings', '']) {
      expect(isTagChasePlan(plan)).toBe(false);
    }
    for (const plan of [undefined, null, 5, ['cut'], { plan: 'cut' }]) {
      expect(isTagChasePlan(plan)).toBe(false);
    }
  });
});

describe('the prompt', () => {
  const geometry = makeTiling();
  const rules = makeRules(geometry);
  const state = makeMatch();
  const me: PlayerId = state.activePlayer;
  const other = state.players.find((player) => player !== me) as PlayerId;
  const moves = movesForLlm(rules.legalMoves(state));
  const plan = (seat: PlayerId = me): string[] =>
    buildUserPrompt(geometry, state, seat, moves, false, rules)
      .split('\n')
      .filter((line) => line.startsWith('Plan: '));

  beforeEach(() => {
    clearByokPlans();
  });

  it('opens by naming the seat and closes with the batch rule and the reply format', () => {
    const lines = offerText(state, me).split('\n');
    expect(lines[0]).toContain(`Seat ${String(me)}.`);
    expect(lines).toContain(BATCH_RULE);
    expect(lines[lines.length - 1]).toContain('"moves":[i,...]');
    expect(lines[lines.length - 2]).toBe(BATCH_RULE);
  });

  it('carries the board snapshot as one line of JSON after STATE_JSON:', () => {
    const lines = offerText(state, me).split('\n');
    const at = lines.indexOf('STATE_JSON:');
    expect(at).toBeGreaterThan(0);
    const snapshot = JSON.parse(lines[at + 1] ?? '') as unknown;
    expect(snapshot).toEqual(JSON.parse(JSON.stringify(snapshotForPrompt(geometry, state, me, moves))));
  });

  it('shows a threat line with every seat\'s shares and territory', () => {
    const text = offerText(state, me);
    const lead = text.split('\n').find((line) => line.startsWith('Lead: '));
    expect(lead).toBeDefined();
    for (const player of state.players) expect(lead).toContain(String(player));
  });

  it('lists every offered step as a numbered row', () => {
    const text = offerText(state, me);
    expect(moves.length).toBeGreaterThan(0);
    for (let index = 0; index < moves.length; index += 1) {
      expect(text).toContain(`[${String(index)}]`);
    }
    expect(text).not.toContain(`[${String(moves.length)}]`);
  });

  it('never echoes a plan from offerText', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'hold the middle' });
    expect(offerText(state, me)).not.toContain('Plan: ');
  });

  it('echoes the remembered plan to its own seat only', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'hold the middle' });
    expect(plan()).toEqual(['Plan: hold the middle']);
    expect(plan(other)).toEqual([]);
  });

  it('joins a multi-line plan and trims it', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: '  one\ntwo\r\n\r\nthree  ' });
    expect(plan()).toEqual(['Plan: one two three']);
  });

  it('caps a long plan at PLAN_CAP characters and keeps one of exactly that size', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'x'.repeat(PLAN_CAP + 40) });
    expect(plan()).toEqual(['Plan: ' + 'x'.repeat(PLAN_CAP)]);
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'y'.repeat(PLAN_CAP) });
    expect(plan()).toEqual(['Plan: ' + 'y'.repeat(PLAN_CAP)]);
  });

  it('replaces the plan on a new one, keeps it when the reply has none or a non-string one', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'first' });
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'second' });
    expect(plan()).toEqual(['Plan: second']);
    rememberByokPlan(me, { moves: [0], endTurn: false });
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 42 });
    expect(plan()).toEqual(['Plan: second']);
  });

  it('forgets the plan on an empty or blank one', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'first' });
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: '   \n ' });
    expect(plan()).toEqual([]);
  });

  it('forgets the plan on a bare end-turn, but not on an empty reply that keeps the turn', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'first' });
    rememberByokPlan(me, { moves: [], endTurn: true, plan: 'ignored' });
    expect(plan()).toEqual([]);
    rememberByokPlan(me, { moves: [], endTurn: false, plan: 'wait' });
    expect(plan()).toEqual(['Plan: wait']);
    rememberByokPlan(me, { moves: [0], endTurn: true, plan: 'last move' });
    expect(plan()).toEqual(['Plan: last move']);
  });

  it('clears every seat\'s plan together', () => {
    rememberByokPlan(me, { moves: [0], endTurn: false, plan: 'a' });
    rememberByokPlan(other, { moves: [0], endTurn: false, plan: 'b' });
    expect(plan(other)).toEqual(['Plan: b']);
    clearByokPlans();
    expect(plan()).toEqual([]);
    expect(plan(other)).toEqual([]);
  });
});
