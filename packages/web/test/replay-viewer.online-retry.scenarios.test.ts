// @vitest-environment happy-dom
/**
 * P119 D10, D11, SCENARIOS 1 (S1.5, S1.6, S1.9) at the HTTP door
 * (`PagesApi.send`, @hochgi/test-kit), with the real viewer mounted: the
 * sign-in retry must be driven by the host's change notification, not by a
 * signed-in prop that the authenticated-401 path never flips.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebOnlineHost } from '../src/online-host';
import { makeLayout, makeMatch } from '@conquarrow/geometry-tiling';
import { formatReplayHash } from '../src/online-hash';
import { Shell } from '../src/Shell';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { createHandoff } from '../src/replay-viewer/entry';
import type { ReplayRoute, ViewerServices } from '../src/replay-viewer/session';
import { createExportCache } from '../src/replay-viewer/sources';
import { ViewerHost } from '../src/replay-viewer/ViewerHost';
import { COPY } from '../src/replay-viewer/view-model';
import {
  bearerOf,
  byPath,
  createScenarioRig,
  credentialToken,
  GAME_ONE,
  GROUP_HASH,
  hourToken,
  http,
  meOk,
  once,
  sentPaths,
  unauthorized,
  type ScenarioRig,
} from './session-expired.scenarios.support';
import {
  config3,
  fakeTimers,
  generated,
  geometry,
  onlineDoc,
  rules,
  settle,
  text,
} from './replay-viewer.support';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The host change counter, controllable from the test. In production
 * `usePagesHost` bumps `gen` on every runtime notification (credential, poll,
 * focus, socket); here the test is the notifier.
 */
const pagesRuntime = vi.hoisted(() => {
  let host: unknown = undefined;
  let gen = 0;
  const listeners = new Set<() => void>();
  return {
    host: () => host,
    setHost: (value: unknown): void => {
      host = value;
    },
    snapshot: (): number => gen,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    bump: (): void => {
      gen += 1;
      for (const listener of listeners) listener();
    },
    reset: (): void => {
      host = undefined;
      gen = 0;
      listeners.clear();
    },
  };
});

vi.mock('../src/online-runtime', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    usePagesHost: () => ({
      host: pagesRuntime.host(),
      gen: useSyncExternalStore(pagesRuntime.subscribe, pagesRuntime.snapshot),
      refresh: pagesRuntime.bump,
    }),
  };
});

const EXPORT = `/games/${GROUP_HASH}/${GAME_ONE}/export`;
const REPLAY_HASH = formatReplayHash(GROUP_HASH, GAME_ONE);
const ONLINE: ReplayRoute = { kind: 'replay', groupHash: GROUP_HASH, gameNumber: GAME_ONE, at: 0 };
const moves = generated(config3, 12);
const finished = { status: 200, body: text(onlineDoc({ moves, winner: 'C' })) };

let rig: ScenarioRig | undefined;
let container: HTMLElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  if (root !== undefined) {
    act(() => {
      root?.unmount();
    });
    root = undefined;
  }
  container?.remove();
  container = undefined;
  pagesRuntime.reset();
  await rig?.close();
  rig = undefined;
  window.location.hash = '';
});

const signedInOnReplay = async (): Promise<ScenarioRig> => {
  rig = createScenarioRig({ sessionToken: hourToken(), hash: REPLAY_HASH });
  once(rig, 'GET', '/me', meOk);
  await rig.host.boot();
  return rig;
};

const webHost = (r: ScenarioRig): WebOnlineHost => r.host as WebOnlineHost;

const servicesOn = (r: ScenarioRig): { readonly services: ViewerServices; readonly timers: ReturnType<typeof fakeTimers> } => {
  const timers = fakeTimers();
  const host = webHost(r);
  const services: ViewerServices = {
    config: VIEWER_CONFIG,
    geometry,
    layout: makeLayout(),
    rules,
    makeMatch,
    fetchExport: (groupHash, gameNumber) => host.adapter().fetchExport(groupHash, gameNumber),
    cache: createExportCache(),
    lastMatch: { read: () => undefined },
    handoff: createHandoff(),
    hash: { get: () => REPLAY_HASH, set: () => undefined },
    schedule: timers.ports.schedule,
    cancel: timers.ports.cancel,
    now: timers.ports.now,
    promptSignIn: timers.ports.promptSignIn,
    size: () => ({ width: 400, height: 300 }),
  };
  return { services, timers };
};

interface Mounted {
  readonly services: ViewerServices;
  readonly timers: ReturnType<typeof fakeTimers>;
}

const renderAt = async (r: ScenarioRig, made: Mounted, revision: number): Promise<void> => {
  if (container === undefined) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root?.render(
      createElement(ViewerHost, {
        route: ONLINE,
        services: made.services,
        signedIn: webHost(r).signedIn(),
        revision,
      }),
    );
    await settle();
    made.timers.drainSlices();
    await settle();
  });
};

const mount = async (r: ScenarioRig, revision: number): Promise<Mounted> => {
  const made = servicesOn(r);
  await renderAt(r, made, revision);
  return made;
};

const alert = (): string => {
  const found = container?.querySelector('[role="alert"]');
  if (found === null || found === undefined) throw new Error('no alert');
  return found.textContent;
};

const button = (label: string): HTMLButtonElement => {
  const found = [...(container?.querySelectorAll('button') ?? [])].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};

const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.click();
    await settle();
  });
};

const exportRequests = (r: ScenarioRig) => byPath(r, 'GET', EXPORT);

describe('S1.5: an authenticated 401 retries once at the door after the credential', () => {
  it('the second export carries the new bearer and the board opens', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, unauthorized);
    once(r, 'GET', '/me', meOk);
    once(r, 'GET', EXPORT, finished);

    const made = await mount(r, 0);
    expect(alert()).toContain(COPY.unauthorized);

    await act(async () => {
      await r.host.handleGisCredential(credentialToken());
      await settle();
    });

    expect(sentPaths(r)).toEqual(['GET /me', `GET ${EXPORT}`, 'GET /me']);

    // This test drives the host-change signal directly; the `Shell` composition
    // that produces it in the browser is pinned by the next test.
    await renderAt(r, made, 1);

    const requests = exportRequests(r);
    expect(requests).toHaveLength(2);
    expect(bearerOf(requests[0])).toBe(hourToken());
    expect(bearerOf(requests[1])).toBe(credentialToken());
    expect(container?.querySelector('.replay')).not.toBeNull();
  });
});

describe('S1.6: a credential followed by a second 401 sends no third export', () => {
  it('stays unauthorized after exactly two export reads', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, unauthorized);
    once(r, 'GET', '/me', meOk);
    once(r, 'GET', EXPORT, unauthorized);

    const made = await mount(r, 0);
    expect(alert()).toContain(COPY.unauthorized);

    await act(async () => {
      await r.host.handleGisCredential(credentialToken());
      await settle();
    });

    await renderAt(r, made, 1);

    expect(exportRequests(r)).toHaveLength(2);
    expect(alert()).toContain(COPY.unauthorized);
  });
});

describe('S1.9: Retry asks the door again', () => {
  it('a 5xx offers Retry, and Retry sends a second export GET', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, http(500, { error: 'boom' }));
    once(r, 'GET', EXPORT, finished);

    const { timers } = await mount(r, 0);
    expect(alert()).toContain(COPY.failed);

    await click(button('Retry'));
    await act(async () => {
      timers.drainSlices();
      await settle();
    });

    expect(exportRequests(r)).toHaveLength(2);
    expect(container?.querySelector('.replay')).not.toBeNull();
  });
});

describe('S1.5 through Shell: the host change counter is what drives the retry', () => {
  it('a credential notification re-renders the route and the second export carries the new bearer', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, unauthorized);
    once(r, 'GET', '/me', meOk);
    once(r, 'GET', EXPORT, finished);
    pagesRuntime.setHost(webHost(r));
    window.location.hash = REPLAY_HASH;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(Shell));
      await settle();
    });
    expect(alert()).toContain(COPY.unauthorized);

    // The runtime's `deliver` calls `handleGisCredential` and then notifies;
    // `usePagesHost` bumps `gen`, `Shell` passes it as `revision`.
    await act(async () => {
      await r.host.handleGisCredential(credentialToken());
      pagesRuntime.bump();
      await settle();
    });

    expect(sentPaths(r)).toEqual([
      'GET /me',
      `GET ${EXPORT}`,
      'GET /me',
      `GET ${EXPORT}`,
    ]);
    const requests = exportRequests(r);
    expect(requests).toHaveLength(2);
    expect(bearerOf(requests[0])).toBe(hourToken());
    expect(bearerOf(requests[1])).toBe(credentialToken());
    expect(container.querySelector('.replay')).not.toBeNull();
  });
});
