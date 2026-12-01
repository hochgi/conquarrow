/**
 * P110 fixtures — boards built from a real opening, with groups, territory and
 * spawners rewritten so each scenario isolates one reading.
 */
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import type {
  ArrowId,
  GameState,
  Group,
  PlayerId,
  Spawner,
  StepMove,
  VertexId,
} from '@conquarrow/contracts';

export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const geometry = makeTiling();
export const rules = makeRules(geometry);

export const opening = (playerCount: number): GameState =>
  makeMatch({ playerCount, R: 7, homeOffset: 5, dominationN: 5, spawnerSeed: 1 });

export const seat = (state: GameState, i: number): PlayerId => {
  const p = state.players[i];
  if (p === undefined) throw new Error(`setup: no seat ${String(i)}`);
  return p;
};

/** Spawner vertices of the opening, sorted by id. */
export const spawnerVertices = (state: GameState): VertexId[] =>
  [...state.spawners.keys()].toSorted((a, b) => cmp(String(a), String(b)));

export const sortedBorders = (vertex: VertexId): ArrowId[] =>
  [...geometry.borderArrows(vertex)].toSorted((a, b) => cmp(String(a), String(b)));

/** Add `extra` heads to `owner`'s first group (by arrow id). */
export const withExtraHeads = (state: GameState, owner: PlayerId, extra: number): GameState => {
  const mine = [...state.groups].filter(([, g]) => g.owner === owner);
  const first = mine.toSorted(([a], [b]) => cmp(String(a), String(b)))[0];
  if (first === undefined) throw new Error('setup: owner has no group');
  const groups = new Map(state.groups);
  groups.set(first[0], { ...first[1], heads: first[1].heads + extra });
  return { ...state, groups };
};

/** Remove one head of `owner`'s first group (by arrow id) that has ≥ 2 heads. */
export const withoutOneHead = (state: GameState, owner: PlayerId): GameState => {
  const mine = [...state.groups]
    .filter(([, g]) => g.owner === owner && g.heads >= 2)
    .toSorted(([a], [b]) => cmp(String(a), String(b)))[0];
  if (mine === undefined) throw new Error('setup: owner has no group of 2+');
  const groups = new Map(state.groups);
  groups.set(mine[0], { ...mine[1], heads: mine[1].heads - 1 });
  return { ...state, groups };
};

/** Strip every group, territory arrow and trail of `owner`. */
export const withoutSeat = (state: GameState, owner: PlayerId): GameState => ({
  ...state,
  groups: new Map([...state.groups].filter(([, g]) => g.owner !== owner)),
  territory: new Map([...state.territory].filter(([, o]) => o !== owner)),
  trails: new Map([...state.trails].filter(([p]) => p !== owner)),
});

export const withSpawners = (
  state: GameState,
  spawners: ReadonlyArray<readonly [VertexId, Spawner['force']]>,
): GameState => ({
  ...state,
  spawners: new Map(spawners.map(([v, force]) => [v, { force, phase: 0 }])),
});

export const withTerritory = (
  state: GameState,
  arrows: readonly ArrowId[],
  owner: PlayerId,
): GameState => {
  const territory = new Map(state.territory);
  for (const a of arrows) territory.set(a, owner);
  return { ...state, territory };
};

export const withGroup = (state: GameState, arrow: ArrowId, group: Group): GameState => {
  const groups = new Map(state.groups);
  groups.set(arrow, group);
  return { ...state, groups };
};

export const steps = (state: GameState): StepMove[] =>
  rules.legalMoves(state).filter((m): m is StepMove => m.kind === 'step');
