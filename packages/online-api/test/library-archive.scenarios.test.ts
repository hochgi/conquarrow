/**
 * docs/spec/library-archive/SCENARIOS.md — the server paths (1, 2), each alt a test.
 * The API is the component. The object store is the probed leaf. The clock is
 * `() => NOW`, not a probe.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import { gameMetaKey, gamesPrefix, hiddenPrefix, userGroupPrefix } from '../src/s3-keys';
import {
  ALICE,
  GAME_ONE,
  aliceBobGroupHash,
  expectStatus,
  getGame,
  getMyGames,
  postMove,
  startAliceBob,
} from './support';
import { bodyOf } from './online-reliability.support';
import { countsOf, getMyGamesWith, rowKeys, rowsOf } from './game-management.support';
import { A, NOW, hide, plantFinishedAges } from './library-archive.support';
import {
  createArchiveRig,
  storeMessages,
  type ArchiveRig,
  type StoreMessage,
} from './library-archive.scenarios.support';

let rig: ArchiveRig;

afterEach(async () => {
  await rig.close();
});

const TEN_NEW = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Diagram 1's store arrow: list the caller's games, read each meta, hidden pointers. */
const listingMessages = (groupHash: string): readonly StoreMessage[] => {
  const groups = userGroupPrefix(A());
  const games = gamesPrefix(groupHash);
  const hidden = hiddenPrefix(A());
  return storeMessages(rig).filter(
    (message) =>
      (message.method === 'listPrefix' &&
        (message.path === groups || message.path === games || message.path === hidden)) ||
      (message.method === 'get' && message.path.endsWith('/meta.json')),
  );
};

const expectListed = (groupHash: string, ids: readonly string[]): void => {
  const metas = ids
    .map((id) => {
      const [group = '', number = ''] = id.split('/');
      return { method: 'get', path: gameMetaKey(group, number) };
    })
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  expect(listingMessages(groupHash)).toEqual([
    { method: 'listPrefix', path: userGroupPrefix(A()) },
    { method: 'listPrefix', path: gamesPrefix(groupHash) },
    { method: 'listPrefix', path: hiddenPrefix(A()) },
    ...metas,
  ]);
  rig.store.probe.on('put').expect.neverCalled();
  rig.store.probe.on('delete').expect.neverCalled();
  rig.notifier.probe.on('post').expect.neverCalled();
};

describe('SCENARIOS.md 1 — the lobby read splits Finished from Archived', () => {
  it('alt a finished game is not recent and older than archiveDays: it is counted archived and left out of games', async () => {
    rig = createArchiveRig();
    const ids = plantFinishedAges(rig.data, [...TEN_NEW, 31]);
    const groupHash = ids[0]?.split('/')[0] ?? '';
    const archivedId = ids[10] ?? '';

    const res = await getMyGames(rig.api, ALICE.bearer);

    expectListed(groupHash, ids);
    expectStatus(res, 200);
    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
    expect(rowKeys(res)).not.toContain(archivedId);
    expect(countsOf(res)).toMatchObject({ finished: 10, archived: 1 });
  });

  it('alt it is among the keepRecent newest, or within archiveDays: it stays in Finished and counts.archived is 0', async () => {
    rig = createArchiveRig();
    // No game the policy archives. The 11th is outside the newest 10 but within 30 days.
    const ids = plantFinishedAges(rig.data, [...TEN_NEW, 29]);
    const groupHash = ids[0]?.split('/')[0] ?? '';
    const withinDays = ids[10] ?? '';

    const res = await getMyGames(rig.api, ALICE.bearer);

    expectListed(groupHash, ids);
    expectStatus(res, 200);
    expect(countsOf(res)).toMatchObject({ finished: 11, archived: 0 });
    expect(rowsOf(res).every((row) => row['archived'] === false && row['section'] === 'finished')).toBe(true);
    // The lobby page holds the newest 10. The within-days game is still Finished.
    const finished = await getMyGamesWith(rig.api, ALICE.bearer, { section: 'finished', limit: '50' });
    expect(rowKeys(finished)).toEqual(ids);
    expect(rowKeys(finished)).toContain(withinDays);
    const stayed = rowsOf(finished).find(
      (row) => `${String(row['groupHash'])}/${String(row['gameNumber'])}` === withinDays,
    );
    expect(stayed?.['section']).toBe('finished');
    expect(stayed?.['archived']).toBe(false);
  });

  it('alt it is hidden: it is in Hidden only', async () => {
    rig = createArchiveRig();
    const ids = plantFinishedAges(rig.data, [...TEN_NEW, 31]);
    const groupHash = ids[0]?.split('/')[0] ?? '';
    const hiddenId = ids[10] ?? '';
    hide(rig.data, A(), hiddenId);

    const res = await getMyGames(rig.api, ALICE.bearer);

    expectListed(groupHash, ids);
    expectStatus(res, 200);
    expect(countsOf(res)).toMatchObject({
      'your-turn': 0,
      waiting: 0,
      finished: 10,
      archived: 0,
      hidden: 1,
    });
    expect(rowKeys(res)).toEqual(ids.slice(0, 10));
    expect(rowKeys(res)).not.toContain(hiddenId);
  });
});

describe('SCENARIOS.md 2 — show the Archived list', () => {
  it('alt a valid page: 200 with the section, offset, limit, total and games', async () => {
    rig = createArchiveRig();
    const ids = plantFinishedAges(rig.data, [...TEN_NEW, 31, 32, 33]);

    const res = await getMyGamesWith(rig.api, ALICE.bearer, {
      section: 'archived',
      offset: '0',
      limit: '10',
    });

    expectStatus(res, 200);
    expect(bodyOf(res)).toMatchObject({ section: 'archived', offset: 0, limit: 10, total: 3 });
    expect(rowKeys(res)).toEqual([ids[10], ids[11], ids[12]]);
    rig.store.probe.on('put').expect.neverCalled();
    rig.store.probe.on('delete').expect.neverCalled();
  });

  it('alt offset or limit not an integer in range: 422', async () => {
    rig = createArchiveRig();

    expectStatus(
      await getMyGamesWith(rig.api, ALICE.bearer, { section: 'archived', limit: '0' }),
      422,
    );
    rig.store.probe.on('put').expect.neverCalled();
    rig.store.probe.on('delete').expect.neverCalled();
  });

  it('opening a row gets the game as for any finished game', async () => {
    let now = 1000;
    rig = createArchiveRig({
      clock: () => now,
      archive: { keepRecent: 0, archiveDays: 0 },
    });
    await startPlayed(rig);
    const groupHash = aliceBobGroupHash();
    const raw = rig.data.get(gameMetaKey(groupHash, GAME_ONE));
    if (raw === undefined) throw new Error('arrange: no meta');
    const meta = JSON.parse(raw) as Record<string, unknown>;
    const players = meta['players'] as readonly string[];
    const winner = players[0];
    if (winner === undefined) throw new Error('arrange: no winner seat');
    rig.data.set(gameMetaKey(groupHash, GAME_ONE), JSON.stringify({ ...meta, winner }));
    now = NOW;
    rig.store.probe.clearCalls();
    rig.notifier.probe.clearCalls();

    const page = await getMyGamesWith(rig.api, ALICE.bearer, {
      section: 'archived',
      offset: '0',
      limit: '10',
    });
    expect(rowKeys(page)).toEqual([`${groupHash}/${GAME_ONE}`]);

    const opened = await getGame(rig.api, groupHash, GAME_ONE, ALICE.bearer);

    expectStatus(opened, 200);
    const body = bodyOf(opened);
    expect(typeof body['version']).toBe('number');
    expect(typeof body['state']).toBe('object');
    expect(Array.isArray(body['seats'])).toBe(true);
    expect(body).not.toHaveProperty('archived');
    rig.store.probe.on('put').expect.neverCalled();
    rig.store.probe.on('delete').expect.neverCalled();
  });
});

const startPlayed = async (archive: ArchiveRig): Promise<void> => {
  await startAliceBob(archive.api);
  const groupHash = aliceBobGroupHash();
  expectStatus(await getGame(archive.api, groupHash, GAME_ONE, ALICE.bearer), 200);
  expectStatus(await postMove(archive.api, groupHash, GAME_ONE, ALICE.bearer, endTurn(), 0), 200);
};
