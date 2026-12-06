/**
 * P114 core — one describe per scenario C1–C12
 * (docs/spec/heuristic-deny-close/heuristic-deny-close.core.feature).
 * C13 lives in heuristic-deny-close.stamp.test.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { speed } from '@conquarrow/contracts';
import type { GameState, PlayerId } from '@conquarrow/contracts';
import { offerText } from '@conquarrow/byok-offer';
import { homewardPath } from '../src/botEvaluate';
import {
  closeRelief,
  closeThreat,
  denyCloseCredit,
  isDenial,
  pendingCloses,
} from '../src/botDenyClose';
import { chooseTurnBeam } from '../src/botSearch';
import { collectFindings } from '../src/findings';
import { chooseMove } from '../src/opponent';
import {
  arrow,
  assertFixtureOracle,
  denyBoard,
  geometry,
  headsAt,
  moveText,
  planText,
  played,
  rules,
  sameStep,
  seatOf,
  stepOf,
} from './heuristic-deny-close.support';

beforeAll(() => {
  assertFixtureOracle();
});

const A = (state: GameState): PlayerId => seatOf(state, 0);
const findings = (state: GameState) => collectFindings(geometry, rules, state, state.activePlayer);
const relief = (state: GameState, from: string, exit: string, count: number) =>
  closeRelief(geometry, state, played(state, stepOf(from, exit, count)), state.activePlayer);
const credit = (state: GameState, from: string, exit: string, count: number) =>
  denyCloseCredit(geometry, state, played(state, stepOf(from, exit, count)), state.activePlayer);

describe('C1 a 4-stack three grain steps from home is a pending close worth 750', () => {
  it('C1 pendingCloses holds the G1 tip and closeThreat is 750', () => {
    const state = denyBoard('G1');
    expect(pendingCloses(geometry, state, A(state))).toEqual([
      {
        tip: arrow('-1,4,0'),
        heads: 4,
        allowance: 3,
        reach: 3,
        arrows: 6,
        shares: 3,
        loot: 750,
      },
    ]);
    expect(closeThreat(geometry, state, A(state))).toBe(750);
  });
});

describe('C2 a tip whose reach exceeds its allowance is no threat', () => {
  it('C2 closeThreat is 0 and no offer row is tagged', () => {
    const state = denyBoard('G5');
    const rows = offerText(state, state.activePlayer)
      .split('\n')
      .filter((line) => line.startsWith('['));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).not.toContain('denies_close:');
      expect(row).not.toContain('delays_close:');
    }
    expect(closeThreat(geometry, state, A(state))).toBe(0);
  });
});

describe('C3 one head lost against a 4-stack stops its close and sets up the cut', () => {
  it('C3 the G1 attack leaves 3 heads and credits 375 with a follow-up', () => {
    const state = denyBoard('G1');
    const after = played(state, stepOf('-2,4,0', '-1,4,0', 1));
    expect(headsAt(after, '-1,4,0')).toBe(3);
    expect(after.groups.get(arrow('-1,4,0'))?.owner).toBe(A(state));
    expect(headsAt(after, '-2,4,0')).toBe(1);
    expect(relief(state, '-2,4,0', '-1,4,0', 1)).toEqual([
      { enemy: A(state), before: 750, after: 0, delta: 750, followUp: true },
    ]);
    expect(credit(state, '-2,4,0', '-1,4,0', 1)).toBe(375);
  });
});

describe("C4 the playtest's 1 v 16 is the same reading", () => {
  it('C4 a 16-stack keeps 15 heads, walks 4, needs 5, and the credit is 112.5', () => {
    const state = denyBoard('G2');
    const after = played(state, stepOf('-2,10,0', '-1,10,0', 1));
    expect(headsAt(after, '-1,10,0')).toBe(15);
    expect(speed(15)).toBe(4);
    expect(homewardPath(geometry, after, A(state), arrow('-1,10,0'), 4).distance).toBe(5);
    expect(credit(state, '-2,10,0', '-1,10,0', 1)).toBe(112.5);
  });
});

describe('C5 against a stack that is not a power of two the same attack relieves nothing', () => {
  it('C5 a 6-stack keeps 5 heads, still reaches, and the credit is 0', () => {
    const state = denyBoard('G3');
    const after = played(state, stepOf('-2,4,0', '-1,4,0', 1));
    expect(headsAt(after, '-1,4,0')).toBe(5);
    expect(speed(5)).toBe(3);
    expect(homewardPath(geometry, after, A(state), arrow('-1,4,0'), 3).distance).toBe(3);
    expect(relief(state, '-2,4,0', '-1,4,0', 1)).toEqual([]);
    expect(credit(state, '-2,4,0', '-1,4,0', 1)).toBe(0);
  });
});

describe('C6 a delay with no way to reach the trail is worth delayOnly of a denial', () => {
  it('C6 G11 credits 93.75 and is not a denial', () => {
    const state = denyBoard('G11');
    const rows = relief(state, '-2,4,0', '-1,4,0', 1);
    expect(rows).toEqual([
      { enemy: A(state), before: 750, after: 0, delta: 750, followUp: false },
    ]);
    expect(credit(state, '-2,4,0', '-1,4,0', 1)).toBe(93.75);
    expect(isDenial(rows)).toBe(false);
  });
});

describe('C7 the attack in G1 is a deny_close finding', () => {
  it('C7 collectFindings holds deny_close reward 375 cost 1 and no attack finding', () => {
    const state = denyBoard('G1');
    const hits = findings(state).filter((f) => sameStep(f.move, '-2,4,0', '-1,4,0', 1));
    const denial = hits.find((f) => f.kind === 'deny_close');
    expect(denial).toMatchObject({ reward: 375, cost: 1, score: 375 * 100 - 10 });
    expect(hits.some((f) => f.kind === 'attack')).toBe(false);
  });
});

describe('C8 the greedy chooser plays the denial', () => {
  it('C8 chooseMove on G1 is the attack', () => {
    const state = denyBoard('G1');
    expect(moveText(chooseMove(geometry, rules, state, state.activePlayer))).toBe('-2,4,0→-1,4,0×1');
  });
});

describe('C9 a cut still comes first', () => {
  it('C9 the cut stays a cut finding and chooseMove returns it; the attack is deny_close 587.5', () => {
    const state = denyBoard('G6');
    const found = findings(state);
    expect(found.some((f) => f.kind === 'cut' && sameStep(f.move, '-2,5,0', '-1,5,0', 1))).toBe(true);
    expect(found.some((f) => f.kind === 'cut' && sameStep(f.move, '-2,5,0', '-1,5,0', 2))).toBe(true);
    const denial = found.find((f) => f.kind === 'deny_close' && sameStep(f.move, '-2,5,0', '-1,5,2', 1));
    expect(denial).toMatchObject({ reward: 587.5, cost: 1 });
    expect(moveText(chooseMove(geometry, rules, state, state.activePlayer))).toBe('-2,5,0→-1,5,0×1');
  });
});

describe('C10 between two threats the denial with the follow-up wins', () => {
  it('C10 exactly one deny_close, the attack on C, and chooseMove plays it', () => {
    const state = denyBoard('G7');
    const denials = findings(state).filter((f) => f.kind === 'deny_close');
    expect(denials).toHaveLength(1);
    const only = denials[0];
    expect(only).toBeDefined();
    if (only === undefined) return;
    expect(sameStep(only.move, '-2,-2,0', '-1,-2,0', 1)).toBe(true);
    expect(Math.abs(only.reward - 551.5521)).toBeLessThanOrEqual(1e-4);
    expect(only.cost).toBe(1);
    expect(moveText(chooseMove(geometry, rules, state, state.activePlayer))).toBe('-2,-2,0→-1,-2,0×1');
  });
});

describe('C11 my own close comes before a denial', () => {
  it('C11 findings hold the close and the denial, and chooseMove returns the close', () => {
    const state = denyBoard('G8');
    const found = findings(state);
    expect(found.some((f) => f.kind === 'close' && sameStep(f.move, '4,-4,0', '5,-4,2', 1))).toBe(true);
    expect(found.some((f) => f.kind === 'deny_close' && sameStep(f.move, '-2,4,0', '-1,4,0', 1))).toBe(true);
    expect(moveText(chooseMove(geometry, rules, state, state.activePlayer))).toBe('4,-4,0→5,-4,2×1');
  });
});

describe("C12 the beam plays Gilad's denial when the follow-up is there", () => {
  it('C12 chooseTurnBeam on B1 contains the attack', () => {
    const state = denyBoard('B1');
    const plan = chooseTurnBeam(geometry, rules, state, state.activePlayer);
    expect(planText(plan)).toContain('-2,4,0→-1,4,0×1');
  }, 60_000);

  it('C12 G11 adds the delay credit, so the beam contains the attack', () => {
    // Weight 0 (credit 0) does not play this attack. +93.75 does. Subtraction would not.
    const state = denyBoard('G11');
    expect(planText(chooseTurnBeam(geometry, rules, state, state.activePlayer))).toContain(
      '-2,4,0→-1,4,0×1',
    );
  }, 60_000);
});
