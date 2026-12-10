/**
 * P119 D10, D11 at the HTTP door (`PagesApi.send`, @hochgi/test-kit): the
 * export read, its answers, the sign-in retry, the per-tab cache, and a host
 * that stays quiet on a replay route.
 * SCENARIOS 1 (S1.1–S1.9) and 6 (S6.1–S6.4); scenarios C1, C2, C16, E43–E46;
 * invariants 2, 3.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { formatReplayHash, REPLAY_LOCAL_HASH } from '../src/online-hash';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { createExportCache, onlineSource, type ExportCache } from '../src/replay-viewer/sources';
import {
  createScenarioRig,
  credentialToken,
  emptyGames,
  GAME_ONE,
  GROUP_HASH,
  hourToken,
  http,
  meOk,
  once,
  onceThrow,
  sentPaths,
  unauthorized,
  type ScenarioRig,
} from './session-expired.scenarios.support';
import { createOnlineHost, type WebOnlineHost } from '../src/online-host';
import { stateChangedJson } from './online-shell.support';
import { makePagesFakes } from './online-web.support';
import { config3, generated, onlineDoc } from './replay-viewer.support';

const EXPORT = `/games/${GROUP_HASH}/${GAME_ONE}/export`;
const REPLAY_HASH = formatReplayHash(GROUP_HASH, GAME_ONE);
const moves = generated(config3, 12);
const finished = { status: 200, body: JSON.stringify(onlineDoc({ moves, winner: 'C' })) };
const unfinished = { status: 200, body: JSON.stringify(onlineDoc({ moves })) };

let rig: ScenarioRig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const signedInOnReplay = async (hash = REPLAY_HASH): Promise<ScenarioRig> => {
  rig = createScenarioRig({ sessionToken: hourToken(), hash });
  once(rig, 'GET', '/me', meOk);
  await rig.host.boot();
  return rig;
};

/** The rig's host is `createOnlineHost`'s, typed by the shared support as the contracts port. */
const webHost = (r: ScenarioRig): WebOnlineHost => r.host as WebOnlineHost;

const sourceOn = (r: ScenarioRig, cache: ExportCache = createExportCache()) =>
  onlineSource(
    { fetchExport: (g, n) => webHost(r).adapter().fetchExport(g, n), cache },
    VIEWER_CONFIG,
    GROUP_HASH,
    GAME_ONE,
  );

describe('S6.4, C1, C16, invariant 2: one export request per open', () => {
  it('booting on a replay route reads /me only; opening sends exactly the export GET', async () => {
    const r = await signedInOnReplay(formatReplayHash(GROUP_HASH, GAME_ONE, 45));
    expect(sentPaths(r)).toEqual(['GET /me']);
    once(r, 'GET', EXPORT, finished);
    const result = await sourceOn(r).load();
    expect(result.ok).toBe(true);
    expect(sentPaths(r)).toEqual(['GET /me', `GET ${EXPORT}`]);
  });
});

describe('S1.1, S1.2, S1.3, E45: the per-tab cache', () => {
  it('a finished export is held: the second open sends nothing', async () => {
    const r = await signedInOnReplay();
    const cache = createExportCache();
    once(r, 'GET', EXPORT, finished);
    const first = await sourceOn(r, cache).load();
    const second = await sourceOn(r, cache).load();
    expect(second).toEqual(first);
    expect(sentPaths(r)).toEqual(['GET /me', `GET ${EXPORT}`]);
  });

  it('an unfinished export is not held: the second open asks again', async () => {
    const r = await signedInOnReplay();
    const cache = createExportCache();
    once(r, 'GET', EXPORT, unfinished);
    once(r, 'GET', EXPORT, unfinished);
    await sourceOn(r, cache).load();
    await sourceOn(r, cache).load();
    expect(sentPaths(r)).toEqual(['GET /me', `GET ${EXPORT}`, `GET ${EXPORT}`]);
    expect(cache.get(`${GROUP_HASH}/${GAME_ONE}`)).toBeUndefined();
  });

  it('a 200 that is not a log is not held either (S1.4)', async () => {
    const r = await signedInOnReplay();
    const cache = createExportCache();
    once(r, 'GET', EXPORT, { status: 200, body: '{"hello":"world"}' });
    expect(await sourceOn(r, cache).load()).toEqual({ ok: false, error: { code: 'not-a-log' } });
    expect(cache.get(`${GROUP_HASH}/${GAME_ONE}`)).toBeUndefined();
  });
});

describe('E43, S1.4, S1.5, S1.6, S1.7, S1.8, S1.9: the export answers', () => {
  it.each([
    [403, 'forbidden'],
    [404, 'not-found'],
    [500, 'failed'],
    [502, 'failed'],
    [503, 'failed'],
    [409, 'failed'],
  ] as const)('%i is %s', async (status, code) => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, http(status, { error: 'x' }));
    expect(await sourceOn(r).load()).toEqual({ ok: false, error: { code } });
    expect(r.host.signedIn()).toBe(true);
  });

  it('a lost request is failed', async () => {
    const r = await signedInOnReplay();
    onceThrow(r, 'GET', EXPORT);
    expect(await sourceOn(r).load()).toEqual({ ok: false, error: { code: 'failed' } });
  });

  it('401 is unauthorized and removes the token', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, unauthorized);
    expect(await sourceOn(r).load()).toEqual({ ok: false, error: { code: 'unauthorized' } });
    expect(r.host.signedIn()).toBe(false);
    expect(r.host.sessionExpired()).toBe(true);
  });

  it('signed out, it is unauthorized and nothing is sent', async () => {
    rig = createScenarioRig({ hash: REPLAY_HASH });
    await rig.host.boot();
    expect(await sourceOn(rig).load()).toEqual({ ok: false, error: { code: 'unauthorized' } });
    expect(sentPaths(rig)).toEqual([]);
  });

  it('a 200 that is not a log is its parse error', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, { status: 200, body: '{"format":"conquarrow-online-export","formatVersion":3}' });
    expect(await sourceOn(r).load()).toEqual({
      ok: false,
      error: { code: 'unsupported-version', version: '3', accepted: '1 or 2' },
    });
  });
});

describe('E44, S1.5, S1.6: sign-in recovery at the door', () => {
  it('after a 401 a delivered credential reads /me and no library on a replay route', async () => {
    const r = await signedInOnReplay();
    once(r, 'GET', EXPORT, unauthorized);
    await sourceOn(r).load();
    once(r, 'GET', '/me', meOk);
    await r.host.handleGisCredential(credentialToken());
    expect(r.host.signedIn()).toBe(true);
    expect(sentPaths(r)).toEqual(['GET /me', `GET ${EXPORT}`, 'GET /me']);
  });
});

describe('S6.1, S6.2, S6.3, E46, invariant 3: a quiet host on a replay route', () => {
  it.each([REPLAY_HASH, formatReplayHash(GROUP_HASH, GAME_ONE, 7), REPLAY_LOCAL_HASH])(
    'on %s: visibility, a stateChanged frame and the poll read nothing',
    async (hash) => {
      const r = await signedInOnReplay(hash);
      await r.host.handleVisibility(true);
      await r.host.handleSocketMessage(stateChangedJson(9));
      await r.host.handlePoll();
      expect(sentPaths(r)).toEqual(['GET /me']);
    },
  );

  it('the same events on the lobby read the library (the guards are what keep the replay quiet)', async () => {
    const r = await signedInOnReplay('#/');
    once(r, 'GET', '/my-games', emptyGames);
    once(r, 'GET', '/my-games', emptyGames);
    once(r, 'GET', '/my-games', emptyGames);
    await r.host.handleVisibility(true);
    await r.host.handleSocketMessage(stateChangedJson(9));
    once(r, 'GET', '/me', meOk);
    await r.host.handleGisCredential(credentialToken());
    expect(sentPaths(r).filter((p) => p === 'GET /my-games').length).toBeGreaterThanOrEqual(3);
  });
});

describe('exportGame is fetchExport for the game on screen', () => {
  it('returns the body on a game route, and nothing off one, with no request', async () => {
    const r = await signedInOnReplay();
    expect(await r.host.adapter().exportGame()).toBeUndefined();
    expect(sentPaths(r)).toEqual(['GET /me']);
    r.location.hash = `#/g/${GROUP_HASH}/${GAME_ONE}`;
    once(r, 'GET', EXPORT, finished);
    expect(await r.host.adapter().exportGame()).toBe(finished.body);
    once(r, 'GET', EXPORT, http(404, {}));
    expect(await r.host.adapter().exportGame()).toBeUndefined();
  });

  it('a build with no online env answers failed and sends nothing', async () => {
    const fakes = makePagesFakes({ env: { VITE_API_BASE: '' }, sessionToken: hourToken(), hash: REPLAY_HASH });
    const host = createOnlineHost(fakes.deps);
    expect(await host.adapter().fetchExport(GROUP_HASH, GAME_ONE)).toEqual({ ok: false, reason: 'failed' });
    expect(fakes.fetchLog).toEqual([]);
  });
});
