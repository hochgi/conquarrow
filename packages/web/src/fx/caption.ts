/**
 * The HUD caption (P111): one short line naming the major event of a batch —
 * an elimination, a conversion, a cut, a closure or a fight — in the P105
 * seat labels. Routine batches have none. Pure: labels arrive as a function.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { AppliedStep, GameEvent, PlayerId } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import { scaleMs } from './plan';
import type { FxOverlay } from './present';
import { FX_MS, tierOf } from './timing';

/** A seat's label for a caption, by player id. */
export type SeatNames = (player: PlayerId) => string;

/** The P105 label for a seat letter, given the match's seats in order. */
export type SeatLabelOf = (letter: string, players: readonly PlayerId[]) => string;

/**
 * Labels for every seat. Two seats sharing a label (two `AI` seats) are told
 * apart by their letter: `AI (B)`, `AI (C)`.
 */
export const seatNames = (
  players: readonly PlayerId[],
  labelOf: SeatLabelOf,
): SeatNames => {
  const counts = new Map<string, number>();
  for (const player of players) {
    const label = labelOf(String(player), players);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return (player) => {
    const label = labelOf(String(player), players);
    return (counts.get(label) ?? 0) > 1 ? `${label} (${String(player)})` : label;
  };
};

const YOU = 'you';

const possessive = (name: string): string => (name === YOU ? 'your' : `${name}'s`);

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Most important first: the kinds a caption may name. */
const PRIORITY = [
  'seatVanished',
  'unitsConverted',
  'trailCut',
  'enclosureClosed',
  'combat',
] as const satisfies readonly GameEvent['kind'][];

type Major = Extract<GameEvent, { kind: (typeof PRIORITY)[number] }>;

const sentence = (event: Major, events: readonly GameEvent[], names: SeatNames): string => {
  switch (event.kind) {
    case 'seatVanished': {
      const name = names(event.player);
      return `${name} ${name === YOU ? 'are' : 'is'} out`;
    }
    case 'unitsConverted': {
      // Heads of the named pair only; the first conversion names the seats.
      let heads = 0;
      for (const e of events) {
        if (e.kind === 'unitsConverted' && e.from === event.from && e.to === event.to) heads += e.heads;
      }
      return `${String(heads)} of ${possessive(names(event.from))} heads went to ${names(event.to)}`;
    }
    case 'trailCut':
      return `${names(event.attacker)} cut ${possessive(names(event.victim))} trail`;
    case 'enclosureClosed':
      return `${names(event.player)} closed a loop: ${String(event.claimed.length)} tiles`;
    case 'combat':
      return `${names(event.attacker)} attacked ${names(event.defender)}: −${String(event.attackerLost)} / −${String(event.defenderLost)}`;
  }
};

/** The caption for a batch's events, or none when nothing major happened. */
export const captionText = (
  events: readonly GameEvent[],
  names: SeatNames,
): string | undefined => {
  for (const kind of PRIORITY) {
    const event = events.find((e): e is Major => e.kind === kind);
    if (event !== undefined) return capitalised(sentence(event, events, names));
  }
  return undefined;
};

export interface CaptionOptions {
  /** Id counter, as for every other overlay. */
  readonly seq: number;
  /** Playback speed; the caption scales like the beats it names. */
  readonly speed: number;
}

/** Zero or one caption overlay for a batch of applied steps. */
export const captionOverlays = (
  steps: readonly AppliedStep[],
  labelOf: SeatLabelOf,
  options: CaptionOptions,
): readonly FxOverlay[] => {
  const [first] = steps;
  if (first === undefined) return [];
  const text = captionText(
    steps.flatMap((s) => resolveEvents(s)),
    seatNames(first.before.players, labelOf),
  );
  if (text === undefined) return [];
  return [
    {
      id: `fx-${String(options.seq)}-caption`,
      offsetMs: 0,
      durationMs: scaleMs(FX_MS.caption, options.speed),
      tier: tierOf('caption'),
      kind: 'caption',
      text,
    },
  ];
};
