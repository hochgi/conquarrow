/**
 * P119 — the viewer as a pure state machine: `update(model, msg) → {model, effects}`.
 *
 * Every decision about loading, sign-in retry, playback, stalls, slices, follow
 * and leaving is here; `controller.ts` only performs the effects with injected
 * timers. A new control is a new `CursorAction` or `ViewerMsg` and one case.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { TilingLayout } from '@conquarrow/geometry-tiling';
import { arrowsOfMove } from '../spectate';
import type { Viewport } from '../viewport';
import { arrowCentroid, fitViewport, followViewport, reduceCamera, type CameraMsg, type CameraState } from './camera';
import type { KeyCommand, ViewerConfig } from './config';
import { initialCursor, reduceCursor, tickTarget, type CursorAction, type CursorBounds, type CursorState } from './cursor';
import { samePace, tickDelayMs } from './pacing';
import type { LoadError, LoadResult } from './sources';
import { bufferedOf, isComplete, openTimeline, type Frame, type Timeline, type TimelineDeps } from './timeline';

export type ViewerPhase = 'loading' | 'error' | 'ready' | 'disposed';

/**
 * One representation per fact: `timeline` is set from the moment a log opens
 * (phase `ready`, then `disposed`) and never before; `error` is set exactly while
 * the phase is `error`. The handlers read those fields, not the phase, so no
 * check is a second copy of another.
 */
export interface ViewerModel {
  readonly phase: ViewerPhase;
  readonly error?: LoadError;
  /** E44: the one retry after a sign-in has been spent. */
  readonly retried: boolean;
  /** The frame the viewer was asked to open on (a shared link's `<move>`). */
  readonly at: number;
  readonly timeline?: Timeline;
  readonly cursor: CursorState;
  readonly camera: CameraState;
  readonly tickPending: boolean;
  readonly slicePending: boolean;
}

export type ViewerMsg =
  | { readonly type: 'loaded'; readonly result: LoadResult }
  | { readonly type: 'signedIn' }
  | { readonly type: 'retry' }
  | { readonly type: 'signIn' }
  | { readonly type: 'leave' }
  | { readonly type: 'act'; readonly action: CursorAction }
  | { readonly type: 'command'; readonly command: KeyCommand }
  | { readonly type: 'tick' }
  | { readonly type: 'built'; readonly timeline: Timeline }
  | { readonly type: 'camera'; readonly msg: CameraMsg }
  | { readonly type: 'dispose' };

export type ViewerEffect =
  | { readonly kind: 'load' }
  | { readonly kind: 'tick'; readonly delayMs: number }
  | { readonly kind: 'cancelTick' }
  | { readonly kind: 'slice' }
  | { readonly kind: 'cancelSlice' }
  | { readonly kind: 'signIn' }
  | { readonly kind: 'leave' };

export interface MachineEnv {
  readonly deps: TimelineDeps;
  readonly config: ViewerConfig;
  readonly layout: TilingLayout;
}

export interface Step {
  readonly model: ViewerModel;
  readonly effects: readonly ViewerEffect[];
}

const same = (model: ViewerModel): Step => ({ model, effects: [] });

export const initialModel = (at: number, viewport: Viewport, config: ViewerConfig): Step => ({
  model: {
    phase: 'loading',
    retried: false,
    at,
    cursor: { cursor: 0, playing: false, pace: config.defaultPace, follow: true },
    camera: { viewport, pointers: [] },
    tickPending: false,
    slicePending: false,
  },
  effects: [{ kind: 'load' }],
});

export const boundsOf = (timeline: Timeline): CursorBounds => ({
  length: timeline.length,
  turnStarts: timeline.turnStarts,
});

/** The frame on screen: the cursor, or the last buffered frame while it loads. */
export const shownFrame = (timeline: Timeline, cursor: number): number => Math.min(cursor, bufferedOf(timeline));

// Frames only grow from frame 0 (`openTimeline`), and `shownFrame` is at most the last built one.
const delayOf = (timeline: Timeline, cursor: CursorState, config: ViewerConfig): number =>
  tickDelayMs(timeline.frames[shownFrame(timeline, cursor.cursor)] as Frame, timeline.record.moves[cursor.cursor], cursor.pace, config);

const fitted = (timeline: Timeline, camera: CameraState, env: MachineEnv): CameraState => {
  const state = (timeline.frames[0] as Frame).state;
  const arrows = [...state.groups.keys(), ...state.territory.keys()];
  const { width, height } = camera.viewport;
  return {
    ...camera,
    viewport: fitViewport(
      arrows.map((a) => arrowCentroid(env.layout, a)),
      width,
      height,
      env.config.fitPaddingPx,
    ),
  };
};

/** E39: recentre on the move that produced the frame now on screen, if it is off screen. */
const followed = (model: ViewerModel, timeline: Timeline, env: MachineEnv): CameraState => {
  if (!model.cursor.follow) return model.camera;
  const move = timeline.record.moves[shownFrame(timeline, model.cursor.cursor) - 1];
  if (move === undefined) return model.camera;
  const points = arrowsOfMove(move).map((a) => arrowCentroid(env.layout, a));
  return { ...model.camera, viewport: followViewport(model.camera.viewport, points, env.config.followMargin) };
};

const loaded = (model: ViewerModel, result: LoadResult, env: MachineEnv): Step => {
  if (model.phase !== 'loading') return same(model);
  if (!result.ok) return same({ ...model, phase: 'error', error: result.error });
  const opened = openTimeline(result.record, env.deps, env.config);
  if (!opened.ok) return same({ ...model, phase: 'error', error: { code: 'bad-config', reason: opened.reason } });
  const timeline = opened.timeline;
  const building = !isComplete(timeline);
  return {
    model: {
      ...model,
      phase: 'ready',
      timeline,
      cursor: initialCursor(model.cursor.pace, model.at, boundsOf(timeline)),
      camera: fitted(timeline, model.camera, env),
      slicePending: building,
    },
    effects: building ? [{ kind: 'slice' }] : [],
  };
};

/** Schedule the next tick when playing, none pending, and the next frame is built. */
const resume = (model: ViewerModel, timeline: Timeline, env: MachineEnv): Step => {
  const ready = model.cursor.playing && !model.tickPending && tickTarget(model.cursor, boundsOf(timeline)) <= bufferedOf(timeline);
  return ready
    ? { model: { ...model, tickPending: true }, effects: [{ kind: 'tick', delayMs: delayOf(timeline, model.cursor, env.config) }] }
    : same(model);
};

const built = (model: ViewerModel, timeline: Timeline, env: MachineEnv): Step => {
  if (model.phase !== 'ready') return same(model);
  // A stop found while building can shorten the log under the cursor.
  const over = model.cursor.cursor > timeline.length;
  const cursor = over ? { ...model.cursor, cursor: timeline.length, playing: false } : model.cursor;
  const building = !isComplete(timeline);
  const next: ViewerModel = { ...model, timeline, cursor, slicePending: building };
  const resumed = resume(next, timeline, env);
  return {
    model: resumed.model,
    effects: [...(building ? [{ kind: 'slice' } as const] : []), ...resumed.effects],
  };
};

const tick = (model: ViewerModel, env: MachineEnv): Step => {
  const timeline = model.timeline;
  const idle = { ...model, tickPending: false };
  if (timeline === undefined || !model.cursor.playing) return same(idle);
  const bounds = boundsOf(timeline);
  // E32: never outrun the buffer; the next slice resumes playback.
  if (tickTarget(model.cursor, bounds) > bufferedOf(timeline)) return same(idle);
  const advanced = { ...idle, cursor: reduceCursor(model.cursor, { type: 'tick' }, bounds) };
  return resume({ ...advanced, camera: followed(advanced, timeline, env) }, timeline, env);
};

const act = (model: ViewerModel, action: CursorAction, env: MachineEnv): Step => {
  const timeline = model.timeline;
  if (timeline === undefined) return same(model);
  const before = model.cursor;
  const cursor = reduceCursor(before, action, boundsOf(timeline));
  let next: ViewerModel = { ...model, cursor };
  if (cursor.cursor !== before.cursor) next = { ...next, camera: followed(next, timeline, env) };
  const restart = cursor.playing && (!before.playing || !samePace(before.pace, cursor.pace));
  const cancel = model.tickPending && (!cursor.playing || restart);
  const effects: ViewerEffect[] = cancel ? [{ kind: 'cancelTick' }] : [];
  if (cancel) next = { ...next, tickPending: false };
  // Every cursor move pauses, so a viewer still playing is on the same frame; resume asks for a tick only when none is pending.
  const resumed = resume(next, timeline, env);
  return { model: resumed.model, effects: [...effects, ...resumed.effects] };
};

const COMMANDS: Readonly<Record<KeyCommand, ViewerMsg>> = {
  toggle: { type: 'act', action: { type: 'toggle' } },
  stepForward: { type: 'act', action: { type: 'step', by: 1 } },
  stepBack: { type: 'act', action: { type: 'step', by: -1 } },
  nextTurn: { type: 'act', action: { type: 'nextTurn' } },
  prevTurn: { type: 'act', action: { type: 'prevTurn' } },
  toStart: { type: 'act', action: { type: 'toStart' } },
  toEnd: { type: 'act', action: { type: 'toEnd' } },
  zoomIn: { type: 'camera', msg: { type: 'zoom', by: 1 } },
  zoomOut: { type: 'camera', msg: { type: 'zoom', by: -1 } },
  leave: { type: 'leave' },
};

const camera = (model: ViewerModel, msg: CameraMsg, env: MachineEnv): Step => {
  const result = reduceCamera(model.camera, msg, env.config);
  return same({
    ...model,
    camera: result.camera,
    cursor: result.manual ? { ...model.cursor, follow: false } : model.cursor,
  });
};

const dispose = (model: ViewerModel): Step => ({
  model: { ...model, phase: 'disposed', tickPending: false, slicePending: false },
  effects: [
    ...(model.tickPending ? [{ kind: 'cancelTick' } as const] : []),
    ...(model.slicePending ? [{ kind: 'cancelSlice' } as const] : []),
  ],
});

const reload = (model: ViewerModel, retried: boolean): Step => {
  const { error: _error, ...rest } = model;
  return { model: { ...rest, phase: 'loading', retried }, effects: [{ kind: 'load' }] };
};

export const update = (model: ViewerModel, msg: ViewerMsg, env: MachineEnv): Step => {
  if (model.phase === 'disposed') return same(model);
  switch (msg.type) {
    case 'loaded':
      return loaded(model, msg.result, env);
    case 'signedIn':
      return model.error?.code === 'unauthorized' && !model.retried
        ? reload(model, true)
        : same(model);
    case 'retry':
      return model.error?.code === 'failed' ? reload(model, model.retried) : same(model);
    case 'signIn':
      return { model, effects: [{ kind: 'signIn' }] };
    case 'leave':
      return { model, effects: [{ kind: 'leave' }] };
    case 'act':
      return act(model, msg.action, env);
    case 'command':
      return update(model, COMMANDS[msg.command], env);
    case 'tick':
      return tick(model, env);
    case 'built':
      return built(model, msg.timeline, env);
    case 'camera':
      return camera(model, msg.msg, env);
    case 'dispose':
      return dispose(model);
  }
};
