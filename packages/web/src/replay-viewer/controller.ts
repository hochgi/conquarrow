/**
 * P119 — the controller: holds the one `ViewerModel` and performs the machine's
 * effects through injected ports (timers, clock, sign-in, leave). No decision
 * is made here; `machine.ts` makes them. Plain TypeScript, no React.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { Viewport } from '../viewport';
import { initialModel, update, type MachineEnv, type ViewerEffect, type ViewerModel, type ViewerMsg } from './machine';
import type { ReplaySource } from './sources';
import { extendTimeline, isComplete, type Timeline } from './timeline';

/** Timer handles are opaque. */
export type TimerHandle = unknown;

export interface ViewerPorts {
  readonly schedule: (delayMs: number, run: () => void) => TimerHandle;
  readonly cancel: (handle: TimerHandle) => void;
  readonly now: () => number;
  readonly promptSignIn: () => void;
  readonly leave: () => void;
}

export interface ViewerController<V> {
  readonly subscribe: (listener: () => void) => () => void;
  /** The view of the current model; the same object until the model changes. */
  readonly getSnapshot: () => V;
  readonly model: () => ViewerModel;
  readonly dispatch: (msg: ViewerMsg) => void;
  readonly dispose: () => void;
}

export interface ControllerArgs<V> {
  readonly source: ReplaySource;
  readonly env: MachineEnv;
  readonly ports: ViewerPorts;
  readonly at: number;
  readonly viewport: Viewport;
  readonly view: (model: ViewerModel) => V;
}

export const createViewerController = <V>(args: ControllerArgs<V>): ViewerController<V> => {
  const { source, env, ports } = args;
  const listeners = new Set<() => void>();
  const first = initialModel(args.at, args.viewport, env.config);
  let model = first.model;
  let view = args.view(model);
  let tickHandle: TimerHandle;
  let sliceHandle: TimerHandle;

  const runSlice = (): void => {
    // A slice is asked for only once a log has opened, and a timeline, once set, stays.
    const timeline = model.timeline as Timeline;
    const start = ports.now();
    let next = extendTimeline(timeline, env.deps, env.config, 1);
    while (!isComplete(next) && ports.now() - start < env.config.sliceMs) {
      next = extendTimeline(next, env.deps, env.config, 1);
    }
    dispatch({ type: 'built', timeline: next });
  };

  const perform = (effect: ViewerEffect): void => {
    switch (effect.kind) {
      case 'load':
        void source.load().then(
          (result) => {
            dispatch({ type: 'loaded', result });
          },
          () => {
            dispatch({ type: 'loaded', result: { ok: false, error: { code: 'failed' } } });
          },
        );
        return;
      case 'tick':
        tickHandle = ports.schedule(effect.delayMs, () => {
          dispatch({ type: 'tick' });
        });
        return;
      case 'cancelTick':
        ports.cancel(tickHandle);
        return;
      case 'slice':
        sliceHandle = ports.schedule(0, runSlice);
        return;
      case 'cancelSlice':
        ports.cancel(sliceHandle);
        return;
      case 'signIn':
        ports.promptSignIn();
        return;
      case 'leave':
        ports.leave();
        return;
    }
  };

  const dispatch = (msg: ViewerMsg): void => {
    const step = update(model, msg, env);
    if (step.model !== model) {
      model = step.model;
      view = args.view(model);
      for (const listener of [...listeners]) listener();
    }
    for (const effect of step.effects) perform(effect);
  };

  for (const effect of first.effects) perform(effect);

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => view,
    model: () => model,
    dispatch,
    dispose: () => {
      dispatch({ type: 'dispose' });
    },
  };
};
