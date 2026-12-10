/**
 * P119 D8 — seat labels and badges for a record, in the P105 wording.
 *
 * Lenient: a missing or odd seat is labelled by its letter. Two seats with the
 * same label are told apart by letter (`AI (B)`, `AI (C)`), as the live caption does.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { PlayerId } from '@conquarrow/contracts';
import { seatLabel } from '@conquarrow/contracts';
import { seatNames, type SeatNames } from '../fx/caption';
import type { ReplayRecord, ReplaySeat, ReplaySeatKind } from './source';

export interface SeatView {
  readonly letter: string;
  readonly label: string;
  readonly badge?: string;
  readonly model?: string;
}

const BADGES: Readonly<Record<ReplaySeatKind, string | undefined>> = {
  human: undefined,
  heuristic: 'AI',
  byok: 'AI (BYOK)',
  agent: 'Agent',
};

const seatFor = (record: ReplayRecord, letter: string): ReplaySeat | undefined =>
  record.seats.find((s) => s.player === letter);

const baseLabel = (seat: ReplaySeat | undefined, letter: string): string => {
  const kind = seat?.kind;
  if (kind === undefined) return `Player ${letter}`;
  const ownerName = kind === 'agent' ? seat?.owner : seat?.name;
  return seatLabel({ letter, kind, relation: 'other', ownerName });
};

/** Labels for every seat of the board, by player id. */
export const seatNamesOf = (record: ReplayRecord, players: readonly PlayerId[]): SeatNames =>
  seatNames(players, (letter) => baseLabel(seatFor(record, letter), letter));

/** The seat line: each seat's label, kind badge and BYOK model. */
export const seatViewsOf = (record: ReplayRecord, players: readonly PlayerId[]): readonly SeatView[] => {
  const names = seatNamesOf(record, players);
  return players.map((player) => {
    const letter = String(player);
    const seat = seatFor(record, letter);
    const badge = seat?.kind === undefined ? undefined : BADGES[seat.kind];
    const model = seat?.kind === 'byok' ? seat.model : undefined;
    return {
      letter,
      label: names(player),
      ...(badge === undefined ? {} : { badge }),
      ...(model === undefined ? {} : { model }),
    };
  });
};
