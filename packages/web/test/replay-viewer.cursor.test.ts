/**
 * P119 D6, D7: the cursor reducer and the tick delay.
 * Scenarios C9–C13, C15, E14, E16, E34–E37; invariants 9–11.
 */

import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { VIEWER_CONFIG, type Pace } from '../src/replay-viewer/config';
import {
  clampFrame,
  initialCursor,
  nextTurnStart,
  prevTurnStart,
  reduceCursor,
  tickTarget,
  type CursorAction,
  type CursorBounds,
  type CursorState,
} from '../src/replay-viewer/cursor';
import { paceLabel, samePace, tickDelayMs } from '../src/replay-viewer/pacing';
import type { Frame } from '../src/replay-viewer/timeline';
import { prng } from './replay-viewer.support';

const ONE: Pace = { kind: 'rate', rate: 1 };
const FOUR: Pace = { kind: 'rate', rate: 4 };
const TURNS: Pace = { kind: 'turns' };
/** 600 moves; turn t (1-based) starts at 5·(t−1) for t ≤ 120. Turn 5 is 20, turn 6 is 25. */
const bounds: CursorBounds = { length: 600, turnStarts: Array.from({ length: 120 }, (_, i) => i * 5) };
const at = (cursor: number, playing = false, pace: Pace = ONE): CursorState => ({ cursor, playing, pace, follow: true });
const run = (s: CursorState, ...actions: CursorAction[]): CursorState =>
  actions.reduce((acc, a) => reduceCursor(acc, a, bounds), s);

describe('helpers', () => {
  it('clampFrame keeps 0 … length and makes a non-finite index 0', () => {
    expect(clampFrame(-5, 600)).toBe(0);
    expect(clampFrame(0, 600)).toBe(0);
    expect(clampFrame(600, 600)).toBe(600);
    expect(clampFrame(601, 600)).toBe(600);
    expect(clampFrame(4.7, 600)).toBe(4);
    expect(clampFrame(Number.NaN, 600)).toBe(0);
    expect(clampFrame(Number.POSITIVE_INFINITY, 600)).toBe(0);
  });

  it('turn starts around a cursor', () => {
    expect(nextTurnStart(22, bounds)).toBe(25);
    expect(nextTurnStart(25, bounds)).toBe(30);
    expect(nextTurnStart(595, bounds)).toBe(600);
    expect(nextTurnStart(600, bounds)).toBe(600);
    expect(prevTurnStart(22, bounds)).toBe(20);
    expect(prevTurnStart(20, bounds)).toBe(15);
    expect(prevTurnStart(0, bounds)).toBe(0);
    expect(prevTurnStart(600, bounds)).toBe(595);
  });

  it('initialCursor opens paused at the clamped frame, following, at the pace given', () => {
    expect(initialCursor(FOUR, 45, bounds)).toEqual({ cursor: 45, playing: false, pace: FOUR, follow: true });
    expect(initialCursor(ONE, 9e9, bounds).cursor).toBe(600);
    expect(initialCursor(ONE, -2, bounds).cursor).toBe(0);
  });

  it('tickTarget is one move, or the next turn start in turns pace', () => {
    expect(tickTarget(at(10), bounds)).toBe(11);
    expect(tickTarget(at(600), bounds)).toBe(600);
    expect(tickTarget(at(22, true, TURNS), bounds)).toBe(25);
  });
});

describe('C9, C10, C11, C13, C15: actions', () => {
  it('C10 step forward and back pause', () => {
    expect(run(at(10, true), { type: 'step', by: 1 })).toEqual(at(11));
    expect(run(at(11), { type: 'step', by: -1 }, { type: 'step', by: -1 })).toEqual(at(9));
  });

  it('C11 turn navigation and jumps', () => {
    expect(run(at(22, true), { type: 'nextTurn' })).toEqual(at(25));
    expect(run(at(25), { type: 'prevTurn' }).cursor).toBe(20);
    expect(run(at(25), { type: 'prevTurn' }, { type: 'prevTurn' }).cursor).toBe(15);
    expect(run(at(25, true), { type: 'jumpTurn', turn: 80 })).toEqual(at(395));
    expect(run(at(25), { type: 'jumpTurn', turn: 2.6 }).cursor).toBe(5);
  });

  it('C9 pause holds the frame, play resumes from it; toggle flips', () => {
    expect(run(at(10, true), { type: 'pause' })).toEqual(at(10));
    expect(run(at(10), { type: 'play' })).toEqual(at(10, true));
    expect(run(at(10), { type: 'toggle' })).toEqual(at(10, true));
    expect(run(at(10, true), { type: 'toggle' })).toEqual(at(10));
  });

  it('C13 setPace keeps playing as it was; toggleFollow flips follow', () => {
    expect(run(at(10, true), { type: 'setPace', pace: FOUR })).toEqual(at(10, true, FOUR));
    expect(run(at(10), { type: 'setPace', pace: TURNS })).toEqual(at(10, false, TURNS));
    expect(run(at(10), { type: 'toggleFollow' })).toEqual({ ...at(10), follow: false });
    expect(run(at(10), { type: 'toggleFollow' }, { type: 'toggleFollow' })).toEqual(at(10));
  });

  it('toStart and toEnd pause', () => {
    expect(run(at(10, true), { type: 'toStart' })).toEqual(at(0));
    expect(run(at(10, true), { type: 'toEnd' })).toEqual(at(600));
  });

  it('tick advances one move, or one turn in turns pace, and stops at the end (C15)', () => {
    expect(run(at(10, true), { type: 'tick' })).toEqual(at(11, true));
    expect(run(at(22, true, TURNS), { type: 'tick' })).toEqual(at(25, true, TURNS));
    expect(run(at(599, true), { type: 'tick' })).toEqual(at(600));
    expect(run(at(597, true, TURNS), { type: 'tick' })).toEqual(at(600, false, TURNS));
    expect(run(at(10), { type: 'tick' })).toEqual(at(10));
  });

  it('C15, invariant 11: play at the end restarts from 0; play with length 0 does nothing (E14, E16)', () => {
    expect(run(at(600), { type: 'play' })).toEqual(at(0, true));
    const empty: CursorBounds = { length: 0, turnStarts: [0] };
    expect(reduceCursor(at(0), { type: 'play' }, empty)).toEqual(at(0));
    expect(reduceCursor(at(0), { type: 'toggle' }, empty)).toEqual(at(0));
    expect(reduceCursor(at(0, true), { type: 'tick' }, empty)).toEqual(at(0));
  });
});

describe('E34, E35: the bounds', () => {
  it.each<[number, CursorAction, number]>([
    [0, { type: 'step', by: -1 }, 0],
    [0, { type: 'prevTurn' }, 0],
    [599, { type: 'step', by: 1 }, 600],
    [600, { type: 'step', by: 1 }, 600],
    [600, { type: 'nextTurn' }, 600],
    [10, { type: 'seek', to: -5 }, 0],
    [10, { type: 'seek', to: 601 }, 600],
    [10, { type: 'seek', to: 600 }, 600],
    [10, { type: 'seek', to: 599 }, 599],
    [10, { type: 'jumpTurn', turn: 0 }, 0],
    [10, { type: 'jumpTurn', turn: 1 }, 0],
    [10, { type: 'jumpTurn', turn: 9999 }, 595],
    [10, { type: 'jumpTurn', turn: 120 }, 595],
    [10, { type: 'jumpTurn', turn: Number.NaN }, 0],
  ])('at %i, %j → %i', (from, action, to) => {
    expect(run(at(from), action).cursor).toBe(to);
  });

  it('E35 a seek while playing pauses', () => {
    expect(run(at(10, true), { type: 'seek', to: 200 })).toEqual(at(200));
  });
});

describe('invariants 9, 10: from every state', () => {
  const actions: readonly CursorAction[] = [
    { type: 'play' },
    { type: 'pause' },
    { type: 'toggle' },
    { type: 'step', by: 1 },
    { type: 'step', by: -1 },
    { type: 'nextTurn' },
    { type: 'prevTurn' },
    { type: 'seek', to: 333 },
    { type: 'seek', to: -1 },
    { type: 'jumpTurn', turn: 7 },
    { type: 'toStart' },
    { type: 'toEnd' },
    { type: 'setPace', pace: TURNS },
    { type: 'setPace', pace: ONE },
    { type: 'toggleFollow' },
    { type: 'tick' },
  ];

  it('the cursor stays within 0 … length through random action sequences', () => {
    const r = prng(19);
    let s = at(0);
    for (let i = 0; i < 2000; i += 1) {
      s = reduceCursor(s, actions[r.int(0, actions.length - 1)] as CursorAction, bounds);
      expect(s.cursor).toBeGreaterThanOrEqual(0);
      expect(s.cursor).toBeLessThanOrEqual(600);
      expect(Number.isInteger(s.cursor)).toBe(true);
    }
  });

  it('step +1 then −1 returns, except at length; seek twice is seek once', () => {
    const r = prng(23);
    for (let i = 0; i < 200; i += 1) {
      const c = r.int(0, 599);
      expect(run(at(c), { type: 'step', by: 1 }, { type: 'step', by: -1 }).cursor).toBe(c);
      const once = run(at(c), { type: 'seek', to: r.int(-10, 700) });
      expect(reduceCursor(once, { type: 'seek', to: once.cursor }, bounds)).toEqual(once);
    }
    expect(run(at(600), { type: 'step', by: 1 }, { type: 'step', by: -1 }).cursor).toBe(599);
  });
});

describe('D7, E36, E37: tickDelayMs', () => {
  const t = VIEWER_CONFIG.timing;
  const quiet: Frame = { state: makeMatch(), events: [] };
  const withEvent = (kind: GameEvent['kind']): Frame => ({ state: quiet.state, events: [{ kind } as GameEvent] });
  const stepMove = { kind: 'step', from: 'a', exit: 'b', count: 1 } as never;
  const end = { kind: 'endTurn' } as const;

  it('the base is per next move kind, divided by the rate', () => {
    expect(tickDelayMs(quiet, stepMove, ONE, VIEWER_CONFIG)).toBe(t.stepMs);
    expect(tickDelayMs(quiet, end, ONE, VIEWER_CONFIG)).toBe(t.endTurnMs);
    expect(tickDelayMs(quiet, undefined, ONE, VIEWER_CONFIG)).toBe(t.stepMs);
    expect(tickDelayMs(quiet, stepMove, FOUR, VIEWER_CONFIG)).toBe(Math.round(t.stepMs / 4));
    expect(tickDelayMs(quiet, end, { kind: 'rate', rate: 0.5 }, VIEWER_CONFIG)).toBe(t.endTurnMs * 2);
  });

  it('E37 a hold event lengthens only that frame, by the named hold', () => {
    for (const kind of VIEWER_CONFIG.holdEvents) {
      expect(tickDelayMs(withEvent(kind), stepMove, ONE, VIEWER_CONFIG) - tickDelayMs(quiet, stepMove, ONE, VIEWER_CONFIG)).toBe(
        t.eventHoldMs,
      );
    }
    expect(tickDelayMs(withEvent('moved'), stepMove, ONE, VIEWER_CONFIG)).toBe(t.stepMs);
    expect(tickDelayMs(withEvent('combat'), stepMove, FOUR, VIEWER_CONFIG)).toBe(Math.round((t.stepMs + t.eventHoldMs) / 4));
  });

  it('E36 turns pace holds the turn interval; nothing is below the floor', () => {
    expect(tickDelayMs(withEvent('combat'), stepMove, TURNS, VIEWER_CONFIG)).toBe(t.turnMs);
    const fast = { kind: 'rate', rate: 1000 } as const;
    expect(tickDelayMs(quiet, stepMove, fast, VIEWER_CONFIG)).toBe(t.floorMs);
    const slowFloor = { ...VIEWER_CONFIG, timing: { ...t, floorMs: t.turnMs + 1 } };
    expect(tickDelayMs(quiet, stepMove, TURNS, slowFloor)).toBe(t.turnMs + 1);
    const exact = { ...VIEWER_CONFIG, timing: { ...t, floorMs: t.stepMs } };
    expect(tickDelayMs(quiet, stepMove, ONE, exact)).toBe(t.stepMs);
    for (const pace of VIEWER_CONFIG.paces) {
      expect(tickDelayMs(quiet, end, pace, VIEWER_CONFIG)).toBeGreaterThanOrEqual(t.floorMs);
    }
  });

  it('labels and equality of paces', () => {
    expect(VIEWER_CONFIG.paces.map(paceLabel)).toEqual(['0.5×', '1×', '2×', '4×', '8×', 'Turns']);
    expect(samePace(ONE, { kind: 'rate', rate: 1 })).toBe(true);
    expect(samePace(ONE, FOUR)).toBe(false);
    expect(samePace(TURNS, { kind: 'turns' })).toBe(true);
    expect(samePace(TURNS, ONE)).toBe(false);
    expect(samePace(ONE, TURNS)).toBe(false);
  });
});
