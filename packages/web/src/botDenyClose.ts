/**
 * P114 — how much of an enemy's next-turn close a step takes away.
 * Adapter only. Pure: no clock, no RNG, no I/O, no rules port.
 *
 * One reading: threat before and after. No special case for stack size.
 * Tips walk in arrow-id order, enemies in `state.players` order, spawner
 * borders as a set built once per pending-close call.
 */

import { speed } from '@conquarrow/contracts';
import type { ArrowId, GameState, GeometryPort, PlayerId } from '@conquarrow/contracts';
import { loot } from './botClose';
import { homewardPath } from './botEvaluate';
import { BOT_DENY_CLOSE, BOT_RIVALRY, leaderWeights, materialOf, shareValues } from './botRivalry';
import type { BotDenyClose, BotRivalry } from './botRivalry';
import { raceAgainst } from './botTempo';

export type PendingClose = {
  readonly tip: ArrowId;
  readonly heads: number;
  readonly allowance: number;
  readonly reach: number;
  readonly arrows: number;
  readonly shares: number;
  readonly loot: number;
};

export type CloseRelief = {
  readonly enemy: PlayerId;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly followUp: boolean;
};

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const compareArrows = (a: ArrowId, b: ArrowId): number => compareIds(String(a), String(b));

/** Groups of `player` standing on `player`'s own non-empty trail, arrow-id order. */
const tipsOf = (state: GameState, player: PlayerId): readonly ArrowId[] => {
  const trail = state.trails.get(player);
  if (
    trail === undefined ||
    // Stryker disable next-line ConditionalExpression: an empty trail adds no tip, so the loop still returns []
    trail.size === 0
  )
    return [];
  const tips: ArrowId[] = [];
  for (const [arrow, group] of state.groups) {
    if (group.owner === player && trail.has(arrow)) tips.push(arrow);
  }
  return tips.toSorted(compareArrows);
};

/** Border arrows of every spawner on this board. Membership only — built once per call. */
const spawnerBorders = (geometry: GeometryPort, state: GameState): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const vertex of state.spawners.keys()) {
    for (const border of geometry.borderArrows(vertex)) out.add(String(border));
  }
  return out;
};

const addUnowned = (
  claimed: Set<string>,
  state: GameState,
  enemy: PlayerId,
  marks: Iterable<ArrowId>,
): void => {
  for (const mark of marks) {
    if (state.territory.get(mark) !== enemy) claimed.add(String(mark));
  }
};

const claimOf = (
  state: GameState,
  enemy: PlayerId,
  trail: ReadonlySet<ArrowId>,
  path: readonly ArrowId[],
  borders: ReadonlySet<string>,
): { readonly arrows: number; readonly shares: number } => {
  const claimed = new Set<string>();
  addUnowned(claimed, state, enemy, trail);
  addUnowned(claimed, state, enemy, path);
  let shares = 0;
  for (const key of claimed) if (borders.has(key)) shares += 1;
  return { arrows: claimed.size, shares };
};

type ClaimCtx = {
  readonly state: GameState;
  readonly enemy: PlayerId;
  readonly trail: ReadonlySet<ArrowId>;
  readonly borders: ReadonlySet<string>;
};

const pendingOf = (
  geometry: GeometryPort,
  ctx: ClaimCtx,
  tip: ArrowId,
): PendingClose | undefined => {
  const group = ctx.state.groups.get(tip);
  // Stryker disable next-line ConditionalExpression: tipsOf only yields an arrow that has a group, so `if (false)` still reaches the heads check. `if (true)` drops every pending close, the same outcome as `!==`, which the tip list kills. Stryker cannot disable one replacement of this mutator.
  if (group === undefined) return undefined;
  if (group.heads < 1) return undefined;
  const allowance = speed(group.heads);
  const home = homewardPath(geometry, ctx.state, ctx.enemy, tip, allowance);
  if (home.distance > allowance) return undefined;
  const claim = claimOf(ctx.state, ctx.enemy, ctx.trail, home.path, ctx.borders);
  return {
    tip,
    heads: group.heads,
    allowance,
    reach: home.distance,
    arrows: claim.arrows,
    shares: claim.shares,
    loot: loot(claim.shares, claim.arrows),
  };
};

export const pendingCloses = (
  geometry: GeometryPort,
  state: GameState,
  enemy: PlayerId,
): readonly PendingClose[] => {
  const trail = state.trails.get(enemy);
  if (trail === undefined) return [];
  // Stryker disable next-line ConditionalExpression: an empty trail has no pending close; tipsOf returns [] either way. `if (true)` returns [] for every trail, the same outcome as the `!==` mutant, which C1's pendingCloses assertions kill. Stryker cannot disable one replacement of this mutator.
  if (trail.size === 0) return [];
  const ctx: ClaimCtx = { state, enemy, trail, borders: spawnerBorders(geometry, state) };
  const out: PendingClose[] = [];
  for (const tip of tipsOf(state, enemy)) {
    const pending = pendingOf(geometry, ctx, tip);
    if (pending !== undefined) out.push(pending);
  }
  return out.toSorted((a, b) => compareArrows(a.tip, b.tip));
};

export const closeThreat = (geometry: GeometryPort, state: GameState, enemy: PlayerId): number => {
  let best = 0;
  for (const pending of pendingCloses(geometry, state, enemy)) {
    best = Math.max(best, pending.loot);
  }
  return best;
};

/**
 * T(state, E) for every enemy of `me` with a pending close, in `state.players`
 * order. Findings computes this once per call and threads it through
 * {@link closeReliefOf} so a step scan does not reread the origin (D11).
 */
export const closeThreatsOf = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
): ReadonlyMap<PlayerId, number> => {
  const out = new Map<PlayerId, number>();
  for (const enemy of state.players) {
    if (enemy === me) continue;
    const threat = closeThreat(geometry, state, enemy);
    if (threat > 0) out.set(enemy, threat);
  }
  return out;
};

/** No tip left, or P85's race against that enemy is won. Only called when Δ > 0. */
const hasFollowUp = (
  geometry: GeometryPort,
  after: GameState,
  me: PlayerId,
  enemy: PlayerId,
): boolean => tipsOf(after, enemy).length === 0 || raceAgainst(geometry, after, me, enemy) !== undefined;

/**
 * Relief for enemies already known to threaten at the origin. Enemies absent
 * from `before` are not read on `after` (D11).
 */
export const closeReliefOf = (
  geometry: GeometryPort,
  after: GameState,
  me: PlayerId,
  before: ReadonlyMap<PlayerId, number>,
): readonly CloseRelief[] => {
  const out: CloseRelief[] = [];
  for (const [enemy, prior] of before) {
    const later = closeThreat(geometry, after, enemy);
    const delta = Math.max(0, prior - later);
    if (delta === 0) continue;
    out.push({
      enemy,
      before: prior,
      after: later,
      delta,
      followUp: hasFollowUp(geometry, after, me, enemy),
    });
  }
  return out;
};

export const closeRelief = (
  geometry: GeometryPort,
  origin: GameState,
  after: GameState,
  me: PlayerId,
): readonly CloseRelief[] => closeReliefOf(geometry, after, me, closeThreatsOf(geometry, origin, me));

type CreditArgs = {
  readonly geometry: GeometryPort;
  readonly origin: GameState;
  readonly after: GameState;
  readonly me: PlayerId;
  readonly threats: ReadonlyMap<PlayerId, number>;
  readonly config: BotDenyClose;
  readonly rivalry: BotRivalry;
};

const creditOf = (args: CreditArgs): number => {
  const weights = leaderWeights(
    args.origin,
    args.me,
    materialOf(args.origin, shareValues(args.geometry, args.origin)),
    args.rivalry,
  );
  let sum = 0;
  for (const row of closeReliefOf(args.geometry, args.after, args.me, args.threats)) {
    const factor = row.followUp ? 1 : args.config.delayOnly;
    sum += (weights.get(row.enemy) ?? 1) * row.delta * factor;
  }
  return args.config.weight * sum;
};

export const denyCloseCredit = (
  geometry: GeometryPort,
  origin: GameState,
  after: GameState,
  me: PlayerId,
  config: BotDenyClose = BOT_DENY_CLOSE,
  rivalry: BotRivalry = BOT_RIVALRY,
): number => {
  if (config.weight === 0) return 0;
  const threats = closeThreatsOf(geometry, origin, me);
  // Stryker disable next-line ConditionalExpression: an empty threat map makes creditOf return 0 without reading after, so `if (false)` is the same credit. `if (true)` drops every credit, the same outcome as `!==`, which a non-zero credit kills. Stryker cannot disable one replacement of this mutator.
  if (threats.size === 0) return 0;
  return creditOf({ geometry, origin, after, me, threats, config, rivalry });
};

export const isDenial = (reliefs: readonly CloseRelief[]): boolean =>
  reliefs.some((row) => row.followUp);

const reliefTag = (row: CloseRelief): string =>
  `${row.followUp ? 'denies_close' : 'delays_close'}:${String(row.enemy)}`;

export const closeReliefTags = (reliefs: readonly CloseRelief[]): readonly string[] =>
  reliefs.map(reliefTag);
