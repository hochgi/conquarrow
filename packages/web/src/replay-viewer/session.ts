/**
 * P119 — one replay route's session: which log is open, and its controller.
 *
 * Opening another log disposes the first controller before the second is made
 * (E49). A local route with nothing handed over shows the picker (E47).
 * Plain TypeScript; `ViewerHost.tsx` is its only React caller.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameNumber, GeometryPort, GroupHash, MatchConfig, GameState } from '@conquarrow/contracts';
import type { TilingLayout } from '@conquarrow/geometry-tiling';
import type { PagesHash } from '../online-hash';
import { createViewport } from '../viewport';
import type { ViewerConfig } from './config';
import { createViewerController, type TimerHandle, type ViewerController } from './controller';
import type { Handoff, HashPort, ReplayTarget } from './entry';
import {
  fileSource,
  lastMatchSource,
  liveSource,
  onlineSource,
  type ExportCache,
  type ExportFetch,
  type LastMatchPort,
  type PickedFile,
  type ReplaySource,
} from './sources';
import type { TimelineRules } from './timeline';
import { viewOf, type ViewerView } from './view-model';

/** Everything a session reaches outside itself. The browser's are in `browser.ts`. */
export interface ViewerServices {
  readonly config: ViewerConfig;
  readonly geometry: GeometryPort;
  readonly layout: TilingLayout;
  readonly rules: TimelineRules;
  readonly makeMatch: (config: MatchConfig) => GameState;
  readonly fetchExport: (groupHash: GroupHash, gameNumber: GameNumber) => Promise<ExportFetch>;
  readonly cache: ExportCache;
  readonly lastMatch: LastMatchPort;
  readonly handoff: Handoff;
  readonly hash: HashPort;
  readonly schedule: (delayMs: number, run: () => void) => TimerHandle;
  readonly cancel: (handle: TimerHandle) => void;
  readonly now: () => number;
  readonly promptSignIn: () => void;
  readonly size: () => { readonly width: number; readonly height: number };
}

export type SessionView =
  | { readonly kind: 'picker'; readonly hasLastMatch: boolean }
  | { readonly kind: 'viewer'; readonly controller: ViewerController<ViewerView> };

export interface ReplaySession {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => SessionView;
  readonly openFile: (file: PickedFile) => void;
  readonly openTarget: (target: ReplayTarget) => void;
  /** The host's sign-in state; a flip to signed-in retries an unauthorized load once. */
  readonly signedIn: (now: boolean) => void;
  /** The window changed size: the board follows. */
  readonly resize: () => void;
  readonly leave: () => void;
  readonly dispose: () => void;
}

export type ReplayRoute = Extract<PagesHash, { readonly kind: 'replay' | 'replay-local' }>;

/** The lobby: where Back and Escape go. */
export const LOBBY_HASH = '';

export const createReplaySession = (route: ReplayRoute, services: ViewerServices): ReplaySession => {
  const { config } = services;
  const listeners = new Set<() => void>();
  let wasSignedIn: boolean | undefined;
  let disposed = false;

  const hasLastMatch = (): boolean => {
    try {
      return services.lastMatch.read() !== undefined;
    } catch {
      return false;
    }
  };

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const leave = (): void => {
    services.hash.set(LOBBY_HASH);
  };

  const controllerFor = (source: ReplaySource, at: number): ViewerController<ViewerView> => {
    const { width, height } = services.size();
    return createViewerController({
      source,
      at,
      viewport: createViewport(width, height),
      env: { deps: { rules: services.rules, makeMatch: services.makeMatch }, config, layout: services.layout },
      ports: {
        schedule: services.schedule,
        cancel: services.cancel,
        now: services.now,
        promptSignIn: services.promptSignIn,
        leave,
      },
      view: (model) => viewOf(model, { geometry: services.geometry, rules: services.rules, config, source: source.kind }),
    });
  };

  let view: SessionView = { kind: 'picker', hasLastMatch: hasLastMatch() };

  const open = (source: ReplaySource, at: number): void => {
    if (disposed) return;
    if (view.kind === 'viewer') view.controller.dispose();
    view = { kind: 'viewer', controller: controllerFor(source, at) };
    notify();
  };

  const sourceOf = (target: ReplayTarget): ReplaySource | undefined => {
    switch (target.kind) {
      case 'online':
        return onlineSource(services, config, target.groupHash, target.gameNumber);
      case 'live':
        return liveSource(target.log, config);
      case 'last-match':
        return lastMatchSource(services.lastMatch, config);
      case 'picker':
        return undefined;
    }
  };

  const openTarget = (target: ReplayTarget): void => {
    const source = sourceOf(target);
    if (source !== undefined) open(source, 0);
  };

  if (route.kind === 'replay') {
    open(onlineSource(services, config, route.groupHash, route.gameNumber), route.at);
  } else {
    const handed = services.handoff.current();
    if (handed !== undefined) openTarget(handed);
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => view,
    openFile: (file) => {
      open(fileSource(file, config), 0);
    },
    openTarget,
    signedIn: (now) => {
      const flipped = wasSignedIn === false && now;
      wasSignedIn = now;
      if (flipped && view.kind === 'viewer') view.controller.dispatch({ type: 'signedIn' });
    },
    resize: () => {
      const { width, height } = services.size();
      if (view.kind === 'viewer') view.controller.dispatch({ type: 'camera', msg: { type: 'resize', width, height } });
    },
    leave,
    dispose: () => {
      disposed = true;
      if (view.kind === 'viewer') view.controller.dispose();
      listeners.clear();
    },
  };
};
