/**
 * `resolveEvents` / `resolveBatch` — a reading of one applied move, from hand-built
 * before/after states (no engine): every event kind, the causal order, the sorted
 * payloads, and the cases where nothing may be said.
 *
 * @see packages/rules-core/src/events.ts
 */

import { describe, expect, it } from 'vitest';
import { endTurn, mintArrowId, mintPlayerId, step } from '@conquarrow/contracts';
import type {
  AppliedStep,
  ArrowId,
  GameEvent,
  GameState,
  Group,
  Move,
  PlayerId,
} from '@conquarrow/contracts';
import { resolveBatch, resolveEvents } from '../src/index';

const A = mintPlayerId('A');
const B = mintPlayerId('B');
const C = mintPlayerId('C');
const id = (raw: string): ArrowId => mintArrowId(raw);

interface Spec {
  readonly players?: readonly PlayerId[];
  readonly active?: PlayerId;
  /** arrow → [owner, heads] */
  readonly groups?: Readonly<Record<string, readonly [PlayerId, number]>>;
  readonly trails?: Readonly<Record<string, readonly string[]>>;
  readonly territory?: Readonly<Record<string, PlayerId>>;
  readonly winner?: PlayerId;
}

const state = (spec: Spec = {}): GameState => ({
  players: spec.players ?? [A, B],
  activePlayer: spec.active ?? A,
  groups: new Map(
    Object.entries(spec.groups ?? {}).map(([arrow, [owner, heads]]): [ArrowId, Group] => [
      id(arrow),
      { owner, heads, spent: 0 },
    ]),
  ),
  trails: new Map(
    Object.entries(spec.trails ?? {}).map(([player, arrows]): [PlayerId, ReadonlySet<ArrowId>] => [
      mintPlayerId(player),
      new Set(arrows.map(id)),
    ]),
  ),
  territory: new Map(Object.entries(spec.territory ?? {}).map(([arrow, owner]) => [id(arrow), owner])),
  accumulators: new Map(),
  spawners: new Map(),
  starvationStreaks: new Map(),
  dominationN: 5,
  winner: spec.winner,
});

/** Without any anchor: a seat that loses its last piece here has left the board. */
const bare = (before: Spec, after: Spec, move: Move = endTurn()): readonly GameEvent[] =>
  resolveEvents({ before: state(before), after: state(after), move });

/** Every seat keeps one piece of ground throughout, so nobody vanishes unless a test says so. */
const HOME = { hA: A, hB: B, hC: C } as const;
const anchored = (spec: Spec): Spec => ({ ...spec, territory: { ...HOME, ...spec.territory } });
const events = (before: Spec, after: Spec, move: Move = endTurn()): readonly GameEvent[] =>
  bare(anchored(before), anchored(after), move);

const kinds = (list: readonly GameEvent[]): string[] => list.map((event) => event.kind);

const ids = (...raw: string[]): ArrowId[] => raw.map(id);

describe('turn and match bookkeeping', () => {
  it('says nothing when nothing changed', () => {
    expect(events({ groups: { a1: [A, 1] } }, { groups: { a1: [A, 1] } })).toEqual([]);
  });

  it('names the hand-over when the active player changes, and only then', () => {
    expect(events({ active: A }, { active: B })).toEqual([{ kind: 'turnPassed', from: A, to: B }]);
    expect(events({ active: B }, { active: B })).toEqual([]);
  });

  it('announces the winner once, on the move that decided it', () => {
    expect(events({}, { winner: A })).toEqual([{ kind: 'matchWon', player: A }]);
    expect(events({ winner: A }, { winner: A })).toEqual([]);
    expect(events({}, {})).toEqual([]);
    expect(events({ winner: A }, {})).toEqual([]);
  });

  it('puts the win after the turn hand-over', () => {
    expect(kinds(events({ active: A }, { active: B, winner: B }))).toEqual(['turnPassed', 'matchWon']);
  });
});

describe('what the move did to the stacks it named', () => {
  it('reports a plain advance onto an empty arrow', () => {
    const list = events({ groups: { a1: [A, 2] } }, { groups: { a2: [A, 2] } }, step(id('a1'), id('a2'), 2));
    expect(list).toEqual([{ kind: 'moved', player: A, from: id('a1'), to: id('a2'), heads: 2 }]);
  });

  it('reports a split, the sentry left behind, then the landing — in that order', () => {
    const list = events(
      { groups: { a1: [A, 3] } },
      { groups: { a1: [A, 2], a2: [A, 1] } },
      step(id('a1'), id('a2'), 1),
    );
    expect(list).toEqual([
      { kind: 'stackSplit', player: A, from: id('a1'), to: id('a2'), moved: 1, stayed: 2 },
      { kind: 'sentryLeft', player: A, arrow: id('a1'), heads: 2 },
      { kind: 'moved', player: A, from: id('a1'), to: id('a2'), heads: 1 },
    ]);
  });

  it('does not call a whole-stack move a split', () => {
    const list = events({ groups: { a1: [A, 2] } }, { groups: { a2: [A, 2] } }, step(id('a1'), id('a2'), 2));
    expect(kinds(list)).toEqual(['moved']);
  });

  it('reports a merge with the total read off the board', () => {
    const list = events(
      { groups: { a1: [A, 2], a2: [A, 3] } },
      { groups: { a2: [A, 4] } },
      step(id('a1'), id('a2'), 2),
    );
    expect(list).toEqual([
      { kind: 'stackMerged', player: A, from: id('a1'), to: id('a2'), arriving: 2, existing: 3, total: 4 },
    ]);
  });

  it('falls back to arriving + existing when the board shows no group on the landing', () => {
    const list = events(
      { groups: { a1: [A, 2], a2: [A, 3] } },
      {},
      step(id('a1'), id('a2'), 2),
    );
    expect(list).toEqual([
      { kind: 'stackMerged', player: A, from: id('a1'), to: id('a2'), arriving: 2, existing: 3, total: 5 },
    ]);
  });

  it('reports a fight the attacker wins, with both sides\' losses', () => {
    const list = events(
      { groups: { a1: [A, 3], a2: [B, 2] } },
      { groups: { a2: [A, 1] } },
      step(id('a1'), id('a2'), 3),
    );
    expect(list).toEqual([
      {
        kind: 'combat',
        arrow: id('a2'),
        attacker: A,
        defender: B,
        attackerSent: 3,
        defenderBefore: 2,
        attackerLost: 2,
        defenderLost: 2,
        holder: A,
      },
    ]);
  });

  it('reports a fight the defender holds', () => {
    const list = events(
      { groups: { a1: [A, 2], a2: [B, 3] } },
      { groups: { a2: [B, 1] } },
      step(id('a1'), id('a2'), 2),
    );
    expect(list).toEqual([
      {
        kind: 'combat',
        arrow: id('a2'),
        attacker: A,
        defender: B,
        attackerSent: 2,
        defenderBefore: 3,
        attackerLost: 2,
        defenderLost: 2,
        holder: B,
      },
    ]);
  });

  it('reports a mutual wipe with no holder', () => {
    const list = events(
      { groups: { a1: [A, 2], a2: [B, 2] } },
      {},
      step(id('a1'), id('a2'), 2),
    );
    expect(list).toEqual([
      {
        kind: 'combat',
        arrow: id('a2'),
        attacker: A,
        defender: B,
        attackerSent: 2,
        defenderBefore: 2,
        attackerLost: 2,
        defenderLost: 2,
        holder: undefined,
      },
    ]);
  });

  it('says nothing about stacks for a step whose source is not on the board', () => {
    expect(events({}, {}, step(id('a1'), id('a2'), 1))).toEqual([]);
  });

  it('does not re-report the arrows a move names as spawns or conversions', () => {
    // The landing arrow is new and the source grew back: both are the move's own doing.
    const list = events(
      { groups: { a1: [A, 2] } },
      { groups: { a1: [A, 2], a2: [A, 1] } },
      step(id('a1'), id('a2'), 1),
    );
    expect(kinds(list)).toEqual(['stackSplit', 'sentryLeft', 'moved']);
  });
});

describe('trails laid', () => {
  it('lists the arrows the mover added, sorted by id', () => {
    const list = events({ trails: { A: ['a1'] } }, { trails: { A: ['a1', 'a10', 'a2', 'a03'] } });
    expect(list).toEqual([{ kind: 'trailLaid', player: A, arrows: ids('a03', 'a10', 'a2') }]);
  });

  it('is silent when no arrow was added, or when only someone else laid one', () => {
    expect(events({ trails: { A: ['a1'] } }, { trails: { A: ['a1'] } })).toEqual([]);
    expect(kinds(events({}, { trails: { B: ['b1'] } }))).not.toContain('trailLaid');
  });

  it('comes right after the stack events and before ground events', () => {
    const list = events(
      { groups: { a1: [A, 1] }, trails: { B: ['b1'] } },
      { groups: { a2: [A, 1] }, trails: { A: ['a1'] } },
      step(id('a1'), id('a2'), 1),
    );
    expect(kinds(list)).toEqual(['moved', 'trailLaid', 'trailCut']);
  });
});

describe('cuts', () => {
  it('names the victim, the mover and where the impact was', () => {
    const list = events(
      { trails: { B: ['b2', 'b1'] }, groups: { a1: [A, 1] } },
      { groups: { a2: [A, 1] } },
      step(id('a1'), id('a2'), 1),
    );
    expect(list.filter((event) => event.kind === 'trailCut')).toEqual([
      { kind: 'trailCut', victim: B, attacker: A, cutArrow: id('a2'), arrows: ids('b1', 'b2') },
    ]);
  });

  it('counts the mover cutting their own trail as a cut by the mover', () => {
    const list = events({ trails: { A: ['a1'] } }, {});
    expect(list).toEqual([{ kind: 'trailCut', victim: A, attacker: A, cutArrow: undefined, arrows: ids('a1') }]);
  });

  it('lists only the trail arrows that were lost, not the ones that stayed', () => {
    const list = events({ trails: { B: ['b1', 'b2', 'b3'] } }, { trails: { B: ['b2'] } });
    expect(list).toEqual([
      { kind: 'trailCut', victim: B, attacker: A, cutArrow: undefined, arrows: ids('b1', 'b3') },
    ]);
  });

  it('reads a player who appears only in a trail map, not in the players list', () => {
    const list = events({ players: [A, B], trails: { C: ['c1'] } }, {});
    expect(list).toEqual([{ kind: 'trailCut', victim: C, attacker: A, cutArrow: undefined, arrows: ids('c1') }]);
  });
});

describe('closing a loop and taking ground', () => {
  const closing = step(id('a1'), id('a9'), 1);
  const mover = { groups: { a1: [A, 1] } } as const;
  const landed = { groups: { a9: [A, 1] } } as const;

  it('promotes the trail to ground: an enclosure and a capture, and no cut', () => {
    const list = events(
      { ...mover, trails: { A: ['t3', 't1', 't2'] } },
      { ...landed, territory: { t1: A, t2: A, t3: A, i1: A } },
      closing,
    );
    expect(list).toEqual([
      { kind: 'moved', player: A, from: id('a1'), to: id('a9'), heads: 1 },
      {
        kind: 'enclosureClosed',
        player: A,
        closingArrow: id('a9'),
        boundary: ids('t1', 't2', 't3'),
        claimed: ids('i1', 't1', 't2', 't3'),
      },
      {
        kind: 'territoryCaptured',
        player: A,
        arrows: ids('i1', 't1', 't2', 't3'),
        fromArrow: id('a9'),
        takenFrom: [],
      },
    ]);
  });

  it('keeps the trail arrows that were not promoted as a cut of the mover\'s own trail', () => {
    const list = events(
      { ...mover, trails: { A: ['t1', 't2', 'tail'] } },
      { ...landed, territory: { t1: A, t2: A } },
      closing,
    );
    expect(list.filter((event) => event.kind === 'trailCut')).toEqual([
      { kind: 'trailCut', victim: A, attacker: A, cutArrow: id('a9'), arrows: ids('tail') },
    ]);
    const closed = list.find((event) => event.kind === 'enclosureClosed');
    expect(closed).toMatchObject({ boundary: ids('t1', 't2'), claimed: ids('t1', 't2') });
  });

  it('puts the enemy\'s loss after the capture, with the taker named', () => {
    const list = events(
      { ...mover, trails: { A: ['t1'] }, territory: { i1: B, i2: B } },
      { ...landed, territory: { t1: A, i1: A, i2: A } },
      closing,
    );
    expect(kinds(list)).toEqual(['moved', 'enclosureClosed', 'territoryCaptured', 'territoryLost']);
    expect(list[2]).toMatchObject({ arrows: ids('i1', 'i2', 't1'), takenFrom: [B] });
    expect(list[3]).toEqual({
      kind: 'territoryLost',
      player: B,
      to: A,
      arrows: ids('i1', 'i2'),
      atArrow: id('a9'),
    });
  });

  it('has no single taker when the loss went to two players, and sorts who was robbed', () => {
    const list = events(
      { players: [A, B, C], territory: { x1: C, x2: B, x3: C } },
      { players: [A, B, C], territory: { x1: A, x2: A, x3: B } },
    );
    expect(list).toEqual([
      { kind: 'enclosureClosed', player: A, closingArrow: undefined, boundary: [], claimed: ids('x1', 'x2') },
      { kind: 'territoryCaptured', player: A, arrows: ids('x1', 'x2'), fromArrow: undefined, takenFrom: [B, C] },
      { kind: 'enclosureClosed', player: B, closingArrow: undefined, boundary: [], claimed: ids('x3') },
      { kind: 'territoryCaptured', player: B, arrows: ids('x3'), fromArrow: undefined, takenFrom: [C] },
      { kind: 'territoryLost', player: B, to: A, arrows: ids('x2'), atArrow: undefined },
      { kind: 'territoryLost', player: C, to: undefined, arrows: ids('x1', 'x3'), atArrow: undefined },
    ]);
  });

  it('reports ground that went back to nobody as lost to nobody, for a seat still playing', () => {
    const list = events(
      { groups: { b1: [B, 1] }, territory: { x1: B } },
      { groups: { b1: [B, 1] } },
    );
    expect(list).toEqual([{ kind: 'territoryLost', player: B, to: undefined, arrows: ids('x1'), atArrow: undefined }]);
  });

  it('keeps ground a player held and still holds out of their loss', () => {
    const list = events(
      { groups: { b1: [B, 1] }, territory: { x1: B, x2: B } },
      { groups: { b1: [B, 1] }, territory: { x2: B } },
    );
    expect(list).toEqual([{ kind: 'territoryLost', player: B, to: undefined, arrows: ids('x1'), atArrow: undefined }]);
  });

  it('reads a player known only from the territory map', () => {
    const list = events({ territory: { x: C } }, {});
    expect(list).toEqual([{ kind: 'territoryLost', player: C, to: undefined, arrows: ids('x'), atArrow: undefined }]);
  });
});

describe('seats that left the board', () => {
  it('reports the vanish with its remnant, and neither a cut nor a loss for what became nobody\'s', () => {
    const list = bare(
      { groups: { b1: [B, 1] }, territory: { x1: B, x2: B }, trails: { B: ['t1'] } },
      { territory: { x1: A } },
    );
    expect(list).toEqual([
      { kind: 'enclosureClosed', player: A, closingArrow: undefined, boundary: [], claimed: ids('x1') },
      { kind: 'territoryCaptured', player: A, arrows: ids('x1'), fromArrow: undefined, takenFrom: [B] },
      { kind: 'territoryLost', player: B, to: A, arrows: ids('x1'), atArrow: undefined },
      { kind: 'seatVanished', player: B, arrows: ids('b1', 't1', 'x2') },
    ]);
  });

  it('leaves out of the remnant what another player now holds as a group or as ground', () => {
    const list = bare(
      { groups: { b1: [B, 1], b2: [B, 1] }, territory: { x1: B } },
      { groups: { b1: [A, 1] }, territory: { x1: A } },
    );
    const vanished = list.find((event) => event.kind === 'seatVanished');
    expect(vanished).toEqual({ kind: 'seatVanished', player: B, arrows: ids('b2') });
  });

  it('leaves out a dropped trail arrow that is now someone\'s ground, or has someone\'s group on it', () => {
    const list = bare(
      { trails: { B: ['t1', 't2', 't3'] } },
      { territory: { t1: A }, groups: { t2: [A, 1] } },
    );
    expect(list.find((event) => event.kind === 'seatVanished')).toEqual({
      kind: 'seatVanished',
      player: B,
      arrows: ids('t3'),
    });
  });

  it('leaves out ground the seat held that now has someone\'s group standing on it', () => {
    const list = bare({ territory: { x1: B, x2: B } }, { groups: { x1: [A, 1] } });
    expect(list.find((event) => event.kind === 'seatVanished')).toEqual({
      kind: 'seatVanished',
      player: B,
      arrows: ids('x2'),
    });
  });

  it('lists only what was the vanished seat\'s own, not what another player lost in the same move', () => {
    const list = bare(
      {
        players: [A, B, C],
        groups: { b1: [B, 1], c1: [C, 1], a1: [A, 1] },
        trails: { B: ['tb'], C: ['tc'] },
        territory: { xb: B, xc: C, xa: A },
      },
      { players: [A, B, C], groups: { a1: [A, 1] }, trails: { C: [] }, territory: { xa: A } },
    );
    expect(list.filter((event) => event.kind === 'seatVanished')).toEqual([
      { kind: 'seatVanished', player: B, arrows: ids('b1', 'tb', 'xb') },
      { kind: 'seatVanished', player: C, arrows: ids('c1', 'tc', 'xc') },
    ]);
  });

  it('lists each remnant arrow once, however many ways it was B\'s', () => {
    const list = bare({ trails: { B: ['x'] }, territory: { x: B } }, {});
    expect(list.find((event) => event.kind === 'seatVanished')).toEqual({
      kind: 'seatVanished',
      player: B,
      arrows: ids('x'),
    });
  });

  it('caps the remnant at 120 arrows, keeping the first by id', () => {
    const many = Array.from({ length: 130 }, (_, n) => `t${String(n).padStart(3, '0')}`);
    const list = bare({ trails: { B: many } }, {});
    const vanished = list.find((event) => event.kind === 'seatVanished');
    expect(vanished?.kind === 'seatVanished' ? vanished.arrows : []).toEqual(ids(...many.slice(0, 120)));
  });

  it('counts a trail alone, or ground alone, as being on the board', () => {
    expect(kinds(bare({ trails: { B: ['t1'] } }, {}))).toContain('seatVanished');
    expect(kinds(bare({ territory: { x: B } }, {}))).toContain('seatVanished');
    expect(kinds(bare({ groups: { b1: [B, 1] } }, { trails: { B: ['t1'] } }))).not.toContain('seatVanished');
    expect(kinds(bare({ groups: { b1: [B, 1] } }, { territory: { x: B } }))).not.toContain('seatVanished');
    expect(kinds(bare({ trails: { B: ['t1'] } }, { groups: { b1: [B, 1] } }))).not.toContain('seatVanished');
  });

  it('does not vanish a seat that had nothing, or one that is not in the players list', () => {
    expect(kinds(bare({ players: [A, B, C], groups: { a1: [A, 1] } }, { players: [A, B, C], groups: { a1: [A, 1] } }))).toEqual([]);
    expect(kinds(bare({ trails: { B: [] } }, {}))).toEqual([]);
    expect(kinds(bare({ players: [A, B], groups: { c1: [C, 1] } }, {}))).not.toContain('seatVanished');
  });
});

describe('changes no move named', () => {
  it('reads conversions and births off arrows the move did not name, conversions first', () => {
    const list = events(
      {
        groups: { n1: [B, 2], n2: [A, 1], n3: [A, 3], n4: [A, 2], n5: [B, 1] },
        territory: { z: B },
      },
      {
        groups: { n1: [A, 2], n2: [A, 1], n3: [A, 5], n4: [A, 1], n6: [A, 1] },
        territory: { z: B },
      },
    );
    expect(list).toEqual([
      { kind: 'unitsConverted', arrow: id('n1'), from: B, to: A, heads: 2 },
      { kind: 'unitsProduced', player: A, arrow: id('n3'), amount: 2 },
      { kind: 'unitsProduced', player: A, arrow: id('n6'), amount: 1 },
    ]);
  });

  it('puts births before the hand-over on an end-turn', () => {
    const list = events(
      { active: A, groups: { n1: [B, 1] } },
      { active: B, groups: { n1: [B, 2] } },
    );
    expect(list).toEqual([
      { kind: 'unitsProduced', player: B, arrow: id('n1'), amount: 1 },
      { kind: 'turnPassed', from: A, to: B },
    ]);
  });

  it('does not report a group that merely stayed, shrank or disappeared', () => {
    expect(events({ groups: { n1: [A, 2] } }, { groups: { n1: [A, 2] } })).toEqual([]);
    expect(events({ groups: { n1: [A, 2] }, territory: { z: A } }, { groups: { n1: [A, 1] }, territory: { z: A } })).toEqual([]);
    expect(events({ groups: { n1: [A, 2] }, territory: { z: A } }, { territory: { z: A } })).toEqual([]);
  });
});

describe('order of the whole reading', () => {
  it('goes stack, trail laid, cut, capture, loss, off-move, vanish, hand-over, win', () => {
    const list = bare(
      {
        active: A,
        groups: { a1: [A, 2], n1: [C, 1], b1: [B, 1] },
        trails: { A: ['t1'], C: ['c1'] },
        territory: { i1: C, y: B },
        players: [A, B, C],
      },
      {
        active: C,
        groups: { a2: [A, 2], n1: [C, 2] },
        trails: { A: ['t2'] },
        territory: { t1: A, i1: A },
        players: [A, B, C],
        winner: A,
      },
      step(id('a1'), id('a2'), 2),
    );
    expect(kinds(list)).toEqual([
      'moved',
      'trailLaid',
      'trailCut',
      'enclosureClosed',
      'territoryCaptured',
      'territoryLost',
      'unitsProduced',
      'seatVanished',
      'turnPassed',
      'matchWon',
    ]);
  });
});

describe('resolveBatch', () => {
  const stepOf = (before: Spec, after: Spec, move: Move): AppliedStep => ({
    before: state(before),
    after: state(after),
    move,
  });

  it('is empty for no steps', () => {
    expect(resolveBatch([])).toEqual([]);
  });

  it('reads each step on its own and concatenates in order', () => {
    const first = stepOf({ groups: { a1: [A, 1] } }, { groups: { a2: [A, 1] } }, step(id('a1'), id('a2'), 1));
    const second = stepOf({ active: A }, { active: B }, endTurn());
    expect(resolveBatch([first, second])).toEqual([
      ...resolveEvents(first),
      { kind: 'turnPassed', from: A, to: B },
    ]);
    expect(kinds(resolveBatch([first, second]))).toEqual(['moved', 'turnPassed']);
    expect(kinds(resolveBatch([second, first]))).toEqual(['turnPassed', 'moved']);
  });
});



