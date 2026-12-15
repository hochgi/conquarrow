/**
 * Match setup — the parts the P09 tests leave open: equal-span homes (5, 7 and 8
 * seats), hexagon corners, the frozen thinning hash, the density boundary, the
 * deterministic order of spawners and the garrison tip.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_CONFIG,
  MAX_PLAYERS,
  MIN_PLAYERS,
  densityAtRadius,
  forceAtRadius,
  rational,
} from '@conquarrow/contracts';
import type { MatchConfig } from '@conquarrow/contracts';
import { hexCorners, homeCellsFor, makeMatch } from '../src/index';
import { cellVertex, vertexCell } from '../src/cells';
import type { Cell } from '../src/cells';
import { thinningSample } from '../src/setup';

/** Cube distance of a lattice cell from the origin. */
const cubeDistance = ({ i, j }: Cell): number => (Math.abs(i) + Math.abs(j) + Math.abs(i + j)) / 2;

const key = ({ i, j }: Cell): string => `${String(i)},${String(j)}`;

describe('hexCorners', () => {
  it('lists the six corners counter-clockwise from east, all at cube distance D', () => {
    const corners = hexCorners(3);
    expect(corners).toEqual([
      { i: 3, j: 0 },
      { i: 0, j: 3 },
      { i: -3, j: 3 },
      { i: -3, j: 0 },
      { i: 0, j: -3 },
      { i: 3, j: -3 },
    ]);
    for (const corner of corners) expect(cubeDistance(corner)).toBe(3);
  });

  it('keeps consecutive corners one hexagon side apart (the ring closes)', () => {
    for (const D of [1, 2, 5, 9]) {
      const corners = hexCorners(D);
      for (let k = 0; k < 6; k += 1) {
        const a = corners[k];
        const b = corners[(k + 1) % 6];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (a === undefined || b === undefined) return;
        expect(cubeDistance({ i: b.i - a.i, j: b.j - a.j })).toBe(D);
      }
    }
  });

  it('clamps the radius to at least one and truncates fractions', () => {
    expect(hexCorners(0)).toEqual(hexCorners(1));
    expect(hexCorners(-4)).toEqual(hexCorners(1));
    expect(hexCorners(2.9)).toEqual(hexCorners(2));
  });
});

describe('four seats', () => {
  it('take corners 0, 1, 3 and 4 and leave one opposite pair free', () => {
    const corners = hexCorners(4);
    expect(homeCellsFor(4, 4)).toEqual([corners[0], corners[1], corners[3], corners[4]]);
  });

  it('build a four-player match on those corners, one pinwheel each', () => {
    const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: 4 });
    expect(state.players.map(String)).toEqual(['A', 'B', 'C', 'D']);
    expect(state.groups.size).toBe(4);
    expect(state.territory.size).toBe(12);
  });
});

describe('equal-span homes (5, 7 and 8 seats)', () => {
  it('place exactly n distinct homes, the first due east, for every supported radius', () => {
    for (const n of [5, 7, 8]) {
      for (let D = 1; D <= 9; D += 1) {
        const homes = homeCellsFor(n, D);
        expect(homes).toHaveLength(n);
        expect(new Set(homes.map(key)).size).toBe(n);
        expect(homes[0]).toEqual({ i: D, j: 0 });
      }
    }
  });

  it('is not the six-corner layout for five seats', () => {
    expect(homeCellsFor(5, 5)).toHaveLength(5);
    expect(homeCellsFor(5, 5)).not.toEqual(hexCorners(5));
  });

  it('snaps a five-seat ring at D=5 to these cells (deterministic, replay-stable)', () => {
    expect(homeCellsFor(5, 5)).toEqual([
      { i: 5, j: 0 },
      { i: -1, j: 5 },
      { i: -5, j: 3 },
      { i: -2, j: -2 },
      { i: 4, j: -5 },
    ]);
  });

  it('snaps seven and eight seats at D=5 to these cells', () => {
    expect(homeCellsFor(7, 5)).toEqual([
      { i: 5, j: 0 },
      { i: 1, j: 4 },
      { i: -3, j: 5 },
      { i: -5, j: 3 },
      { i: -2, j: -2 },
      { i: 2, j: -5 },
      { i: 5, j: -4 },
    ]);
    expect(homeCellsFor(8, 5)).toEqual([
      { i: 5, j: 0 },
      { i: 2, j: 3 },
      { i: -2, j: 5 },
      { i: -5, j: 3 },
      { i: -5, j: 0 },
      { i: -2, j: -3 },
      { i: 3, j: -5 },
      { i: 5, j: -3 },
    ]);
  });

  it('projects a snap that landed inside the ring back out to distance D', () => {
    // D=3, five seats: the second seat's raw snap is at cube distance 2 or 4, not 3.
    const homes = homeCellsFor(5, 3);
    expect(homes).toEqual([
      { i: 3, j: 0 },
      { i: -1, j: 3 },
      { i: -3, j: 2 },
      { i: -1, j: -2 },
      { i: 2, j: -3 },
    ]);
    expect(cubeDistance(homes[1] ?? { i: 0, j: 0 })).toBe(3);
  });

  it('walks to a free cell when the ring is too small for every seat', () => {
    // D=1 has only six cells, so eight seats must collide and walk outward.
    const homes = homeCellsFor(8, 1).map(({ i, j }) => ({ i: i + 0, j: j + 0 })); // folds -0 into 0
    expect(homes).toEqual([
      { i: 1, j: 0 },
      { i: 0, j: 1 },
      { i: 1, j: 1 },
      { i: -1, j: 1 },
      { i: -1, j: 0 },
      { i: 0, j: -1 },
      { i: 1, j: -2 },
      { i: 1, j: -1 },
    ]);
    expect(new Set(homes.map(key)).size).toBe(8);
  });

  it('never yields a non-finite cell when the ring collapses to the origin', () => {
    // D=0 (and any D under half a cell) snaps every seat onto the origin; there is no
    // ring to project onto, so the collision walk spreads them east.
    const expected = [
      { i: 0, j: 0 },
      { i: 1, j: -1 },
      { i: 1, j: 0 },
      { i: 2, j: -1 },
      { i: 2, j: 0 },
    ];
    for (const D of [0, 0.4]) {
      const homes = homeCellsFor(5, D).map(({ i, j }) => ({ i: i + 0, j: j + 0 })); // folds -0 into 0
      expect(homes).toEqual(expected);
    }
  });

  it('builds a full match for every supported seat count', () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n += 1) {
      const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: n });
      expect(state.players).toHaveLength(n);
      expect(state.groups.size).toBe(n);
      expect(state.territory.size).toBe(3 * n);
    }
  });
});

describe('seat count', () => {
  it('clamps into the supported range', () => {
    const seats = (playerCount: number): number =>
      makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount }).players.length;
    expect(seats(0)).toBe(MIN_PLAYERS);
    expect(seats(1)).toBe(MIN_PLAYERS);
    expect(seats(99)).toBe(MAX_PLAYERS);
    expect(seats(3.9)).toBe(3);
  });

  it('refuses a seat count that is not a number', () => {
    expect(() => makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: Number.NaN })).toThrow(
      'setup: no players',
    );
  });
});

describe('thinning hash is frozen', () => {
  // The spawner field is part of every saved game's setup: a changed hash moves every
  // spawner in every stored match. 2^32 · sample is an integer, so exact values pin it.
  const raw = (i: number, j: number, parity: 'up' | 'down', seed: number): number =>
    thinningSample({ i, j, parity }, seed) * 2 ** 32;

  it('hashes an up and a down vertex of the same cell to different, fixed values', () => {
    expect(raw(0, 0, 'up', 1)).toBe(4270644085);
    expect(raw(0, 0, 'down', 1)).toBe(2454293758);
    expect(raw(3, -2, 'up', 7)).toBe(4273033285);
    expect(raw(3, -2, 'down', 7)).toBe(2324859395);
  });

  it('stays in [0, 1)', () => {
    for (let i = -6; i <= 6; i += 1) {
      for (const parity of ['up', 'down'] as const) {
        const sample = thinningSample({ i, j: 6 - i, parity }, 3);
        expect(sample).toBeGreaterThanOrEqual(0);
        expect(sample).toBeLessThan(1);
      }
    }
  });
});

describe('thinning threshold', () => {
  // Seeds chosen (by inverting the hash) so the origin's up vertex samples at exactly
  // 1/2 and at 1/2 − 2⁻³². The centre band keeps a vertex iff sample < density.
  const origin = { i: 0, j: 0, parity: 'up' } as const;
  const exactlyAtDensity = -130116450;
  const justBelowDensity = -33946177;
  const config = (spawnerSeed: number): MatchConfig => ({ ...DEFAULT_MATCH_CONFIG, spawnerSeed });

  it('has the fixtures it claims to have', () => {
    const { num, den } = densityAtRadius(0, DEFAULT_MATCH_CONFIG.R);
    expect(thinningSample(origin, exactlyAtDensity) * den).toBe(num);
    expect(thinningSample(origin, justBelowDensity) * den).toBeLessThan(num);
    expect((thinningSample(origin, justBelowDensity) + 2 ** -32) * den).toBe(num);
  });

  it('drops a vertex whose sample equals the density', () => {
    const state = makeMatch(config(exactlyAtDensity));
    expect(state.spawners.has(cellVertex(0, 0, 'up'))).toBe(false);
  });

  it('keeps a vertex whose sample is just under the density', () => {
    const state = makeMatch(config(justBelowDensity));
    const spawner = state.spawners.get(cellVertex(0, 0, 'up'));
    const { num, den } = forceAtRadius(0, DEFAULT_MATCH_CONFIG.R);
    expect(spawner).toEqual({ force: rational(num, den), phase: 0 });
  });
});

describe('deterministic order', () => {
  it('lists spawners in vertex-id order (home spawners forced on may trail)', () => {
    for (const playerCount of [2, 3]) {
      const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount });
      const homes = new Set(
        [...state.groups.keys()].flatMap((tip) => {
          const owner = state.territory.get(tip);
          return owner === undefined ? [] : [owner];
        }),
      );
      expect(homes.size).toBe(playerCount);
      const ids = [...state.spawners.keys()].map(String);
      // Removing the (at most playerCount) home vertices leaves a strictly sorted list.
      const homeVertexIds = new Set<string>();
      for (const id of ids) {
        const { i, j } = vertexCell(id as Parameters<typeof vertexCell>[0]);
        const isHome = homeCellsFor(playerCount, DEFAULT_MATCH_CONFIG.homeOffset).some(
          (home) => home.i === i && home.j === j,
        );
        if (isHome) homeVertexIds.add(id);
      }
      const rest = ids.filter((id) => !homeVertexIds.has(id));
      expect(rest).toEqual([...rest].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
      expect(rest.length).toBeGreaterThan(1);
    }
  });

  it('garrisons the smallest-id arrow of each home pinwheel', () => {
    const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: 3 });
    for (const [tip, group] of state.groups) {
      const mine = [...state.territory].filter(([, owner]) => owner === group.owner).map(([a]) => String(a));
      expect(mine).toHaveLength(3);
      expect(String(tip)).toBe(mine.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0]);
    }
  });
});

describe('home spawner radius', () => {
  it('clamps a home beyond R to the rim band force', () => {
    const R = 3;
    const config = { ...DEFAULT_MATCH_CONFIG, R, homeOffset: R + 2 };
    const state = makeMatch(config);
    const home = homeCellsFor(config.playerCount, config.homeOffset)[0];
    expect(home).toBeDefined();
    const homeVertex = cellVertex(home?.i ?? 0, home?.j ?? 0, 'up');
    const { num, den } = forceAtRadius(R, R);
    expect(state.spawners.get(homeVertex)).toEqual({ force: rational(num, den), phase: 0 });
  });

  it('puts a home inside R at its own radius', () => {
    const config = { ...DEFAULT_MATCH_CONFIG, R: 9, homeOffset: 1 };
    const state = makeMatch(config);
    const home = homeCellsFor(config.playerCount, config.homeOffset)[0];
    const { num, den } = forceAtRadius(1, 9);
    expect(state.spawners.get(cellVertex(home?.i ?? 0, home?.j ?? 0, 'up'))).toEqual({ force: rational(num, den), phase: 0 });
  });
});


