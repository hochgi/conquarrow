/**
 * docs/spec/library-archive/library-archive.web.edge-cases.feature — one test per scenario.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { parseLibraryPage, parseMyGames } from '../src/online-parse';
import { ALICE, GAME_ONE, GROUP_HASH, apiCalls, makePagesHarness, type ScriptedFetch } from './online-web.support';
import {
  DELETE_PATH,
  HIDE_PATH,
  archivedRows,
  counts,
  libraryChanged,
  libraryRow,
  libraryScript,
  okScript,
  pageScript,
} from './online-game-management.support';

const loaded = async (rows = archivedRows(0, 3), extra: readonly ScriptedFetch[] = []) => {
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

const sectionsAsked = (h: Awaited<ReturnType<typeof loaded>>): readonly (string | null)[] =>
  apiCalls(h, 'GET', '/my-games').map((call) => new URL(call.url).searchParams.get('section'));

const archivedOffsets = (h: Awaited<ReturnType<typeof loaded>>): readonly (string | null)[] =>
  apiCalls(h, 'GET', '/my-games')
    .filter((call) => new URL(call.url).searchParams.get('section') === 'archived')
    .map((call) => new URL(call.url).searchParams.get('offset'));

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

  it('A delete reloads the archived rows that were held', async () => {
    const h = await loaded(archivedRows(0, 3), [
      okScript(DELETE_PATH, { deleted: true }),
      libraryScript([], counts({ archived: 2 })),
      pageScript('archived', 0, 2, archivedRows(1, 3)),
    ]);

    expect(await h.adapter.deleteGame(GROUP_HASH, GAME_ONE)).toBe(true);

    expect(numbers(h)).toEqual(['000002', '000003']);
    expect(sectionsAsked(h)).toEqual([null, 'archived', null, 'archived']);
    expect(archivedOffsets(h)).toEqual(['0', '0']);
    expect(h.adapter.myGames()?.counts.archived).toBe(2);
  });

  it('A delete does not load archived rows that were never opened', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ archived: 3 })),
        okScript(DELETE_PATH, { deleted: true }),
        libraryScript([], counts({ archived: 2 })),
        pageScript('archived', 0, 2, archivedRows(1, 3)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();

    expect(await h.adapter.deleteGame(GROUP_HASH, GAME_ONE)).toBe(true);

    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sectionsAsked(h)).toEqual([null, null]);
  });

  it('A delete that empties the archive asks for no archived page', async () => {
    const h = await loaded(archivedRows(0, 1), [
      okScript(DELETE_PATH, { deleted: true }),
      libraryScript([], counts({ archived: 0 })),
      pageScript('archived', 0, 0, []),
    ]);

    expect(await h.adapter.deleteGame(GROUP_HASH, GAME_ONE)).toBe(true);

    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sectionsAsked(h)).toEqual([null, 'archived', null]);
  });

  it('A failed library refresh after a delete does not throw or page archived', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        pageScript('archived', 0, 3, archivedRows(0, 3)),
        okScript(DELETE_PATH, { deleted: true }),
        { method: 'GET', path: '/my-games', status: 500, body: {} },
        pageScript('archived', 0, 2, archivedRows(1, 3)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.loadMoreGames('archived');
    expect(h.adapter.myGames()).toBeUndefined();
    expect(h.adapter.archivedGames()).toHaveLength(3);

    expect(await h.adapter.deleteGame(GROUP_HASH, GAME_ONE)).toBe(true);

    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sectionsAsked(h)).toEqual(['archived', null]);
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

  it('A hide that empties the archive asks for no archived page', async () => {
    const h = await loaded(archivedRows(0, 1), [
      okScript(HIDE_PATH, { hidden: true }),
      libraryScript([], counts({ archived: 0, hidden: 1 })),
      pageScript('hidden', 0, 1, [libraryRow({ gameNumber: '000001', hidden: true })]),
    ]);

    await h.adapter.hideGame(GROUP_HASH, GAME_ONE, true);

    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sectionsAsked(h)).toEqual([null, 'archived', null, 'hidden']);
  });

  it('A page that arrives before the library is held, and a failed library read keeps it quiet', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        pageScript('archived', 0, 2, archivedRows(0, 2)),
        okScript(HIDE_PATH, { hidden: true }),
        { method: 'GET', path: '/my-games', status: 500, body: {} },
      ],
    });
    await h.adapter.boot();
    expect(h.adapter.myGames()).toBeUndefined();

    await h.adapter.loadMoreGames('archived');
    expect(numbers(h)).toEqual(['000001', '000002']);
    expect(h.adapter.myGames()).toBeUndefined();

    expect(await h.adapter.hideGame(GROUP_HASH, GAME_ONE, true)).toBe(true);
    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sectionsAsked(h)).toEqual(['archived', null]);
  });

  it('Paging Finished without a library starts from the first row', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [pageScript('finished', 0, 0, [])],
    });
    await h.adapter.boot();

    await h.adapter.loadMoreGames('finished');

    const asked = apiCalls(h, 'GET', '/my-games').map((call) => new URL(call.url).searchParams.get('offset'));
    expect(asked).toEqual(['0']);
  });

  it("A page's total replaces the count it carries", async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [libraryScript([], counts({ archived: 5 })), pageScript('archived', 0, 4, archivedRows(0, 4))],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();

    await h.adapter.loadMoreGames('archived');

    expect(h.adapter.myGames()?.counts.archived).toBe(4);
  });

  it('Show more on Hidden asks from the rows held', async () => {
    const hiddenRows = (from: number, to: number) =>
      archivedRows(from, to).map((row) => ({ ...row, archived: false, hidden: true }));
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ hidden: 12 })),
        pageScript('hidden', 0, 12, hiddenRows(0, 10)),
        pageScript('hidden', 10, 12, hiddenRows(10, 12)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();
    await h.adapter.loadMoreGames('hidden');

    await h.adapter.loadMoreGames('hidden');

    const offsets = apiCalls(h, 'GET', '/my-games').map((call) => new URL(call.url).searchParams.get('offset'));
    expect(offsets.slice(-2)).toEqual(['0', '10']);
    expect(h.adapter.hiddenGames()).toHaveLength(12);
  });

  it('Without counts, a list counts its own rows and hidden rows count only as hidden', () => {
    const body = parseMyGames({
      lobbies: [],
      games: [
        libraryRow({ gameNumber: '000001' }),
        libraryRow({ gameNumber: '000002', hidden: true }),
        libraryRow({ gameNumber: '000003', archived: true }),
        libraryRow({ gameNumber: '000004', archived: true }),
        libraryRow({ gameNumber: '000005', archived: true, hidden: true }),
      ],
      counts: {},
    });

    expect(body?.counts).toEqual({ 'your-turn': 0, waiting: 0, finished: 1, hidden: 2, archived: 2 });
  });
});
