/**
 * Pure BYOK offer text (P92).
 *
 * One builder. No React, no fetch, no clock, no Math.random. The web seat's
 * HTTP call to a model stays in web. `offerText` is a function of state and
 * seat: fresh target locks, no plan echo.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

import type {
  ArrowId,
  GameState,
  GeometryPort,
  Move,
  PlayerId,
  RulesPort,
  Spawner,
  StepMove,
  VertexId,
} from '@conquarrow/contracts';
import { movesEqual, speed } from '@conquarrow/contracts';
import type { Group } from '@conquarrow/contracts';
import { makeTiling } from '@conquarrow/geometry-tiling';
import { compareArrows, compareVertices, makeRules } from '@conquarrow/rules-core';
import { chooseMove, closeUrgency, distanceToTerritory } from '../../web/src/opponent';
import { edgeDistance } from '../../web/src/botEvaluate';
import { closeRelief, closeReliefTags } from '../../web/src/botDenyClose';
import type { ReplyEntry } from './parse';
import { aboutHeadLines, aboutHistoryLines, type OfferAbout } from './about';
import { combatClause, exitOwnerTag } from './combat-preview';
import { COMBAT_PREVIEW_LEGEND, EXIT_OWNER_LEGEND } from './teaching';

const MAX_LISTED_ARROWS = 24;

/** D12. A board fact, appended to the LEGAL_MOVES legend. Independent of BOT_DENY_CLOSE. */
const DENY_CLOSE_LEGEND =
  ' denies_close:<seat>: that seat could close next turn and cannot after this step, and you can reach its trail before it closes later; delays_close:<seat>: it cannot close next turn after this step, but you cannot reach its trail before it closes later.';

/** P108 D6: every index of one reply refers to the same offer. */
export const BATCH_RULE =
  'Batch rule: an integer is a row of this offer; rows start where stacks stand now, and earlier steps in the reply do not update them. To walk a stack on from where it landed, give the step itself: {"from":"<arrow>","exit":"<arrow>","count":n}. Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.';
/**
 * Keep the board summary small — huge spawner dumps make models restate state until max_tokens.
 * Caps tier-1 rows only: a vertex incident to the seat's stacks or offer is always listed (P75).
 */
const MAX_SPAWNER_ROWS = 12;

/** A locked target the web seat may pass. Fresh locks are the empty list. */
export interface OfferTarget {
  readonly from: ArrowId;
  readonly goal: ArrowId;
  readonly move: { readonly exit: ArrowId };
}

const onTarget = (move: StepMove, targets: readonly OfferTarget[]): boolean =>
  targets.some(
    (target) =>
      move.from === target.from &&
      (move.exit === target.move.exit || move.exit === target.goal),
  );

/**
 * Moves shown to the model: engine `legalMoves` filtered to steps, same order.
 * `endTurn` is a flag on the reply, never an offer index.
 */
export const movesForLlm = (moves: readonly Move[]): readonly Move[] =>
  moves.filter((move): move is StepMove => move.kind === 'step');

const sortIds = (ids: readonly string[]): string[] =>
  [...ids].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const truncateIds = (ids: readonly string[]): { ids: string[]; truncated: boolean } => {
  const sorted = sortIds(ids);
  if (sorted.length <= MAX_LISTED_ARROWS) return { ids: sorted, truncated: false };
  return { ids: sorted.slice(0, MAX_LISTED_ARROWS), truncated: true };
};

const forceKey = (f: { readonly num: number; readonly den: number }): string =>
  `${String(f.num)}/${String(f.den)}`;

export type SpawnerRow = {
  readonly vertex: string;
  readonly force: string;
  readonly held: Record<string, number>;
  readonly unclaimed: number;
};

export type GroupRow = {
  readonly arrow: string;
  readonly owner: string;
  readonly heads: number;
  readonly spent: number;
  readonly speed: number;
  readonly speedOverride?: number;
};

const incidentArrows = (
  state: GameState,
  me: PlayerId,
  offer: readonly Move[] | undefined,
): ReadonlySet<ArrowId> => {
  const arrows = new Set<ArrowId>();
  for (const [arrow, group] of state.groups) {
    if (group.owner === me) arrows.add(arrow);
  }
  if (offer === undefined) return arrows;
  for (const move of offer) {
    if (move.kind === 'step') arrows.add(move.exit);
  }
  return arrows;
};

/**
 * A spawner's shares: which seat holds how many of its 3 bordering arrows as
 * territory, and how many no one holds. Keys in bordering-arrow order.
 */
export const spawnerShares = (
  geometry: GeometryPort,
  state: GameState,
  vertex: VertexId,
): { readonly held: Record<string, number>; readonly unclaimed: number } => {
  const held: Record<string, number> = {};
  let unclaimed = 0;
  for (const arrow of [...geometry.borderArrows(vertex)].toSorted(compareArrows)) {
    const owner = state.territory.get(arrow);
    if (owner === undefined) {
      unclaimed += 1;
      continue;
    }
    held[String(owner)] = (held[String(owner)] ?? 0) + 1;
  }
  return { held, unclaimed };
};

/** One `STATE_JSON.spawners` row. */
export const spawnerRow = (
  geometry: GeometryPort,
  state: GameState,
  vertex: VertexId,
  spawner: Spawner,
): SpawnerRow => ({
  vertex: String(vertex),
  force: forceKey(spawner.force),
  ...spawnerShares(geometry, state, vertex),
});

/** Every spawner, sorted by vertex id. */
export const spawnerEntries = (state: GameState): [VertexId, Spawner][] =>
  [...state.spawners.entries()].toSorted((a, b) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0,
  );

const isInteresting = (row: SpawnerRow, me: PlayerId): boolean => {
  const seats = Object.keys(row.held).length;
  const mine = (row.held[String(me)] ?? 0) > 0;
  const contested = seats > 1 || (row.unclaimed > 0 && seats > 0);
  return mine || contested || row.unclaimed === 3;
};

const pickSpawnerRows = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  offer: readonly Move[] | undefined,
  shareCounts: Record<string, number>,
): SpawnerRow[] => {
  const incident = incidentArrows(state, me, offer);
  const interesting: (SpawnerRow & { readonly tier: 0 | 1 })[] = [];
  for (const [vertex, spawner] of spawnerEntries(state)) {
    const row = spawnerRow(geometry, state, vertex, spawner);
    for (const [key, n] of Object.entries(row.held)) shareCounts[key] = (shareCounts[key] ?? 0) + n;
    if (!isInteresting(row, me)) continue;
    const touches = geometry.borderArrows(vertex).some((arrow) => incident.has(arrow));
    interesting.push({ ...row, tier: touches ? 0 : 1 });
  }
  interesting.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.vertex < b.vertex ? -1 : a.vertex > b.vertex ? 1 : 0;
  });
  // P75 Decision 10: tier 0 is never capped; tier 1 fills only while below the cap.
  const tierZero = interesting.filter((row) => row.tier === 0).length;
  const shown = Math.max(tierZero, MAX_SPAWNER_ROWS);
  return interesting.slice(0, shown).map(({ vertex, force, held, unclaimed }) => ({
    vertex,
    force,
    held,
    unclaimed,
  }));
};

/** One `STATE_JSON.groups` row per stack, sorted by arrow id. */
export const groupRows = (state: GameState): GroupRow[] =>
  [...state.groups.entries()]
    .map(([arrow, g]) => ({
      arrow: String(arrow),
      owner: String(g.owner),
      heads: g.heads,
      spent: g.spent,
      speed: speed(g.heads),
      ...(g.speedOverride !== undefined ? { speedOverride: g.speedOverride } : {}),
    }))
    .toSorted((a, b) => (a.arrow < b.arrow ? -1 : a.arrow > b.arrow ? 1 : 0));

/** Compact, JSON-serializable view for the prompt — not a rules DTO. */
export const snapshotForPrompt = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  offer?: readonly Move[],
): unknown => {
  const groups = groupRows(state);

  const trails: Record<string, { count: number; sample: string[]; truncated: boolean }> = {};
  for (const [player, set] of state.trails) {
    const listed = truncateIds([...set].map(String));
    trails[String(player)] = {
      count: set.size,
      sample: listed.ids,
      truncated: listed.truncated,
    };
  }

  const territoryCounts: Record<string, number> = {};
  for (const owner of state.territory.values()) {
    const key = String(owner);
    territoryCounts[key] = (territoryCounts[key] ?? 0) + 1;
  }
  const orderedCounts: Record<string, number> = {};
  for (const key of Object.keys(territoryCounts).sort()) {
    const count = territoryCounts[key];
    if (count !== undefined) orderedCounts[key] = count;
  }

  const shareCounts: Record<string, number> = {};
  for (const p of state.players) shareCounts[String(p)] = 0;
  const interestingSpawners = pickSpawnerRows(geometry, state, me, offer, shareCounts);

  return {
    me: String(me),
    players: state.players.map(String),
    activePlayer: String(state.activePlayer),
    winner: state.winner === undefined ? null : String(state.winner),
    starvationStreaks: state.players.map((player) => ({
      player: String(player),
      streak: state.starvationStreaks.get(player) ?? 0,
    })),
    dominationN: state.dominationN,
    groups,
    trails,
    territoryCounts: orderedCounts,
    shareCounts,
    spawnerCount: state.spawners.size,
    spawnersShown: interestingSpawners.length,
    spawners: interestingSpawners,
  };
};

const territoryCount = (state: GameState, player: PlayerId): number => {
  let n = 0;
  for (const owner of state.territory.values()) if (owner === player) n += 1;
  return n;
};

const shareCount = (
  geometry: GeometryPort,
  state: GameState,
  player: PlayerId,
): number => {
  let n = 0;
  for (const vertex of state.spawners.keys()) {
    for (const arrow of geometry.borderArrows(vertex)) {
      if (state.territory.get(arrow) === player) n += 1;
    }
  }
  return n;
};

/** Exit shares a movement point with an enemy-trail arrow (origin/target only). */
const nearTrailOwner = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  exit: ArrowId,
): PlayerId | undefined => {
  const exitOrigin = geometry.origin(exit);
  const exitTarget = geometry.target(exit);
  for (const player of state.players) {
    if (player === me) continue;
    const trail = state.trails.get(player);
    if (trail === undefined) continue;
    for (const arrow of trail) {
      const origin = geometry.origin(arrow);
      const target = geometry.target(arrow);
      if (
        origin === exitOrigin ||
        origin === exitTarget ||
        target === exitOrigin ||
        target === exitTarget
      ) {
        return player;
      }
    }
  }
  return undefined;
};

/** `cut` if the exit is on an enemy trail; else `near_trail:<seat>` on a shared point. */
const cutOrNearTrailTags = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  exit: ArrowId,
): readonly string[] => {
  for (const [player, trail] of state.trails) {
    if (player !== me && trail.has(exit)) return ['cut'];
  }
  const near = nearTrailOwner(geometry, state, me, exit);
  return near === undefined ? [] : [`near_trail:${String(near)}`];
};

type HomeFacts = {
  /** `tipDist=d0→d1`, or `edgeDist=a→b` when `from` is own territory (P80). */
  readonly slot: string;
  readonly tag: 'leave_home' | 'home_mill' | 'to_edge' | undefined;
};

/**
 * P80: a row from own territory says how far the edge is, and an interior step
 * that brings the stack closer to it is `to_edge`, not `home_mill`.
 */
const homeFacts = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  move: StepMove,
  tipDist: readonly [number, number],
): HomeFacts => {
  if (state.territory.get(move.from) !== me) {
    return { slot: `tipDist=${String(tipDist[0])}→${String(tipDist[1])}`, tag: undefined };
  }
  const a = edgeDistance(geometry, state, me, move.from);
  const b = edgeDistance(geometry, state, me, move.exit);
  const ontoHome = state.territory.get(move.exit) === me;
  const tag = !ontoHome ? 'leave_home' : b < a ? 'to_edge' : 'home_mill';
  return { slot: `edgeDist=${String(a)}→${String(b)}`, tag };
};

const annotateEndTurn = (geometry: GeometryPort, state: GameState, me: PlayerId): string => {
  const trail = state.trails.get(me)?.size ?? 0;
  const shares = shareCount(geometry, state, me);
  const tags: string[] = [];
  if (trail >= 4) tags.push('exposed_trail');
  if (closeUrgency(trail) >= 36) tags.push('should_close_soon');
  if (shares === 0 && trail === 0) tags.push('no_shares_yet');
  const tagStr = tags.length > 0 ? ` tags=${tags.join(',')}` : '';
  return `endTurn trailLen=${String(trail)} shares=${String(shares)}${tagStr}`;
};

/** `closes` / `land_bridge` and `share+N`: what `apply` realised for `me`. */
const gainTags = (
  geometry: GeometryPort,
  state: GameState,
  after: GameState,
  me: PlayerId,
): readonly string[] => {
  const tags: string[] = [];
  const gainedTerr = territoryCount(after, me) - territoryCount(state, me);
  const gainedShare = shareCount(geometry, after, me) - shareCount(geometry, state, me);
  if (gainedTerr > 0) tags.push(gainedTerr === 1 ? 'land_bridge' : 'closes');
  if (gainedShare > 0) tags.push(`share+${String(gainedShare)}`);
  return tags;
};

type CourseFacts = {
  /** `tipDist=` / `edgeDist=` (P80). */
  readonly slot: string;
  readonly tags: readonly string[];
};

/** Where the step goes: home facts, distance, target, trails and stacks it meets. */
const courseFacts = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  move: StepMove,
  targets: readonly OfferTarget[],
): CourseFacts => {
  const d0 = distanceToTerritory(geometry, state, me, move.from);
  const d1 = distanceToTerritory(geometry, state, me, move.exit);
  const home = homeFacts(geometry, state, me, move, [d0, d1]);
  const tags: string[] = [];
  if (home.tag !== undefined) tags.push(home.tag);
  if (d1 < d0) tags.push('homeward');
  else if (d1 > d0) tags.push('outward');
  if (state.territory.get(move.exit) === me) tags.push('onto_home');
  if (onTarget(move, targets)) tags.push('on_target');
  tags.push(...cutOrNearTrailTags(geometry, state, me, move.exit));
  const dest = state.groups.get(move.exit);
  if (dest !== undefined && dest.owner !== me) tags.push('combat');
  tags.push(exitOwnerTag(state, me, move.exit));
  return { slot: home.slot, tags };
};

/** The engine's step budget for a group this turn (P04 D4): its merge override, else its speed. */
const allowanceOf = (group: Group): number => group.speedOverride ?? speed(group.heads);

/**
 * P108 D4 — ` leave= spd= spent= left= then=`. `spd` is the allowance of the
 * group on `from` (the engine checks the whole group's, not the portion's),
 * so `left` is at least 1 on every offered row; `then` is what the stack on
 * `exit` has left after this step, read off `apply`.
 */
const portionSlot = (state: GameState, after: GameState, me: PlayerId, move: StepMove): string => {
  // A legal step always leaves an own group; the stand-in only keeps the type total.
  const fromGroup = state.groups.get(move.from) ?? { owner: me, heads: move.count, spent: 0 };
  const leave = fromGroup.heads - move.count;
  const spent = fromGroup.spent;
  const spd = allowanceOf(fromGroup);
  const landed = after.groups.get(move.exit);
  const mine = landed !== undefined && landed.owner === me;
  const then = mine ? Math.max(0, allowanceOf(landed) - landed.spent) : 0;
  const leaveStr = leave > 0 ? ` leave=${String(leave)}` : '';
  return `${leaveStr} spd=${String(spd)} spent=${String(spent)} left=${String(spd - spent)} then=${String(then)}`;
};

/** `k(P, v)`: how many of `vertex`'s border arrows are `player`'s territory in `s`. */
const holdOf = (
  geometry: GeometryPort,
  s: GameState,
  player: PlayerId,
  vertex: VertexId,
): number => geometry.borderArrows(vertex).filter((arrow) => s.territory.get(arrow) === player).length;

/** Decision 7(b): `apply` took some spawner vertex to all 3 of `me`'s shares. */
const applyCompletesSpawner = (
  geometry: GeometryPort,
  state: GameState,
  after: GameState,
  me: PlayerId,
): boolean => {
  for (const vertex of state.spawners.keys()) {
    if (holdOf(geometry, after, me, vertex) === 3 && holdOf(geometry, state, me, vertex) < 3) return true;
  }
  return false;
};

/**
 * Decisions 1 and 9: ` advances=<v> h/3→h+1/3 force=n/d`, plus ` denies=<P>:k/3→k-1/3`
 * when the exit is another seat's territory. `h` counts `v`'s other borders that
 * are `me`'s territory in `after`.
 */
const advancesClause = (
  geometry: GeometryPort,
  after: GameState,
  me: PlayerId,
  exit: ArrowId,
  [vertex, spawner]: readonly [VertexId, Spawner],
): { readonly text: string; readonly h: number } => {
  const h = geometry
    .borderArrows(vertex)
    .filter((arrow) => arrow !== exit && after.territory.get(arrow) === me).length;
  const advances = ` advances=${String(vertex)} ${String(h)}/3→${String(h + 1)}/3 force=${forceKey(spawner.force)}`;
  const owner = after.territory.get(exit);
  if (owner === undefined || owner === me) return { text: advances, h };
  const k = holdOf(geometry, after, owner, vertex);
  return { text: `${advances} denies=${String(owner)}:${String(k)}/3→${String(k - 1)}/3`, h };
};

/**
 * The spawners `exit` flanks (at most 2), in `compareVertices` order. Read through
 * `borderArrows` (the port's inverse of the flank lookup): the P66 near_trail
 * contract keeps `annotateMove` off the flank lookup itself.
 */
const flankedSpawners = (
  geometry: GeometryPort,
  state: GameState,
  exit: ArrowId,
): readonly (readonly [VertexId, Spawner])[] =>
  [...state.spawners.entries()]
    .filter(([vertex]) => geometry.borderArrows(vertex).includes(exit))
    .toSorted(([a], [b]) => compareVertices(a, b));

type SpawnerJoin = {
  /** Every `advances=` clause, each with its leading space; `''` when none. */
  readonly clauses: string;
  /** `completes_spawner` then `double_fed`, each when it holds. */
  readonly tags: readonly string[];
};

/**
 * P75: the spawner vertices a step advances, joined onto its row. A re-walk
 * (exit already `me`'s trail or territory) advances nothing.
 */
const spawnerJoin = (
  geometry: GeometryPort,
  state: GameState,
  after: GameState,
  me: PlayerId,
  exit: ArrowId,
): SpawnerJoin => {
  const reWalk = (state.trails.get(me)?.has(exit) ?? false) || state.territory.get(exit) === me;
  const flanked = reWalk ? [] : flankedSpawners(geometry, state, exit);
  const clauses = flanked.map((entry) => advancesClause(geometry, after, me, exit, entry));
  const tags: string[] = [];
  if (clauses.some((c) => c.h === 2) || applyCompletesSpawner(geometry, state, after, me)) {
    tags.push('completes_spawner');
  }
  if (clauses.length === 2) tags.push('double_fed');
  return { clauses: clauses.map((c) => c.text).join(''), tags };
};

const annotateStep = (
  geometry: GeometryPort,
  rules: RulesPort,
  state: GameState,
  me: PlayerId,
  move: StepMove,
  targets: readonly OfferTarget[],
): string => {
  const head = `step from=${String(move.from)} exit=${String(move.exit)} count=${String(move.count)}`;
  let after: GameState;
  try {
    after = rules.apply(state, move);
  } catch {
    return `${head} tags=illegal`;
  }
  const trailAfter = after.trails.get(me)?.size ?? 0;
  const course = courseFacts(geometry, state, me, move, targets);
  const join = spawnerJoin(geometry, state, after, me, move.exit);
  const fight = combatClause((a, d) => rules.combatLosses(a, d), move.count, state.groups.get(move.exit), me);
  const tags = [
    ...gainTags(geometry, state, after, me),
    ...join.tags,
    ...course.tags,
    ...closeReliefTags(closeRelief(geometry, state, after, me)),
  ];
  return (
    `${head}${portionSlot(state, after, me, move)} ${course.slot} trailLen=${String(trailAfter)}${fight}${join.clauses}` +
    (tags.length > 0 ? ` tags=${tags.join(',')}` : '')
  );
};

/** Compact tags so the model can rank without inventing geometry. */
export const annotateMove = (
  geometry: GeometryPort,
  rules: RulesPort,
  state: GameState,
  me: PlayerId,
  move: Move,
  targets: readonly OfferTarget[] = [],
): string =>
  move.kind === 'endTurn'
    ? annotateEndTurn(geometry, state, me)
    : annotateStep(geometry, rules, state, me, move, targets);

/** Group steps by `from` in first-seen-in-offer order; keep global `[i]`. */
const groupedStepEntries = (
  moves: readonly Move[],
): readonly { readonly index: number; readonly move: StepMove }[] => {
  const buckets = new Map<string, { index: number; move: StepMove }[]>();
  for (const [index, move] of moves.entries()) {
    if (move.kind !== 'step') continue;
    const from = String(move.from);
    const bucket = buckets.get(from);
    if (bucket === undefined) buckets.set(from, [{ index, move }]);
    else bucket.push({ index, move });
  }
  return [...buckets.values()].flat();
};

export const formatLegalMoves = (
  moves: readonly Move[],
  geometry?: GeometryPort,
  rules?: RulesPort,
  state?: GameState,
  me?: PlayerId,
  targets: readonly OfferTarget[] = [],
): string =>
  groupedStepEntries(moves)
    .map(({ index, move }) => {
      const body =
        geometry !== undefined &&
        rules !== undefined &&
        state !== undefined &&
        me !== undefined
          ? annotateMove(geometry, rules, state, me, move, targets)
          : `step from=${String(move.from)} exit=${String(move.exit)} count=${String(move.count)}`;
      return `[${String(index)}] ${body}`;
    })
    .join('\n');

const tagsFromAnnotation = (annotation: string): readonly string[] => {
  const match = /\btags=(\S+)/.exec(annotation);
  return match?.[1] === undefined ? [] : match[1].split(',');
};

const offerTagRows = (
  geometry: GeometryPort,
  rules: RulesPort,
  state: GameState,
  me: PlayerId,
  offer: readonly Move[],
): OfferTagRow[] => {
  const rows: OfferTagRow[] = [];
  for (const [index, move] of offer.entries()) {
    if (move.kind !== 'step') continue;
    rows.push({
      index,
      count: move.count,
      tags: tagsFromAnnotation(annotateMove(geometry, rules, state, me, move)),
    });
  }
  return rows;
};

export const millOmit = (rows: readonly OfferTagRow[]): boolean => {
  if (rows.length === 0) return false;
  for (const row of rows) {
    const mill =
      (row.tags.includes('home_mill') || row.tags.includes('onto_home')) &&
      !row.tags.includes('to_edge');
    const expanding =
      row.tags.includes('closes') || row.tags.includes('cut') || row.tags.includes('leave_home');
    if (!mill || expanding) return false;
  }
  return true;
};

const baselineSentence = (index: number, step: StepMove): readonly string[] => [
  `A weak one-ply baseline would play \`[${String(index)}]\` (\`count=${String(step.count)} from=${String(step.from)} exit=${String(step.exit)}\`).`,
  'Suggestion only — you may return any ordered indices from this offer.',
];

const greedyBaselineLines = (
  geometry: GeometryPort,
  rules: RulesPort,
  state: GameState,
  me: PlayerId,
  offer: readonly Move[],
  rows: readonly OfferTagRow[],
): readonly string[] => {
  if (offer.length === 0) return [];
  const tagged = baselineIndexFromTags(rows);
  if (tagged !== undefined) {
    const step = offer[tagged];
    if (step !== undefined && step.kind === 'step') return baselineSentence(tagged, step);
  }
  if (millOmit(rows)) return [];
  const chosen = chooseMove(geometry, rules, state, me);
  if (chosen.kind !== 'step') return [];
  const index = offer.findIndex((entry) => movesEqual(entry, chosen));
  if (index < 0) return [];
  return baselineSentence(index, chosen);
};

/** LEGAL_MOVES row facts for P64 baseline / full-stack helpers. */
export type OfferTagRow = {
  readonly index: number;
  readonly count: number;
  readonly tags: readonly string[];
};

/** Inputs for the one-line threat header (BSSN 4). */
export type ThreatLineInput = {
  readonly me: string;
  readonly players: readonly string[];
  readonly shares: Readonly<Record<string, number>>;
  readonly territory: Readonly<Record<string, number>>;
  readonly trailLen: Readonly<Record<string, number>>;
  readonly offerTags: readonly string[];
  readonly nearTrail: boolean;
  /** P66: omit the dirt clause when absent or false. */
  readonly dirtCloses?: boolean;
};

/** Usable batch plus optional `plan` key, read beside `asUsableBatch`. */
export type ByokPlanBatch = {
  readonly moves: readonly ReplyEntry[];
  readonly endTurn: boolean;
  readonly plan?: unknown;
};

const NAMED_OFFER_TAGS = ['cut', 'closes', 'completes_spawner'] as const;

const leadClause = (input: ThreatLineInput): string => {
  const seats = [...input.players].sort((a, b) => {
    const shareDiff = (input.shares[b] ?? 0) - (input.shares[a] ?? 0);
    if (shareDiff !== 0) return shareDiff;
    const terrDiff = (input.territory[b] ?? 0) - (input.territory[a] ?? 0);
    if (terrDiff !== 0) return terrDiff;
    return input.players.indexOf(a) - input.players.indexOf(b);
  });
  const parts = seats.map((id, i) => {
    const shares = input.shares[id] ?? 0;
    const terr = input.territory[id] ?? 0;
    return i === 0
      ? `${id} ${String(shares)} shares / ${String(terr)} terr`
      : `${id} ${String(shares)} / ${String(terr)}`;
  });
  return `Lead: ${parts.join('; ')}`;
};

const longestEnemyTrailClause = (input: ThreatLineInput): string => {
  let owner: string | undefined;
  let longest = 0;
  for (const id of input.players) {
    if (id === input.me) continue;
    const len = input.trailLen[id] ?? 0;
    if (owner === undefined || len > longest) {
      owner = id;
      longest = len;
    }
  }
  if (owner === undefined || longest === 0) return 'Longest enemy trail: none';
  return `Longest enemy trail: ${owner} ${String(longest)}`;
};

export const threatLineFromCounts = (input: ThreatLineInput): string => {
  const clauses: string[] = [leadClause(input), longestEnemyTrailClause(input)];
  const named = NAMED_OFFER_TAGS.filter((tag) => input.offerTags.includes(tag));
  if (named.length > 0) clauses.push(`Offer tags: ${named.join(', ')}`);
  if (!input.offerTags.includes('cut') && !input.offerTags.includes('closes')) {
    clauses.push('No cut/contest/deny row');
  }
  if (input.dirtCloses === true) clauses.push('closes without share+N (dirt)');
  if (!input.nearTrail) clauses.push('no enemy trail on a legal vertex');
  return clauses.join('. ');
};

export const baselineIndexFromTags = (rows: readonly OfferTagRow[]): number | undefined => {
  let best: OfferTagRow | undefined;
  for (const row of rows) {
    if (!row.tags.includes('cut') && !row.tags.includes('closes')) continue;
    if (
      best === undefined ||
      row.count > best.count ||
      (row.count === best.count && row.index < best.index)
    ) {
      best = row;
    }
  }
  return best?.index;
};

export const isFullStackClose = (
  batch: { readonly moves: readonly ReplyEntry[]; readonly endTurn?: boolean },
  rows: readonly OfferTagRow[] = [],
): boolean => {
  const first = batch.moves[0];
  if (first === undefined) return false;
  let maxCount = 0;
  let anyClose = false;
  for (const row of rows) {
    if (!row.tags.includes('closes')) continue;
    anyClose = true;
    if (row.count > maxCount) maxCount = row.count;
  }
  if (!anyClose) return false;
  const named = rows.find((row) => row.index === first);
  return named !== undefined && named.tags.includes('closes') && named.count === maxCount;
};

const SHARE_PLUS_N = /^share\+\d+$/;

const hasSharePlusN = (tags: readonly string[]): boolean =>
  tags.some((tag) => SHARE_PLUS_N.test(tag));

/** P66 BYOK dirt-close: first index is a `closes` row with no `share+N`. Not P57. */
export const isDirtClose = (
  batch: { readonly moves: readonly ReplyEntry[]; readonly endTurn?: boolean },
  rows: readonly OfferTagRow[] = [],
): boolean => {
  const first = batch.moves[0];
  if (first === undefined) return false;
  const named = rows.find((row) => row.index === first);
  if (named === undefined) return false;
  return named.tags.includes('closes') && !hasSharePlusN(named.tags);
};

/** True iff some row is `closes` and none of those closing rows carry `share+N`. */
export const dirtClosesFromRows = (rows: readonly OfferTagRow[]): boolean => {
  let anyClose = false;
  for (const row of rows) {
    if (!row.tags.includes('closes')) continue;
    anyClose = true;
    if (hasSharePlusN(row.tags)) return false;
  }
  return anyClose;
};

/** True iff the plan names `on_target` / `closes` / `cut` as whole words. */
export const isTagChasePlan = (plan: unknown): boolean =>
  typeof plan === 'string' && /\b(?:on_target|closes|cut)\b/i.test(plan);

/** P66 plan budget — sanitize and echo truncate. */
export const PLAN_CAP = 512;
const byokPlans = new Map<PlayerId, string>();

const sanitizePlan = (plan: string): string => {
  const cleaned = plan.replace(/[\n\r]+/g, ' ').trim();
  return cleaned.length <= PLAN_CAP ? cleaned : cleaned.slice(0, PLAN_CAP);
};

export const clearByokPlans = (): void => {
  byokPlans.clear();
};

export const rememberByokPlan = (me: PlayerId, batch: ByokPlanBatch): void => {
  if (batch.moves.length === 0 && batch.endTurn) {
    byokPlans.delete(me);
    return;
  }
  if (typeof batch.plan !== 'string') return;
  const sanitized = sanitizePlan(batch.plan);
  if (sanitized.length === 0) {
    byokPlans.delete(me);
    return;
  }
  byokPlans.set(me, sanitized);
};

const seatCountMaps = (
  geometry: GeometryPort,
  state: GameState,
): {
  readonly shares: Record<string, number>;
  readonly territory: Record<string, number>;
  readonly trailLen: Record<string, number>;
} => {
  const shares: Record<string, number> = {};
  const territory: Record<string, number> = {};
  const trailLen: Record<string, number> = {};
  for (const player of state.players) {
    const id = String(player);
    shares[id] = shareCount(geometry, state, player);
    territory[id] = territoryCount(state, player);
    trailLen[id] = state.trails.get(player)?.size ?? 0;
  }
  return { shares, territory, trailLen };
};

const collectedOfferTags = (rows: readonly OfferTagRow[]): string[] => {
  const present = new Set<string>();
  for (const row of rows) {
    for (const tag of row.tags) present.add(tag);
  }
  return NAMED_OFFER_TAGS.filter((tag) => present.has(tag));
};

const nearTrailFromRows = (rows: readonly OfferTagRow[]): boolean => {
  for (const row of rows) {
    for (const tag of row.tags) {
      if (tag === 'cut' || tag.startsWith('near_trail:')) return true;
    }
  }
  return false;
};

const renderUserPrompt = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  moves: readonly Move[],
  extras: {
    readonly rules: RulesPort | undefined;
    readonly targets: readonly OfferTarget[];
    readonly plan: string | undefined;
    readonly about?: OfferAbout | undefined;
  },
): string => {
  const trail = state.trails.get(me)?.size ?? 0;
  const myShares = shareCount(geometry, state, me);
  const tipLines: string[] = [];
  for (const [arrow, group] of [...state.groups.entries()].toSorted((a, b) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0,
  )) {
    if (group.owner !== me) continue;
    if (!(state.trails.get(me)?.has(arrow) ?? false)) continue;
    tipLines.push(
      `${String(arrow)} tipDist=${String(distanceToTerritory(geometry, state, me, arrow))} heads=${String(group.heads)}`,
    );
  }
  const { rules, targets, plan: echoedPlan, about } = extras;
  const rows =
    rules === undefined ? [] : offerTagRows(geometry, rules, state, me, moves);
  const counts = seatCountMaps(geometry, state);
  const threat = threatLineFromCounts({
    me: String(me),
    players: state.players.map(String),
    shares: counts.shares,
    territory: counts.territory,
    trailLen: counts.trailLen,
    offerTags: collectedOfferTags(rows),
    nearTrail: nearTrailFromRows(rows),
    dirtCloses: dirtClosesFromRows(rows),
  });
  const planEcho = echoedPlan === undefined ? [] : [`Plan: ${echoedPlan}`];
  const baseline =
    rules === undefined ? [] : greedyBaselineLines(geometry, rules, state, me, moves, rows);
  return [
    `Seat ${String(me)}. Return an ordered moves index array from this offer and set endTurn when this seat is done.`,
    ...aboutHeadLines(state, about),
    `Shares=${String(myShares)}, trailLen=${String(trail)}.`,
    tipLines.length > 0 ? `Exposed tips: ${tipLines.join('; ')}` : 'Exposed tips: none',
    threat,
    ...aboutHistoryLines(about, String(me)),
    ...planEcho,
    '',
    'STATE_JSON:',
    JSON.stringify(snapshotForPrompt(geometry, state, me, moves)),
    '',
    'LEGAL_MOVES grouped by from (arrow id). Global [i]. count=heads in the portion; spd=the step budget of the whole stack on from (speed(heads), or its merge override); spent=already walked by that stack; left=spd-spent, steps it may still take this turn; then=steps the stack on exit has left after this step (0: this step is its last); leave=heads staying on from; tags=outcomes. advances=<vertex> h/3→h+1/3 force=f: your territory shares of that spawner now → once this exit is your territory (absent when the exit is already your trail or territory); denies=<seat>:k/3→k-1/3: that seat\'s shares if you take this exit. endTurn is a flag, not a numbered row:' +
      DENY_CLOSE_LEGEND +
      ` ${EXIT_OWNER_LEGEND} ${COMBAT_PREVIEW_LEGEND}`,
    formatLegalMoves(moves, geometry, rules, state, me, targets),
    '',
    ...baseline,
    ...(baseline.length > 0 ? [''] : []),
    BATCH_RULE,
    'Reply with only JSON: {"moves":[i,...],"endTurn":true|false,"why":"short","plan":"short"}',
  ].join('\n');
};

export const buildUserPrompt = (
  geometry: GeometryPort,
  state: GameState,
  me: PlayerId,
  moves: readonly Move[],
  _reasoning: boolean,
  rules?: RulesPort,
  targets: readonly OfferTarget[] = [],
  about?: OfferAbout,
): string =>
  renderUserPrompt(geometry, state, me, moves, {
    rules,
    targets,
    plan: byokPlans.get(me),
    about,
  });

/** Numbered rows and the reply instruction. Fresh locks, no plan echo. */
export const offerText = (state: GameState, seat: PlayerId, about?: OfferAbout): string => {
  const geometry = makeTiling();
  const rules = makeRules(geometry);
  return renderUserPrompt(geometry, state, seat, rules.legalMoves(state), {
    rules,
    targets: [],
    plan: undefined,
    about,
  });
};
