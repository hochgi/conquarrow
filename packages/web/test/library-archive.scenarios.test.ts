/**
 * docs/spec/library-archive/SCENARIOS.md — path 3, each alt a test.
 * Pages is the component; the injected `fetch` is the leaf.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { ALICE, GAME_ONE, GROUP_HASH, apiCalls, makePagesHarness } from './online-web.support';
import { HIDE_PATH, archivedRows, counts, libraryRow, libraryScript, okScript, pageScript } from './online-game-management.support';

const sections = (h: ReturnType<typeof makePagesHarness>): readonly (string | null)[] =>
  apiCalls(h, 'GET', '/my-games').map((call) => new URL(call.url).searchParams.get('section'));

describe('SCENARIOS.md 3 — the lobby loads and hides from Archived', () => {
  it('loads a page, then a hide with the archived rows loaded reloads them', async () => {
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

    await h.adapter.hideGame(GROUP_HASH, GAME_ONE, true);

    expect(sections(h)).toEqual([null, 'archived', null, 'hidden', 'archived']);
    expect(h.adapter.archivedGames().map((row) => row.gameNumber)).toEqual(['000002', '000003']);
  });

  it('alt the archived rows were never loaded: a hide leaves them empty and asks for no page', async () => {
    const h = makePagesHarness({
      sessionToken: ALICE.bearer,
      fetchScript: [
        libraryScript([], counts({ archived: 3 })),
        okScript(HIDE_PATH, { hidden: true }),
        libraryScript([], counts({ archived: 2, hidden: 1 })),
        pageScript('hidden', 0, 1, [libraryRow({ gameNumber: '000001', hidden: true })]),
      ],
    });
    await h.adapter.boot();
    await h.adapter.refreshLibrary();

    await h.adapter.hideGame(GROUP_HASH, GAME_ONE, true);

    expect(h.adapter.archivedGames()).toEqual([]);
    expect(sections(h).filter((section) => section === 'archived')).toEqual([]);
  });
});
