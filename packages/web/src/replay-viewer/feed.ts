/**
 * P119 D8 — the move feed: one row per turn, built from the frames' recomputed
 * events, never from a file's own `events`. The current turn's row lists its
 * moves. Rows are a bounded window around the current turn.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameEvent, Move } from '@conquarrow/contracts';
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
  }
  return undefined;
};

const phrasesOf = (events: readonly GameEvent[], names: SeatNames): readonly string[] => [
  ...new Set(events.flatMap((e) => eventPhrase(e, names) ?? [])),
];

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** A move of the log with the frame it produces and that frame's events. */
export interface PlayedMove {
  readonly frame: number;
  readonly move: Move;
  readonly events: readonly GameEvent[];
}

/** The built moves from frame `start` up to frame `end`. */
export const playedMoves = (timeline: Timeline, start: number, end: number): readonly PlayedMove[] =>
  timeline.frames.slice(start + 1, end + 1).map((frame, i) => ({
    frame: start + 1 + i,
    move: timeline.record.moves[start + i] as Move,
    events: frame.events,
  }));

/** One move as a feed line. */
export const moveText = (played: PlayedMove, names: SeatNames): string => {
  const { frame, move } = played;
  const head = move.kind === 'step' ? `Move ${String(frame)} · step ${String(move.count)}` : `Move ${String(frame)} · end turn`;
  return [head, ...phrasesOf(played.events, names)].join(' · ');
};

/** The turn containing frame `at`: its 1-based number. */
export const turnAt = (timeline: Timeline, at: number): number =>
  Math.min(timeline.turnOf[at] ?? 1, timeline.turnStarts.length);

/** Rows for turns `current − spread … current + spread` that have a built first frame. */
export const feedRows = (timeline: Timeline, shown: number, names: SeatNames, spread: number): readonly FeedRow[] => {
  const { turnStarts, frames, length } = timeline;
  const current = turnAt(timeline, shown);
  const rows: FeedRow[] = [];
  const first = Math.max(1, current - spread);
  const last = Math.min(turnStarts.length, current + spread);
  for (let turn = first; turn <= last; turn += 1) {
    const start = turnStarts[turn - 1] as number;
    const mover = frames[start]?.state.activePlayer;
    if (mover === undefined) break;
    const played = playedMoves(timeline, start, turnStarts[turn] ?? length);
    const steps = played.filter((p) => p.move.kind === 'step').length;
    const phrases = phrasesOf(
      played.flatMap((p) => p.events),
      names,
    );
    const isCurrent = turn === current;
    rows.push({
      turn,
      text: [`Turn ${String(turn)}`, names(mover), plural(steps, 'step'), ...phrases].join(' · '),
      current: isCurrent,
      seekTo: start,
      moves: isCurrent
        ? played.map((p) => ({ frame: p.frame, text: moveText(p, names), current: p.frame === shown }))
        : [],
    });
  }
  return rows;
};
