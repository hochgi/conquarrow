/**
 * docs/spec/library-archive/library-archive.web.core.feature — one test per scenario.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { librarySections, libraryRowTitle, libraryTurnLine, libraryWinnerLine } from '../src/online-shell-ui';
import { parseMyGames } from '../src/online-parse';
import { ALICE, GAME_ONE, GROUP_HASH, apiCalls, makePagesHarness } from './online-web.support';
import {
  HIDE_PATH,
  archivedRows,
  counts,
  libraryRow,
  libraryScript,
  okScript,
  pageScript,
} from './online-game-management.support';

const archivedUrls = (h: ReturnType<typeof makePagesHarness>): readonly URL[] =>
  apiCalls(h, 'GET', '/my-games')
    .map((call) => new URL(call.url))
    .filter((url) => url.searchParams.get('section') === 'archived');

const numbersOf = (rows: readonly { readonly gameNumber: string }[]): readonly string[] =>
  rows.map((row) => row.gameNumber);

describe('The lobby has an Archived section (D3, D5)', () => {
  it('The counts carry archived', () => {
    const body = parseMyGames({
      lobbies: [],
      games: [],
      counts: { 'your-turn': 0, waiting: 0, finished: 0, hidden: 0, archived: 4 },
    });

    expect(body?.counts.archived).toBe(4);
  });

  it('Archived is listed between Finished and Hidden, only when it has games', () => {
    const library = { lobbies: [], games: [], counts: counts({ archived: 4, hidden: 1 }) };

    const sections = librarySections(library, [], archivedRows(0, 0));

    expect(sections.map((section) => `${section.list}:${String(section.count)}`)).toEqual([
      'your-turn:0',
      'waiting:0',
      'finished:0',
      'archived:4',
      'hidden:1',
    ]);
    expect(sections.find((section) => section.list === 'archived')?.title).toBe('Archived');
    expect(sections.find((section) => section.list === 'archived')?.collapsedByDefault).toBe(true);
    const none = librarySections({ ...library, counts: counts({ hidden: 1 }) }, [], []);
    expect(none.map((section) => section.list)).toEqual(['your-turn', 'waiting', 'finished', 'hidden']);
  });

  it('Archived is collapsed and loads on tap', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ archived: 4 })),
        pageScript('archived', 0, 4, archivedRows(0, 4)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();
    expect(h.adapter.archivedGames()).toEqual([]);

    await h.adapter.loadMoreGames('archived');

    expect(archivedUrls(h).map((url) => url.searchParams.get('offset'))).toEqual(['0']);
    expect(numbersOf(h.adapter.archivedGames())).toEqual(numbersOf(archivedRows(0, 4)));
    expect(h.adapter.myGames()?.counts.archived).toBe(4);
  });

  it('Show more appends the next archived page', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ archived: 12 })),
        pageScript('archived', 0, 12, archivedRows(0, 10)),
        pageScript('archived', 10, 12, archivedRows(10, 12)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();
    await h.adapter.loadMoreGames('archived');

    await h.adapter.loadMoreGames('archived');

    expect(archivedUrls(h).map((url) => url.searchParams.get('offset'))).toEqual(['0', '10']);
    expect(numbersOf(h.adapter.archivedGames())).toEqual(numbersOf(archivedRows(0, 12)));
  });

  it('Hiding an archived game reloads the archived rows', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ archived: 3 })),
        pageScript('archived', 0, 3, archivedRows(0, 3)),
        okScript(HIDE_PATH, { hidden: true }),
        libraryScript([], counts({ archived: 2, hidden: 1 })),
        pageScript('hidden', 0, 1, [libraryRow({ gameNumber: '000001', hidden: true })]),
        pageScript('archived', 0, 2, archivedRows(1, 3)),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();
    await h.adapter.loadMoreGames('archived');

    expect(await h.adapter.hideGame(GROUP_HASH, GAME_ONE, true)).toBe(true);

    expect(numbersOf(h.adapter.archivedGames())).toEqual(numbersOf(archivedRows(1, 3)));
    expect(h.adapter.myGames()?.counts).toMatchObject({ archived: 2, hidden: 1 });
    expect(h.adapter.hiddenGames()).toHaveLength(1);
  });

  it('An archived row reads like a finished row', () => {
    const finished = libraryRow({ gameNumber: '000007', turns: 12, winner: { seat: 0, label: 'Alice' } });
    const archived = { ...finished, archived: true };

    expect(libraryRowTitle(archived)).toBe(libraryRowTitle(finished));
    expect(libraryTurnLine(archived)).toBe('12 turns');
    expect(libraryWinnerLine(archived)).toBe('Won by Alice');
  });
});
