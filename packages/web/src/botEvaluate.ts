/**
 * Heuristic evaluate + mobility (P53). Adapter only — not a game rule.
 *
 * Lives here so search can score terminals without importing `evaluate` from
 * `opponent`. That import would cycle through evaluate once `playBotTurn`
 * calls `chooseTurnBeam`. A remaining cycle (`botSearch` → `chooseMove` in
 * `opponent`) is greedy-only and ESM-stable.
 * Search talks to the engine only through `RulesPort`.
 */

import { speed } from '@conquarrow/contracts';
import { BOT_RIVALRY, leaderWeights, materialOf, shareValues, type BotRivalry } from './botRivalry';
import type {
  ArrowId,
  GameState,
  GeometryPort,
  PlayerId,
  RulesPort,
} from '@conquarrow/contracts';

export const MOBILITY_SCALE = 16;

const DIST_CAP = 16;

const headsOf = (state: GameState, player: PlayerId): number => {
  let n = 0;
  for (const group of state.groups.values()) if (group.owner === player) n += group.heads;
  return n;
};

const territoryOf = (state: GameState, player: PlayerId): number => {
  let n = 0;
  for (const owner of state.territory.values()) if (owner === player) n += 1;
  return n;
};

const trailOf = (state: GameState, player: PlayerId): number =>
  state.trails.get(player)?.size ?? 0;

/** Rises with trail length — bias toward returning / claiming, not toward passing. */
export const closeUrgency = (trailLen: number): number => {
  if (trailLen <= 2) return 0;
  return Math.min(100, (trailLen - 2) * 12);
};

export type HomewardPath = {
  readonly distance: number;
  readonly landing: ArrowId | undefined;
  readonly path: readonly ArrowId[];
};

const reconstructHomeward = (
  cameFrom: ReadonlyMap<string, ArrowId>,
  start: ArrowId,
  last: ArrowId,
): ArrowId[] => {
  const rev: ArrowId[] = [last];
  let cur = last;
  while (cur !== start) {
    const prev = cameFrom.get(String(cur));
    if (prev === undefined) break;
    rev.push(prev);
    cur = prev;
  }
  return rev.toReversed();
};

/**
 * Grain BFS from `start` to the first arrow satisfying `isGoal`. The frontier
 * follows geometry order; `seen` is membership only, never ordering.
 * `path` is start through the predecessor (excludes the landing).
 */
const grainSearch = (
  geometry: GeometryPort,
  start: ArrowId,
  isGoal: (arrow: ArrowId) => boolean,
  cap: number,
): HomewardPath => {
  if (isGoal(start)) {
    return { distance: 0, landing: start, path: [] };
  }
  const seen = new Set<string>([String(start)]);
  const cameFrom = new Map<string, ArrowId>();
  let frontier: ArrowId[] = [start];
  for (let d = 1; d <= cap; d += 1) {
    const next: ArrowId[] = [];
    for (const arrow of frontier) {
      for (const exit of geometry.outArrows(geometry.target(arrow))) {
        const key = String(exit);
        if (seen.has(key)) continue;
        if (isGoal(exit)) {
          return {
            distance: d,
            landing: exit,
            path: reconstructHomeward(cameFrom, start, arrow),
          };
        }
        seen.add(key);
        cameFrom.set(key, arrow);
        next.push(exit);
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return { distance: cap + 1, landing: undefined, path: [start] };
};

/**
 * Grain BFS from `start` to the first own-territory arrow (or the first arrow
 * of `home`, when given). {@link distanceToTerritory} is this search's distance.
 */
export const homewardPath = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  start: ArrowId,
  cap = DIST_CAP,
  home?: ReadonlySet<string>,
): HomewardPath =>
  grainSearch(
    geometry,
    start,
    home === undefined
      ? (arrow) => state.territory.get(arrow) === me
      : (arrow) => home.has(String(arrow)),
    cap,
  );

/**
 * P80: grain distance from `start` to the nearest arrow **not** in `me`'s
 * territory — how far an interior stack is from its territory's edge. `0` when
 * `start` is not own territory; `cap + 1` when no edge is within `cap`.
 */
export const edgeDistance = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  start: ArrowId,
  cap = DIST_CAP,
): number =>
  grainSearch(geometry, start, (arrow) => state.territory.get(arrow) !== me, cap).distance;

/**
 * Shortest path length along out-arrows to an arrow of `me`'s territory.
 * Movement must follow the grain, so this is the real "how far to a close".
 */
export const distanceToTerritory = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  start: ArrowId,
  cap = DIST_CAP,
): number => homewardPath(geometry, state, me, start, cap).distance;

/** Grain BFS distance from start to goal (out-arrows only). */
export const grainDistance = (
  geometry: GeometryPort,
  start: ArrowId,
  goal: ArrowId,
  cap: number,
): number => grainDistanceToAny(geometry, start, [goal], cap);

/** Grain BFS distance from start to the nearest of `goals`. */
export const grainDistanceToAny = (
  geometry: GeometryPort,
  start: ArrowId,
  goals: readonly ArrowId[],
  cap: number,
): number => {
  const want = new Set(goals.map((arrow) => String(arrow)));
  if (want.has(String(start))) return 0;
  if (want.size === 0) return cap + 1;
  const seen = new Set<string>([String(start)]);
  let frontier: ArrowId[] = [start];
  for (let d = 1; d <= cap; d += 1) {
    const next: ArrowId[] = [];
    for (const arrow of frontier) {
      for (const exit of geometry.outArrows(geometry.target(arrow))) {
        const key = String(exit);
        if (seen.has(key)) continue;
        if (want.has(key)) return d;
        seen.add(key);
        next.push(exit);
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return cap + 1;
};

/**
 * P81 decision 3: grain BFS distance from the nearest of `starts` to the nearest
 * of `goals` — one multi-source search equal to the minimum over `starts` of
 * {@link grainDistanceToAny} with the same goals and cap (`cap + 1` when none
 * is within `cap`, or when `starts` or `goals` is empty).
 */
export const grainDistanceFromAny = (
  geometry: GeometryPort,
  starts: readonly ArrowId[],
  goals: readonly ArrowId[],
  cap: number,
): number => {
  const want = new Set(goals.map((arrow) => String(arrow)));
  if (want.size === 0) return cap + 1;
  if (starts.some((start) => want.has(String(start)))) return 0;
  const seen = new Set<string>(starts.map((start) => String(start)));
  let frontier: readonly ArrowId[] = starts;
  for (let d = 1; d <= cap && frontier.length > 0; d += 1) {
    const next: ArrowId[] = [];
    for (const arrow of frontier) {
      for (const exit of geometry.outArrows(geometry.target(arrow))) {
        const key = String(exit);
        if (seen.has(key)) continue;
        if (want.has(key)) return d;
        seen.add(key);
        next.push(exit);
      }
    }
    frontier = next;
  }
  return cap + 1;
};

const stackShapeScore = (state: GameState, me: PlayerId, rules: RulesPort): number => {
  let score = 0;
  const steppable = new Set<ArrowId>();
  for (const m of rules.legalMoves(state)) {
    if (m.kind === 'step') steppable.add(m.from);
  }
  for (const [arrow, group] of state.groups) {
    if (group.owner !== me) continue;
    if (group.heads === 2) score += 45;
    else if (group.heads === 1) {
      score -= 18;
      const canAct = group.spent < speed(1) && steppable.has(arrow);
      const onTrail = state.trails.get(me)?.has(arrow) ?? false;
      if (!canAct && onTrail) score -= 90;
      else if (onTrail) score -= 35;
    } else if (group.heads === 3) score += 6;
    else if (group.heads >= 4) score += 18;
  }
  return score;
};

const seated = (state: GameState, owner: PlayerId): GameState =>
  state.activePlayer === owner ? state : { ...state, activePlayer: owner };

/**
 * Distinct legal step exits from each occupied arrow, as if that group's owner
 * were to move. `legalMoves` is the active seat's list, so boxing an enemy is
 * invisible unless we reseat. The sum is commutative — Map iteration is only
 * a bag of counts.
 */
const mobilityScore = (state: GameState, me: PlayerId, rules: RulesPort): number => {
  const exitsByFrom = new Map<string, number>();
  for (const owner of state.players) {
    let ownsGroup = false;
    for (const group of state.groups.values()) {
      if (group.owner === owner) {
        ownsGroup = true;
        break;
      }
    }
    if (!ownsGroup) continue;
    const fromExits = new Map<string, Set<string>>();
    for (const move of rules.legalMoves(seated(state, owner))) {
      if (move.kind !== 'step') continue;
      const from = String(move.from);
      const bucket = fromExits.get(from) ?? new Set<string>();
      bucket.add(String(move.exit));
      fromExits.set(from, bucket);
    }
    for (const [from, exits] of fromExits) {
      exitsByFrom.set(from, exits.size);
    }
  }
  let mobility = 0;
  for (const [arrow, group] of state.groups) {
    const sign = group.owner === me ? 1 : -1;
    const exits = exitsByFrom.get(String(arrow)) ?? 0;
    mobility += sign * group.heads * exits;
  }
  return MOBILITY_SCALE * mobility;
};

export type EnemyTotals = {
  readonly heads: number;
  readonly territory: number;
  readonly trail: number;
  readonly shares: number;
};

/**
 * P110: the enemy side of {@link evaluate} — each enemy's heads, territory
 * arrows, trail arrows and share value, times that enemy's weight (absent = 1).
 */
export const enemyTotals = (
  state: GameState,
  me: PlayerId,
  shareValue: ReadonlyMap<PlayerId, number>,
  weight: ReadonlyMap<PlayerId, number>,
): EnemyTotals => {
  // Whole counts per seat first (exact in any map order), then one weighted
  // float sum in `state.players` order, so two copies of a board score alike.
  const heads = new Map<PlayerId, number>();
  for (const group of state.groups.values()) {
    heads.set(group.owner, (heads.get(group.owner) ?? 0) + group.heads);
  }
  const land = new Map<PlayerId, number>();
  for (const owner of state.territory.values()) land.set(owner, (land.get(owner) ?? 0) + 1);
  const totals = { heads: 0, territory: 0, trail: 0, shares: 0 };
  for (const player of state.players) {
    if (player === me) continue;
    const w = weight.get(player) ?? 1;
    totals.heads += (heads.get(player) ?? 0) * w;
    totals.territory += (land.get(player) ?? 0) * w;
    totals.trail += (state.trails.get(player)?.size ?? 0) * w;
    totals.shares += (shareValue.get(player) ?? 0) * w;
  }
  return totals;
};

export const evaluate = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  rules?: RulesPort,
  rivalry: BotRivalry = BOT_RIVALRY,
): number => {
  if (state.winner === me) return 1_000_000;
  if (state.winner !== undefined) return -1_000_000;

  // P110: enemy heads, territory, trail and shares are weighted by that enemy's
  // lead (one live enemy weighs 1; starvation clocks are not), and a share is
  // worth its spawner's force over the board mean.
  const shareValue = shareValues(geometry, state, rivalry);
  const weight = leaderWeights(state, me, materialOf(state, shareValue), rivalry);
  const enemy = enemyTotals(state, me, shareValue, weight);
  const enemyHeads = enemy.heads;
  const territory = territoryOf(state, me);
  const enemyTerritory = enemy.territory;
  const trail = trailOf(state, me);
  const enemyTrail = enemy.trail;
  const shares = shareValue.get(me) ?? 0;
  const enemyShares = enemy.shares;

  // P36: starvation is per seat. Every enemy clock is good for us, ours is bad.
  // Read through `players`, never the map's own key order.
  let domination = 0;
  for (const player of state.players) {
    const streak = state.starvationStreaks.get(player) ?? 0;
    domination += player === me ? -streak * 200 : streak * 200;
  }

  let tipPressure = 0;
  for (const [arrow, group] of state.groups) {
    if (group.owner !== me) continue;
    if (!(state.trails.get(me)?.has(arrow) ?? false)) continue;
    tipPressure += distanceToTerritory(geometry, state, me, arrow);
  }
  const urgency = closeUrgency(trail);
  const tipTerm = -tipPressure * (5 + Math.floor(urgency / 16));

  const shape = rules === undefined ? 0 : stackShapeScore(state, me, rules);
  const mobility = rules === undefined ? 0 : mobilityScore(state, me, rules);

  return (
    headsOf(state, me) * 120 -
    enemyHeads * 120 +
    territory * 25 -
    enemyTerritory * 18 +
    shares * 100 -
    enemyShares * 90 +
    // Open trail is a cut surface once long — but never so toxic we prefer idling.
    trail * 1 -
    enemyTrail * 8 +
    tipTerm +
    domination +
    shape +
    mobility
  );
};
