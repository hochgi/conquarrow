/**
 * docs/spec/library-archive/library-archive.server.edge-cases.feature — one test per scenario.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_ARCHIVE_POLICY, markArchived } from '../src/library-archive';
import { readEntryEnv } from '../src/entry-env';
import { ALICE, ALICE_CONN, expectStatus, getMyGames, makeHarness, wsConnect } from './support';
import { countsOf, getMyGamesWith, iso, rowKeys } from './game-management.support';
import { DAY, NOW, daysAgo, finishedRow, plant, plantFinishedAges } from './library-archive.support';

const clock = (): number => NOW;
const harness = (archive?: { keepRecent: number; archiveDays: number }) =>
  makeHarness({ clock, ...(archive === undefined ? {} : { archive }) });
const TEN_NEW = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('The age boundary is inclusive (D2)', () => {
  it('Activity exactly 30 days ago stays', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, [...TEN_NEW, 30]);

    expect(countsOf(await getMyGames(api, ALICE.bearer))['archived']).toBe(0);
  });

  it('Activity 30 days and one millisecond ago is archived', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, TEN_NEW);
    plant(s3, { gameNumber: '000011', lastActivityAt: iso(NOW - 30 * DAY - 1) });

    expect(countsOf(await getMyGames(api, ALICE.bearer))['archived']).toBe(1);
  });
});

describe('The rank boundary (D2)', () => {
  it('The 10th newest stays and the 11th goes', async () => {
    const { api, s3 } = harness();
    const ids = plantFinishedAges(s3, [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);

    const res = await getMyGames(api, ALICE.bearer);
    const archived = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });

    expect(rowKeys(res)).toContain(ids[9]);
    expect(rowKeys(res)).not.toContain(ids[10]);
    expect(rowKeys(archived)).toEqual([ids[10]]);
  });

  it('keepRecent 0 keeps nothing by rank', async () => {
    const { api, s3 } = harness({ keepRecent: 0, archiveDays: 30 });
    const ids = plantFinishedAges(s3, [1, 31]);

    const res = await getMyGames(api, ALICE.bearer);
    const archived = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });

    expect(rowKeys(res)).toEqual([ids[0]]);
    expect(rowKeys(archived)).toEqual([ids[1]]);
  });

  it('archiveDays 0 keeps only activity at or after now', async () => {
    const { api, s3 } = harness({ keepRecent: 0, archiveDays: 0 });
    const ids = [
      plant(s3, { gameNumber: '000001', lastActivityAt: iso(NOW) }),
      plant(s3, { gameNumber: '000002', lastActivityAt: iso(NOW - 1) }),
    ];

    const res = await getMyGames(api, ALICE.bearer);
    const archived = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });

    expect(rowKeys(res)).toEqual([ids[0]]);
    expect(rowKeys(archived)).toEqual([ids[1]]);
  });
});

describe('Dates (D2)', () => {
  it('startedAt stands in for a missing lastActivityAt', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, TEN_NEW);
    plant(s3, { gameNumber: '000011', startedAt: daysAgo(40) });
    plant(s3, { gameNumber: '000012', startedAt: daysAgo(2) });

    const res = await getMyGames(api, ALICE.bearer);

    expect(countsOf(res)).toMatchObject({ finished: 11, archived: 1 });
    expect(rowKeys(await getMyGamesWith(api, ALICE.bearer, { section: 'archived' }))).toHaveLength(1);
  });

  it('An undated game outside the newest 10 is archived', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, TEN_NEW);
    const undated = plant(s3, { gameNumber: '000011' });

    const archived = await getMyGamesWith(api, ALICE.bearer, { section: 'archived' });

    expect(rowKeys(archived)).toEqual([undated]);
  });

  it('An unparseable activity time counts as undated', () => {
    const row = { ...finishedRow('000001'), lastActivityAt: 'not a date' };
    const recent = finishedRow('000002', daysAgo(1));

    const marked = markArchived([recent, row], { keepRecent: 1, archiveDays: 30 }, NOW);

    expect(marked.map((each) => each.archived)).toEqual([false, true]);
  });

  it('An activity time in the future is not old', async () => {
    const { api, s3 } = harness();
    plantFinishedAges(s3, TEN_NEW);
    plant(s3, { gameNumber: '000011', lastActivityAt: daysAgo(-5) });

    expect(countsOf(await getMyGames(api, ALICE.bearer))).toMatchObject({ finished: 11, archived: 0 });
  });
});

describe('The policy values (D1)', () => {
  it.each([
    ['LIBRARY_KEEP_RECENT', '-1'],
    ['LIBRARY_KEEP_RECENT', '2.5'],
    ['LIBRARY_KEEP_RECENT', 'ten'],
    ['LIBRARY_KEEP_RECENT', ''],
    ['LIBRARY_KEEP_RECENT', ' 5'],
    ['LIBRARY_KEEP_RECENT', '99999999999999999999'],
    ['LIBRARY_ARCHIVE_DAYS', '1e3'],
    ['LIBRARY_ARCHIVE_DAYS', '30d'],
  ])('A bad %s of "%s" reads as the default', (name, value) => {
    expect(readEntryEnv({ [name]: value }).archive).toEqual(DEFAULT_ARCHIVE_POLICY);
  });

  it('A bad value spoils only itself', () => {
    expect(readEntryEnv({ LIBRARY_KEEP_RECENT: 'x', LIBRARY_ARCHIVE_DAYS: '7' }).archive).toEqual({
      keepRecent: DEFAULT_ARCHIVE_POLICY.keepRecent,
      archiveDays: 7,
    });
    expect(readEntryEnv({ LIBRARY_KEEP_RECENT: '3', LIBRARY_ARCHIVE_DAYS: '' }).archive).toEqual({
      keepRecent: 3,
      archiveDays: DEFAULT_ARCHIVE_POLICY.archiveDays,
    });
  });

  it('A value of several digits is read whole', () => {
    expect(readEntryEnv({ LIBRARY_KEEP_RECENT: '25', LIBRARY_ARCHIVE_DAYS: '365' }).archive).toEqual({
      keepRecent: 25,
      archiveDays: 365,
    });
  });

  it('Zero is a value, not a default', () => {
    expect(readEntryEnv({ LIBRARY_KEEP_RECENT: '0', LIBRARY_ARCHIVE_DAYS: '0' }).archive).toEqual({
      keepRecent: 0,
      archiveDays: 0,
    });
  });

  it('The defaults are 10 and 30', () => {
    expect(DEFAULT_ARCHIVE_POLICY).toEqual({ keepRecent: 10, archiveDays: 30 });
  });
});

describe('Paging (D3)', () => {
  it.each([{ offset: '-1' }, { limit: '0' }, { limit: '51' }, { offset: 'x' }])(
    'An invalid archived page %j is refused',
    async (query) => {
      const { api } = harness();

      expectStatus(await getMyGamesWith(api, ALICE.bearer, { section: 'archived', ...query }), 422);
    },
  );

  it('The listing writes nothing and wakes no one', async () => {
    const { api, s3, notifies, ws } = harness();
    plantFinishedAges(s3, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99]);
    await wsConnect(ws, ALICE_CONN, ALICE.bearer);
    expect(countsOf(await getMyGames(api, ALICE.bearer))['archived']).toBe(1);
    const before = new Map(s3);
    const woken = notifies.length;

    expectStatus(await getMyGames(api, ALICE.bearer), 200);
    expectStatus(await getMyGamesWith(api, ALICE.bearer, { section: 'archived' }), 200);

    expect(s3).toEqual(before);
    expect(notifies).toHaveLength(woken);
  });
});
