/**
 * docs/spec/library-archive/library-archive.server.core.feature — one test per scenario.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { readEntryEnv } from '../src/entry-env';
import {
  ALICE,
  BOB,
  GAME_ONE,
  expectStatus,
  getGame,
  getMyGames,
  makeHarness,
} from './support';
import {
  countsOf,
  getExport,
  getMyGamesWith,
  postManage,
  rowKeys,
  rowsOf,
} from './game-management.support';
import { bodyOf } from './online-reliability.support';
import { A, B, NOW, TWELVE_TWO_OLD, archivedPlayedGame, daysAgo, hide, plant, plantFinishedAges } from './library-archive.support';

const clock = (): number => NOW;
const harness = (archive?: { keepRecent: number; archiveDays: number }) =>
  makeHarness({ clock, ...(archive === undefined ? {} : { archive }) });

describe('A finished game that is neither recent nor within the days is archived (D2, D3)', () => {
  it('A finished game older than 30 days outside the newest 10 is archived', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, TWELVE_TWO_OLD);

    const res = await getMyGames(api, ALICE.bearer);

    expectStatus(res, 200);
    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 2, hidden: 0 });
    expect(rowsOf(res).every((row) => row['archived'] === false)).toBe(true);
  });

  it('One of the newest 10 stays even when it is old', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [100, 101, 102]);

    const res = await getMyGames(api, ALICE.bearer);

    expect(rowKeys(res)).toEqual(ids);
    expect(countsOf(res)['archived']).toBe(0);
  });

  it('A game within 30 days stays even when it is outside the newest 10', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 29]);

    const res = await getMyGames(api, ALICE.bearer);

    expect(countsOf(res)).toMatchObject({ finished: 12, archived: 0 });
  });

  it('A game that is still being played is never archived', async () => {
    const { api, s3 } = harness();
    const mine = plant(s3, { gameNumber: '000101', winner: false, lastActivityAt: daysAgo(90) });
    const theirs = plant(s3, {
      gameNumber: '000102',
      winner: false,
      activePlayer: 'someone-else',
      lastActivityAt: daysAgo(90),
    });
    plantFinishedAges(s3, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const res = await getMyGames(api, ALICE.bearer);

    expect(rowKeys(res).slice(0, 2).toSorted()).toEqual([mine, theirs].toSorted());
    expect(countsOf(res)).toMatchObject({ 'your-turn': 1, waiting: 1, finished: 10, archived: 0 });
  });

  it('A game still being played is not archived even by the strictest policy', async () => {
    const { api, s3 } = harness({ keepRecent: 0, archiveDays: 0 });
    const mine = plant(s3, { gameNumber: '000101', winner: false, lastActivityAt: daysAgo(90) });

    const res = await getMyGames(api, ALICE.bearer);

    expect(rowKeys(res)).toEqual([mine]);
    expect(countsOf(res)).toMatchObject({ 'your-turn': 1, finished: 0, archived: 0 });
  });
});

describe('The Archived list is paged and opens games (D3)', () => {
  it('The archived section pages in listing order', async () => {
    const { api, s3 } = harness();
    const ages = [...Array.from({ length: 10 }, (_, i) => i + 1), ...Array.from({ length: 12 }, (_, i) => 40 + i)];
    const ids = plantFinishedAges(s3, ages);

    const res = await getMyGamesWith(api, ALICE.bearer, { section: 'archived', offset: '10', limit: '10' });

    expectStatus(res, 200);
    expect(bodyOf(res)).toMatchObject({ section: 'archived', offset: 10, limit: 10, total: 12 });
    expect(rowKeys(res)).toEqual(ids.slice(20));
    expect(rowsOf(res).every((row) => row['archived'] === true)).toBe(true);
  });

  it('The finished section holds no archived row', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 40, 41, 42]);

    const res = await getMyGamesWith(api, ALICE.bearer, { section: 'finished', offset: '0', limit: '50' });

    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
    expect(bodyOf(res)['total']).toBe(10);
  });

  it('An archived game opens and exports as any finished game', async () => {
    const { api, groupHash } = await archivedPlayedGame();

    const list = await getMyGames(api, ALICE.bearer);
    expect(countsOf(list)).toMatchObject({ finished: 0, archived: 1 });
    expect(rowKeys(list)).toEqual([]);
    const page = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });
    expect(rowKeys(page)).toEqual([`${groupHash}/${GAME_ONE}`]);
    expectStatus(await getGame(api, groupHash, GAME_ONE, ALICE.bearer), 200);
    expectStatus(await getExport(api, groupHash, GAME_ONE, ALICE.bearer), 200);
  });
});

describe('Hide and archive are independent (D2)', () => {
  it('A hidden game is in Hidden only', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
    hide(s3, A(), ids[4] ?? '');

    const res = await getMyGames(api, ALICE.bearer);

    // The hidden game takes none of the 10 places, so the 11th is still recent.
    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 0, hidden: 1 });
  });

  it('A hidden game that would be archived is still only hidden', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51]);
    hide(s3, A(), ids[11] ?? '');

    const res = await getMyGames(api, ALICE.bearer);
    const archived = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });

    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 1, hidden: 1 });
    expect(rowKeys(archived)).toEqual([ids[10]]);
    const hidden = await getMyGamesWith(api, ALICE.bearer, { section: 'hidden' });
    expect(rowsOf(hidden).map((row) => row['archived'])).toEqual([false]);
  });

  it('Unhiding returns an old game to Archived', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 60]);
    const old = ids[10] ?? '';
    hide(s3, A(), old);
    expect(countsOf(await getMyGames(api, ALICE.bearer))).toMatchObject({ archived: 0, hidden: 1 });
    const [groupHash = '', gameNumber = ''] = old.split('/');

    expectStatus(await postManage(api, 'hide', groupHash, gameNumber, ALICE.bearer, { hidden: false }), 200);

    expect(countsOf(await getMyGames(api, ALICE.bearer))).toMatchObject({ finished: 10, archived: 1, hidden: 0 });
  });
});

describe('Archive is per caller (D2)', () => {
  it('Two members see their own split', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
    for (const id of ids.slice(0, 3)) hide(s3, B(), id);

    const alice = await getMyGames(api, ALICE.bearer);
    const bob = await getMyGames(api, BOB.bearer);

    expect(countsOf(alice)).toMatchObject({ finished: 10, archived: 1, hidden: 0 });
    expect(countsOf(bob)).toMatchObject({ finished: 8, archived: 0, hidden: 3 });
  });
});

describe('The policy is configuration (D1)', () => {
  it('A policy of keepRecent 1 and archiveDays 1 archives sooner', async () => {
    const { api, s3 } = harness({ keepRecent: 1, archiveDays: 1 });
    const ids = plantFinishedAges(s3, [2, 3, 4]);

    const res = await getMyGames(api, ALICE.bearer);

    expect(rowKeys(res)).toEqual(ids.slice(0, 1));
    expect(countsOf(res)).toMatchObject({ finished: 1, archived: 2 });
  });

  it('The Lambda environment sets the policy', () => {
    const env = readEntryEnv({ LIBRARY_KEEP_RECENT: '3', LIBRARY_ARCHIVE_DAYS: '7' });

    expect(env.archive).toEqual({ keepRecent: 3, archiveDays: 7 });
  });

  it('Without the environment the policy is 10 and 30', () => {
    expect(readEntryEnv({}).archive).toEqual({ keepRecent: 10, archiveDays: 30 });
  });
});

