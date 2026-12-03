/**
 * docs/spec/library-archive/SCENARIOS.md — path 3, each alt a test.
 * The host is the component. `PagesApi.send` is the probed leaf.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { OnlinePagesHttpRequest } from '@conquarrow/contracts';
import { ALICE, DEFAULT_ENV, GAME_ONE, GROUP_HASH, pathOf } from './online-web.support';
import { archivedRows, counts } from './online-game-management.support';
import {
  createScenarioRig,
  http,
  jsonBody,
  once,
  sent,
  type ScenarioRig,
} from './session-expired.scenarios.support';

let rig: ScenarioRig;

afterEach(async () => {
  await rig.close();
});

const HIDE = `/games/${GROUP_HASH}/${GAME_ONE}/hide`;

const queryOf = (request: OnlinePagesHttpRequest): URLSearchParams => new URL(request.url).searchParams;

/** Method, path, and the archived-page query the diagram names. */
const lineOf = (request: OnlinePagesHttpRequest): string => {
  const path = pathOf(request.url, DEFAULT_ENV.VITE_API_BASE);
  if (request.method !== 'GET' || path !== '/my-games') return `${request.method} ${path}`;
  const query = queryOf(request);
  const section = query.get('section');
  if (section === null) return `${request.method} ${path}`;
  return `${request.method} ${path}?section=${section}&offset=${query.get('offset') ?? ''}&limit=${query.get('limit') ?? ''}`;
};

const libraryBody = (archived: number, hidden = 0) =>
  http(200, { lobbies: [], games: [], counts: counts({ archived, hidden }) });

const archivedPage = (offset: number, total: number, from: number, to: number) =>
  http(200, { section: 'archived', offset, limit: 10, total, games: archivedRows(from, to) });

describe('SCENARIOS.md 3 — the lobby loads and hides from Archived', () => {
  it('alt the archived rows had been loaded and counts.archived > 0: hide reloads offset 0 limit 10', async () => {
    rig = createScenarioRig({ sessionToken: ALICE.bearer });
    const pageTotal = 3;
    once(rig, 'GET', '/my-games', libraryBody(99));
    once(rig, 'GET', '/my-games', archivedPage(0, pageTotal, 0, pageTotal));
    once(rig, 'POST', HIDE, http(200, { hidden: true }));
    once(rig, 'GET', '/my-games', libraryBody(2));
    once(rig, 'GET', '/my-games', archivedPage(0, 2, 1, pageTotal));
    rig.host.selectMode('online');
    await rig.host.refreshLibrary();

    await rig.host.adapter().loadMoreGames('archived');

    expect(rig.host.adapter().myGames()?.counts.archived).toBe(pageTotal);
    expect(rig.host.adapter().archivedGames().map((row) => row.gameNumber)).toEqual(['000001', '000002', '000003']);

    await rig.host.adapter().hideGame(GROUP_HASH, GAME_ONE, true);

    const lines = sent(rig).map(lineOf);
    expect(lines).toEqual([
      'GET /my-games',
      'GET /my-games?section=archived&offset=0&limit=10',
      `POST ${HIDE}`,
      'GET /my-games',
      'GET /my-games?section=archived&offset=0&limit=10',
    ]);
    const hide = sent(rig).find(
      (request) => request.method === 'POST' && pathOf(request.url, DEFAULT_ENV.VITE_API_BASE) === HIDE,
    );
    expect(jsonBody(hide)).toEqual({ hidden: true });
    expect(
      sent(rig)
        .filter((request) => lineOf(request).startsWith('GET /my-games?section=archived'))
        .every((request) => queryOf(request).get('limit') === '10'),
    ).toBe(true);
    expect(rig.host.adapter().archivedGames().map((row) => row.gameNumber)).toEqual(['000002', '000003']);
  });

  it('alt the archived rows were never loaded: a hide leaves them empty and asks for no page', async () => {
    rig = createScenarioRig({ sessionToken: ALICE.bearer });
    once(rig, 'GET', '/my-games', libraryBody(3));
    once(rig, 'POST', HIDE, http(200, { hidden: true }));
    once(rig, 'GET', '/my-games', libraryBody(2));
    rig.host.selectMode('online');
    await rig.host.refreshLibrary();

    await rig.host.adapter().hideGame(GROUP_HASH, GAME_ONE, true);

    expect(sent(rig).map(lineOf)).toEqual(['GET /my-games', `POST ${HIDE}`, 'GET /my-games']);
    expect(jsonBody(sent(rig).find((request) => request.method === 'POST'))).toEqual({ hidden: true });
    expect(rig.host.adapter().archivedGames()).toEqual([]);
    expect(sent(rig).some((request) => queryOf(request).get('section') === 'archived')).toBe(false);
  });
});
