/**
 * P119 — the pure state machine, message by message: the exact model and the
 * exact effects. The controller test runs the same machine through timers;
 * this one pins what it asks for (S3.1–S3.8, S4.1–S4.3, S1.5, S1.9, E32, E44).
 */

import { describe, expect, it } from 'vitest';
import type { Move } from '@conquarrow/contracts';
import { makeLayout, makeMatch } from '@conquarrow/geometry-tiling';
import { createViewport } from '../src/viewport';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { reduceCursor } from '../src/replay-viewer/cursor';
import { initialModel, update, type MachineEnv, type ViewerModel, type ViewerMsg } from '../src/replay-viewer/machine';
import type { ReplayRecord } from '../src/replay-viewer/source';
import { extendTimeline, type Timeline } from '../src/replay-viewer/timeline';
import { config3, generated, rules } from './replay-viewer.support';

const env: MachineEnv = { deps: { rules, makeMatch }, config: VIEWER_CONFIG, layout: makeLayout() };
const moves = generated(config3, 40);
const record = (list: readonly Move[] = moves): ReplayRecord => ({
  format: 'match-log',
  config: config3,
  moves: list,
  seats: [],
  declared: {},
});

const start = (): ViewerModel => initialModel(0, createViewport(400, 300), VIEWER_CONFIG).model;
const run = (model: ViewerModel, ...msgs: ViewerMsg[]) => {
  let step = { model, effects: [] as readonly unknown[] };
  for (const msg of msgs) step = update(step.model, msg, env);
  return step;
};
const loaded = (list: readonly Move[] = moves) => run(start(), { type: 'loaded', result: { ok: true, record: record(list) } });
const timelineOf = (m: ViewerModel): Timeline => {
  if (m.timeline === undefined) throw new Error('no timeline');
  return m.timeline;
};
/** Loaded and fully built, with no slice pending. */
const ready = (list: readonly Move[] = moves): ViewerModel => {
  const m = loaded(list).model;
  const t = extendTimeline(timelineOf(m), env.deps, VIEWER_CONFIG, Number.MAX_SAFE_INTEGER);
  return run(m, { type: 'built', timeline: t }).model;
};
const play = { type: 'act', action: { type: 'play' } } as const;

describe('loading', () => {
  it('the opening asks for the log and nothing else', () => {
    expect(initialModel(3, createViewport(1, 1), VIEWER_CONFIG).effects).toEqual([{ kind: 'load' }]);
  });

  it('a loaded log opens with one slice asked for; an empty one asks none', () => {
    const one = loaded();
    expect(one.effects).toEqual([{ kind: 'slice' }]);
    expect(one.model).toMatchObject({ phase: 'ready', slicePending: true, tickPending: false });
    const none = loaded([]);
    expect(none.effects).toEqual([]);
    expect(none.model.slicePending).toBe(false);
  });

  it('an error and a second load change nothing more and ask for nothing', () => {
    const err = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'not-json' } } });
    expect(err.effects).toEqual([]);
    expect(err.model).toMatchObject({ phase: 'error', error: { code: 'not-json' } });
    const once = loaded().model;
    expect(run(once, { type: 'loaded', result: { ok: true, record: record() } })).toEqual({ model: once, effects: [] });
  });

  it('E44 signedIn reloads once, only from unauthorized', () => {
    const unauth = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'unauthorized' } } }).model;
    const first = run(unauth, { type: 'signedIn' });
    expect(first.effects).toEqual([{ kind: 'load' }]);
    expect(first.model).toMatchObject({ phase: 'loading', retried: true });
    expect('error' in first.model).toBe(false);
    const second = run(first.model, { type: 'loaded', result: { ok: false, error: { code: 'unauthorized' } } }, { type: 'signedIn' });
    expect(second.effects).toEqual([]);
    for (const code of ['failed', 'forbidden'] as const) {
      const m = run(start(), { type: 'loaded', result: { ok: false, error: { code } } }).model;
      expect(run(m, { type: 'signedIn' }).effects).toEqual([]);
    }
    expect(run(start(), { type: 'signedIn' }).effects).toEqual([]);
    expect(run(ready(), { type: 'signedIn' }).effects).toEqual([]);
  });

  it('S1.9 retry reloads only from failed, keeping the retry flag', () => {
    const failed = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'failed' } } }).model;
    const r = run(failed, { type: 'retry' });
    expect(r.effects).toEqual([{ kind: 'load' }]);
    expect(r.model).toMatchObject({ phase: 'loading', retried: false });
    const unauth = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'unauthorized' } } }).model;
    expect(run(unauth, { type: 'retry' }).effects).toEqual([]);
    expect(run(start(), { type: 'retry' }).effects).toEqual([]);
    expect(run(ready(), { type: 'retry' }).effects).toEqual([]);
  });

  it('signIn and leave are effects only', () => {
    const m = ready();
    expect(run(m, { type: 'signIn' })).toEqual({ model: m, effects: [{ kind: 'signIn' }] });
    expect(run(m, { type: 'leave' })).toEqual({ model: m, effects: [{ kind: 'leave' }] });
    expect(run(m, { type: 'command', command: 'leave' })).toEqual({ model: m, effects: [{ kind: 'leave' }] });
  });
});

describe('building (S3.1, S3.2, E32)', () => {
  it('a built slice that is not the end asks for one more slice', () => {
    const m = loaded().model;
    const part = extendTimeline(timelineOf(m), env.deps, VIEWER_CONFIG, 5);
    const r = run(m, { type: 'built', timeline: part });
    expect(r.effects).toEqual([{ kind: 'slice' }]);
    expect(r.model.slicePending).toBe(true);
    const whole = extendTimeline(part, env.deps, VIEWER_CONFIG, 1000);
    const done = run(r.model, { type: 'built', timeline: whole });
    expect(done.effects).toEqual([]);
    expect(done.model.slicePending).toBe(false);
  });

  it('built before ready is ignored', () => {
    const r = run(start(), { type: 'built', timeline: timelineOf(loaded().model) });
    expect(r.effects).toEqual([]);
    expect(r.model.timeline).toBeUndefined();
  });

  it('a stop under the cursor moves it to the new end and stops playing; at the end it stays', () => {
    const m = loaded().model;
    const part = extendTimeline(timelineOf(m), env.deps, VIEWER_CONFIG, 10);
    const t = { ...part, length: 10, stop: { index: 10, reason: 'x' } } as Timeline;
    const seeking = { ...m, cursor: { ...m.cursor, cursor: 20, playing: true } };
    const r = run(seeking, { type: 'built', timeline: t });
    expect(r.model.cursor).toMatchObject({ cursor: 10, playing: false });
    const at = { ...m, cursor: { ...m.cursor, cursor: 10, playing: true } };
    expect(run(at, { type: 'built', timeline: t }).model.cursor).toMatchObject({ cursor: 10, playing: true });
  });

  it('E32 a slice resumes a stalled playback with one tick', () => {
    const m = loaded().model;
    const p = run(m, play);
    // Frame 1 is not built: playing, but no tick asked for.
    expect(p.effects).toEqual([]);
    expect(p.model).toMatchObject({ tickPending: false, cursor: { playing: true } });
    const stalled = run(p.model, { type: 'tick' });
    expect(stalled.model.cursor.cursor).toBe(0);
    expect(stalled.effects).toEqual([]);
    expect(stalled.model.tickPending).toBe(false);
    const part = extendTimeline(timelineOf(m), env.deps, VIEWER_CONFIG, 3);
    const resumed = run(stalled.model, { type: 'built', timeline: part });
    expect(resumed.effects).toEqual([{ kind: 'slice' }, { kind: 'tick', delayMs: expect.any(Number) as number }]);
    expect(resumed.model.tickPending).toBe(true);
    expect(run(resumed.model, { type: 'built', timeline: part }).effects).toEqual([{ kind: 'slice' }]);
  });
});

describe('playing (S3.3–S3.8)', () => {
  it('play asks for exactly one tick; a tick advances one frame and asks for the next', () => {
    const p = run(ready(), play);
    expect(p.effects).toHaveLength(1);
    expect(p.model.tickPending).toBe(true);
    const t = run(p.model, { type: 'tick' });
    expect(t.model.cursor.cursor).toBe(1);
    expect(t.effects).toHaveLength(1);
    expect(t.model.tickPending).toBe(true);
  });

  it('S3.4 the last tick stops playing and asks for nothing', () => {
    const m = ready();
    const near = { ...m, cursor: { ...m.cursor, cursor: 39, playing: true }, tickPending: true };
    const r = run(near, { type: 'tick' });
    expect(r.model.cursor).toMatchObject({ cursor: 40, playing: false });
    expect(r.effects).toEqual([]);
    expect(r.model.tickPending).toBe(false);
  });

  it('a tick while paused, before ready, or with no timeline only clears the pending flag', () => {
    const m = { ...ready(), tickPending: true };
    expect(run(m, { type: 'tick' })).toEqual({ model: { ...m, tickPending: false }, effects: [] });
    const loading = { ...start(), tickPending: true, cursor: { ...start().cursor, playing: true } };
    expect(run(loading, { type: 'tick' })).toEqual({ model: { ...loading, tickPending: false }, effects: [] });
    const failed = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'failed' } } }).model;
    const errored = { ...failed, tickPending: true, cursor: { ...failed.cursor, playing: true } };
    expect(run(errored, { type: 'tick' })).toEqual({ model: { ...errored, tickPending: false }, effects: [] });
  });

  it('pause cancels the pending tick; play while playing asks for nothing', () => {
    const p = run(ready(), play).model;
    expect(run(p, play).effects).toEqual([]);
    const paused = run(p, { type: 'act', action: { type: 'pause' } });
    expect(paused.effects).toEqual([{ kind: 'cancelTick' }]);
    expect(paused.model.tickPending).toBe(false);
    expect(run(paused.model, { type: 'act', action: { type: 'pause' } }).effects).toEqual([]);
  });

  it('a pace change while playing cancels and reschedules; while paused, nothing', () => {
    const p = run(ready(), play).model;
    const sped = run(p, { type: 'act', action: { type: 'setPace', pace: { kind: 'rate', rate: 8 } } });
    expect(sped.effects.map((e) => (e as { kind: string }).kind)).toEqual(['cancelTick', 'tick']);
    expect(sped.model.tickPending).toBe(true);
    const same = run(p, { type: 'act', action: { type: 'setPace', pace: { kind: 'rate', rate: 1 } } });
    expect(same.effects).toEqual([]);
    expect(run(ready(), { type: 'act', action: { type: 'setPace', pace: { kind: 'turns' } } }).effects).toEqual([]);
  });

  it('a seek while playing pauses and cancels; acts before ready do nothing', () => {
    const p = run(ready(), play).model;
    const s = run(p, { type: 'act', action: { type: 'seek', to: 12 } });
    expect(s.effects).toEqual([{ kind: 'cancelTick' }]);
    expect(s.model).toMatchObject({ tickPending: false, cursor: { cursor: 12, playing: false } });
    expect(run(start(), play)).toEqual({ model: start(), effects: [] });
    const errored = run(start(), { type: 'loaded', result: { ok: false, error: { code: 'failed' } } }).model;
    expect(run(errored, play)).toEqual({ model: errored, effects: [] });
    expect(run(errored, { type: 'act', action: { type: 'step', by: 1 } })).toEqual({ model: errored, effects: [] });
  });

  it('play with no tick pending but nothing to play schedules nothing', () => {
    expect(run(ready([]), play).effects).toEqual([]);
  });

  it('follow: a cursor change recentres an off-screen move; the same cursor does not move the camera', () => {
    const m = ready();
    const far = { ...m, camera: { ...m.camera, viewport: { ...m.camera.viewport, cx: 1000, cy: 1000 } } };
    const moved = run(far, { type: 'act', action: { type: 'step', by: 1 } });
    expect(moved.model.camera.viewport.cx).not.toBe(1000);
    const same = run(far, { type: 'act', action: { type: 'step', by: -1 } });
    expect(same.model.camera).toBe(far.camera);
    const toggled = run(far, { type: 'act', action: { type: 'toggleFollow' } });
    expect(toggled.model.camera).toBe(far.camera);
  });

  it('follow: an act that keeps the frame leaves an off-screen camera where it is', () => {
    const at5 = run(ready(), { type: 'act', action: { type: 'seek', to: 5 } }).model;
    const far = { ...at5, camera: { ...at5.camera, viewport: { ...at5.camera.viewport, cx: 1000, cy: 1000 } } };
    // The same frame reached by a move would recentre: the camera is off the move.
    const there = run(far, { type: 'act', action: { type: 'step', by: 1 } }, { type: 'act', action: { type: 'step', by: -1 } });
    expect(there.model.camera.viewport.cx).not.toBe(1000);
    const paced = run(far, { type: 'act', action: { type: 'setPace', pace: { kind: 'turns' } } });
    expect(paced.model.cursor.cursor).toBe(5);
    expect(paced.model.camera).toBe(far.camera);
  });

  it('an act that neither moves, pauses nor changes pace keeps the pending tick and asks for nothing', () => {
    const p = run(ready(), play).model;
    expect(p.tickPending).toBe(true);
    const followed = run(p, { type: 'act', action: { type: 'toggleFollow' } });
    expect(followed.effects).toEqual([]);
    expect(followed.model).toMatchObject({ tickPending: true, cursor: { playing: true, follow: false } });
  });
});

describe('dispose', () => {
  it.each([
    [false, false, []],
    [true, false, [{ kind: 'cancelTick' }]],
    [false, true, [{ kind: 'cancelSlice' }]],
    [true, true, [{ kind: 'cancelTick' }, { kind: 'cancelSlice' }]],
  ])('tick %s slice %s', (tickPending, slicePending, effects) => {
    const r = run({ ...ready(), tickPending, slicePending }, { type: 'dispose' });
    expect(r.effects).toEqual(effects);
    expect(r.model).toMatchObject({ phase: 'disposed', tickPending: false, slicePending: false });
    expect(run(r.model, play, { type: 'leave' }, { type: 'dispose' })).toEqual({ model: r.model, effects: [] });
  });
});

describe('cursor: pause is not toggle', () => {
  it('pause on a paused cursor stays paused', () => {
    const s = { cursor: 3, playing: false, pace: VIEWER_CONFIG.defaultPace, follow: true };
    expect(reduceCursor(s, { type: 'pause' }, { length: 10, turnStarts: [0] })).toEqual(s);
  });
});
