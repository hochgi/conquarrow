/**
 * P119 — the machine and its controller, driven through fake timers, a fake
 * clock and the real engine (counted). SCENARIOS 3 (S3.1–S3.8), 4 (S4.1–S4.3),
 * 7 (S7.1); scenarios C8–C13, C15, E14, E29–E36, E39, E40, E44, E48;
 * invariants 7, 8, 9, 11.
 */

import { describe, expect, it } from 'vitest';
import type { Move } from '@conquarrow/contracts';
import { makeLayout } from '@conquarrow/geometry-tiling';
import { arrowsOfMove } from '../src/spectate';
import { createViewport, toScreen } from '../src/viewport';
import { arrowCentroid } from '../src/replay-viewer/camera';
import { VIEWER_CONFIG, type KeyCommand, type ViewerConfig } from '../src/replay-viewer/config';
import { createViewerController } from '../src/replay-viewer/controller';
import type { ViewerModel, ViewerMsg } from '../src/replay-viewer/machine';
import { tickDelayMs } from '../src/replay-viewer/pacing';
import type { ReplayRecord } from '../src/replay-viewer/source';
import type { LoadResult, ReplaySource } from '../src/replay-viewer/sources';
import { viewOf, type ReadyView, type ViewerView } from '../src/replay-viewer/view-model';
import { config3, countedDeps, fakeTimers, generated, geometry, rules, settle } from './replay-viewer.support';

const layout = makeLayout();
const moves = generated(config3, 80);
const FOUR = { kind: 'rate', rate: 4 } as const;
const EIGHT = { kind: 'rate', rate: 8 } as const;

const record = (list: readonly Move[] = moves, over: Partial<ReplayRecord> = {}): ReplayRecord => ({
  format: 'match-log',
  config: config3,
  moves: list,
  seats: [],
  declared: {},
  ...over,
});

const sourceOf = (...results: LoadResult[]): ReplaySource & { readonly loads: () => number } => {
  let loads = 0;
  return {
    kind: 'live',
    load: () => {
      const result = results[Math.min(loads, results.length - 1)] as LoadResult;
      loads += 1;
      return Promise.resolve(result);
    },
    loads: () => loads,
  };
};

const start = async (
  rec: ReplayRecord = record(),
  opts: { readonly at?: number; readonly config?: ViewerConfig; readonly source?: ReplaySource } = {},
) => {
  const timers = fakeTimers();
  const deps = countedDeps();
  const config = opts.config ?? VIEWER_CONFIG;
  const source = opts.source ?? sourceOf({ ok: true, record: rec });
  const controller = createViewerController<ViewerView>({
    source,
    env: { deps, config, layout },
    ports: timers.ports,
    at: opts.at ?? 0,
    viewport: createViewport(400, 400),
    view: (model) => viewOf(model, { geometry, rules, config, source: source.kind }),
  });
  await settle();
  const ready = (): ReadyView => {
    const view = controller.getSnapshot();
    if (view.screen !== 'ready') throw new Error(`not ready: ${JSON.stringify(view)}`);
    return view;
  };
  const model = (): ViewerModel => controller.model();
  const act = (action: Extract<ViewerMsg, { type: 'act' }>['action']): void => {
    controller.dispatch({ type: 'act', action });
  };
  return { controller, timers, deps, ready, model, act };
};

const frameDelay = (m: ViewerModel, config: ViewerConfig = VIEWER_CONFIG): number => {
  const t = m.timeline;
  if (t === undefined) throw new Error('no timeline');
  const frame = t.frames[m.cursor.cursor];
  if (frame === undefined) throw new Error('not built');
  return tickDelayMs(frame, t.record.moves[m.cursor.cursor], m.cursor.pace, config);
};

describe('opening (S3.1, E29)', () => {
  it('opens paused at move 0 with one build slice scheduled through the injected scheduler', async () => {
    const s = await start();
    expect(s.ready().moveLine).toBe('Move 0 of 80');
    expect(s.model().cursor.playing).toBe(false);
    expect(s.timers.pending()).toEqual([0]);
    expect(s.deps.applies()).toBe(0);
  });

  it('a slice ends when sliceMs of the clock is spent, and slices run until the log is built', async () => {
    const s = await start();
    s.timers.setNowStep(5); // each now() is 5 ms: start, then 5, 10, 15 → three extends per slice at 12 ms
    expect(s.timers.run(0)).toBe(true);
    expect(s.deps.applies()).toBe(3);
    expect(s.timers.pending()).toEqual([0]);
    const slices = s.timers.drainSlices();
    expect(slices).toBe(Math.ceil((80 - 3) / 3));
    expect(s.deps.applies()).toBe(80);
    expect(s.timers.pending()).toEqual([]);
    expect(s.model().slicePending).toBe(false);
  });

  it('a slice stops as soon as exactly sliceMs has passed', async () => {
    const s = await start();
    s.timers.setNowStep(6); // start, then 6 (go on), 12 = sliceMs (stop) → two extends
    s.timers.run(0);
    expect(s.deps.applies()).toBe(2);
  });

  it('a slice always builds at least one frame, even on a clock that jumps', async () => {
    const s = await start();
    s.timers.setNowStep(1000);
    s.timers.run(0);
    expect(s.deps.applies()).toBe(1);
  });

  it('S3.1 a frozen clock builds the whole log in one slice', async () => {
    const s = await start();
    s.timers.run(0);
    expect(s.deps.applies()).toBe(80);
    expect(s.timers.pending()).toEqual([]);
  });

  it('C16 opens on the frame a link names, clamped to the playable length', async () => {
    const s = await start(record(), { at: 45 });
    expect(s.model().cursor.cursor).toBe(45);
    expect(s.ready().loadingLine).toBe('Loading position… 0 of 80');
    s.timers.drainSlices();
    expect(s.ready().moveLine).toBe('Move 45 of 80');
    expect(s.ready().loadingLine).toBeUndefined();
    const far = await start(record(), { at: 99_999_999 });
    expect(far.model().cursor.cursor).toBe(80);
  });
});

describe('playing (C8, C9, C13, C15, S3.3–S3.8, E32, E33, E36)', () => {
  it('C8, S3.5 play ticks one move per tick, each after tickDelayMs for the shown frame', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'play' });
    expect(s.timers.pending()).toEqual([frameDelay(s.model())]);
    for (let k = 1; k <= 3; k += 1) {
      const delay = frameDelay(s.model());
      expect(s.timers.run(delay)).toBe(true);
      expect(s.model().cursor.cursor).toBe(k);
      expect(s.timers.pending()).toEqual([frameDelay(s.model())]);
    }
    expect(s.ready().moveLine).toBe('Move 3 of 80');
    expect(s.deps.applies()).toBe(80);
  });

  it('C9, S3.8 pause cancels the pending tick and holds the frame; play resumes from it', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'seek', to: 10 });
    s.act({ type: 'play' });
    s.act({ type: 'pause' });
    expect(s.timers.cancelled).toHaveLength(1);
    expect(s.timers.pending()).toEqual([]);
    expect(s.model().cursor.cursor).toBe(10);
    s.act({ type: 'play' });
    s.timers.run();
    expect(s.model().cursor.cursor).toBe(11);
  });

  it('a second play while playing schedules nothing more', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'play' });
    s.act({ type: 'play' });
    expect(s.timers.pending()).toHaveLength(1);
    expect(s.timers.cancelled).toEqual([]);
  });

  it('C13, E36 a pace change while playing cancels the pending tick and uses the new delay', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'play' });
    s.act({ type: 'setPace', pace: EIGHT });
    expect(s.timers.cancelled).toHaveLength(1);
    expect(s.timers.pending()).toEqual([frameDelay(s.model())]);
    expect(s.timers.pending()[0]).toBe(tickDelayMs(s.model().timeline?.frames[0] ?? ({} as never), moves[0], EIGHT, VIEWER_CONFIG));
    s.act({ type: 'setPace', pace: EIGHT });
    expect(s.timers.cancelled).toHaveLength(1);
  });

  it('a pace change while paused schedules nothing', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'setPace', pace: FOUR });
    expect(s.timers.pending()).toEqual([]);
    expect(s.ready().controls.paces.find((p) => p.selected)?.label).toBe('4×');
  });

  it('C13 turns pace moves to the next turn start per tick', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'setPace', pace: { kind: 'turns' } });
    s.act({ type: 'play' });
    expect(s.timers.pending()).toEqual([VIEWER_CONFIG.timing.turnMs]);
    s.timers.run();
    expect(s.model().cursor.cursor).toBe(s.model().timeline?.turnStarts[1]);
  });

  it('C15, S3.4, S3.7 reaching the end stops playing, schedules nothing, and play restarts from 0', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'seek', to: 79 });
    s.act({ type: 'play' });
    s.timers.run();
    expect(s.model().cursor).toMatchObject({ cursor: 80, playing: false });
    expect(s.timers.pending()).toEqual([]);
    s.act({ type: 'play' });
    expect(s.model().cursor).toMatchObject({ cursor: 0, playing: true });
    expect(s.timers.pending()).toHaveLength(1);
  });

  it('S3.3, E14 play with nothing to play changes nothing and schedules nothing', async () => {
    const s = await start(record([]));
    s.act({ type: 'play' });
    expect(s.model().cursor.playing).toBe(false);
    expect(s.timers.scheduled).toEqual([]);
  });

  it('E32, S3.6 at the last buffered frame playback waits, and the next slice resumes it without a skip', async () => {
    const s = await start();
    s.timers.setNowStep(5);
    s.timers.run(0); // frames 0 … 3
    s.act({ type: 'seek', to: 3 });
    s.act({ type: 'play' });
    expect(s.timers.pending()).toEqual([0]); // only the slice: no tick past the buffer
    s.timers.run(0); // frames … 6
    expect(s.timers.pending().filter((d) => d > 0)).toHaveLength(1);
    s.timers.run(frameDelay(s.model()));
    expect(s.model().cursor.cursor).toBe(4);
  });

  it('E32 a tick that comes due past the buffer does not advance', async () => {
    const s = await start();
    s.timers.setNowStep(5);
    s.timers.run(0);
    s.act({ type: 'seek', to: 2 });
    s.act({ type: 'play' });
    s.timers.run(frameDelay(s.model())); // 2 → 3, the last built frame
    expect(s.model().cursor.cursor).toBe(3);
    expect(s.timers.pending()).toEqual([0]);
    s.controller.dispatch({ type: 'tick' }); // a stray tick
    expect(s.model().cursor.cursor).toBe(3);
  });

  it('E33 each timer fire advances exactly one move, however long the tab slept', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.timers.setNowStep(60_000);
    s.act({ type: 'play' });
    s.timers.run();
    expect(s.model().cursor.cursor).toBe(1);
    s.timers.run();
    expect(s.model().cursor.cursor).toBe(2);
  });

  it('a tick while paused is ignored', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.controller.dispatch({ type: 'tick' });
    expect(s.model().cursor.cursor).toBe(0);
  });
});

describe('moving around (C10–C12, E30, E31, E35, S4.1–S4.3, invariants 7, 8)', () => {
  it('C10, C12, E31 steps, seeks, turns and ends inside the buffer apply nothing', async () => {
    const s = await start();
    s.timers.drainSlices();
    const before = s.deps.applies();
    s.act({ type: 'seek', to: 40 });
    s.act({ type: 'step', by: -1 });
    s.act({ type: 'step', by: -1 });
    s.act({ type: 'seek', to: 5 });
    s.act({ type: 'step', by: 1 });
    s.act({ type: 'jumpTurn', turn: 4 });
    s.act({ type: 'toEnd' });
    s.act({ type: 'toStart' });
    s.act({ type: 'nextTurn' });
    s.act({ type: 'prevTurn' });
    expect(s.deps.applies()).toBe(before);
    expect(s.model().cursor.cursor).toBe(0);
  });

  it('E35, S4.3 a seek while playing pauses and cancels the tick', async () => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'play' });
    s.act({ type: 'seek', to: 50 });
    expect(s.model().cursor).toMatchObject({ cursor: 50, playing: false });
    expect(s.timers.pending()).toEqual([]);
    expect(s.model().tickPending).toBe(false);
  });

  it('E30, S4.2, invariant 7 a seek past the buffer shows the last built frame, says so, then shows the frame', async () => {
    const s = await start();
    s.timers.setNowStep(5);
    s.timers.run(0);
    s.act({ type: 'seek', to: 70 });
    const waiting = s.ready();
    expect(waiting.moveLine).toBe('Move 3 of 80');
    expect(waiting.loadingLine).toBe('Loading position… 3 of 80');
    expect(waiting.controls.scrub.value).toBe(70);
    expect(waiting.board.state).toBe(s.model().timeline?.frames[3]?.state);
    s.timers.drainSlices();
    const shown = s.ready();
    expect(shown.moveLine).toBe('Move 70 of 80');
    expect(shown.loadingLine).toBeUndefined();
    expect(s.deps.applies()).toBe(80);
  });

  it('invariant 8: playing to the end applies nothing more than building did', async () => {
    const s = await start(record(moves.slice(0, 12)));
    s.timers.drainSlices();
    s.act({ type: 'play' });
    while (s.timers.run()) {
      /* play out */
    }
    expect(s.model().cursor.cursor).toBe(12);
    expect(s.deps.applies()).toBe(12);
  });
});

describe('a stop found while building (S3.2)', () => {
  it('shrinks the length under a cursor past it and stops playing', async () => {
    const bad = [...moves.slice(0, 10), { kind: 'step', from: 'tiling:a:0,0,0', exit: 'tiling:a:1,0,0', count: 99 } as Move, ...moves.slice(11)];
    const s = await start(record(bad), { at: 60 });
    s.act({ type: 'play' });
    s.timers.drainSlices();
    expect(s.model().cursor).toMatchObject({ cursor: 10, playing: false });
    expect(s.ready().moveLine).toBe('Move 10 of 10');
  });

  it('a stop after the cursor leaves it alone', async () => {
    const bad = [...moves.slice(0, 10), { kind: 'step', from: 'tiling:a:0,0,0', exit: 'tiling:a:1,0,0', count: 99 } as Move];
    const s = await start(record(bad), { at: 4 });
    s.timers.drainSlices();
    expect(s.model().cursor.cursor).toBe(4);
  });
});

describe('loading and sign-in (S1.5, S1.6, S1.9, E8, E44)', () => {
  const ok = (): LoadResult => ({ ok: true, record: record() });
  const no = (code: 'unauthorized' | 'failed'): LoadResult => ({ ok: false, error: { code } });

  it('shows loading, then the error with its actions', async () => {
    const source = sourceOf(no('unauthorized'));
    const s = await start(record(), { source: { kind: 'online', load: () => source.load() } });
    expect(s.controller.getSnapshot()).toEqual({
      screen: 'error',
      text: 'Sign in to watch this game.',
      actions: ['signIn', 'lobby'],
    });
  });

  it('E44 a credential retries once; a second 401 asks for no third', async () => {
    const source = sourceOf(no('unauthorized'), no('unauthorized'), ok());
    const s = await start(record(), { source });
    s.controller.dispatch({ type: 'signedIn' });
    expect(s.controller.getSnapshot()).toEqual({ screen: 'loading', text: 'Loading the game…' });
    await settle();
    expect(source.loads()).toBe(2);
    expect(s.model().phase).toBe('error');
    s.controller.dispatch({ type: 'signedIn' });
    await settle();
    expect(source.loads()).toBe(2);
  });

  it('S1.5 a credential after a 401 loads the game', async () => {
    const source = sourceOf(no('unauthorized'), ok());
    const s = await start(record(), { source });
    s.controller.dispatch({ type: 'signedIn' });
    await settle();
    expect(s.ready().moveLine).toBe('Move 0 of 80');
  });

  it('a credential with no 401 on screen does nothing', async () => {
    const source = sourceOf(no('failed'), ok());
    const s = await start(record(), { source });
    s.controller.dispatch({ type: 'signedIn' });
    await settle();
    expect(source.loads()).toBe(1);
  });

  it('S1.9 Retry reloads after failed, and only after failed', async () => {
    const source = sourceOf(no('failed'), no('unauthorized'), ok());
    const s = await start(record(), { source });
    s.controller.dispatch({ type: 'retry' });
    await settle();
    expect(source.loads()).toBe(2);
    s.controller.dispatch({ type: 'retry' });
    await settle();
    expect(source.loads()).toBe(2);
    s.controller.dispatch({ type: 'signedIn' });
    await settle();
    expect(source.loads()).toBe(3);
    expect(s.model().phase).toBe('ready');
  });

  it('a source that rejects is failed', async () => {
    const s = await start(record(), { source: { kind: 'online', load: () => Promise.reject(new Error('boom')) } });
    expect(s.model().error).toEqual({ code: 'failed' });
  });

  it('E8 a makeMatch throw is a bad-config error', async () => {
    const timers = fakeTimers();
    const controller = createViewerController<ViewerView>({
      source: sourceOf({ ok: true, record: record() }),
      env: {
        deps: {
          rules,
          makeMatch: () => {
            throw new Error('no room');
          },
        },
        config: VIEWER_CONFIG,
        layout,
      },
      ports: timers.ports,
      at: 0,
      viewport: createViewport(400, 400),
      view: (model) => viewOf(model, { geometry, rules, config: VIEWER_CONFIG, source: 'file' }),
    });
    await settle();
    expect(controller.getSnapshot()).toEqual({
      screen: 'error',
      text: "The log's match setup can't be opened: no room.",
      actions: ['chooseFile', 'lobby'],
    });
  });

  it('actions, ticks and built frames before the log is ready change nothing', async () => {
    const source = { kind: 'live' as const, load: () => new Promise<LoadResult>(() => undefined) };
    const s = await start(record(), { source });
    const before = s.model();
    s.act({ type: 'play' });
    s.controller.dispatch({ type: 'tick' });
    s.controller.dispatch({ type: 'retry' });
    expect(s.model().phase).toBe('loading');
    expect(s.model().cursor).toEqual(before.cursor);
    expect(s.timers.scheduled).toEqual([]);
  });
});

describe('signIn, leave, keys and the camera', () => {
  it('Sign in and Back reach their ports', async () => {
    const s = await start();
    s.controller.dispatch({ type: 'signIn' });
    s.controller.dispatch({ type: 'leave' });
    expect(s.timers.signIns()).toBe(1);
    expect(s.timers.leaves()).toBe(1);
  });

  it.each<[KeyCommand, number]>([
    ['stepForward', 11],
    ['stepBack', 9],
    ['toStart', 0],
    ['toEnd', 80],
  ])('the %s command moves the cursor', async (command, to) => {
    const s = await start();
    s.timers.drainSlices();
    s.act({ type: 'seek', to: 10 });
    s.controller.dispatch({ type: 'command', command });
    expect(s.model().cursor.cursor).toBe(to);
  });

  it('turn, toggle, zoom and leave commands', async () => {
    const s = await start();
    s.timers.drainSlices();
    const starts = s.model().timeline?.turnStarts ?? [];
    s.controller.dispatch({ type: 'command', command: 'nextTurn' });
    expect(s.model().cursor.cursor).toBe(starts[1]);
    s.controller.dispatch({ type: 'command', command: 'prevTurn' });
    expect(s.model().cursor.cursor).toBe(0);
    s.controller.dispatch({ type: 'command', command: 'toggle' });
    expect(s.model().cursor.playing).toBe(true);
    const scale = s.model().camera.viewport.scale;
    s.controller.dispatch({ type: 'command', command: 'zoomIn' });
    expect(s.model().camera.viewport.scale).toBeGreaterThan(scale);
    s.controller.dispatch({ type: 'command', command: 'zoomOut' });
    s.controller.dispatch({ type: 'command', command: 'zoomOut' });
    expect(s.model().camera.viewport.scale).toBeLessThan(scale);
    s.controller.dispatch({ type: 'command', command: 'leave' });
    expect(s.timers.leaves()).toBe(1);
  });

  it('E40 a drag turns follow off; a resize does not', async () => {
    const s = await start();
    s.controller.dispatch({ type: 'camera', msg: { type: 'resize', width: 300, height: 500 } });
    expect(s.model().cursor.follow).toBe(true);
    expect(s.model().camera.viewport.width).toBe(300);
    s.controller.dispatch({ type: 'camera', msg: { type: 'down', pointer: { id: 1, x: 10, y: 10 } } });
    expect(s.model().cursor.follow).toBe(true);
    s.controller.dispatch({ type: 'camera', msg: { type: 'move', pointer: { id: 1, x: 30, y: 10 } } });
    expect(s.model().cursor.follow).toBe(false);
    s.act({ type: 'toggleFollow' });
    expect(s.model().cursor.follow).toBe(true);
  });

  it('the view opens fitted on the opening position, inside the padding', async () => {
    const s = await start();
    const vp = s.model().camera.viewport;
    const state = s.model().timeline?.frames[0]?.state;
    for (const arrow of state?.groups.keys() ?? []) {
      const c = arrowCentroid(layout, arrow);
      const p = toScreen(vp, c.x, c.y);
      expect(p.x).toBeGreaterThanOrEqual(VIEWER_CONFIG.fitPaddingPx - 1);
      expect(p.x).toBeLessThanOrEqual(400 - VIEWER_CONFIG.fitPaddingPx + 1);
    }
  });

  it('E39 follow recentres on a move that is off screen, and never changes zoom; off, it does not move', async () => {
    const s = await start();
    s.timers.drainSlices();
    // Pan far away, then turn follow back on: the next step is off screen.
    s.controller.dispatch({ type: 'camera', msg: { type: 'down', pointer: { id: 1, x: 0, y: 0 } } });
    s.controller.dispatch({ type: 'camera', msg: { type: 'move', pointer: { id: 1, x: 5000, y: 5000 } } });
    s.controller.dispatch({ type: 'camera', msg: { type: 'up', id: 1 } });
    s.act({ type: 'toggleFollow' });
    const scale = s.model().camera.viewport.scale;
    const firstStep = moves.findIndex((m) => m.kind === 'step');
    s.act({ type: 'seek', to: firstStep + 1 });
    const vp = s.model().camera.viewport;
    const points = arrowsOfMove(moves[firstStep] as Move).map((a) => arrowCentroid(layout, a));
    expect(vp.scale).toBe(scale);
    expect(vp.cx).toBeCloseTo(points.reduce((x, p) => x + p.x, 0) / points.length);
    // Inside the margin now: the next frame of the same move area does not move the camera.
    const again = s.model().camera.viewport;
    s.act({ type: 'seek', to: firstStep + 1 });
    expect(s.model().camera.viewport).toBe(again);
    // Follow off: stepping never moves it.
    s.act({ type: 'toggleFollow' });
    s.controller.dispatch({ type: 'camera', msg: { type: 'down', pointer: { id: 2, x: 0, y: 0 } } });
    s.controller.dispatch({ type: 'camera', msg: { type: 'move', pointer: { id: 2, x: 9000, y: 0 } } });
    const parked = s.model().camera.viewport;
    s.act({ type: 'toEnd' });
    expect(s.model().camera.viewport).toBe(parked);
  });
});

describe('E48, S7.1: dispose', () => {
  it('cancels the pending tick and slice, and nothing is scheduled afterwards', async () => {
    const s = await start();
    s.timers.setNowStep(5);
    s.timers.run(0);
    s.act({ type: 'play' });
    expect([...s.timers.pending()].sort()).toEqual([0, frameDelay(s.model())].sort());
    const listener = { calls: 0 };
    s.controller.subscribe(() => {
      listener.calls += 1;
    });
    s.controller.dispose();
    expect(s.timers.pending()).toEqual([]);
    expect(s.timers.cancelled).toHaveLength(2);
    const scheduled = s.timers.scheduled.length;
    s.controller.dispatch({ type: 'tick' });
    s.controller.dispatch({ type: 'act', action: { type: 'play' } });
    s.controller.dispatch({ type: 'loaded', result: { ok: true, record: record() } });
    expect(s.timers.scheduled).toHaveLength(scheduled);
    expect(s.model().phase).toBe('disposed');
    expect(listener.calls).toBe(1);
  });

  it('dispose with nothing pending cancels nothing', async () => {
    const s = await start(record([]));
    s.controller.dispose();
    expect(s.timers.cancelled).toEqual([]);
  });

  it('subscribe returns an unsubscribe', async () => {
    const s = await start();
    let calls = 0;
    const off = s.controller.subscribe(() => {
      calls += 1;
    });
    s.timers.run(0);
    off();
    s.act({ type: 'seek', to: 3 });
    expect(calls).toBe(1);
    expect(s.controller.getSnapshot()).toBe(s.controller.getSnapshot());
  });
});
