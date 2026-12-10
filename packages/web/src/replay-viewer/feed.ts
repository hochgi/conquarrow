/**
 * P119 D8 — the move feed: one row per turn, built from the frames' recomputed
 * events, never from a file's own `events`. The current turn's row lists its
 * moves. Rows are a bounded window around the current turn.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameEvent } from '@conquarrow/contracts';
import type { SeatNames } from '../fx/caption';
import type { Timeline } from './timeline';

export interface FeedMove {
  /** The frame this move produces; a click seeks there. */
  readonly frame: number;
  readonly text: string;
  readonly current: boolean;
}

export interface FeedRow {
  readonly turn: number;
  readonly text: string;
  readonly current: boolean;
  /** The turn's first frame; a click seeks there. */
  readonly seekTo: number;
  /** Listed for the current row only. */
  readonly moves: readonly FeedMove[];
}

/** A short phrase for an event the feed names, or none for routine ones. */
export const eventPhrase = (event: GameEvent, names: SeatNames): string | undefined => {
  switch (event.kind) {
    case 'enclosureClosed':
      return `closed a loop (+${String(event.claimed.length)})`;
    case 'trailCut':
      return `cut ${names(event.victim)}'s trail`;
    case 'combat':
      return `attacked ${names(event.defender)}`;
    case 'unitsConverted':
      return `took ${String(event.heads)} heads from ${names(event.from)}`;
    case 'seatVanished':
      return `${names(event.player)} is out`;
    case 'matchWon':
      return `${names(event.player)} won`;
    default:
      return undefined;
  }
};

const phrasesOf = (events: readonly GameEvent[], names: SeatNames): readonly string[] => [
  ...new Set(events.flatMap((e) => eventPhrase(e, names) ?? [])),
];

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** The frame index of the move list entry `frame − 1`, as a feed line. */
export const moveText = (timeline: Timeline, frame: number, names: SeatNames): string => {
  const move = timeline.record.moves[frame - 1];
  const head = move?.kind === 'step' ? `Move ${String(frame)} · step ${String(move.count)}` : `Move ${String(frame)} · end turn`;
  const phrases = phrasesOf(timeline.frames[frame]?.events ?? [], names);
  return [head, ...phrases].join(' · ');
};

/** The turn containing frame `at`: its 1-based number. */
export const turnAt = (timeline: Timeline, at: number): number =>
  Math.min(timeline.turnOf[at] ?? 1, timeline.turnStarts.length);

/** Rows for turns `current − window … current + window` that have a built first frame. */
export const feedRows = (timeline: Timeline, shown: number, names: SeatNames, window: number): readonly FeedRow[] => {
  const { turnStarts, frames, length } = timeline;
  const current = turnAt(timeline, shown);
  const rows: FeedRow[] = [];
  const first = Math.max(1, current - window);
  const last = Math.min(turnStarts.length, current + window);
  for (let turn = first; turn <= last; turn += 1) {
    const start = turnStarts[turn - 1] as number;
    const mover = frames[start]?.state.activePlayer;
    if (mover === undefined) break;
    const end = Math.min(turnStarts[turn] ?? length, frames.length - 1);
    const frameIds = Array.from({ length: end - start }, (_, i) => start + i + 1);
    const steps = frameIds.filter((f) => timeline.record.moves[f - 1]?.kind === 'step').length;
    const phrases = phrasesOf(
      frameIds.flatMap((f) => frames[f]?.events ?? []),
      names,
    );
    const isCurrent = turn === current;
    rows.push({
      turn,
      text: [`Turn ${String(turn)}`, names(mover), plural(steps, 'step'), ...phrases].join(' · '),
      current: isCurrent,
      seekTo: start,
      moves: isCurrent
        ? frameIds.map((frame) => ({ frame, text: moveText(timeline, frame, names), current: frame === shown }))
        : [],
    });
  }
  return rows;
};
