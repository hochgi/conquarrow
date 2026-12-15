/**
 * Caller-visible offer rows, spawner listing, snapshot fields, and prompt
 * structure that the helper suite does not pin. Assertions name the row, the
 * clause, the number, or the tag — not the whole prompt.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_CONFIG, endTurn, mintArrowId, speed, step } from '@conquarrow/contracts';
import type {
  ArrowId,
  GameState,
  Group,
  Move,
  PlayerId,
  RulesPort,
  StepMove,
  VertexId,
} from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { compareArrows, compareVertices, makeRules } from '@conquarrow/rules-core';
import { distanceToTerritory, edgeDistance } from '../../web/src/botEvaluate';
import { chooseMove } from '../../web/src/opponent';
import {
  BATCH_RULE,
  annotateMove,
  buildUserPrompt,
  clearByokPlans,
  formatLegalMoves,
  groupRows,
  snapshotForPrompt,
  spawnerEntries,
  spawnerRow,
  spawnerShares,
} from '../src/prompt';
import type { OfferTarget, SpawnerRow } from '../src/prompt';

const geometry = makeTiling();
const rules = makeRules(geometry);

const tagsOf = (row: string): readonly string[] => {
  const match = /\btags=(\S+)/.exec(row);
  const body = match?.[1];
  return body === undefined ? [] : body.split(',');
};

const slot = (row: string, name: string): string | undefined => {
  const match = new RegExp(`${name}=([^ ]+)`).exec(row);
  return match?.[1];
};

const withTrail = (state: GameState, player: PlayerId, arrows: readonly ArrowId[]): GameState => {
  const trails = new Map(state.trails);
  trails.set(player, new Set(arrows));
  return { ...state, trails };
};

const withOwner = (state: GameState, arrow: ArrowId, owner: PlayerId | undefined): GameState => {
  const territory = new Map(state.territory);
  if (owner === undefined) territory.delete(arrow);
  else territory.set(arrow, owner);
  return { ...state, territory };
};

const placeGroup = (state: GameState, arrow: ArrowId, group: Group): GameState => {
  const groups = new Map(state.groups);
  groups.set(arrow, group);
  return { ...state, groups };
};

const opening = (): { readonly state: GameState; readonly me: PlayerId; readonly other: PlayerId } => {
  const state = makeMatch();
  const me = state.activePlayer;
  const other = state.players.find((player) => player !== me);
  if (other === undefined) throw new Error('setup: need a second seat');
  return { state, me, other };
};

const legalSteps = (state: GameState): readonly StepMove[] =>
  rules.legalMoves(state).filter((move): move is StepMove => move.kind === 'step');

const delegate = (apply: RulesPort['apply']): RulesPort =>
  new Proxy(rules, {
    get(target, prop, receiver) {
      if (prop === 'apply') return apply;
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value === 'function') {
        return (value as (...args: never[]) => unknown).bind(target);
      }
      return value;
    },
  });

const row = (
  state: GameState,
  me: PlayerId,
  move: Move,
  targets: readonly OfferTarget[] = [],
  port: RulesPort = rules,
): string => annotateMove(geometry, port, state, me, move, targets);

const borders = (vertex: VertexId): readonly ArrowId[] =>
  [...geometry.borderArrows(vertex)].toSorted(compareArrows);

/** Spawners whose three borders do not overlap, in vertex-id order. */
const disjointSpawners = (state: GameState, need: number): VertexId[] => {
  const used = new Set<string>();
  const picked: VertexId[] = [];
  const vertices = [...state.spawners.keys()].toSorted(compareVertices);
  for (const vertex of vertices) {
    const arrows = borders(vertex);
    if (arrows.some((arrow) => used.has(String(arrow)))) continue;
    for (const arrow of arrows) used.add(String(arrow));
    picked.push(vertex);
    if (picked.length === need) return picked;
  }
  throw new Error(`setup: found ${String(picked.length)} disjoint spawners, need ${String(need)}`);
};

const hold = (state: GameState, vertex: VertexId, owners: readonly (PlayerId | undefined)[]): GameState => {
  let next = state;
  const arrows = borders(vertex);
  for (let i = 0; i < owners.length; i += 1) {
    const arrow = arrows[i];
    if (arrow === undefined) throw new Error('setup: spawner has fewer than 3 borders');
    next = withOwner(next, arrow, owners[i]);
  }
  return next;
};

interface FlankStep {
  readonly state: GameState;
  readonly me: PlayerId;
  readonly other: PlayerId;
  readonly move: StepMove;
  readonly vertices: readonly VertexId[];
}

/**
 * A legal step onto `exit`, which flanks `vertices`. The stack stands on an
 * in-arrow of the exit's origin, so the step is a fresh advance unless the
 * caller has already marked the exit as territory or trail.
 */
const flankStep = (want: number): FlankStep => {
  const base = opening();
  const counted = new Map<string, VertexId[]>();
  for (const vertex of base.state.spawners.keys()) {
    for (const arrow of geometry.borderArrows(vertex)) {
      const key = String(arrow);
      const list = counted.get(key) ?? [];
      list.push(vertex);
      counted.set(key, list);
    }
  }
  for (const [key, vertices] of counted) {
    if (vertices.length !== want) continue;
    const exit = mintArrowId(key);
    if (base.state.territory.get(exit) !== undefined) continue;
    if (base.state.trails.get(base.me)?.has(exit) === true) continue;
    const origin = geometry.origin(exit);
    const from = geometry.inArrows(origin).find((arrow) => arrow !== exit);
    if (from === undefined) continue;
    const groups = new Map<ArrowId, Group>([[from, { owner: base.me, heads: 3, spent: 0 }]]);
    const state: GameState = { ...base.state, activePlayer: base.me, groups };
    const move = legalSteps(state).find((candidate) => candidate.from === from && candidate.exit === exit && candidate.count === 1);
    if (move === undefined) continue;
    return { ...base, state, move, vertices: vertices.slice(0, want).toSorted(compareVertices) };
  }
  throw new Error(`setup: no legal step flanks ${String(want)} spawner(s)`);
};

const promptLines = (
  state: GameState,
  me: PlayerId,
  moves: readonly Move[],
  port?: RulesPort,
  targets: readonly OfferTarget[] = [],
): readonly string[] => buildUserPrompt(geometry, state, me, moves, false, port, targets).split('\n');

describe('cut and near_trail', () => {
  const seats = opening();
  const move = legalSteps(seats.state)[0];
  if (move === undefined) throw new Error('setup: no legal step');

  const exclusive = (kind: 'origin-origin' | 'origin-target' | 'target-origin' | 'target-target'): ArrowId => {
    const exitOrigin = geometry.origin(move.exit);
    const exitTarget = geometry.target(move.exit);
    const around = new Set<ArrowId>([
      ...geometry.inArrows(exitOrigin),
      ...geometry.outArrows(exitOrigin),
      ...geometry.inArrows(exitTarget),
      ...geometry.outArrows(exitTarget),
    ]);
    for (const arrow of around) {
      if (arrow === move.exit) continue;
      const origin = geometry.origin(arrow);
      const target = geometry.target(arrow);
      const flags = [
        origin === exitOrigin ? 'origin-origin' : '',
        origin === exitTarget ? 'origin-target' : '',
        target === exitOrigin ? 'target-origin' : '',
        target === exitTarget ? 'target-target' : '',
      ].filter((flag) => flag.length > 0);
      if (flags.length === 1 && flags[0] === kind) return arrow;
    }
    throw new Error(`setup: no arrow shares only ${kind} with the exit`);
  };

  it('tags cut when the exit itself is an enemy trail, and not near_trail', () => {
    const state = withTrail(seats.state, seats.other, [move.exit]);
    const tags = tagsOf(row(state, seats.me, move));
    expect(tags).toContain('cut');
    expect(tags.some((tag) => tag.startsWith('near_trail:'))).toBe(false);
  });

  it('does not tag cut for the seat\'s own trail on the exit', () => {
    const state = withTrail(seats.state, seats.me, [move.exit]);
    expect(tagsOf(row(state, seats.me, move))).not.toContain('cut');
  });

  it.each([
    ['origin-origin', 'the exit origin'],
    ['origin-target', 'the exit target, via the trail arrow\'s origin'],
    ['target-origin', 'the exit origin, via the trail arrow\'s target'],
    ['target-target', 'the exit target'],
  ] as const)('tags near_trail for an enemy trail that shares only %s (%s)', (kind, _label) => {
    const state = withTrail(seats.state, seats.other, [exclusive(kind)]);
    const tags = tagsOf(row(state, seats.me, move));
    expect(tags).toContain(`near_trail:${String(seats.other)}`);
    expect(tags).not.toContain('cut');
  });

  it('ignores the seat\'s own trail on a shared point, and an enemy trail that shares none', () => {
    const shared = exclusive('origin-origin');
    const own = withTrail(seats.state, seats.me, [shared]);
    expect(tagsOf(row(own, seats.me, move)).some((tag) => tag.startsWith('near_trail:'))).toBe(false);
    const exitOrigin = geometry.origin(move.exit);
    const exitTarget = geometry.target(move.exit);
    const elsewhere = geometry.window(geometry.seedPoint(), 2).arrows.find((arrow) => {
      if (arrow === move.exit) return false;
      const origin = geometry.origin(arrow);
      const target = geometry.target(arrow);
      return origin !== exitOrigin && origin !== exitTarget && target !== exitOrigin && target !== exitTarget;
    });
    if (elsewhere === undefined) throw new Error('setup: no arrow clear of the exit');
    const far = withTrail(seats.state, seats.other, [elsewhere]);
    const tags = tagsOf(row(far, seats.me, move));
    expect(tags).not.toContain('cut');
    expect(tags.some((tag) => tag.startsWith('near_trail:'))).toBe(false);
  });

  it('names the earlier seat when two enemy trails share the point', () => {
    const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: 3 });
    const me = state.activePlayer;
    const first = state.players[1];
    const second = state.players[2];
    if (first === undefined || second === undefined) throw new Error('setup: need three seats');
    const stepMove = legalSteps(state)[0];
    if (stepMove === undefined) throw new Error('setup: no legal step');
    const shared = geometry.inArrows(geometry.origin(stepMove.exit)).find((arrow) => arrow !== stepMove.exit);
    if (shared === undefined) throw new Error('setup: no neighbor at the exit origin');
    const trails = new Map<PlayerId, ReadonlySet<ArrowId>>([
      [second, new Set([shared])],
      [first, new Set([shared])],
    ]);
    const tagged = tagsOf(row({ ...state, trails }, me, stepMove));
    expect(tagged).toContain(`near_trail:${String(first)}`);
    expect(tagged).not.toContain(`near_trail:${String(second)}`);
  });

  it('skips a seat that has no trail and still names the later enemy', () => {
    const state = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: 3 });
    const me = state.activePlayer;
    const missing = state.players[1];
    const later = state.players[2];
    if (missing === undefined || later === undefined) throw new Error('setup: need three seats');
    const stepMove = legalSteps(state)[0];
    if (stepMove === undefined) throw new Error('setup: no legal step');
    const shared = geometry.inArrows(geometry.origin(stepMove.exit)).find((arrow) => arrow !== stepMove.exit);
    if (shared === undefined) throw new Error('setup: no neighbor at the exit origin');
    const trails = new Map<PlayerId, ReadonlySet<ArrowId>>([[later, new Set([shared])]]);
    expect(trails.has(missing)).toBe(false);
    expect(tagsOf(row({ ...state, trails }, me, stepMove))).toContain(`near_trail:${String(later)}`);
  });
});

describe('home, distance, and on_target tags', () => {
  const seats = opening();
  const steps = legalSteps(seats.state);
  const leave = steps.find((move) => seats.state.territory.get(move.exit) !== seats.me && move.count === 1);
  const mill = steps.find((move) => seats.state.territory.get(move.exit) === seats.me && move.count === 1);
  const full = steps.find((move) => move.count === 3 && seats.state.territory.get(move.exit) !== seats.me);
  if (leave === undefined || mill === undefined || full === undefined) throw new Error('setup: opening lacks leave, mill, and full steps');

  it('prints edgeDist and home_mill when an interior step does not get closer, including an equal edge', () => {
    const from = edgeDistance(geometry, seats.state, seats.me, mill.from);
    const to = edgeDistance(geometry, seats.state, seats.me, mill.exit);
    expect(from).toBe(to);
    const text = row(seats.state, seats.me, mill);
    expect(slot(text, 'edgeDist')).toBe(`${String(from)}→${String(to)}`);
    expect(text).not.toContain('tipDist=');
    const tags = tagsOf(text);
    expect(tags).toContain('home_mill');
    expect(tags).toContain('onto_home');
    expect(tags).not.toContain('to_edge');
    expect(tags).not.toContain('leave_home');
    expect(tags).not.toContain('homeward');
    expect(tags).not.toContain('outward');
  });

  it('prints edgeDist and leave_home when the step leaves own territory, and outward when the tip recedes', () => {
    const from = edgeDistance(geometry, seats.state, seats.me, leave.from);
    const to = edgeDistance(geometry, seats.state, seats.me, leave.exit);
    const d0 = distanceToTerritory(geometry, seats.state, seats.me, leave.from);
    const d1 = distanceToTerritory(geometry, seats.state, seats.me, leave.exit);
    expect(d1).toBeGreaterThan(d0);
    const text = row(seats.state, seats.me, leave);
    expect(slot(text, 'edgeDist')).toBe(`${String(from)}→${String(to)}`);
    expect(text).not.toContain('tipDist=');
    const tags = tagsOf(text);
    expect(tags).toContain('leave_home');
    expect(tags).toContain('outward');
    expect(tags).not.toContain('home_mill');
    expect(tags).not.toContain('to_edge');
    expect(tags).not.toContain('onto_home');
    expect(tags).not.toContain('homeward');
  });

  it('prints to_edge, not home_mill, when an interior step gets closer to the edge', () => {
    let state = seats.state;
    for (const move of steps) {
      if (state.territory.get(move.exit) === seats.me) continue;
      state = withOwner(state, move.exit, seats.me);
    }
    const closer = legalSteps(state).find((move) => {
      if (state.territory.get(move.from) !== seats.me || state.territory.get(move.exit) !== seats.me) return false;
      return edgeDistance(geometry, state, seats.me, move.exit) < edgeDistance(geometry, state, seats.me, move.from);
    });
    if (closer === undefined) throw new Error('setup: no interior step gets closer to the edge');
    const from = edgeDistance(geometry, state, seats.me, closer.from);
    const to = edgeDistance(geometry, state, seats.me, closer.exit);
    const text = row(state, seats.me, closer);
    expect(slot(text, 'edgeDist')).toBe(`${String(from)}→${String(to)}`);
    expect(tagsOf(text)).toContain('to_edge');
    expect(tagsOf(text)).not.toContain('home_mill');
    expect(tagsOf(text)).not.toContain('leave_home');
  });

  it('prints tipDist, not edgeDist, once the stack has left its territory, and homeward when the tip shrinks', () => {
    const departed = rules.apply(seats.state, full);
    const outward = legalSteps(departed).find((move) => {
      const d0 = distanceToTerritory(geometry, departed, seats.me, move.from);
      const d1 = distanceToTerritory(geometry, departed, seats.me, move.exit);
      return departed.territory.get(move.from) !== seats.me && d1 > d0;
    });
    const homeward = legalSteps(departed).find((move) => {
      const d0 = distanceToTerritory(geometry, departed, seats.me, move.from);
      const d1 = distanceToTerritory(geometry, departed, seats.me, move.exit);
      return departed.territory.get(move.from) !== seats.me && d1 < d0;
    });
    if (outward === undefined || homeward === undefined) throw new Error('setup: departed stack has no outward and homeward step');
    const away = row(departed, seats.me, outward);
    const back = row(departed, seats.me, homeward);
    expect(slot(away, 'tipDist')).toBe(
      `${String(distanceToTerritory(geometry, departed, seats.me, outward.from))}→${String(distanceToTerritory(geometry, departed, seats.me, outward.exit))}`,
    );
    expect(away).not.toContain('edgeDist=');
    expect(tagsOf(away)).toContain('outward');
    expect(tagsOf(away)).not.toContain('homeward');
    expect(tagsOf(away)).not.toContain('home_mill');
    expect(tagsOf(away)).not.toContain('leave_home');
    expect(tagsOf(away)).not.toContain('to_edge');
    expect(tagsOf(back)).toContain('homeward');
    expect(tagsOf(back)).not.toContain('outward');
  });

  it('tags on_target only when from matches and the exit is the locked exit or the goal', () => {
    const other = steps.find((candidate) => candidate.exit !== leave.exit);
    if (other === undefined) throw new Error('setup: need a second exit');
    const third = steps.find((candidate) => candidate.exit !== leave.exit && candidate.exit !== other.exit);
    if (third === undefined) throw new Error('setup: need a third exit');
    const locked: OfferTarget = { from: leave.from, goal: other.exit, move: { exit: leave.exit } };
    const wrongFrom: OfferTarget = { from: third.exit, goal: leave.exit, move: { exit: leave.exit } };
    expect(tagsOf(row(seats.state, seats.me, leave, [locked]))).toContain('on_target');
    expect(tagsOf(row(seats.state, seats.me, other, [{ from: other.from, goal: other.exit, move: { exit: leave.exit } }]))).toContain(
      'on_target',
    );
    expect(tagsOf(row(seats.state, seats.me, third, [locked]))).not.toContain('on_target');
    expect(tagsOf(row(seats.state, seats.me, leave, [wrongFrom]))).not.toContain('on_target');
    expect(tagsOf(row(seats.state, seats.me, leave, []))).not.toContain('on_target');
    expect(tagsOf(row(seats.state, seats.me, leave, [wrongFrom, locked]))).toContain('on_target');
  });

  it('tags combat only when an enemy stack stands on the exit', () => {
    expect(tagsOf(row(seats.state, seats.me, leave))).not.toContain('combat');
    const enemy = placeGroup(seats.state, leave.exit, { owner: seats.other, heads: 1, spent: 0 });
    expect(tagsOf(row(enemy, seats.me, leave))).toContain('combat');
    const mine = placeGroup(seats.state, mill.exit, { owner: seats.me, heads: 1, spent: 0 });
    expect(tagsOf(row(mine, seats.me, mill))).not.toContain('combat');
  });

  it('names leave, spd, spent, and left from the group on from, and omits leave when the portion is the whole stack', () => {
    const partial = row(seats.state, seats.me, leave);
    const group = seats.state.groups.get(leave.from);
    if (group === undefined) throw new Error('setup: no group on from');
    expect(partial).toContain(` leave=${String(group.heads - leave.count)} `);
    expect(partial).toContain(`spd=${String(speed(group.heads))} spent=${String(group.spent)} left=${String(speed(group.heads) - group.spent)}`);
    const whole = steps.find((candidate) => candidate.from === leave.from && candidate.count === group.heads);
    if (whole === undefined) throw new Error('setup: no full-stack step');
    expect(row(seats.state, seats.me, whole)).not.toContain('leave=');
    const override = 1;
    expect(speed(group.heads)).not.toBe(override);
    const overridden = placeGroup(seats.state, leave.from, { ...group, speedOverride: override });
    expect(row(overridden, seats.me, leave)).toContain(`spd=${String(override)}`);
    expect(row(overridden, seats.me, leave)).not.toContain(`spd=${String(speed(group.heads))}`);
  });
});

describe('what apply realised', () => {
  const seats = opening();
  const move = legalSteps(seats.state).find((candidate) => seats.state.territory.get(candidate.exit) !== seats.me && candidate.count === 1);
  if (move === undefined) throw new Error('setup: no leaving step');

  const gaining = (arrows: readonly ArrowId[]): RulesPort =>
    delegate((state, applied) => {
      const after = rules.apply(state, applied);
      const territory = new Map(after.territory);
      for (const arrow of arrows) territory.set(arrow, seats.me);
      return { ...after, territory };
    });

  it('tags land_bridge for one new territory arrow and closes for more, and share+N for new shares', () => {
    const one = row(seats.state, seats.me, move, [], gaining([mintArrowId('gain:0')]));
    expect(tagsOf(one)).toContain('land_bridge');
    expect(tagsOf(one)).not.toContain('closes');
    expect(tagsOf(one).some((tag) => tag.startsWith('share+'))).toBe(false);
    const two = row(seats.state, seats.me, move, [], gaining([mintArrowId('gain:0'), mintArrowId('gain:1')]));
    expect(tagsOf(two)).toContain('closes');
    expect(tagsOf(two)).not.toContain('land_bridge');
    const vertex = [...seats.state.spawners.keys()][0];
    if (vertex === undefined) throw new Error('setup: no spawner');
    const border = borders(vertex).find((arrow) => seats.state.territory.get(arrow) !== seats.me);
    if (border === undefined) throw new Error('setup: spawner has no free border');
    const shared = tagsOf(row(seats.state, seats.me, move, [], gaining([border])));
    const gained = [...seats.state.spawners.keys()].filter((id) =>
      geometry.borderArrows(id).some((arrow) => arrow === border),
    ).length;
    expect(shared).toContain(`share+${String(gained)}`);
    expect(tagsOf(row(seats.state, seats.me, move)).some((tag) => tag.startsWith('share+'))).toBe(false);
  });

  it('says the step is illegal when apply throws, and still names the step', () => {
    const text = row(seats.state, seats.me, move, [], delegate(() => {
      throw new Error('illegal');
    }));
    expect(text).toBe(
      `step from=${String(move.from)} exit=${String(move.exit)} count=${String(move.count)} tags=illegal`,
    );
  });

  it('writes trailLen from the trail after apply', () => {
    const after = rules.apply(seats.state, move);
    const size = after.trails.get(seats.me)?.size ?? 0;
    expect(size).toBeGreaterThan(0);
    expect(row(seats.state, seats.me, move)).toContain(`trailLen=${String(size)}`);
  });
});

describe('spawner clauses on a row', () => {
  it('names each flanked spawner the step advances, in vertex order, and not a re-walk', () => {
    const fresh = flankStep(1);
    const vertex = fresh.vertices[0];
    if (vertex === undefined) throw new Error('setup: no flanked vertex');
    let cleared = fresh.state;
    for (const arrow of borders(vertex)) {
      if (arrow !== fresh.move.exit) cleared = withOwner(cleared, arrow, undefined);
    }
    const text = row(cleared, fresh.me, fresh.move);
    const h = borders(vertex).filter(
      (arrow) => arrow !== fresh.move.exit && rules.apply(cleared, fresh.move).territory.get(arrow) === fresh.me,
    ).length;
    expect(text).toContain(` advances=${String(vertex)} ${String(h)}/3→${String(h + 1)}/3 force=`);
    expect(text).not.toContain('denies=');
    expect(tagsOf(text)).not.toContain('completes_spawner');
    expect(tagsOf(text)).not.toContain('double_fed');

    const mine = withOwner(cleared, fresh.move.exit, fresh.me);
    expect(row(mine, fresh.me, fresh.move)).not.toContain('advances=');
    const trailed = withTrail(cleared, fresh.me, [fresh.move.exit]);
    expect(row(trailed, fresh.me, fresh.move)).not.toContain('advances=');
  });

  it('counts only the other borders toward h, and denies a seat that still holds the exit', () => {
    const fresh = flankStep(1);
    const vertex = fresh.vertices[0];
    if (vertex === undefined) throw new Error('setup: no flanked vertex');
    const taken = delegate((state, applied) => {
      const after = rules.apply(state, applied);
      const territory = new Map(after.territory);
      if (applied.kind === 'step') territory.set(applied.exit, fresh.me);
      return { ...after, territory };
    });
    const claimed = row(fresh.state, fresh.me, fresh.move, [], taken);
    const others = borders(vertex).filter((arrow) => arrow !== fresh.move.exit && fresh.state.territory.get(arrow) === fresh.me).length;
    expect(claimed).toContain(` advances=${String(vertex)} ${String(others)}/3→${String(others + 1)}/3`);

    // A step onto enemy land without a territory-grade trail is illegal. The
    // clause reads whoever still holds the exit after apply, so the port
    // realises that hold without playing the refused step.
    const heldByEnemy = delegate((_state, applied) => {
      const territory = new Map(fresh.state.territory);
      if (applied.kind === 'step') territory.set(applied.exit, fresh.other);
      return { ...fresh.state, territory };
    });
    const denied = row(fresh.state, fresh.me, fresh.move, [], heldByEnemy);
    const after = heldByEnemy.apply(fresh.state, fresh.move);
    const owner = after.territory.get(fresh.move.exit);
    expect(owner).toBe(fresh.other);
    const k = borders(vertex).filter((arrow) => after.territory.get(arrow) === fresh.other).length;
    expect(denied).toContain(`denies=${String(fresh.other)}:${String(k)}/3→${String(k - 1)}/3`);
    expect(denied).not.toContain(`denies=${String(fresh.me)}`);
  });

  it('tags completes_spawner when the other two borders are already mine, and double_fed when the exit flanks two', () => {
    const fresh = flankStep(1);
    const vertex = fresh.vertices[0];
    if (vertex === undefined) throw new Error('setup: no flanked vertex');
    let held = fresh.state;
    for (const arrow of borders(vertex)) {
      if (arrow === fresh.move.exit) continue;
      held = withOwner(held, arrow, fresh.me);
    }
    const text = row(held, fresh.me, fresh.move);
    expect(text).toContain(` advances=${String(vertex)} 2/3→3/3`);
    expect(tagsOf(text)).toContain('completes_spawner');
    let cleared = fresh.state;
    for (const arrow of borders(vertex)) {
      if (arrow !== fresh.move.exit) cleared = withOwner(cleared, arrow, undefined);
    }
    expect(tagsOf(row(cleared, fresh.me, fresh.move))).not.toContain('completes_spawner');

    const both = flankStep(2);
    const doubled = row(both.state, both.me, both.move);
    expect(tagsOf(doubled)).toContain('double_fed');
    let at = -1;
    for (const vertexId of both.vertices) {
      const next = doubled.indexOf(`advances=${String(vertexId)} `);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
    expect(tagsOf(row(fresh.state, fresh.me, fresh.move))).not.toContain('double_fed');
  });
});

describe('spawner rows and groups', () => {
  it('counts a spawner\'s shares in border order, and lists every spawner by vertex id', () => {
    const seats = opening();
    const [mine, contested, open, foreign] = disjointSpawners(seats.state, 4);
    if (mine === undefined || contested === undefined || open === undefined || foreign === undefined) {
      throw new Error('setup: need four spawners');
    }
    let state = hold(seats.state, mine, [seats.me, seats.me, undefined]);
    state = hold(state, contested, [seats.other, seats.me, undefined]);
    state = hold(state, foreign, [seats.other, seats.other, seats.other]);
    const mineShares = spawnerShares(geometry, state, mine);
    expect(mineShares.unclaimed).toBe(1);
    expect(mineShares.held).toEqual({ [String(seats.me)]: 2 });
    const split = spawnerShares(geometry, state, contested);
    expect(split.unclaimed).toBe(1);
    expect(split.held[String(seats.me)]).toBe(1);
    expect(split.held[String(seats.other)]).toBe(1);
    expect(Object.keys(split.held)).toEqual(
      borders(contested)
        .map((arrow) => state.territory.get(arrow))
        .filter((owner): owner is PlayerId => owner !== undefined)
        .map(String)
        .filter((owner, index, all) => all.indexOf(owner) === index),
    );
    const listed = spawnerRow(geometry, state, open, state.spawners.get(open) ?? { force: { num: 1, den: 1 }, phase: 0 });
    expect(listed.vertex).toBe(String(open));
    expect(listed.unclaimed).toBe(3);
    expect(listed.held).toEqual({});
    const reversed = new Map([...state.spawners.entries()].toReversed());
    expect(spawnerEntries({ ...state, spawners: reversed }).map(([vertex]) => String(vertex))).toEqual(
      [...reversed.keys()].map(String).toSorted(),
    );
  });

  it('sorts groups by arrow id and keeps a merge override only when the group has one', () => {
    const seats = opening();
    const late = mintArrowId('z-arrow');
    const early = mintArrowId('a-arrow');
    const groups = new Map<ArrowId, Group>([
      [late, { owner: seats.me, heads: 4, spent: 1 }],
      [early, { owner: seats.other, heads: 2, spent: 0, speedOverride: 1 }],
    ]);
    const rows = groupRows({ ...seats.state, groups });
    expect(rows.map((entry) => entry.arrow)).toEqual([String(early), String(late)]);
    expect(rows[0]).toEqual({
      arrow: String(early),
      owner: String(seats.other),
      heads: 2,
      spent: 0,
      speed: speed(2),
      speedOverride: 1,
    });
    expect(rows[1]).not.toHaveProperty('speedOverride');
    expect(rows[1]?.speed).toBe(speed(4));
  });
});

describe('which spawners the snapshot lists', () => {
  const verticesOf = (state: GameState, me: PlayerId, offer?: readonly Move[]): readonly string[] => {
    const snap = snapshotForPrompt(geometry, state, me, offer) as {
      readonly spawners: readonly SpawnerRow[];
      readonly spawnersShown: number;
    };
    expect(snap.spawnersShown).toBe(snap.spawners.length);
    return snap.spawners.map((entry) => entry.vertex);
  };

  it('keeps mine, a split, a part-held and a fully open spawner, and drops a closed foreign one', () => {
    const state0 = makeMatch({ ...DEFAULT_MATCH_CONFIG, playerCount: 3 });
    const me = state0.activePlayer;
    const bee = state0.players[1];
    const cee = state0.players[2];
    if (bee === undefined || cee === undefined) throw new Error('setup: need three seats');
    const [mine, split, partial, open, foreign] = disjointSpawners(state0, 5);
    if (mine === undefined || split === undefined || partial === undefined || open === undefined || foreign === undefined) {
      throw new Error('setup: need five spawners');
    }
    let state = hold(state0, mine, [me, me, me]);
    state = hold(state, split, [bee, cee, bee]);
    state = hold(state, partial, [bee, undefined, undefined]);
    state = hold(state, open, [undefined, undefined, undefined]);
    state = hold(state, foreign, [bee, bee, bee]);
    const spawners = new Map(
      [mine, split, partial, open, foreign].map((vertex) => {
        const spawner = state.spawners.get(vertex);
        if (spawner === undefined) throw new Error('setup: missing spawner');
        return [vertex, spawner] as const;
      }),
    );
    state = { ...state, spawners };
    expect(verticesOf(state, me)).toEqual([mine, split, partial, open].map(String).toSorted());
    const shares = (snapshotForPrompt(geometry, state, me) as { readonly shareCounts: Record<string, number> }).shareCounts;
    expect(shares[String(me)]).toBe(3);
    expect(shares[String(bee)]).toBe(6);
    expect(shares[String(cee)]).toBe(1);
  });

  it('ranks a spawner touched by my stack or an offer exit before one that is not, and never caps that tier', () => {
    const seats = opening();
    const picked = disjointSpawners(seats.state, 18);
    const incident = picked.slice(0, 13);
    const rest = picked.slice(13);
    let state = seats.state;
    for (const vertex of picked) state = hold(state, vertex, [undefined, undefined, undefined]);
    const spawners = new Map(
      picked.map((vertex) => {
        const spawner = state.spawners.get(vertex);
        if (spawner === undefined) throw new Error('setup: missing spawner');
        return [vertex, spawner] as const;
      }),
    );
    const groups = new Map<ArrowId, Group>();
    for (const vertex of incident) {
      const arrow = borders(vertex)[0];
      if (arrow === undefined) throw new Error('setup: spawner has no border');
      groups.set(arrow, { owner: seats.me, heads: 1, spent: 0 });
    }
    state = { ...state, spawners, groups, activePlayer: seats.me };
    const shown = verticesOf(state, seats.me, []);
    expect(shown).toEqual(incident.map(String).toSorted());
    for (const vertex of rest) expect(shown).not.toContain(String(vertex));

    const pair = disjointSpawners(seats.state, 2);
    const sooner = pair[0];
    const later = pair[1];
    if (sooner === undefined || later === undefined) throw new Error('setup: need two spawners');
    let paired = hold(seats.state, sooner, [undefined, undefined, undefined]);
    paired = hold(paired, later, [undefined, undefined, undefined]);
    const pairSpawners = new Map([sooner, later].map((vertex) => {
      const spawner = paired.spawners.get(vertex);
      if (spawner === undefined) throw new Error('setup: missing spawner');
      return [vertex, spawner] as const;
    }));
    const touched = borders(later)[0];
    if (touched === undefined) throw new Error('setup: no border');
    const offerOnly: GameState = { ...paired, spawners: pairSpawners, groups: new Map(), activePlayer: seats.me };
    expect(verticesOf(offerOnly, seats.me, [step(mintArrowId('from'), touched, 1)])).toEqual([
      String(later),
      String(sooner),
    ]);
    expect(verticesOf(offerOnly, seats.me)).toEqual([String(sooner), String(later)]);
    const enemyGroups = new Map<ArrowId, Group>([[touched, { owner: seats.other, heads: 1, spent: 0 }]]);
    expect(verticesOf({ ...offerOnly, groups: enemyGroups }, seats.me)).toEqual([String(sooner), String(later)]);
  });
});

describe('the snapshot fields', () => {
  it('sorts territory counts, names the winner, and reads a missing streak as zero', () => {
    const seats = opening();
    const territory = new Map<ArrowId, PlayerId>([
      [mintArrowId('land:b'), seats.other],
      [mintArrowId('land:a'), seats.me],
      [mintArrowId('land:a2'), seats.me],
    ]);
    const streaks = new Map<PlayerId, number>([[seats.me, 4]]);
    const snap = snapshotForPrompt(geometry, { ...seats.state, territory, starvationStreaks: streaks, winner: seats.me }, seats.me) as {
      readonly winner: string | null;
      readonly territoryCounts: Record<string, number>;
      readonly starvationStreaks: readonly { readonly player: string; readonly streak: number }[];
    };
    expect(Object.keys(snap.territoryCounts)).toEqual([String(seats.me), String(seats.other)]);
    expect(snap.territoryCounts[String(seats.me)]).toBe(2);
    expect(snap.territoryCounts[String(seats.other)]).toBe(1);
    expect(snap.winner).toBe(String(seats.me));
    expect(snapshotForPrompt(geometry, seats.state, seats.me)).toMatchObject({ winner: null });
    expect(snap.starvationStreaks).toEqual([
      { player: String(seats.me), streak: 4 },
      { player: String(seats.other), streak: 0 },
    ]);
  });

  it('sorts a trail sample and cuts it after 24 arrows, keeping the full count', () => {
    const seats = opening();
    const ids = Array.from({ length: 25 }, (_, index) => mintArrowId(`t:${String(index).padStart(2, '0')}`));
    const long = snapshotForPrompt(geometry, withTrail(seats.state, seats.other, [...ids].toReversed()), seats.me) as {
      readonly trails: Record<string, { readonly count: number; readonly sample: readonly string[]; readonly truncated: boolean }>;
    };
    expect(long.trails[String(seats.other)]).toEqual({
      count: 25,
      truncated: true,
      sample: ids.slice(0, 24).map(String),
    });
    const exact = snapshotForPrompt(geometry, withTrail(seats.state, seats.other, ids.slice(0, 24)), seats.me) as typeof long;
    expect(exact.trails[String(seats.other)]).toEqual({
      count: 24,
      truncated: false,
      sample: ids.slice(0, 24).map(String),
    });
  });
});

describe('how the offer is printed', () => {
  const seats = opening();
  const steps = legalSteps(seats.state);
  const first = steps[0];
  const second = steps.find((move) => move.exit !== first?.exit);
  if (first === undefined || second === undefined) throw new Error('setup: need two exits');

  it('keeps the offer index and skips end-turn, grouping by from in first-seen order', () => {
    const text = formatLegalMoves([second, endTurn(), first]);
    expect(text.split('\n')).toEqual([
      `[0] step from=${String(second.from)} exit=${String(second.exit)} count=${String(second.count)}`,
      `[2] step from=${String(first.from)} exit=${String(first.exit)} count=${String(first.count)}`,
    ]);
  });

  it('annotates a row only when geometry, rules, state and seat are all passed', () => {
    const bare = `[0] step from=${String(first.from)} exit=${String(first.exit)} count=${String(first.count)}`;
    expect(formatLegalMoves([first])).toBe(bare);
    expect(formatLegalMoves([first], geometry)).toBe(bare);
    expect(formatLegalMoves([first], undefined, rules, seats.state, seats.me)).toBe(bare);
    expect(formatLegalMoves([first], geometry, undefined, seats.state, seats.me)).toBe(bare);
    expect(formatLegalMoves([first], geometry, rules, undefined, seats.me)).toBe(bare);
    expect(formatLegalMoves([first], geometry, rules, seats.state)).toBe(bare);
    expect(formatLegalMoves([first], geometry, rules, seats.state, seats.me)).toContain('tags=');
  });

  it('names trail length and shares on the end-turn row', () => {
    const shares = [...seats.state.spawners.keys()].reduce((sum, vertex) => {
      const held = borders(vertex).filter((arrow) => seats.state.territory.get(arrow) === seats.me).length;
      return sum + held;
    }, 0);
    expect(row(seats.state, seats.me, endTurn())).toBe(`endTurn trailLen=0 shares=${String(shares)}`);
    const trailed = withTrail(seats.state, seats.me, [first.exit, second.exit]);
    expect(row(trailed, seats.me, endTurn())).toContain('trailLen=2');
  });
});

describe('the prompt around the rows', () => {
  beforeEach(() => {
    clearByokPlans();
  });

  const seats = opening();
  const steps = legalSteps(seats.state);

  it('prints own trail tips in arrow order, and none when no stack of mine stands on my trail', () => {
    expect(promptLines(seats.state, seats.me, steps, rules).find((line) => line.startsWith('Exposed tips:'))).toBe(
      'Exposed tips: none',
    );
    const arrows = [...geometry.window(geometry.seedPoint(), 1).arrows].toSorted(compareArrows);
    const early = arrows[0];
    const late = arrows[1];
    const shared = arrows[2];
    const offTrail = arrows[3];
    if (early === undefined || late === undefined || shared === undefined || offTrail === undefined) {
      throw new Error('setup: need four arrows');
    }
    const groups = new Map<ArrowId, Group>([
      [late, { owner: seats.me, heads: 2, spent: 0 }],
      [early, { owner: seats.me, heads: 4, spent: 0 }],
      [offTrail, { owner: seats.me, heads: 1, spent: 0 }],
      [shared, { owner: seats.other, heads: 3, spent: 0 }],
    ]);
    const state: GameState = {
      ...seats.state,
      groups,
      trails: new Map<PlayerId, ReadonlySet<ArrowId>>([
        [seats.me, new Set([early, late, shared])],
        [seats.other, new Set([shared])],
      ]),
    };
    const d = (arrow: ArrowId): string => String(distanceToTerritory(geometry, state, seats.me, arrow));
    const tips = promptLines(state, seats.me, [], rules).find((line) => line.startsWith('Exposed tips:'));
    expect(tips).toBe(
      `Exposed tips: ${String(early)} tipDist=${d(early)} heads=4; ${String(late)} tipDist=${d(late)} heads=2`,
    );
    expect(tips).not.toContain(String(shared));
    expect(tips).not.toContain('heads=3');
    expect(tips).not.toContain(String(offTrail));
  });

  it('names a cut in the threat line and drops the no-trail clause, and does neither without rules', () => {
    const exit = steps[0]?.exit;
    if (exit === undefined) throw new Error('setup: no exit');
    const cut = withTrail(seats.state, seats.other, [exit]);
    const withRules = promptLines(cut, seats.me, steps, rules).join('\n');
    expect(withRules).toContain('Offer tags: cut');
    expect(withRules).not.toContain('no enemy trail on a legal vertex');
    const bare = buildUserPrompt(geometry, cut, seats.me, steps, false).split('\n');
    expect(bare.join('\n')).not.toContain('Offer tags:');
    expect(bare.join('\n')).toContain('no enemy trail on a legal vertex');
    expect(bare.find((line) => line.startsWith('[0]'))).not.toContain('tags=');
    const at = bare.indexOf(BATCH_RULE);
    expect(bare[at - 1]).toBe('');
    expect(bare[at - 2]).not.toBe('');
  });

  it('drops the no-trail clause for near_trail alone, without naming it in the offer tags', () => {
    const exit = steps[0]?.exit;
    if (exit === undefined) throw new Error('setup: no exit');
    const neighbor = geometry.inArrows(geometry.origin(exit)).find((arrow) => arrow !== exit);
    if (neighbor === undefined) throw new Error('setup: no neighbor');
    const near = withTrail(seats.state, seats.other, [neighbor]);
    const text = promptLines(near, seats.me, steps, rules).join('\n');
    expect(text).not.toContain('no enemy trail on a legal vertex');
    expect(text).not.toContain('Offer tags:');
    expect(text).toContain(`near_trail:${String(seats.other)}`);
  });

  it('separates a baseline sentence from the batch rule, and omits both when the offer cannot name one', () => {
    const lines = promptLines(seats.state, seats.me, steps, rules);
    const at = lines.indexOf(BATCH_RULE);
    expect(lines[at - 1]).toBe('');
    expect(lines[at - 2]).toContain('Suggestion only');
    const chosen = chooseMove(geometry, rules, seats.state, seats.me);
    expect(chosen.kind).toBe('step');
    if (chosen.kind !== 'step') return;
    const index = steps.findIndex(
      (move) => move.from === chosen.from && move.exit === chosen.exit && move.count === chosen.count,
    );
    expect(lines[at - 3]).toContain(`[${String(index)}]`);
    expect(lines[at - 3]).toContain(`exit=${String(chosen.exit)}`);

    const other = steps.find(
      (move) => move.from !== chosen.from || move.exit !== chosen.exit || move.count !== chosen.count,
    );
    if (other === undefined) throw new Error('setup: chooseMove is the only step');
    const cut = withTrail(seats.state, seats.other, [other.exit]);
    const tagged = promptLines(cut, seats.me, [other], rules);
    const taggedAt = tagged.indexOf(BATCH_RULE);
    expect(tagged[taggedAt - 3]).toContain('[0]');
    expect(tagged[taggedAt - 3]).toContain(`exit=${String(other.exit)}`);

    const mills = steps.filter((move) => seats.state.territory.get(move.exit) === seats.me);
    expect(mills.length).toBeGreaterThan(0);
    const milled = promptLines(seats.state, seats.me, mills, rules);
    const millAt = milled.indexOf(BATCH_RULE);
    expect(milled[millAt - 1]).toBe('');
    expect(milled[millAt - 2]).toMatch(/^\[\d+\] /);
    expect(milled.join('\n')).not.toContain('would play');

    const stray = steps.find(
      (move) =>
        seats.state.territory.get(move.exit) !== seats.me &&
        (move.from !== chosen.from || move.exit !== chosen.exit || move.count !== chosen.count),
    );
    if (stray === undefined) throw new Error('setup: no leaving step besides the baseline');
    const absent = promptLines(seats.state, seats.me, [stray], rules);
    expect(absent.join('\n')).not.toContain('would play');
    expect(absent[absent.indexOf(BATCH_RULE) - 1]).toBe('');
    const empty = promptLines(seats.state, seats.me, [], rules);
    const emptyAt = empty.indexOf(BATCH_RULE);
    expect(empty[emptyAt - 1]).toBe('');
    expect(empty[emptyAt - 2]).toBe('');
    expect(empty.join('\n')).not.toContain('would play');

    const from = other.from;
    const standing = seats.state.groups.get(from);
    if (standing === undefined) throw new Error('setup: no group');
    const exhausted = placeGroup(seats.state, from, { ...standing, spent: speed(standing.heads) });
    expect(chooseMove(geometry, rules, exhausted, seats.me).kind).toBe('endTurn');
    const passed = promptLines(exhausted, seats.me, [endTurn(), other], rules);
    expect(passed.join('\n')).not.toContain('would play');
    expect(passed[passed.indexOf(BATCH_RULE) - 1]).toBe('');
  });

  it('prints each seat\'s share and territory counts on the threat line', () => {
    const countTerritory = (player: PlayerId): number => {
      let n = 0;
      for (const owner of seats.state.territory.values()) if (owner === player) n += 1;
      return n;
    };
    const countShares = (player: PlayerId): number => {
      let n = 0;
      for (const vertex of seats.state.spawners.keys()) {
        for (const arrow of geometry.borderArrows(vertex)) {
          if (seats.state.territory.get(arrow) === player) n += 1;
        }
      }
      return n;
    };
    const lead = promptLines(seats.state, seats.me, steps, rules).find((line) => line.startsWith('Lead: '));
    expect(lead).toBeDefined();
    for (const player of seats.state.players) {
      const shares = countShares(player);
      const territory = countTerritory(player);
      expect(shares).toBeGreaterThan(0);
      expect(territory).toBeGreaterThan(0);
      expect(lead).toMatch(
        new RegExp(`${String(player)} ${String(shares)}( shares)? / ${String(territory)}`),
      );
    }
  });

  it('prints a non-empty trail length for me and for the longest enemy', () => {
    const arrows = [...geometry.window(geometry.seedPoint(), 1).arrows];
    const mine = arrows.slice(0, 2);
    const enemy = arrows.slice(2, 5);
    if (mine.length !== 2 || enemy.length !== 3) throw new Error('setup: need five arrows');
    const state: GameState = {
      ...seats.state,
      trails: new Map<PlayerId, ReadonlySet<ArrowId>>([
        [seats.me, new Set(mine)],
        [seats.other, new Set(enemy)],
      ]),
    };
    const lines = promptLines(state, seats.me, steps, rules);
    const shares = [...seats.state.spawners.keys()].reduce((sum, vertex) => {
      const held = geometry.borderArrows(vertex).filter((arrow) => seats.state.territory.get(arrow) === seats.me).length;
      return sum + held;
    }, 0);
    expect(lines.find((line) => line.startsWith('Shares='))).toBe(`Shares=${String(shares)}, trailLen=2.`);
    expect(lines.find((line) => line.includes('Longest enemy trail:'))).toContain(
      `Longest enemy trail: ${String(seats.other)} 3`,
    );
  });

  it('keeps the no-trail clause when tagged rows are neither cut nor near a trail', () => {
    const text = promptLines(seats.state, seats.me, steps, rules).join('\n');
    const rows = text.split('\n').filter((line) => line.startsWith('['));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((line) => line.includes('tags='))).toBe(true);
    expect(rows.some((line) => /\btags=\S*\bcut\b/.test(line) || line.includes('near_trail:'))).toBe(false);
    expect(text).toContain('no enemy trail on a legal vertex');
  });

  it('drops the no-trail clause when the only offer row is a cut', () => {
    const only = steps[0];
    if (only === undefined) throw new Error('setup: no step');
    const text = promptLines(withTrail(seats.state, seats.other, [only.exit]), seats.me, [only], rules).join('\n');
    expect(text).toContain('tags=');
    expect(text).toMatch(/\btags=\S*\bcut\b/);
    expect(text).not.toContain('near_trail:');
    expect(text).not.toContain('no enemy trail on a legal vertex');
  });

  it('with no rules and no plan stays bare and does not throw', () => {
    const render = (): string => buildUserPrompt(geometry, seats.state, seats.me, steps, false);
    expect(render).not.toThrow();
    const text = render();
    expect(text).not.toContain('Stryker was here');
    expect(text).not.toContain('Plan:');
    expect(text).not.toContain('would play');
    expect(text).not.toContain('Offer tags:');
    const rows = text.split('\n').filter((line) => line.startsWith('['));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((line) => !line.includes('tags='))).toBe(true);
    expect(text).toContain('no enemy trail on a legal vertex');
  });
});
