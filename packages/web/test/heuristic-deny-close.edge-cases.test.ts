/**
 * P114 edge cases — one describe per scenario E1–E19
 * (docs/spec/heuristic-deny-close/heuristic-deny-close.edge-cases.feature).
 * E20–E22 live in heuristic-deny-close.stamp.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { GameState, Move, RulesPort, StepMove } from '@conquarrow/contracts';
import { annotateMove } from '@conquarrow/byok-offer';
import { campaignTarget } from '../src/botClose';
import {
  closeRelief,
  closeThreat,
  denyCloseCredit,
  pendingCloses,
} from '../src/botDenyClose';
import { onMissionStep, originTerritoryOf, type MissionKind } from '../src/botMission';
import { chooseTurnBeam } from '../src/botSearch';
import { collectFindings } from '../src/findings';
import { chooseMove } from '../src/opponent';
import { specMissionContext } from './mission-and-staging.support';
import {
  arrow,
  denyBoard,
  g1Rising,
  g1SecondTip,
  g1SpentOverride,
  geometry,
  headsAt,
  moveText,
  planText,
  played,
  reverseMaps,
  rules,
  sameStep,
  seatOf,
  specCredit,
  stepOf,
  sweepBoard,
  sweepRow,
  withDenyConfig,
} from './heuristic-deny-close.support';

const credit = (state: GameState, from: string, exit: string, count: number) =>
  denyCloseCredit(geometry, state, played(state, stepOf(from, exit, count)), state.activePlayer);
const relief = (state: GameState, from: string, exit: string, count: number) =>
  closeRelief(geometry, state, played(state, stepOf(from, exit, count)), state.activePlayer);
const findings = (state: GameState) => collectFindings(geometry, rules, state, state.activePlayer);

const countingRules = (inner: RulesPort): { readonly port: RulesPort; readonly counts: { apply: number; legalMoves: number } } => {
  const counts = { apply: 0, legalMoves: 0 };
  const port = new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === 'apply') {
        return (state: GameState, move: Move) => {
          counts.apply += 1;
          return target.apply(state, move);
        };
      }
      if (prop === 'legalMoves') {
        return (state: GameState) => {
          counts.legalMoves += 1;
          return target.legalMoves(state);
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (value as { bind(thisArg: unknown): unknown }).bind(target);
    },
  });
  return { port, counts };
};

describe('E1 a power-of-two stack that is close enough still closes after losing a head', () => {
  it('E1 G4 keeps 7 heads, walks 3, reach 3, and the credit is 0', () => {
    const state = denyBoard('G4');
    const after = played(state, stepOf('-2,4,0', '-1,4,0', 1));
    expect(headsAt(after, '-1,4,0')).toBe(7);
    expect(credit(state, '-2,4,0', '-1,4,0', 1)).toBe(0);
  });
});

describe('E2 a chip trade against a stack with no trail is not a denial and is not forbidden', () => {
  it('E2 G9 has no threat, the attack is legal and untagged, and it is not a finding', () => {
    const state = denyBoard('G9');
    const attack = stepOf('-2,4,0', '-1,4,0', 1);
    expect(rules.legalMoves(state).some((move) => move.kind === 'step' && sameStep(move, '-2,4,0', '-1,4,0', 1))).toBe(true);
    expect(annotateMove(geometry, rules, state, state.activePlayer, attack)).not.toMatch(/denies_close:|delays_close:/);
    expect(closeThreat(geometry, state, seatOf(state, 0))).toBe(0);
    const hits = findings(state).filter((f) => sameStep(f.move, '-2,4,0', '-1,4,0', 1));
    expect(hits.some((f) => f.kind === 'deny_close' || f.kind === 'attack')).toBe(false);
  });
});

describe('E3 a landing that wipes the threatening stack needs no race', () => {
  it.each([1, 2, 3])('E3 count %i on G10 credits 87.5 and stays a cut finding', (n) => {
    const state = denyBoard('G10');
    const after = played(state, stepOf('-2,5,0', '-1,5,0', n));
    expect(after.groups.get(arrow('-1,5,0'))?.owner).not.toBe(seatOf(state, 0));
    expect(relief(state, '-2,5,0', '-1,5,0', n)).toEqual([
      { enemy: seatOf(state, 0), before: 175, after: 0, delta: 175, followUp: true },
    ]);
    expect(credit(state, '-2,5,0', '-1,5,0', n)).toBe(87.5);
    const hits = findings(state).filter((f) => sameStep(f.move, '-2,5,0', '-1,5,0', n));
    expect(hits.some((f) => f.kind === 'cut')).toBe(true);
    expect(hits.some((f) => f.kind === 'deny_close')).toBe(false);
  });
});

describe('E4 a cut that shrinks the close is a delay', () => {
  it('E4 G6 cut relief is 775 with no follow-up and credit 96.875', () => {
    const state = denyBoard('G6');
    expect(relief(state, '-2,5,0', '-1,5,0', 1)).toEqual([
      { enemy: seatOf(state, 0), before: 1175, after: 400, delta: 775, followUp: false },
    ]);
    expect(credit(state, '-2,5,0', '-1,5,0', 1)).toBe(96.875);
  });
});

describe('E5 a relief against the leader without a follow-up stays a delay', () => {
  it('E5 G7 attack on B is a delay worth 100.8255 and not a deny_close finding', () => {
    const state = denyBoard('G7');
    const rows = relief(state, '-2,2,0', '-1,2,1', 1);
    expect(rows).toEqual([
      expect.objectContaining({ enemy: seatOf(state, 1), delta: 775, followUp: false }),
    ]);
    expect(Math.abs(credit(state, '-2,2,0', '-1,2,1', 1) - 100.8255)).toBeLessThanOrEqual(1e-4);
    expect(findings(state).some((f) => f.kind === 'deny_close' && sameStep(f.move, '-2,2,0', '-1,2,1', 1))).toBe(false);
  });
});

describe('E6 two enemies relieved in one plan add up', () => {
  it('E6 both G7 attacks credit 652.3775 from the turn start', () => {
    const state = denyBoard('G7');
    const after = played(state, stepOf('-2,-2,0', '-1,-2,0', 1), stepOf('-2,2,0', '-1,2,1', 1));
    const got = denyCloseCredit(geometry, state, after, state.activePlayer);
    expect(Math.abs(got - 652.3775)).toBeLessThanOrEqual(1e-4);
    expect(got).toBe(specCredit(state, after, state.activePlayer));
  });
});

describe("E7 one enemy's threat is the max over its tips, not the sum", () => {
  it('E7 two tips each loot 750 and closeThreat is 750', () => {
    const state = g1SecondTip();
    const rows = pendingCloses(geometry, state, seatOf(state, 0));
    expect(rows.map((row) => String(row.tip))).toEqual([String(arrow('-1,4,0')), String(arrow('-1,5,2'))]);
    expect(rows.map((row) => row.loot)).toEqual([750, 750]);
    expect(closeThreat(geometry, state, seatOf(state, 0))).toBe(750);
  });
});

describe('E8 a rising threat is not a negative credit', () => {
  it('E8 relief from G1 to the longer 8-stack is empty and credit is 0', () => {
    const origin = denyBoard('G1');
    const after = g1Rising();
    expect(closeRelief(geometry, origin, after, origin.activePlayer)).toEqual([]);
    expect(denyCloseCredit(geometry, origin, after, origin.activePlayer)).toBe(0);
  });
});

describe('E9 weight 0 is the pre-P114 seat', () => {
  it('E9 weight 0 credits nothing, emits no deny_close, and keeps the main chooser', () => {
    const state = denyBoard('G1');
    withDenyConfig({ weight: 0 }, () => {
      expect(moveText(chooseMove(geometry, rules, state, state.activePlayer))).toBe('-2,4,0→-1,4,2×1');
      expect(planText(chooseTurnBeam(geometry, rules, state, state.activePlayer))).toBe(
        '-2,4,0→-1,4,0×1, -2,4,0→-1,4,1×1, -1,4,1→-2,5,0×2, endTurn',
      );
      expect(findings(state).some((f) => f.kind === 'deny_close')).toBe(false);
      for (const move of rules.legalMoves(state)) {
        if (move.kind !== 'step') continue;
        expect(denyCloseCredit(geometry, state, rules.apply(state, move), state.activePlayer)).toBe(0);
      }
    });
  }, 60_000);

  it('E9 weight 0 returns 0 without reading after', () => {
    const state = denyBoard('G1');
    const unread = new Proxy(played(state, stepOf('-2,4,0', '-1,4,0', 1)), {
      get(): never {
        throw new Error('weight 0 read after');
      },
    });
    expect(
      denyCloseCredit(geometry, state, unread, state.activePlayer, { weight: 0, delayOnly: 0.25 }),
    ).toBe(0);
  });
});

describe('E10 delayOnly 0 removes the value of a bare delay only', () => {
  it('E10 G1 stays 375 and G11 becomes 0', () => {
    const g1 = denyBoard('G1');
    const g11 = denyBoard('G11');
    expect(
      denyCloseCredit(geometry, g1, played(g1, stepOf('-2,4,0', '-1,4,0', 1)), g1.activePlayer, {
        weight: 0.5,
        delayOnly: 0,
      }),
    ).toBe(375);
    expect(
      denyCloseCredit(geometry, g11, played(g11, stepOf('-2,4,0', '-1,4,0', 1)), g11.activePlayer, {
        weight: 0.5,
        delayOnly: 0,
      }),
    ).toBe(0);
  });
});

describe('E11 in a two-seat game the enemy weighs 1', () => {
  it('E11 G1 credit is 0.5 × 750', () => {
    const state = denyBoard('G1');
    expect(credit(state, '-2,4,0', '-1,4,0', 1)).toBe(0.5 * 750);
  });
});

describe('E12 a seat with no trail, an empty trail, or no group on its trail is no threat', () => {
  it('E12 closeThreat is 0 in all three cases', () => {
    const g9 = denyBoard('G9');
    const emptied = denyBoard('G1');
    const emptyTrail: GameState = {
      ...emptied,
      trails: new Map([[seatOf(emptied, 0), new Set()]]),
    };
    const ungrouped = denyBoard('G1');
    const noGroup: GameState = {
      ...ungrouped,
      groups: new Map([...ungrouped.groups].filter(([, group]) => group.owner !== seatOf(ungrouped, 0))),
    };
    expect(closeThreat(geometry, g9, seatOf(g9, 0))).toBe(0);
    expect(closeThreat(geometry, emptyTrail, seatOf(emptyTrail, 0))).toBe(0);
    expect(closeThreat(geometry, noGroup, seatOf(noGroup, 0))).toBe(0);
  });
});

describe('E13 my groups never change an enemy threat', () => {
  it('E13 removing B from G1 leaves closeThreat 750', () => {
    const state = denyBoard('G1');
    const stripped: GameState = {
      ...state,
      groups: new Map([...state.groups].filter(([, group]) => group.owner !== state.activePlayer)),
    };
    expect(closeThreat(geometry, stripped, seatOf(state, 0))).toBe(750);
  });
});

describe("E14 the tip's spent steps and merge override are ignored", () => {
  it('E14 closeThreat stays 750', () => {
    const state = g1SpentOverride();
    const tip = state.groups.get(arrow('-1,4,0'));
    expect(tip?.spent).toBe(3);
    expect(tip?.speedOverride).toBe(1);
    expect(closeThreat(geometry, state, seatOf(state, 0))).toBe(750);
  });
});

describe('E15 the credit of a state against itself is 0', () => {
  it('E15 every fixture board credits 0 against itself', () => {
    for (const id of ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11', 'B1'] as const) {
      const state = denyBoard(id);
      expect(closeRelief(geometry, state, state, state.activePlayer), id).toEqual([]);
      expect(denyCloseCredit(geometry, state, state, state.activePlayer), id).toBe(0);
    }
  });
});

describe('E16 two copies of a board with shuffled maps score bit-identically', () => {
  it('E16 reverse-inserted G7 matches Object.is on the attack on C', () => {
    const state = denyBoard('G7');
    const copy = reverseMaps(state);
    const after = played(state, stepOf('-2,-2,0', '-1,-2,0', 1));
    const afterCopy = played(copy, stepOf('-2,-2,0', '-1,-2,0', 1));
    const me = state.activePlayer;
    const enemy = seatOf(state, 2);
    const left = pendingCloses(geometry, state, enemy);
    const right = pendingCloses(geometry, copy, enemy);
    expect(left.length).toBe(right.length);
    for (const [index, row] of left.entries()) {
      const other = right[index];
      expect(other).toBeDefined();
      if (other === undefined) return;
      expect(Object.is(row.loot, other.loot)).toBe(true);
      expect(row.tip).toBe(other.tip);
      expect(Object.is(row.reach, other.reach)).toBe(true);
    }
    const reliefs = closeRelief(geometry, state, after, me);
    const copied = closeRelief(geometry, copy, afterCopy, me);
    expect(reliefs.length).toBe(copied.length);
    for (const [index, row] of reliefs.entries()) {
      const other = copied[index];
      expect(other?.enemy).toBe(row.enemy);
      expect(Object.is(row.delta, other?.delta)).toBe(true);
      expect(row.followUp).toBe(other?.followUp);
    }
    expect(Object.is(denyCloseCredit(geometry, state, after, me), denyCloseCredit(geometry, copy, afterCopy, me))).toBe(true);
  });
});

describe("E17 a denial survives every mission's step filter", () => {
  it('E17 onMissionStep keeps the G1 attack for bank, cut, intercept, contest and deny', () => {
    const state = denyBoard('G1');
    const attack = stepOf('-2,4,0', '-1,4,0', 1);
    const after = played(state, attack);
    const origin = findings(state).map((f) => ({ kind: f.kind, move: f.move }));
    const base = specMissionContext(state, state.activePlayer, origin);
    const kinds: readonly MissionKind[] = ['bank', 'cut', 'intercept', 'contest', 'deny'];
    for (const mission of kinds) {
      expect(
        onMissionStep(
          { ...base, missions: [mission], campaign: base.campaign ?? campaignTarget(geometry, state, state.activePlayer), originTerritory: originTerritoryOf(state, state.activePlayer) },
          state,
          attack,
          after,
          origin,
        ),
        mission,
      ).toBe(true);
    }
  });

  it('E17 a step that is not a denial is not kept for a cut mission', () => {
    const state = denyBoard('G1');
    const other = rules.legalMoves(state).find(
      (move) => move.kind === 'step' && !sameStep(move, '-2,4,0', '-1,4,0', 1),
    );
    if (other === undefined || other.kind !== 'step') throw new Error('setup: G1 has no other step');
    const after = rules.apply(state, other);
    const origin = findings(state).map((f) => ({ kind: f.kind, move: f.move }));
    const base = specMissionContext(state, state.activePlayer, origin);
    expect(onMissionStep({ ...base, missions: ['cut'] }, state, other, after, origin)).toBe(false);
  });
});

describe('E18 the readings apply no move', () => {
  it('E18 collectFindings makes the same apply and legalMoves calls at weight 0.5 and 0', () => {
    const state = denyBoard('G1');
    const run = (weight: number): { apply: number; legalMoves: number } => {
      const counted = countingRules(rules);
      let counts = { apply: 0, legalMoves: 0 };
      withDenyConfig({ weight }, () => {
        collectFindings(geometry, counted.port, state, state.activePlayer);
        counts = { apply: counted.counts.apply, legalMoves: counted.counts.legalMoves };
      });
      return counts;
    };
    expect(run(0.5)).toEqual(run(0));
  });
});

describe('E19 the power-of-two case emerges from the general reading', () => {
  const rows: readonly { h: number; relief: 'yes' | 'no' }[] = [
    { h: 2, relief: 'yes' },
    { h: 3, relief: 'no' },
    { h: 4, relief: 'yes' },
    { h: 5, relief: 'no' },
    { h: 6, relief: 'no' },
    { h: 7, relief: 'no' },
    { h: 8, relief: 'yes' },
    { h: 9, relief: 'no' },
    { h: 10, relief: 'no' },
    { h: 11, relief: 'no' },
    { h: 12, relief: 'no' },
    { h: 13, relief: 'no' },
    { h: 14, relief: 'no' },
    { h: 15, relief: 'no' },
    { h: 16, relief: 'yes' },
  ];

  it.each(rows)('E19 h=$h relief is $relief', ({ h, relief: expected }) => {
    const row = sweepRow(h);
    const state = sweepBoard(h);
    const attack: StepMove = stepOf(row.attacker, row.tip, 1);
    const rowsOf = closeRelief(geometry, state, played(state, attack), state.activePlayer);
    const got = rowsOf.some((entry) => entry.enemy === seatOf(state, 0) && entry.delta > 0);
    expect(got).toBe(expected === 'yes');
  });
});
