/**
 * `libraryStatusFor` — which chair is the caller's, and what each guard in the
 * classification order does.
 */

import { describe, expect, it } from 'vitest';
import { libraryStatusFor } from '../src/index';
import type { InviteSeat, LibrarySummary, UserHash } from '../src/index';

const ALICE = 'alice' as UserHash;
const BOB = 'bob' as UserHash;

const row = (o: Partial<LibrarySummary> = {}): LibrarySummary => ({
  players: ['A', 'B', 'C'],
  activePlayer: 'A',
  lostPlayers: [],
  ...o,
});

describe('finding the caller\'s chair', () => {
  it('skips other humans and takes the first chair bound to the caller', () => {
    const seats: InviteSeat[] = [{ kind: 'human', userHash: BOB }, { kind: 'human', userHash: ALICE }];
    // Alice sits in chair 1 (player B): B to move is her turn, A to move is not.
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'B' }))).toBe('your-turn');
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'A' }))).toBe('waiting');
    expect(libraryStatusFor(BOB, seats, row({ activePlayer: 'A' }))).toBe('your-turn');
  });

  it('does not seat the caller in a chair that is not human, even with their hash on it', () => {
    const seats: InviteSeat[] = [{ kind: 'agent', userHash: ALICE }, { kind: 'heuristic' }];
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'A' }))).toBe('waiting');
    expect(libraryStatusFor(ALICE, seats, row({ winner: 'A' }))).toBe('waiting');
  });

  it('is waiting for a caller with no chair, whoever is to move or has won', () => {
    const seats: InviteSeat[] = [{ kind: 'human', userHash: BOB }, { kind: 'heuristic' }];
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'B' }))).toBe('waiting');
    expect(libraryStatusFor(ALICE, seats, row({ winner: 'B' }))).toBe('waiting');
    expect(libraryStatusFor(ALICE, [], row())).toBe('waiting');
  });

  it('is waiting for a chair that has no player yet, even when nobody has won', () => {
    const seats: InviteSeat[] = [
      { kind: 'human', userHash: BOB },
      { kind: 'human', userHash: BOB },
      { kind: 'human', userHash: BOB },
      { kind: 'human', userHash: ALICE },
    ];
    expect(libraryStatusFor(ALICE, seats, row())).toBe('waiting');
  });
});

describe('classification order', () => {
  const seats: InviteSeat[] = [{ kind: 'human', userHash: ALICE }, { kind: 'human', userHash: BOB }];

  it('won beats everything; another winner is lost, with or without being knocked out', () => {
    expect(libraryStatusFor(ALICE, seats, row({ winner: 'A', activePlayer: 'A', lostPlayers: ['A'] }))).toBe('won');
    expect(libraryStatusFor(BOB, seats, row({ winner: 'A' }))).toBe('lost');
    expect(libraryStatusFor(BOB, seats, row({ winner: 'A', activePlayer: 'B' }))).toBe('lost');
  });

  it('is lost when knocked out, even on the move; otherwise not', () => {
    expect(libraryStatusFor(ALICE, seats, row({ lostPlayers: ['A'] }))).toBe('lost');
    expect(libraryStatusFor(ALICE, seats, row({ lostPlayers: ['B', 'C'] }))).toBe('your-turn');
    expect(libraryStatusFor(BOB, seats, row({ lostPlayers: ['A'] }))).toBe('waiting');
  });

  it('is your-turn only for the active player, and waiting for the rest', () => {
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'A' }))).toBe('your-turn');
    expect(libraryStatusFor(ALICE, seats, row({ activePlayer: 'B' }))).toBe('waiting');
    expect(libraryStatusFor(BOB, seats, row({ activePlayer: 'C' }))).toBe('waiting');
  });
});
