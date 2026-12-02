/**
 * Fixtures for the P112 server suite (library-archive). Builds on the P96
 * game-management fixtures.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import type { StartedGameRow } from '@conquarrow/contracts';
import { aliceHash, bobHash, openingMatch } from './support';
import { heuristicSeat, human } from './remote-agent-mcp.support';
import { hiddenKey, iso, plantLibraryGame, type PlantedGame } from './game-management.support';
import { endTurn } from '@conquarrow/contracts';
import { ALICE, GAME_ONE, aliceBobGroupHash, expectStatus, getGame, makeHarness, postMove, startAliceBob } from './support';
import { gameMetaKey } from '../src/s3-keys';

/** The server clock of every archive test: 2026-12-02T00:00:00Z. */
export const NOW = Date.parse('2026-12-02T00:00:00Z');
export const DAY = 86_400_000;

export const PLAYERS = openingMatch(3).players.map(String);
export const P0 = PLAYERS[0] ?? 'A';

export const A = (): string => aliceHash();
export const B = (): string => bobHash();

/** `n` days (may be fractional) before the clock, as an ISO time. */
export const daysAgo = (days: number): string => iso(NOW - days * DAY);

export interface Planted {
  readonly gameNumber: string;
  readonly lastActivityAt?: string;
  readonly startedAt?: string;
  readonly winner?: boolean;
  readonly activePlayer?: string;
  readonly members?: readonly string[];
}

/** A game of Alice, Bob and a heuristic, finished unless `winner: false`. */
export const plant = (s3: Map<string, string>, game: Planted): string => {
  const groupHash = aliceBobGroupHash();
  const planted: PlantedGame = {
    groupHash,
    gameNumber: game.gameNumber,
    seats: [human(A()), human(B()), heuristicSeat()],
    players: PLAYERS,
    activePlayer: game.activePlayer ?? P0,
    members: game.members ?? [A(), B()],
    ...(game.winner === false ? {} : { winner: P0 }),
    ...(game.lastActivityAt === undefined ? {} : { lastActivityAt: game.lastActivityAt }),
    ...(game.startedAt === undefined ? {} : { startedAt: game.startedAt }),
  };
  plantLibraryGame(s3, planted);
  return `${groupHash}/${game.gameNumber}`;
};

/** Finished games numbered 1…n, game i last active `ages[i-1]` days ago. */
export const plantFinishedAges = (
  s3: Map<string, string>,
  ages: readonly number[],
): readonly string[] =>
  ages.map((age, i) => plant(s3, { gameNumber: String(i + 1).padStart(6, '0'), lastActivityAt: daysAgo(age) }));

export const hide = (s3: Map<string, string>, userHash: string, id: string): void => {
  const [groupHash = '', gameNumber = ''] = id.split('/');
  s3.set(hiddenKey(userHash, groupHash, gameNumber), '{}');
};

/** Finished game ages of 12 games: ten within a day, then 40 and 41 days. */
export const TWELVE_TWO_OLD: readonly number[] = [
  0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 40, 41,
];

/**
 * A really played game (a state, a log) that has a winner in its meta, under a
 * policy that archives everything but activity at or after now, read at `NOW`.
 */
export const archivedPlayedGame = async (): Promise<{
  readonly api: ReturnType<typeof makeHarness>['api'];
  readonly groupHash: string;
}> => {
  let now = 1000;
  const { api, s3 } = makeHarness({ clock: () => now, archive: { keepRecent: 0, archiveDays: 0 } });
  await startAliceBob(api);
  const groupHash = aliceBobGroupHash();
  expectStatus(await getGame(api, groupHash, GAME_ONE, ALICE.bearer), 200);
  expectStatus(await postMove(api, groupHash, GAME_ONE, ALICE.bearer, endTurn(), 0), 200);
  const meta = JSON.parse(s3.get(gameMetaKey(groupHash, GAME_ONE)) ?? '{}') as Record<string, unknown>;
  const players = meta['players'] as string[];
  s3.set(gameMetaKey(groupHash, GAME_ONE), JSON.stringify({ ...meta, winner: players[0] }));
  now = NOW;
  return { api, groupHash };
};

/** A finished, unhidden, unarchived row for the pure `markArchived`. */
export const finishedRow = (gameNumber: string, lastActivityAt?: string): StartedGameRow => ({
  groupHash: aliceBobGroupHash(),
  gameNumber,
  status: 'won',
  section: 'finished',
  seats: [],
  seatIndex: 0,
  owner: false,
  hidden: false,
  archived: false,
  ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
});
