/**
 * P110 — the heuristic seat resists the leader snowball. Adapter only — not a
 * game rule. Two readings of one board:
 *
 * - {@link shareValues}: each seat's spawner shares weighted by the force of
 *   the spawner they border, relative to the mean force on this board. Read
 *   from `state.spawners`, never from a band table.
 * - {@link leaderWeights}: a per-enemy weight that rises with that enemy's
 *   material lead over the mean of the live enemies, and is
 *   normalised so the live enemies' weights sum to their count. One live enemy
 *   always weighs 1.
 *
 * Pure: no clocks, no RNG, no I/O. Every ordered walk goes through
 * `state.players` or a sorted key.
 */

import type { GameState, GeometryPort, PlayerId } from '@conquarrow/contracts';
import { compareVertices } from '@conquarrow/rules-core';

/** Bot weights (not balance values). `{ leaderPull: 0, shareForce: 0, attackOdds: false }` is the pre-P110 seat. */
export type BotRivalry = {
  /** k in `1 + k·max(0, material/mean − 1)`. */
  readonly leaderPull: number;
  /** 0 = a share is one share; 1 = a share is its spawner's force over the board's mean force. */
  readonly shareForce: number;
  /** An `attack` finding only when the (deterministic) fight costs the defender's seat more heads than ours. */
  readonly attackOdds: boolean;
};

export const BOT_RIVALRY: BotRivalry = { leaderPull: 2, shareForce: 1, attackOdds: true };

/**
 * P114 D6. Provisional starting values, tunable config, never hardcoded in the
 * reading. `weight: 0` is the pre-P114 seat, bit for bit.
 */
export type BotDenyClose = {
  readonly weight: number;
  readonly delayOnly: number;
};

export const BOT_DENY_CLOSE: BotDenyClose = { weight: 0.5, delayOnly: 0.25 };

/** The own-side weights of `evaluate`; material reuses them, no new constant. */
export const MATERIAL_WEIGHTS = { heads: 120, territory: 25, shares: 100 } as const;

/** Share value per seat, keyed by exactly `state.players` in that order. A seat with no share holds 0. */
export const shareValues = (
  geometry: GeometryPort,
  state: GameState,
  rivalry: BotRivalry = BOT_RIVALRY,
): ReadonlyMap<PlayerId, number> => {
  const out = new Map<PlayerId, number>();
  for (const player of state.players) out.set(player, 0);
  // Float sums depend on their order, so spawners are walked by vertex id, never by
  // map insertion: two copies of one board must score bit-identically.
  const spawners = [...state.spawners].toSorted(([a], [b]) => compareVertices(a, b));
  let forceSum = 0;
  for (const [, spawner] of spawners) forceSum += spawner.force.num / spawner.force.den;
  const meanForce = forceSum / spawners.length;
  for (const [vertex, spawner] of spawners) {
    // A board whose spawners all have force 0 has no mean to compare against.
    const relative = meanForce > 0 ? spawner.force.num / spawner.force.den / meanForce : 1;
    const value = 1 - rivalry.shareForce + rivalry.shareForce * relative;
    // Every border of one spawner adds the same `value`, so their order is a bag.
    for (const arrow of geometry.borderArrows(vertex)) {
      // Only seats are keyed. An unowned arrow reads `get(undefined)`, which is
      // undefined like a non-seat owner, so neither adds anything.
      const owner = state.territory.get(arrow) as PlayerId;
      const had = out.get(owner);
      if (had !== undefined) out.set(owner, had + value);
    }
  }
  return out;
};

/** `120·heads + 25·territory + 100·shareValue` per seat. */
export const materialOf = (
  state: GameState,
  shares: ReadonlyMap<PlayerId, number>,
): ReadonlyMap<PlayerId, number> => {
  const heads = new Map<PlayerId, number>();
  const territory = new Map<PlayerId, number>();
  for (const group of state.groups.values()) {
    heads.set(group.owner, (heads.get(group.owner) ?? 0) + group.heads);
  }
  for (const owner of state.territory.values()) {
    territory.set(owner, (territory.get(owner) ?? 0) + 1);
  }
  const out = new Map<PlayerId, number>();
  for (const player of state.players) {
    out.set(
      player,
      MATERIAL_WEIGHTS.heads * (heads.get(player) ?? 0) +
        MATERIAL_WEIGHTS.territory * (territory.get(player) ?? 0) +
        MATERIAL_WEIGHTS.shares * (shares.get(player) ?? 0),
    );
  }
  return out;
};

/**
 * Weight per enemy of `me` (every seat but `me`, in `state.players` order). Live = material > 0. The mean is over the live
 * enemies only, so `me`'s own material never moves a weight. A dead enemy, or
 * every enemy when `me` faces at most one live enemy, weighs 1.
 */
export const leaderWeights = (
  state: GameState,
  me: PlayerId,
  material: ReadonlyMap<PlayerId, number>,
  rivalry: BotRivalry = BOT_RIVALRY,
): ReadonlyMap<PlayerId, number> => {
  const out = new Map<PlayerId, number>();
  const enemies = state.players.filter(
    (player) => player !== me && (material.get(player) ?? 0) > 0,
  );
  for (const player of state.players) if (player !== me) out.set(player, 1);
  // One live enemy needs no branch: its raw weight is 1 + k·max(0, m/m − 1) = 1,
  // and n·r/Σr = 1. No live enemy leaves every weight at 1.
  let total = 0;
  for (const player of enemies) total += material.get(player) ?? 0;
  const mean = total / enemies.length;
  const raw = enemies.map(
    (player) =>
      [player, 1 + rivalry.leaderPull * Math.max(0, (material.get(player) ?? 0) / mean - 1)] as const,
  );
  let rawSum = 0;
  for (const [, r] of raw) rawSum += r;
  for (const [player, r] of raw) out.set(player, (enemies.length * r) / rawSum);
  return out;
};
