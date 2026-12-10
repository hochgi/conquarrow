/**
 * P119 D2, D4: the timeline. Scenarios E8, E13–E15, E18–E20, E28, E29;
 * invariants 5, 6, 8, 12, 14, 15, 21.
 */

import { describe, expect, it } from 'vitest';
import type { Move } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { replay } from '@conquarrow/rules-core';
import { stateDigest } from '../src/online-replay';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { recordFromMatchLog, type ReplayRecord } from '../src/replay-viewer/source';
import {
  bufferedOf,
  divergence,
  extendTimeline,
  isComplete,
  openTimeline,
  turnLabelsOf,
  turnStartsOf,
  type Timeline,
  type TimelineDeps,
} from '../src/replay-viewer/timeline';
import {
  config3,
  config6,
  countedDeps,
  FIXTURES,
  fixtureLog,
  generated,
  prng,
  readText,
  replayAll,
  rules,
  withLimits,
} from './replay-viewer.support';

const record = (moves: readonly Move[], over: Partial<ReplayRecord> = {}): ReplayRecord => ({
  format: 'match-log',
  config: config3,
  moves,
  seats: [],
  declared: {},
  ...over,
});

const open = (r: ReplayRecord, deps: TimelineDeps = countedDeps()): Timeline => {
  const opened = openTimeline(r, deps, VIEWER_CONFIG);
  if (!opened.ok) throw new Error(opened.reason);
  return opened.timeline;
};

const build = (t: Timeline, deps: TimelineDeps = countedDeps()): Timeline =>
  extendTimeline(t, deps, VIEWER_CONFIG, Number.MAX_SAFE_INTEGER);

const moves = generated(config3, 60);
const end: Move = { kind: 'endTurn' };
const step = (count: number): Move => ({ kind: 'step', from: 'tiling:a:0,0,0', exit: 'tiling:a:1,0,0', count } as Move);

describe('openTimeline', () => {
  it('invariant 5: frame 0 is makeMatch(config) and nothing is applied', () => {
    const deps = countedDeps();
    const t = open(record(moves), deps);
    expect(t.frames).toHaveLength(1);
    expect(stateDigest(t.frames[0]?.state ?? makeMatch())).toBe(stateDigest(makeMatch(config3)));
    expect(t.frames[0]?.events).toEqual([]);
    expect(deps.applies()).toBe(0);
    expect(deps.opens()).toBe(1);
    expect(t.length).toBe(60);
    expect(t.stop).toBeUndefined();
    expect(bufferedOf(t)).toBe(0);
    expect(isComplete(t)).toBe(false);
  });

  it('E8 a makeMatch throw is a bad-config reason, one line, clipped', () => {
    const deps: TimelineDeps = {
      rules,
      makeMatch: () => {
        throw new Error('home cells\n  overlap at radius 3 because the board is too small for six seats');
      },
    };
    expect(openTimeline(record(moves), deps, withLimits({ reasonChars: 20 }))).toEqual({
      ok: false,
      reason: 'home cells overlap …',
    });
  });

  it('an empty move list is complete at once', () => {
    const t = open(record([]));
    expect(t.length).toBe(0);
    expect(isComplete(t)).toBe(true);
    expect(t.turnStarts).toEqual([0]);
    expect(t.turnOf).toEqual([1]);
  });
});

describe('extendTimeline', () => {
  it('invariant 5, 8: n frames cost n applies, each frame is apply of the one before', () => {
    const deps = countedDeps();
    const t0 = open(record(moves), deps);
    const t1 = extendTimeline(t0, deps, VIEWER_CONFIG, 7);
    expect(deps.applies()).toBe(7);
    expect(bufferedOf(t1)).toBe(7);
    expect(t0.frames).toHaveLength(1);
    for (let k = 1; k <= 7; k += 1) {
      const before = t1.frames[k - 1]?.state;
      const move = moves[k - 1];
      if (before === undefined || move === undefined) throw new Error('missing');
      expect(stateDigest(t1.frames[k]?.state ?? before)).toBe(stateDigest(rules.apply(before, move)));
    }
    const t2 = extendTimeline(t1, deps, VIEWER_CONFIG, 1000);
    expect(deps.applies()).toBe(60);
    expect(isComplete(t2)).toBe(true);
    expect(bufferedOf(t2)).toBe(60);
    const t3 = extendTimeline(t2, deps, VIEWER_CONFIG, 5);
    expect(deps.applies()).toBe(60);
    expect(t3).toBe(t2);
  });

  it('a zero count builds nothing', () => {
    const deps = countedDeps();
    const t0 = open(record(moves), deps);
    expect(extendTimeline(t0, deps, VIEWER_CONFIG, 0)).toBe(t0);
    expect(deps.applies()).toBe(0);
  });

  it('each frame carries the events of its move', () => {
    const t = build(open(record(moves)));
    const withEvents = t.frames.slice(1).filter((f) => f.events.length > 0);
    expect(withEvents.length).toBeGreaterThan(0);
    expect(t.frames.slice(1).every((f) => f.events.some((e) => e.kind === 'moved' || e.kind === 'turnPassed' || e.kind === 'stackSplit' || e.kind === 'stackMerged' || e.kind === 'combat' || e.kind === 'sentryLeft' || e.kind === 'trailLaid' || e.kind === 'unitsProduced' || e.kind === 'matchWon'))).toBe(true);
  });

  it('E13 a move the engine rejects stops the timeline there with its message', () => {
    const bad = [...moves.slice(0, 12), step(99), ...moves.slice(13)];
    const deps = countedDeps();
    const t = build(open(record(bad), deps), deps);
    expect(t.length).toBe(12);
    expect(t.frames).toHaveLength(13);
    expect(t.stop?.index).toBe(12);
    expect(t.stop?.reason.length).toBeGreaterThan(0);
    expect(t.stop?.reason).not.toContain('\n');
    expect(isComplete(t)).toBe(true);
    expect(deps.applies()).toBe(13);
    expect(t.turnStarts.every((s) => s <= 12)).toBe(true);
    expect(t.turnOf).toHaveLength(13);
  });

  it('E13 the stop reason is clipped to reasonChars', () => {
    const deps = countedDeps();
    const opened = openTimeline(record([step(99)]), deps, withLimits({ reasonChars: 5 }));
    if (!opened.ok) throw new Error('open');
    const t = extendTimeline(opened.timeline, deps, withLimits({ reasonChars: 5 }), 3);
    expect(t.stop?.reason).toHaveLength(5);
    expect(t.stop?.reason.endsWith('…')).toBe(true);
  });

  it('E14 the first move rejected leaves length 0', () => {
    const t = build(open(record([step(99), ...moves])));
    expect(t.length).toBe(0);
    expect(t.stop?.index).toBe(0);
    expect(t.frames).toHaveLength(1);
  });

  it('E15 moves after the game was won stop at the win', () => {
    const log = fixtureLog();
    const r = recordFromMatchLog({ ...log, moves: [...log.moves, end, end, end] }, VIEWER_CONFIG);
    if (!r.ok) throw new Error('parse');
    const t = build(open(r.record));
    expect(t.length).toBe(log.moves.length);
    expect(t.stop?.index).toBe(log.moves.length);
    expect(t.frames[t.length]?.state.winner).toBe(log.winner);
  });

  it('invariant 6: every fixture replays to replay() over its accepted prefix, and to its recorded winner', () => {
    const outcomes: string[] = [];
    for (const path of FIXTURES) {
      const r = recordFromMatchLog(JSON.parse(readText(path)), VIEWER_CONFIG);
      if (!r.ok) throw new Error(path);
      const t = build(open(r.record));
      const last = t.frames[t.length]?.state;
      if (last === undefined) throw new Error('no last frame');
      // The oracle: replay() over the moves the engine accepts.
      const accepted = r.record.moves.slice(0, t.length);
      const oracle = replay(rules, makeMatch(r.record.config), accepted, { requireLegal: false });
      expect(stateDigest(last)).toBe(stateDigest(oracle));
      if (t.stop === undefined) {
        expect(t.length).toBe(r.record.moves.length);
        expect(last.winner).toBe(r.record.declared.winner);
        expect(divergence(t)).toEqual([]);
      } else {
        const next = r.record.moves[t.length];
        if (next === undefined) throw new Error('stop past the end');
        expect(() => rules.apply(last, next)).toThrow();
      }
      outcomes.push(t.stop === undefined ? 'whole' : `stop ${String(t.stop.index)}`);
    }
    // Recorded under the rules of their day: the measured outcome is pinned.
    expect(outcomes).toMatchInlineSnapshot(`
      [
        "whole",
        "stop 265",
        "whole",
        "whole",
        "whole",
      ]
    `);
  }, 60_000);

  it('E29, invariant 15: a generated 6-seat log of 1000+ moves builds every frame with one apply each', () => {
    const six = generated(config6, 1100);
    expect(six.length).toBeGreaterThanOrEqual(1000);
    const deps = countedDeps();
    let t = open(record(six, { config: config6 }), deps);
    let slices = 0;
    while (!isComplete(t)) {
      t = extendTimeline(t, deps, VIEWER_CONFIG, 97);
      slices += 1;
    }
    expect(slices).toBe(Math.ceil(six.length / 97));
    expect(deps.applies()).toBe(six.length);
    expect(t.length).toBe(six.length);
    expect(stateDigest(t.frames[six.length]?.state ?? makeMatch())).toBe(stateDigest(replayAll(config6, six)));
  }, 60_000);
});

describe('E28, invariant 12: turns', () => {
  it.each([
    [[end], [0], [1, 2]],
    [[step(1), end], [0], [1, 1, 2]],
    [[end, end], [0, 1], [1, 2, 3]],
    [[step(1), end, step(1)], [0, 2], [1, 1, 2, 2]],
    [[step(1), step(1)], [0], [1, 1, 1]],
    [[], [0], [1]],
  ])('moves %j', (list, starts, labels) => {
    expect(turnStartsOf(list, list.length)).toEqual(starts);
    expect(turnLabelsOf(list, list.length)).toEqual(labels);
  });

  it('only the first `length` moves count', () => {
    expect(turnStartsOf([end, end, end], 1)).toEqual([0]);
    expect(turnLabelsOf([end, end, end], 1)).toEqual([1, 2]);
    expect(turnStartsOf([end, end, end], 2)).toEqual([0, 1]);
  });

  it('a label is 1 plus the endTurns before the frame; endTurns equal the recorded turns', () => {
    const r = prng(5);
    for (let run = 0; run < 20; run += 1) {
      const n = r.int(0, moves.length);
      const labels = turnLabelsOf(moves, n);
      const starts = turnStartsOf(moves, n);
      for (let k = 0; k <= n; k += 1) {
        expect(labels[k]).toBe(1 + moves.slice(0, k).filter((m) => m.kind === 'endTurn').length);
      }
      for (const [i, s] of starts.entries()) expect(labels[s]).toBe(i + 1);
    }
    const log = fixtureLog(FIXTURES[1]);
    const ends = log.moves.filter((m) => m.kind === 'endTurn').length;
    expect(turnLabelsOf(log.moves, log.moves.length).at(-1)).toBe(ends + 1);
  });
});

describe('E18–E20, invariant 21: divergence', () => {
  const log = fixtureLog();
  const winner = String(log.winner);
  const full = build(open(record(log.moves, { config: log.config })));
  const last = full.frames[full.length]?.state;
  const turns = log.moves.filter((m) => m.kind === 'endTurn').length;
  const other = log.seats.map((s) => String(s.player)).find((p) => p !== winner) ?? '';
  const withDeclared = (declared: ReplayRecord['declared']): Timeline => ({ ...full, record: { ...full.record, declared } });

  it.each([
    [{ winner: other }, [`winner: recorded ${other}, replay ${winner}`]],
    [{ winner: null }, [`winner: recorded none, replay ${winner}`]],
    [{ activePlayer: 'Z' }, [`activePlayer: recorded Z, replay ${String(last?.activePlayer)}`]],
    [{ turns: turns - 2 }, [`turns: recorded ${String(turns - 2)}, replay ${String(turns)}`]],
    [
      { winner: other, turns: turns + 1 },
      [`winner: recorded ${other}, replay ${winner}`, `turns: recorded ${String(turns + 1)}, replay ${String(turns)}`],
    ],
  ])('E18 %j', (declared, what) => {
    expect(divergence(withDeclared(declared))).toEqual(what);
  });

  it('E18 a replay with no winner against a recorded one names none', () => {
    const t = build(open(record(moves.slice(0, 4), { declared: { winner: 'B' } })));
    expect(divergence(t)).toEqual(['winner: recorded B, replay none']);
  });

  it('E19 an absent recorded end never diverges; a matching one does not either', () => {
    expect(divergence(withDeclared({}))).toEqual([]);
    expect(divergence(withDeclared({ winner, activePlayer: String(last?.activePlayer), turns }))).toEqual([]);
    const unfinished = build(open(record(moves.slice(0, 4), { declared: { winner: null } })));
    expect(divergence(unfinished)).toEqual([]);
  });

  it('E20 no divergence until the last frame is built, and none with a fault or a stop', () => {
    const partial = extendTimeline(open(record(log.moves, { config: log.config, declared: { winner: other } })), countedDeps(), VIEWER_CONFIG, 10);
    expect(divergence(partial)).toEqual([]);
    expect(divergence({ ...withDeclared({ winner: other }), record: { ...full.record, declared: { winner: other }, fault: { kind: 'limit', index: 9 } } })).toEqual([]);
    expect(divergence({ ...withDeclared({ winner: other }), stop: { index: 3, reason: 'x' } })).toEqual([]);
  });
});
