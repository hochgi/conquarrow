/**
 * P110 — heuristic-anti-snowball. One `describe` per feature scenario id
 * (docs/spec/heuristic-anti-snowball/*.feature).
 */
import { describe, expect, it } from 'vitest';
import type { ArrowId, GameState, PlayerId, VertexId } from '@conquarrow/contracts';
import {
  BOT_RIVALRY,
  MATERIAL_WEIGHTS,
  leaderWeights,
  materialOf,
  shareValues,
  type BotRivalry,
} from '../src/botRivalry';
import { enemyTotals, evaluate } from '../src/botEvaluate';
import { collectFindings } from '../src/findings';
import {
  cmp,
  geometry,
  opening,
  rules,
  seat,
  sortedBorders,
  withExtraHeads,
  withGroup,
  withoutOneHead,
  withoutSeat,
  withSpawners,
  withTerritory,
} from './heuristic-anti-snowball.support';

const LEGACY: BotRivalry = { leaderPull: 0, shareForce: 0, attackOdds: false };
const players = (...ids: string[]): GameState =>
  ({ players: ids as unknown as PlayerId[] }) as unknown as GameState;
const mat = (entries: Record<string, number>): ReadonlyMap<PlayerId, number> =>
  new Map(Object.entries(entries) as unknown as [PlayerId, number][]);
const P = (id: string): PlayerId => id as unknown as PlayerId;
const A = P('A');

const V1 = 'tiling:v:1,0,up' as unknown as VertexId;
const V2 = 'tiling:v:1,-1,down' as unknown as VertexId;
const V3 = 'tiling:v:3,0,down' as unknown as VertexId;
const SHARED = 'tiling:a:1,0,0' as unknown as ArrowId; // border of both V1 and V2

/** Board with no territory, only the given spawners. */
const bare = (spawners: Parameters<typeof withSpawners>[1]): GameState =>
  withSpawners({ ...opening(4), territory: new Map() }, spawners);

const firstOtherBorder = (vertex: VertexId, not: ArrowId[] = [SHARED]): ArrowId => {
  const a = sortedBorders(vertex).find((x) => !not.map(String).includes(String(x)));
  if (a === undefined) throw new Error('setup: no border');
  return a;
};

describe('D7 defaults', () => {
  it('ships leaderPull 2, shareForce 1, attackOdds on', () => {
    expect(BOT_RIVALRY).toEqual({ leaderPull: 2, shareForce: 1, attackOdds: true });
  });
});

describe('C1 a border of a fast spawner outvalues a border of a slow one', () => {
  const third = { num: 1, den: 3 };
  const twelfth = { num: 1, den: 12 };
  const board = (): GameState => {
    let s = bare([
      [V1, third],
      [V3, twelfth],
    ]);
    s = withTerritory(s, [firstOtherBorder(V1)], P('A'));
    s = withTerritory(s, [firstOtherBorder(V3)], P('B'));
    return s;
  };
  it('values each share at force / mean force by default', () => {
    const v = shareValues(geometry, board());
    // mean = (1/3 + 1/12) / 2 = 5/24 → 1/3 ÷ 5/24 = 8/5, 1/12 ÷ 5/24 = 2/5
    expect(v.get(P('A'))).toBeCloseTo(8 / 5, 12);
    expect(v.get(P('B'))).toBeCloseTo(2 / 5, 12);
    expect(v.get(P('C'))).toBe(0);
  });
  it('values each share at 1 with shareForce 0', () => {
    const v = shareValues(geometry, board(), LEGACY);
    expect(v.get(P('A'))).toBe(1);
    expect(v.get(P('B'))).toBe(1);
  });
  it('blends linearly with shareForce 1/2', () => {
    const v = shareValues(geometry, board(), { ...BOT_RIVALRY, shareForce: 0.5 });
    expect(v.get(P('A'))).toBeCloseTo(0.5 + 0.5 * (8 / 5), 12);
  });
  it('materialOf is 120·heads + 25·territory + 100·shareValue', () => {
    const s = withGroup(board(), 'tiling:a:0,0,0' as unknown as ArrowId, {
      owner: P('A'),
      heads: 4,
      spent: 0,
    });
    const heads = [...s.groups.values()].filter((g) => g.owner === P('A'))
      .reduce((n, g) => n + g.heads, 0);
    const m = materialOf(s, shareValues(geometry, s));
    expect(MATERIAL_WEIGHTS).toEqual({ heads: 120, territory: 25, shares: 100 });
    expect(m.get(P('A'))).toBeCloseTo(120 * heads + 25 * 1 + 100 * (8 / 5), 9);
    expect(m.get(P('B'))).toBeCloseTo(
      120 * [...s.groups.values()].filter((g) => g.owner === P('B')).reduce((n, g) => n + g.heads, 0) +
        25 + 100 * (2 / 5),
      9,
    );
  });
});

describe('C2 the strongest of three live enemies carries the largest weight', () => {
  it('weighs 1 + k·max(0, m/mean − 1), normalised over the live enemies', () => {
    // enemies B 400, C 100, D 100 → mean 200 → raw 3, 1, 1 → ×3/5
    const w = leaderWeights(players('A', 'B', 'C', 'D'), A, mat({ A: 100, B: 400, C: 100, D: 100 }));
    expect(w.get(P('B'))).toBeCloseTo(9 / 5, 12);
    expect(w.get(P('C'))).toBeCloseTo(3 / 5, 12);
    expect(w.get(P('D'))).toBeCloseTo(3 / 5, 12);
    expect(w.has(A)).toBe(false);
  });
  it('sums the live weights to the live-enemy count, with the leader above 1 on a real board', () => {
    let s = opening(4);
    s = withExtraHeads(s, seat(s, 1), 6);
    const w = leaderWeights(s, seat(s, 0), materialOf(s, shareValues(geometry, s)));
    const B = w.get(seat(s, 1)) ?? 0;
    expect(B).toBeGreaterThan(1);
    expect(w.get(seat(s, 2))).toBeLessThan(1);
    expect(B + (w.get(seat(s, 2)) ?? 0) + (w.get(seat(s, 3)) ?? 0)).toBeCloseTo(3, 9);
  });
  it('scales the pull with leaderPull', () => {
    // k = 1 → raw 2, 1, 1 → ×3/4
    const w = leaderWeights(players('A', 'B', 'C', 'D'), A, mat({ B: 400, C: 100, D: 100 }), {
      ...BOT_RIVALRY,
      leaderPull: 1,
    });
    expect(w.get(P('B'))).toBeCloseTo(6 / 4, 12);
  });
});

describe('C3 evaluate prefers taking a head from the leader', () => {
  const base = (): GameState => {
    const s = opening(4);
    return withExtraHeads(s, seat(s, 1), 6);
  };
  it('scores the board where the leader lost a head higher', () => {
    const s = base();
    const me = seat(s, 0);
    const fromLeader = evaluate(geometry, withoutOneHead(s, seat(s, 1)), me, rules);
    const fromOther = evaluate(geometry, withoutOneHead(s, seat(s, 2)), me, rules);
    expect(fromLeader).toBeGreaterThan(fromOther);
  });
  it('prefers taking an arrow of the leader’s territory', () => {
    const s = base();
    const me = seat(s, 0);
    const arrowOf = (p: PlayerId): ArrowId => {
      const a = [...s.territory].filter(([, o]) => o === p).map(([x]) => x)
        .toSorted((x, y) => cmp(String(x), String(y)))[0];
      if (a === undefined) throw new Error('setup');
      return a;
    };
    const drop = (p: PlayerId): GameState => {
      const territory = new Map(s.territory);
      territory.delete(arrowOf(p));
      return { ...s, territory };
    };
    expect(evaluate(geometry, drop(seat(s, 1)), me, rules)).toBeGreaterThan(
      evaluate(geometry, drop(seat(s, 2)), me, rules),
    );
  });
  it('prefers a shorter leader trail', () => {
    const s = base();
    const me = seat(s, 0);
    const far = ['tiling:a:0,0,0', 'tiling:a:0,0,1'] as unknown as ArrowId[];
    const withTrails = (b: number, c: number): GameState => ({
      ...s,
      trails: new Map([
        [seat(s, 1), new Set(far.slice(0, b))],
        [seat(s, 2), new Set(far.slice(0, c))],
      ]),
    });
    expect(evaluate(geometry, withTrails(1, 2), me, rules)).toBeGreaterThan(
      evaluate(geometry, withTrails(2, 1), me, rules),
    );
  });
  it('prefers the leader holding one share fewer', () => {
    const s = withSpawners(base(), [[V3, { num: 1, den: 9 }]]);
    const me = seat(s, 0);
    const [b0, b1] = sortedBorders(V3);
    if (b0 === undefined || b1 === undefined) throw new Error('setup');
    const leaderHas = withTerritory(withTerritory(s, [b0], seat(s, 2)), [b1], seat(s, 1));
    const otherHas = withTerritory(withTerritory(s, [b0], seat(s, 1)), [b1], seat(s, 2));
    // same owners and counts; only which seat holds which border differs → equal
    expect(evaluate(geometry, leaderHas, me, rules)).toBeCloseTo(
      evaluate(geometry, otherHas, me, rules),
      6,
    );
    const lessLeader = withTerritory(s, [b0], seat(s, 2));
    const lessOther = withTerritory(s, [b0], seat(s, 1));
    expect(evaluate(geometry, lessLeader, me, rules)).toBeGreaterThan(
      evaluate(geometry, lessOther, me, rules),
    );
  });
  it('values its own share by force', () => {
    const fast = withSpawners(opening(2), [
      [V1, { num: 1, den: 3 }],
      [V3, { num: 1, den: 12 }],
    ]);
    const me = seat(fast, 0);
    const onFast = withTerritory(fast, [firstOtherBorder(V1)], me);
    const onSlow = withTerritory(fast, [firstOtherBorder(V3)], me);
    // two seats: weights are 1, so only the share term differs: 100·(8/5 − 2/5)
    expect(evaluate(geometry, onFast, me, rules) - evaluate(geometry, onSlow, me, rules)).toBeCloseTo(
      120,
      6,
    );
    expect(
      evaluate(geometry, onFast, me, rules, LEGACY) - evaluate(geometry, onSlow, me, rules, LEGACY),
    ).toBeCloseTo(0, 6);
  });
});

/** A seat-A stack of 3 on neutral ground at the origin, with three exits. */
const ORIGIN = 'tiling:a:0,0,0' as unknown as ArrowId;
const X = 'tiling:a:1,0,0' as unknown as ArrowId;
const Y = 'tiling:a:1,0,1' as unknown as ArrowId;
const fightBoard = (): GameState => {
  let s = opening(4);
  s = withGroup(s, ORIGIN, { owner: seat(s, 0), heads: 3, spent: 0 });
  return withExtraHeads(s, seat(s, 1), 6);
};
const weightsOf = (s: GameState): ReadonlyMap<PlayerId, number> =>
  leaderWeights(s, s.activePlayer, materialOf(s, shareValues(geometry, s)));

describe('C4 cutting the leader’s trail pays more than cutting a weaker trail', () => {
  it('pays 70 × the victim’s weight', () => {
    const s0 = fightBoard();
    const [, B, C] = [seat(s0, 0), seat(s0, 1), seat(s0, 2)];
    const s: GameState = {
      ...s0,
      trails: new Map([
        [B, new Set([X, 'tiling:a:2,0,0' as unknown as ArrowId])],
        [C, new Set([Y, 'tiling:a:2,0,1' as unknown as ArrowId])],
      ]),
    };
    const w = weightsOf(s);
    const cuts = collectFindings(geometry, rules, s, seat(s, 0)).filter((f) => f.kind === 'cut');
    const onB = cuts.find((f) => f.goal === X);
    const onC = cuts.find((f) => f.goal === Y);
    expect(onB?.reward).toBeCloseTo(70 * (w.get(B) ?? 0), 9);
    expect(onC?.reward).toBeCloseTo(70 * (w.get(C) ?? 0), 9);
    expect(onB?.reward ?? 0).toBeGreaterThan(onC?.reward ?? 0);
  });
});

describe('E9 a cut of several trails pays the heaviest victim’s weight', () => {
  it('pays 70 × max weight', () => {
    const s0 = fightBoard();
    const [, B, C] = [seat(s0, 0), seat(s0, 1), seat(s0, 2)];
    const s: GameState = {
      ...s0,
      trails: new Map([
        [B, new Set([X, 'tiling:a:2,0,0' as unknown as ArrowId])],
        [C, new Set([X, 'tiling:a:2,0,1' as unknown as ArrowId])],
      ]),
    };
    const w = weightsOf(s);
    const cut = collectFindings(geometry, rules, s, seat(s, 0)).find(
      (f) => f.kind === 'cut' && f.goal === X,
    );
    expect(w.get(B) ?? 0).toBeGreaterThan(w.get(C) ?? 0);
    expect(cut?.reward).toBeCloseTo(70 * (w.get(B) ?? 0), 9);
  });
  it('a lone weak victim pays its own weight, below 70', () => {
    const s0 = fightBoard();
    const C = seat(s0, 2);
    const s: GameState = {
      ...s0,
      trails: new Map([[C, new Set([X, 'tiling:a:2,0,1' as unknown as ArrowId])]]),
    };
    const w = weightsOf(s);
    const cut = collectFindings(geometry, rules, s, seat(s, 0)).find(
      (f) => f.kind === 'cut' && f.goal === X,
    );
    expect(w.get(C) ?? 1).toBeLessThan(1);
    expect(cut?.reward).toBeCloseTo(70 * (w.get(C) ?? 0), 9);
  });
});

describe('C5 an attack that loses is not a finding', () => {
  const board = (): GameState => {
    const s = fightBoard();
    return withGroup(withGroup(s, X, { owner: seat(s, 1), heads: 1, spent: 0 }), Y, {
      owner: seat(s, 2),
      heads: 5,
      spent: 0,
    });
  };
  it('emits only the winning attack, at 55 × the defender’s weight', () => {
    const s = board();
    const w = weightsOf(s);
    const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter((f) => f.kind === 'attack');
    expect(attacks.length).toBeGreaterThan(0);
    expect(attacks.every((f) => f.goal === X)).toBe(true);
    for (const f of attacks) {
      expect(rules.apply(s, f.move).groups.get(X)?.owner).toBe(seat(s, 0));
      expect(f.reward).toBeCloseTo(55 * (w.get(seat(s, 1)) ?? 0), 9);
    }
  });
  it('E8: with attackOdds off the losing attack is a finding again', () => {
    const s = board();
    const saved = { ...BOT_RIVALRY };
    try {
      Object.assign(BOT_RIVALRY, LEGACY);
      const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter(
        (f) => f.kind === 'attack',
      );
      expect(attacks.some((f) => f.goal === Y)).toBe(true);
      // leaderPull 0 → every weight 1 → the pre-P110 flat 55
      expect(attacks.every((f) => f.reward === 55)).toBe(true);
    } finally {
      Object.assign(BOT_RIVALRY, saved);
    }
  });
});

describe('C6 a fight that takes more heads than it costs is a finding even when it does not land', () => {
  it('offers the 2-for-3 mutual wipe', () => {
    const s0 = fightBoard();
    const s = withGroup(s0, X, { owner: seat(s0, 1), heads: 3, spent: 0 });
    const wipe = rules.legalMoves(s).find(
      (m) => m.kind === 'step' && m.from === ORIGIN && m.exit === X && m.count === 2,
    );
    if (wipe === undefined || wipe.kind !== 'step') throw new Error('setup: no 2-head step');
    expect(rules.apply(s, wipe).groups.get(X)).toBeUndefined();
    const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter((f) => f.kind === 'attack');
    expect(attacks.map((f) => f.move.count)).toEqual([2]);
  });
  it('does not offer a head-for-head trade', () => {
    const s0 = fightBoard();
    const s = withGroup(s0, X, { owner: seat(s0, 1), heads: 3, spent: 0 });
    const one = rules.legalMoves(s).find(
      (m) => m.kind === 'step' && m.from === ORIGIN && m.exit === X && m.count === 1,
    );
    if (one === undefined) throw new Error('setup');
    const after = rules.apply(s, one);
    expect(after.groups.get(X)?.heads).toBe(2); // B lost 1, A lost 1
    const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter(
      (f) => f.kind === 'attack' && f.move.count === 1,
    );
    expect(attacks).toEqual([]);
  });
});

describe('E10 share values are keyed by exactly the seats', () => {
  it('has one key per seat, in seat order, and no other', () => {
    const s = opening(4);
    expect([...shareValues(geometry, s).keys()]).toEqual([...s.players]);
    // territory owned by a non-seat id is not a seat and is not keyed
    const odd = withTerritory(bare([[V1, { num: 1, den: 3 }]]), [SHARED], P('Z'));
    expect([...shareValues(geometry, odd).keys()]).toEqual([...odd.players]);
  });
});

describe('E11 two copies of one board score bit-identically', () => {
  it('shareValues does not depend on spawner insertion order', () => {
    // 0.1 + 0.2 + 0.3 is not 0.3 + 0.2 + 0.1 in floats, so an unsorted walk would differ.
    expect(0.1 + 0.2 + 0.3).not.toBe(0.3 + 0.2 + 0.1);
    const forces = [
      [V1, { num: 1, den: 10 }],
      [V2, { num: 2, den: 10 }],
      [V3, { num: 3, den: 10 }],
    ] as const;
    const borders = [firstOtherBorder(V1), firstOtherBorder(V2), firstOtherBorder(V3)];
    const own = (s: GameState): GameState => withTerritory(s, borders, A);
    const sorted = own(bare(forces));
    const reversed = own(bare([...forces].reverse()));
    const a = shareValues(geometry, sorted).get(A);
    const b = shareValues(geometry, reversed).get(A);
    expect(Object.is(a, b)).toBe(true);
    // the walk is by vertex id: V2 < V1 < V3 as strings
    const naive = (order: readonly (typeof forces)[number][]): number => {
      let sum = 0;
      for (const [, f] of order) sum += f.num / f.den;
      const mean = sum / order.length;
      let v = 0;
      for (const [, f] of order) v += f.num / f.den / mean;
      return v;
    };
    const byId = [...forces].toSorted(([x], [y]) => cmp(String(x), String(y)));
    expect(a).toBe(naive(byId));
  });
});

describe('E12 enemyTotals weighs each enemy and skips the seat itself', () => {
  it('multiplies heads, territory, trail and shares by the weight; absent weight is 1', () => {
    const base = opening(4);
    const [me, B, C, D] = [seat(base, 0), seat(base, 1), seat(base, 2), seat(base, 3)];
    const arrows = ['tiling:a:0,0,0', 'tiling:a:0,0,1', 'tiling:a:0,0,2'] as unknown as ArrowId[];
    const s: GameState = {
      ...base,
      groups: new Map([
        [arrows[0] as ArrowId, { owner: me, heads: 7, spent: 0 }],
        [arrows[1] as ArrowId, { owner: B, heads: 3, spent: 0 }],
        [arrows[2] as ArrowId, { owner: B, heads: 2, spent: 0 }],
        ['tiling:a:1,0,0' as unknown as ArrowId, { owner: C, heads: 4, spent: 0 }],
      ]),
      territory: new Map([
        ['tiling:a:2,0,0' as unknown as ArrowId, me],
        ['tiling:a:2,0,1' as unknown as ArrowId, B],
        ['tiling:a:2,0,2' as unknown as ArrowId, B],
        ['tiling:a:3,0,0' as unknown as ArrowId, C],
      ]),
      trails: new Map([
        [me, new Set(arrows)],
        [B, new Set(arrows.slice(0, 1))],
        [C, new Set(arrows.slice(0, 2))],
      ]),
    };
    const shares = new Map([[me, 9], [B, 1.5], [C, 0.25], [D, 0]]);
    const weights = new Map([[B, 2], [C, 0.5]]); // D absent → 1
    expect(enemyTotals(s, me, shares, weights)).toEqual({
      heads: (3 + 2) * 2 + 4 * 0.5,
      territory: 2 * 2 + 1 * 0.5,
      trail: 1 * 2 + 2 * 0.5,
      shares: 1.5 * 2 + 0.25 * 0.5,
    });
  });
});

describe('E13 a step onto the seat’s own stack is never an attack', () => {
  it('emits no attack onto an own stack', () => {
    const s0 = fightBoard();
    const s = withGroup(s0, X, { owner: seat(s0, 0), heads: 1, spent: 0 });
    const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter(
      (f) => f.kind === 'attack' && f.goal === X,
    );
    expect(attacks).toEqual([]);
  });
  it('emits no attack onto an own stack with attackOdds off either', () => {
    const s0 = fightBoard();
    const s = withGroup(s0, X, { owner: seat(s0, 0), heads: 1, spent: 0 });
    const saved = { ...BOT_RIVALRY };
    try {
      Object.assign(BOT_RIVALRY, LEGACY);
      const attacks = collectFindings(geometry, rules, s, seat(s, 0)).filter(
        (f) => f.kind === 'attack' && f.goal === X,
      );
      expect(attacks).toEqual([]);
    } finally {
      Object.assign(BOT_RIVALRY, saved);
    }
  });
});

describe('E1 one live enemy weighs 1', () => {
  it('weighs a lone live enemy 1, however far ahead', () => {
    const w = leaderWeights(players('A', 'B'), A, mat({ A: 10, B: 10_000 }));
    expect(w.get(P('B'))).toBe(1);
  });
  it('counts only live enemies', () => {
    const w = leaderWeights(players('A', 'B', 'C'), A, mat({ A: 10, B: 10_000, C: 0 }));
    expect(w.get(P('B'))).toBe(1);
    expect(w.get(P('C'))).toBe(1);
  });
});

describe('E2 an enemy with no material weighs 1 and is not in the mean', () => {
  it('weighs B and C over their own mean', () => {
    // B 300, C 100 → mean 200 → raw 2, 1 → ×2/3
    const w = leaderWeights(players('A', 'B', 'C', 'D'), A, mat({ A: 5, B: 300, C: 100, D: 0 }));
    expect(w.get(P('B'))).toBeCloseTo(4 / 3, 12);
    expect(w.get(P('C'))).toBeCloseTo(2 / 3, 12);
    expect(w.get(P('D'))).toBe(1);
  });
  it('a seat stripped from a real board has material 0', () => {
    const s0 = opening(4);
    const s = withoutSeat(s0, seat(s0, 3));
    expect(materialOf(s, shareValues(geometry, s)).get(seat(s0, 3))).toBe(0);
    expect(weightsOf(s).get(seat(s0, 3))).toBe(1);
  });
});

describe('E3 the seat’s own material never moves a weight', () => {
  it('ignores A', () => {
    const a = leaderWeights(players('A', 'B', 'C'), A, mat({ A: 1, B: 300, C: 100 }));
    const b = leaderWeights(players('A', 'B', 'C'), A, mat({ A: 9_999, B: 300, C: 100 }));
    expect([...a]).toEqual([...b]);
  });
});

describe('E4 equal enemies all weigh 1', () => {
  it('weighs each 1', () => {
    const w = leaderWeights(players('A', 'B', 'C'), A, mat({ A: 1, B: 300, C: 300 }));
    expect(w.get(P('B'))).toBe(1);
    expect(w.get(P('C'))).toBe(1);
  });
});

describe('E5 leaderPull 0 weighs everyone 1', () => {
  it('weighs each 1', () => {
    const w = leaderWeights(players('A', 'B', 'C'), A, mat({ B: 900, C: 100 }), LEGACY);
    expect(w.get(P('B'))).toBe(1);
    expect(w.get(P('C'))).toBe(1);
  });
});

describe('E6 spawners of force 0 value a share at 1', () => {
  it('values the share at 1', () => {
    let s = bare([[V1, { num: 0, den: 1 }]]);
    s = withTerritory(s, [firstOtherBorder(V1)], A);
    expect(shareValues(geometry, s).get(A)).toBe(1);
  });
  it('a board without spawners values nothing', () => {
    const s = withTerritory(bare([]), [firstOtherBorder(V1)], A);
    expect(shareValues(geometry, s).get(A)).toBe(0);
  });
});

describe('E7 a doubly fed arrow counts once per spawner', () => {
  it('counts the shared border for each spawner', () => {
    expect(sortedBorders(V1).map(String)).toContain(String(SHARED));
    expect(sortedBorders(V2).map(String)).toContain(String(SHARED));
    let s = bare([
      [V1, { num: 1, den: 9 }],
      [V2, { num: 1, den: 9 }],
    ]);
    s = withTerritory(s, [SHARED], A);
    expect(shareValues(geometry, s).get(A)).toBeCloseTo(2, 12);
  });
});
