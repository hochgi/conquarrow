/**
 * docs/spec/library-archive/SCENARIOS.md — the server paths (1, 2), each alt a test.
 * The API is the component; the object store is the leaf.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { ALICE, GAME_ONE, expectStatus, getGame, getMyGames, makeHarness } from './support';
import { bodyOf } from './online-reliability.support';
import { countsOf, getMyGamesWith, rowKeys } from './game-management.support';
import { A, NOW, archivedPlayedGame, hide, plantFinishedAges } from './library-archive.support';

const rig = () => makeHarness({ clock: () => NOW });
const TEN_NEW = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('SCENARIOS.md 1 — the lobby read splits Finished from Archived', () => {
  it('alt a finished game is not recent and older than archiveDays: it is counted archived and left out of games', async () => {
    const { api, s3 } = rig();
    const ids = plantFinishedAges(s3, [...TEN_NEW, 31]);
    const before = new Map(s3);

    const res = await getMyGames(api, ALICE.bearer);

    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 1 });
    expect([...s3.keys()].filter((key) => !before.has(key) && !key.includes('/profile'))).toEqual([]);
  });

  it('alt it is among the keepRecent newest, or within archiveDays: it stays in Finished', async () => {
    const { api, s3 } = rig();
    const ids = plantFinishedAges(s3, [...TEN_NEW, 29, 200]);
    // The 11th is outside the newest 10 but within 30 days; the 12th is neither.
    const res = await getMyGames(api, ALICE.bearer);

    expect(countsOf(res)).toMatchObject({ finished: 11, archived: 1 });
    const finished = await getMyGamesWith(api, ALICE.bearer, { section: 'finished', limit: '50' });
    expect(rowKeys(finished)).toEqual(ids.slice(0, 11));
  });

  it('alt it is hidden: it is in Hidden only', async () => {
    const { api, s3 } = rig();
    const ids = plantFinishedAges(s3, [...TEN_NEW, 31]);
    hide(s3, A(), ids[10] ?? '');

    const res = await getMyGames(api, ALICE.bearer);

    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 0, hidden: 1 });
    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
  });
});

describe('SCENARIOS.md 2 — show the Archived list', () => {
  it('alt a valid page: 200 with the section, offset, limit, total and games', async () => {
    const { api, s3 } = rig();
    const ids = plantFinishedAges(s3, [...TEN_NEW, 31, 32, 33]);

    const res = await getMyGamesWith(api, ALICE.bearer, { section: 'archived', offset: '1', limit: '1' });

    expectStatus(res, 200);
    expect(bodyOf(res)).toMatchObject({ section: 'archived', offset: 1, limit: 1, total: 3 });
    expect(rowKeys(res)).toEqual([ids[11]]);
  });

  it('alt offset or limit not an integer in range: 422', async () => {
    const { api } = rig();

    expectStatus(await getMyGamesWith(api, ALICE.bearer, { section: 'archived', limit: '0' }), 422);
  });

  it('opening a row gets the game as for any finished game', async () => {
    const { api, groupHash } = await archivedPlayedGame();

    const page = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });
    expect(rowKeys(page)).toEqual([`${groupHash}/${GAME_ONE}`]);
    expectStatus(await getGame(api, groupHash, GAME_ONE, ALICE.bearer), 200);
  });
});
