/**
 * Boards and a Terms-only oracle for P114
 * (docs/spec/heuristic-deny-close/heuristic-deny-close.md).
 *
 * Every board is a SMALL_MATCH or THREE_MATCH opening with groups and trails
 * cleared, then the Fixtures table's literal arrow ids placed (`spent: 0`,
 * no `speedOverride`, unless a scenario says otherwise). The oracle imports
 * `homewardPath`, `loot`, `speed`, `leaderWeights`, `materialOf`, `shareValues`,
 * and P85's `specRaceAgainst`. It does not import `botDenyClose.ts`.
 */

import { mintArrowId, movesEqual, speed, step } from '@conquarrow/contracts';
import type { ArrowId, GameState, Group, Move, PlayerId, StepMove } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { loot } from '../src/botClose';
import { homewardPath } from '../src/botEvaluate';
import { BOT_DENY_CLOSE, BOT_RIVALRY, leaderWeights, materialOf, shareValues } from '../src/botRivalry';
import type { BotDenyClose, BotRivalry } from '../src/botRivalry';
import { geometry, rules } from './bot-turn-search.support';
import { compareArrowIds, specRaceAgainst, specTips } from './tempo-race.support';

export { geometry, rules };

/** D6 starting values. The oracle defaults to these; production reads `BOT_DENY_CLOSE`. */
export const SPEC_DENY_CLOSE = { weight: 0.5, delayOnly: 0.25 } as const;

export type DenyConfig = { readonly weight: number; readonly delayOnly: number };

/** D12 legend sentence, including the leading space the overview appends. */
export const D12_LEGEND =
  ' denies_close:<seat>: that seat could close next turn and cannot after this step, and you can reach its trail before it closes later; delays_close:<seat>: it cannot close next turn after this step, but you cannot reach its trail before it closes later.';

const T4 = ['-1,7,2', '-1,6,2', '-1,5,2', '-1,4,0'] as const;
const T4b = ['-1,8,2', '-1,7,2', '-1,6,2', '-1,5,2'] as const;
const G2_TRAIL = ['-1,14,2', '-1,13,2', '-1,12,2', '-1,11,2', '-1,10,0'] as const;
const SWEEP_D2 = ['-1,9,2', '-1,8,2', '-1,7,2', '-1,6,2'] as const;

export type BoardId =
  | 'G1'
  | 'G2'
  | 'G3'
  | 'G4'
  | 'G5'
  | 'G6'
  | 'G7'
  | 'G8'
  | 'G9'
  | 'G10'
  | 'G11'
  | 'B1';

export const BOARD_IDS: readonly BoardId[] = [
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'G10',
  'G11',
  'B1',
];

type Seat = 0 | 1 | 2;

type GroupSpec = {
  readonly owner: Seat;
  readonly heads: number;
  readonly at: string;
  readonly spent?: number;
  readonly speedOverride?: 0 | 1;
};

type TrailSpec = { readonly owner: Seat; readonly arrows: readonly string[] };

/** `tiling:a:` prefix restored. A full id is left alone. */
export const arrow = (id: string): ArrowId =>
  mintArrowId(id.startsWith('tiling:a:') ? id : `tiling:a:${id}`);

export const stepOf = (from: string, exit: string, count: number): StepMove =>
  step(arrow(from), arrow(exit), count);

export const seatOf = (state: GameState, index: number): PlayerId => {
  const player = state.players[index];
  if (player === undefined) throw new Error(`setup: no seat ${String(index)}`);
  return player;
};

/** The seat the fixture says is to move. */
export const moverOf = (state: GameState): PlayerId => state.activePlayer;

const place = (seats: 2 | 3, active: Seat, trails: readonly TrailSpec[], groups: readonly GroupSpec[]): GameState => {
  const base = makeOpening(seats);
  const player = (index: Seat): PlayerId => seatOf(base, index);
  const placed = new Map<ArrowId, Group>();
  for (const group of groups) {
    placed.set(arrow(group.at), {
      owner: player(group.owner),
      heads: group.heads,
      spent: group.spent ?? 0,
      ...(group.speedOverride === undefined ? {} : { speedOverride: group.speedOverride }),
    });
  }
  const trailMap = new Map<PlayerId, ReadonlySet<ArrowId>>();
  for (const trail of trails) {
    trailMap.set(player(trail.owner), new Set(trail.arrows.map(arrow)));
  }
  return {
    ...base,
    activePlayer: player(active),
    groups: placed,
    trails: trailMap,
  };
};

/** SMALL_MATCH / THREE_MATCH opening, exactly the Fixtures table's config. */
const makeOpening = (playerCount: 2 | 3): GameState =>
  makeMatch({ playerCount, R: 7, homeOffset: 5, dominationN: 5, spawnerSeed: 1 });

const g1Groups = (heads: number, followUp: boolean, tip?: Partial<GroupSpec>): readonly GroupSpec[] => [
  { owner: 0, heads, at: '-1,4,0', ...tip },
  { owner: 1, heads: 2, at: '-2,4,0' },
  ...(followUp ? [{ owner: 1 as const, heads: 1, at: '-1,4,1' }] : []),
];

const boardOf = (id: BoardId): GameState => {
  switch (id) {
    case 'G1':
      return place(2, 1, [{ owner: 0, arrows: T4 }], g1Groups(4, true));
    case 'G2':
      return place(2, 1, [{ owner: 0, arrows: G2_TRAIL }], [
        { owner: 0, heads: 16, at: '-1,10,0' },
        { owner: 1, heads: 2, at: '-2,10,0' },
        { owner: 1, heads: 1, at: '-1,10,1' },
      ]);
    case 'G3':
      return place(2, 1, [{ owner: 0, arrows: T4 }], g1Groups(6, true));
    case 'G4':
      return place(2, 1, [{ owner: 0, arrows: T4 }], g1Groups(8, true));
    case 'G5':
      return place(2, 1, [{ owner: 0, arrows: T4b }], [
        { owner: 0, heads: 4, at: '-1,5,2' },
        { owner: 1, heads: 2, at: '-2,5,0' },
        { owner: 1, heads: 1, at: '-1,10,2' },
      ]);
    case 'G6':
      return place(2, 1, [{ owner: 0, arrows: T4b }], [
        { owner: 0, heads: 8, at: '-1,5,2' },
        { owner: 1, heads: 2, at: '-2,5,0' },
        { owner: 1, heads: 1, at: '-1,10,2' },
      ]);
    case 'G7':
      return place(
        3,
        0,
        [
          { owner: 1, arrows: ['-1,6,2', '-1,5,2', '-1,4,2', '-1,3,2', '-1,2,1'] },
          { owner: 2, arrows: ['-1,1,2', '-1,0,2', '-1,-1,2', '-1,-2,0'] },
        ],
        [
          { owner: 1, heads: 4, at: '-1,2,1' },
          { owner: 2, heads: 4, at: '-1,-2,0' },
          { owner: 0, heads: 2, at: '-2,2,0' },
          { owner: 0, heads: 2, at: '-2,-2,0' },
        ],
      );
    case 'G8':
      return place(2, 1, [
        { owner: 0, arrows: T4 },
        { owner: 1, arrows: ['2,-4,0', '3,-4,0', '4,-4,0'] },
      ], [
        ...g1Groups(4, true),
        { owner: 1, heads: 1, at: '4,-4,0' },
      ]);
    case 'G9':
      return place(2, 1, [], [
        { owner: 0, heads: 3, at: '-1,4,0' },
        { owner: 1, heads: 2, at: '-2,4,0' },
      ]);
    case 'G10':
      return place(2, 1, [{ owner: 0, arrows: ['-1,7,2', '-1,6,2', '-1,5,0'] }], [
        { owner: 0, heads: 1, at: '-1,5,0' },
        { owner: 1, heads: 4, at: '-2,5,0' },
      ]);
    case 'G11':
      return place(2, 1, [{ owner: 0, arrows: T4 }], g1Groups(4, false));
    case 'B1':
      return place(2, 1, [{ owner: 0, arrows: ['-1,8,2', '-1,7,2', '-1,6,2', '-1,5,2', '-1,4,0'] }], [
        { owner: 0, heads: 4, at: '-1,4,0' },
        { owner: 1, heads: 2, at: '-2,4,0' },
        { owner: 1, heads: 1, at: '-1,10,2' },
      ]);
    default: {
      const never: never = id;
      throw new Error(`setup: unknown board ${String(never)}`);
    }
  }
};

/** A fresh copy of a Fixtures-table board. */
export const denyBoard = (id: BoardId): GameState => boardOf(id);

/** E19: A's stack of `h` on the sweep trail whose reach is `speed(h)`, B 2 on the attacker. */
export const sweepBoard = (h: number): GameState => {
  const row = sweepRow(h);
  return place(2, 1, [{ owner: 0, arrows: row.trail }], [
    { owner: 0, heads: h, at: row.tip },
    { owner: 1, heads: 2, at: row.attacker },
  ]);
};

export type SweepRow = {
  readonly trail: readonly string[];
  readonly attacker: string;
  readonly tip: string;
  readonly t0: number;
};

export const sweepRow = (h: number): SweepRow => {
  if (h >= 2 && h <= 3) return { trail: SWEEP_D2, attacker: '-2,6,0', tip: '-1,6,2', t0: 425 };
  if (h >= 4 && h <= 7) return { trail: T4, attacker: '-2,4,0', tip: '-1,4,0', t0: 750 };
  if (h >= 8 && h <= 15) return { trail: T4b, attacker: '-2,5,0', tip: '-1,5,2', t0: 1175 };
  if (h === 16) return { trail: G2_TRAIL, attacker: '-2,10,0', tip: '-1,10,0', t0: 225 };
  throw new Error(`setup: sweep h ${String(h)} is outside 2…16`);
};

/** E7: G1 plus an A 8-stack on `-1,5,2` (already on T4). */
export const g1SecondTip = (): GameState =>
  place(2, 1, [{ owner: 0, arrows: T4 }], [
    ...g1Groups(4, true),
    { owner: 0, heads: 8, at: '-1,5,2' },
  ]);

/** E8: G1's A tip grown to 8, trail one arrow longer (`-1,8,2`). A rising threat. */
export const g1Rising = (): GameState =>
  place(2, 1, [{ owner: 0, arrows: ['-1,8,2', ...T4] }], g1Groups(8, true));

/** E14: G1 with the tip's spent steps and merge override set. The reading ignores both. */
export const g1SpentOverride = (): GameState =>
  place(2, 1, [{ owner: 0, arrows: T4 }], g1Groups(4, true, { spent: 3, speedOverride: 1 }));

export const headsAt = (state: GameState, id: string): number => state.groups.get(arrow(id))?.heads ?? 0;

export const played = (state: GameState, ...moves: readonly StepMove[]): GameState => {
  let at = state;
  for (const move of moves) {
    if (!rules.legalMoves(at).some((offered) => movesEqual(offered, move))) {
      throw new Error(`setup: illegal step ${String(move.from)} → ${String(move.exit)} ×${String(move.count)}`);
    }
    at = rules.apply(at, move);
  }
  return at;
};

export const sameStep = (move: { readonly from: ArrowId; readonly exit: ArrowId; readonly count: number }, from: string, exit: string, count: number): boolean =>
  move.from === arrow(from) && move.exit === arrow(exit) && move.count === count;

const shortId = (id: ArrowId): string => String(id).replace('tiling:a:', '');

export const moveText = (move: Move): string =>
  move.kind === 'endTurn' ? 'endTurn' : `${shortId(move.from)}→${shortId(move.exit)}×${String(move.count)}`;

export const planText = (moves: readonly Move[]): string => moves.map(moveText).join(', ');

// ---------------------------------------------------------------------------
// Oracle — Terms only
// ---------------------------------------------------------------------------

export type SpecPending = {
  readonly tip: ArrowId;
  readonly heads: number;
  readonly allowance: number;
  readonly reach: number;
  readonly arrows: number;
  readonly shares: number;
  readonly loot: number;
};

export type SpecRelief = {
  readonly enemy: PlayerId;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly followUp: boolean;
};

const spawnerBorders = (state: GameState): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const vertex of state.spawners.keys()) {
    for (const border of geometry.borderArrows(vertex)) out.add(String(border));
  }
  return out;
};

/** Won P85 race against one enemy: `raceAgainst(...) !== undefined`. */
export const specWonRace = (state: GameState, me: PlayerId, enemy: PlayerId): boolean => {
  const race = specRaceAgainst(state, me, enemy);
  return race !== undefined && race.turns <= race.enemyTurns;
};

export const specPendingCloses = (state: GameState, enemy: PlayerId): readonly SpecPending[] => {
  const trail = state.trails.get(enemy);
  if (trail === undefined || trail.size === 0) return [];
  const borders = spawnerBorders(state);
  const out: SpecPending[] = [];
  for (const tip of specTips(state, enemy)) {
    const group = state.groups.get(tip);
    if (group === undefined || group.heads < 1) continue;
    const allowance = speed(group.heads);
    const home = homewardPath(geometry, state, enemy, tip, allowance);
    if (home.distance > allowance) continue;
    const claimed = new Map<string, ArrowId>();
    for (const mark of trail) {
      if (state.territory.get(mark) !== enemy) claimed.set(String(mark), mark);
    }
    for (const mark of home.path) {
      if (state.territory.get(mark) !== enemy) claimed.set(String(mark), mark);
    }
    let shares = 0;
    for (const key of claimed.keys()) if (borders.has(key)) shares += 1;
    out.push({
      tip,
      heads: group.heads,
      allowance,
      reach: home.distance,
      arrows: claimed.size,
      shares,
      loot: loot(shares, claimed.size),
    });
  }
  return out.toSorted((a, b) => compareArrowIds(a.tip, b.tip));
};

export const specThreat = (state: GameState, enemy: PlayerId): number => {
  let best = 0;
  for (const pending of specPendingCloses(state, enemy)) best = Math.max(best, pending.loot);
  return best;
};

const followUpAgainst = (after: GameState, me: PlayerId, enemy: PlayerId): boolean =>
  specTips(after, enemy).length === 0 || specWonRace(after, me, enemy);

export const specRelief = (origin: GameState, after: GameState, me: PlayerId): readonly SpecRelief[] => {
  const out: SpecRelief[] = [];
  for (const enemy of origin.players) {
    if (enemy === me) continue;
    const before = specThreat(origin, enemy);
    if (before === 0) continue;
    const later = specThreat(after, enemy);
    const delta = Math.max(0, before - later);
    if (delta === 0) continue;
    out.push({ enemy, before, after: later, delta, followUp: followUpAgainst(after, me, enemy) });
  }
  return out;
};

/**
 * `weight × Σ w(E) × Δ(E) × f(E)` in `origin.players` order. `weight === 0`
 * returns 0 without reading `after` (D11).
 */
export const specCredit = (
  origin: GameState,
  after: GameState,
  me: PlayerId,
  config: DenyConfig = SPEC_DENY_CLOSE,
  rivalry: BotRivalry = BOT_RIVALRY,
): number => {
  if (config.weight === 0) return 0;
  const weights = leaderWeights(origin, me, materialOf(origin, shareValues(geometry, origin)), rivalry);
  let sum = 0;
  for (const enemy of origin.players) {
    if (enemy === me) continue;
    const before = specThreat(origin, enemy);
    if (before === 0) continue;
    const delta = Math.max(0, before - specThreat(after, enemy));
    if (delta === 0) continue;
    const factor = followUpAgainst(after, me, enemy) ? 1 : config.delayOnly;
    sum += (weights.get(enemy) ?? 1) * delta * factor;
  }
  return config.weight * sum;
};

export const specIsDenial = (reliefs: readonly SpecRelief[]): boolean => reliefs.some((row) => row.followUp);

/** Maps inserted in reverse order — invariant 9 / E16. */
export const reverseMaps = (state: GameState): GameState => ({
  ...state,
  groups: new Map([...state.groups].toReversed()),
  territory: new Map([...state.territory].toReversed()),
  trails: new Map(
    [...state.trails].toReversed().map(([player, marks]) => [player, new Set([...marks].toReversed())]),
  ),
  spawners: new Map([...state.spawners].toReversed()),
});

export const near = (got: number, expected: number, tol = 1e-4): boolean =>
  Math.abs(got - expected) <= tol;

/** Restore `BOT_DENY_CLOSE` even when `body` throws. The object is config, not frozen. */
export const withDenyConfig = (next: Partial<BotDenyClose>, body: () => void): void => {
  const config = BOT_DENY_CLOSE as { weight: number; delayOnly: number };
  const prev = { weight: config.weight, delayOnly: config.delayOnly };
  if (next.weight !== undefined) config.weight = next.weight;
  if (next.delayOnly !== undefined) config.delayOnly = next.delayOnly;
  try {
    body();
  } finally {
    config.weight = prev.weight;
    config.delayOnly = prev.delayOnly;
  }
};

const pin = (label: string, got: number, expected: number, tol = 0): void => {
  const ok = tol === 0 ? Object.is(got, expected) : near(got, expected, tol);
  if (!ok) throw new Error(`setup: ${label} oracle ${String(got)} !== spec ${String(expected)}`);
};

/**
 * The Fixtures table was measured on main. A disagreement here is a wrong board
 * or a wrong oracle, not a behaviour failure — throw before any scenario runs.
 */
export const assertFixtureOracle = (): void => {
  const attack = (id: BoardId, from: string, exit: string, count: number, credit: number, tol = 0): void => {
    const state = denyBoard(id);
    pin(`${id} credit`, specCredit(state, played(state, stepOf(from, exit, count)), state.activePlayer), credit, tol);
  };
  pin('G1 threat', specThreat(denyBoard('G1'), seatOf(denyBoard('G1'), 0)), 750);
  attack('G1', '-2,4,0', '-1,4,0', 1, 375);
  attack('G2', '-2,10,0', '-1,10,0', 1, 112.5);
  attack('G3', '-2,4,0', '-1,4,0', 1, 0);
  attack('G4', '-2,4,0', '-1,4,0', 1, 0);
  pin('G5 threat', specThreat(denyBoard('G5'), seatOf(denyBoard('G5'), 0)), 0);
  const g6 = denyBoard('G6');
  pin('G6 cut', specCredit(g6, played(g6, stepOf('-2,5,0', '-1,5,0', 1)), g6.activePlayer), 96.875);
  pin('G6 attack', specCredit(g6, played(g6, stepOf('-2,5,0', '-1,5,2', 1)), g6.activePlayer), 587.5);
  const g7 = denyBoard('G7');
  pin('G7 denial', specCredit(g7, played(g7, stepOf('-2,-2,0', '-1,-2,0', 1)), g7.activePlayer), 551.5521, 1e-4);
  pin('G7 delay', specCredit(g7, played(g7, stepOf('-2,2,0', '-1,2,1', 1)), g7.activePlayer), 100.8255, 1e-4);
  pin(
    'G7 both',
    specCredit(g7, played(g7, stepOf('-2,-2,0', '-1,-2,0', 1), stepOf('-2,2,0', '-1,2,1', 1)), g7.activePlayer),
    652.3775,
    1e-4,
  );
  pin('G9 threat', specThreat(denyBoard('G9'), seatOf(denyBoard('G9'), 0)), 0);
  attack('G10', '-2,5,0', '-1,5,0', 1, 87.5);
  attack('G11', '-2,4,0', '-1,4,0', 1, 93.75);
  attack('B1', '-2,4,0', '-1,4,0', 1, 587.5);
  for (const h of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) {
    const row = sweepRow(h);
    const state = sweepBoard(h);
    const delta = specRelief(state, played(state, stepOf(row.attacker, row.tip, 1)), state.activePlayer)[0]?.delta ?? 0;
    const relieved = h === 2 || h === 4 || h === 8 || h === 16;
    if ((delta > 0) !== relieved) throw new Error(`setup: E19 h=${String(h)} relief ${String(delta > 0)}`);
    pin(`E19 h=${String(h)} T0`, specThreat(state, seatOf(state, 0)), row.t0);
  }
};
