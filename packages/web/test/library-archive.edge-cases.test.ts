/**
 * docs/spec/library-archive/library-archive.web.edge-cases.feature — one test per scenario.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { parseLibraryPage, parseMyGames } from '../src/online-parse';
import { ALICE, GAME_ONE, GROUP_HASH, makePagesHarness } from './online-web.support';
import {
  DELETE_PATH,
  archivedRows,
  counts,
  libraryChanged,
  libraryRow,
  libraryScript,
  okScript,
  pageScript,
} from './online-game-management.support';

const loaded = async (rows = archivedRows(0, 3), extra: readonly Parameters<typeof makePagesHarness>[0]['fetchScript'][number][] = []) => {
  const h = makePagesHarness({
    sessionToken: ALICE.bearer,
    fetchScript: [
      libraryScript([], counts({ archived: rows.length })),
      pageScript('archived', 0, rows.length, rows),
      ...extra,
    ],
  });
  await h.adapter.boot();
  await h.adapter.refreshLibrary();
  await h.adapter.loadMoreGames('archived');
  return h;
};

const numbers = (h: Awaited<ReturnType<typeof loaded>>): readonly string[] =>
  h.adapter.archivedGames().map((row) => row.gameNumber);

describe('Archived section edges', () => {
  it('A body without counts.archived counts none', () => {
    const body = parseMyGames({
      lobbies: [],
      games: [],
      counts: { 'your-turn': 0, waiting: 0, finished: 0, hidden: 0 },
    });

    expect(body?.counts.archived).toBe(0);
  });

  it('A row carries archived only when the server says true', () => {
    const body = parseMyGames({
      lobbies: [],
      games: [
        { ...libraryRow({ gameNumber: '000001' }), archived: true },
        { ...libraryRow({ gameNumber: '000002' }), archived: 'true' },
        { ...libraryRow({ gameNumber: '000003' }), archived: undefined },
      ],
      counts: {},
    });

    expect(body?.games.map((row) => row.archived)).toEqual([true, false, false]);
  });

  it('A page for another section is ignored', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [libraryScript([], counts({ archived: 2 })), pageScript('finished', 0, 2, archivedRows(0, 2))],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();

    await h.adapter.loadMoreGames('archived');

    expect(h.adapter.archivedGames()).toEqual([]);
  });

  it('A page of the archived section parses', () => {
    const page = parseLibraryPage({ section: 'archived', offset: 0, limit: 10, total: 1, games: archivedRows(0, 1) });

    expect(page?.section).toBe('archived');
  });

  it('A failed archived page keeps what is held', async () => {
    const h = await loaded(archivedRows(0, 10), [
      { method: 'GET', path: '/my-games', status: 500, body: {} },
    ]);
    const before = numbers(h);

    await h.adapter.loadMoreGames('archived');

    expect(numbers(h)).toEqual(before);
    expect(before).toHaveLength(10);
  });

  it('A delete removes the game from the archived rows held', async () => {
    const h = await loaded(archivedRows(0, 3), [okScript(DELETE_PATH, { deleted: true })]);

    expect(await h.adapter.deleteGame(GROUP_HASH, GAME_ONE)).toBe(true);

    expect(numbers(h)).toEqual(['000002', '000003']);
  });

  it('A library wake that deleted a game removes it from the archived rows held', async () => {
    const h = await loaded(archivedRows(0, 3));

    await h.adapter.receiveLibraryChanged(libraryChanged('deleted'));

    expect(numbers(h)).toEqual(['000002', '000003']);
  });

  it('Signing out clears the archived rows', async () => {
    const h = await loaded(archivedRows(0, 3));

    h.adapter.signOut();

    expect(h.adapter.archivedGames()).toEqual([]);
  });
});
