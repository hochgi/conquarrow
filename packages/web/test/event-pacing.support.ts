/**
 * Fixtures for docs/spec/event-pacing (P111). Hand-authored transitions, the
 * same way event-legibility builds them: each pair names one change.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { AppliedStep, ArrowId, Move, PlayerId } from '@conquarrow/contracts';
import type { PlaybackFxRefs } from '../src/fx/playbackFx';
import { createSkipControl } from '../src/fx/skip';
import { DEFAULT_PREFS } from '../src/prefs';
import { A, B, C, geometry, state, tile } from './event-legibility.support';

export { A, B, C, geometry, state, tile };

/** B keeps this land in every fixture where B must not vanish. */
export const bHome = tile(7, 0, 0);

export const step = (from: ArrowId, exit: ArrowId, count: number): Move => ({
  kind: 'step',
  from,
  exit,
  count,
});

/** A sends 3 into B's 3: A loses 2, B loses 3 (heavy: 5 heads). */
export const heavyCombatStep = (): AppliedStep => {
  const from = tile(0, 0, 0);
  const to = tile(1, 0, 0);
  return {
    before: state({ groups: [[from, A, 4], [to, B, 3]], territory: [[bHome, B]] }),
    after: state({ groups: [[from, A, 1], [to, A, 1]], territory: [[bHome, B]] }),
    move: step(from, to, 3),
  };
};

/** A sends 1 into B's 1: both lose 1 (light: 2 heads). */
export const lightCombatStep = (): AppliedStep => {
  const from = tile(0, 0, 0);
  const to = tile(1, 0, 0);
  return {
    before: state({ groups: [[from, A, 2], [to, B, 1]], territory: [[bHome, B]] }),
    after: state({ groups: [[from, A, 1]], territory: [[bHome, B]] }),
    move: step(from, to, 1),
  };
};

export const routineStep = (): AppliedStep => {
  const from = tile(0, 0, 0);
  const to = tile(1, 0, 0);
  return {
    before: state({ groups: [[from, A, 1]] }),
    after: state({ groups: [[to, A, 1]], trails: [[A, [from]]] }),
    move: step(from, to, 1),
  };
};

export const loop = [tile(0, 0, 0), tile(1, 0, 0), tile(1, 0, 1)] as const;
export const closing = tile(1, 0, 1);
export const inside = tile(0, 1, 2);
/** Ground B held before A's closure took it. */
export const bLand = tile(0, 1, 1);

/**
 * A closes the loop: the boundary was A's trail, `inside` was empty, `bLand`
 * was B's territory. A's stack stands on the closing arrow after the step.
 */
export const closureStep = (): AppliedStep => ({
  before: state({
    groups: [[loop[1], A, 1]],
    trails: [[A, [...loop]]],
    territory: [
      [bLand, B],
      [bHome, B],
    ],
  }),
  after: state({
    groups: [[closing, A, 1]],
    trails: [[A, []]],
    territory: [
      [loop[0], A],
      [loop[1], A],
      [loop[2], A],
      [inside, A],
      [bLand, A],
      [bHome, B],
    ],
  }),
  move: step(loop[1], closing, 1),
});

/** A capture where every captured cell holds a group after the step. */
export const occupiedCaptureStep = (): AppliedStep => {
  const from = tile(3, 0, 0);
  const to = tile(3, 0, 1);
  return {
    before: state({ groups: [[from, A, 1]] }),
    after: state({ groups: [[to, A, 1]], territory: [[to, A]] }),
    move: step(from, to, 1),
  };
};

export const victimTrail = [tile(0, 0, 0), tile(1, 0, 0), tile(1, 0, 1)] as const;
export const cutAt = tile(1, 0, 0);

/** `attacker` cuts `victim`'s trail at `cutAt`. */
export const cutStep = (attacker: PlayerId = B, victim: PlayerId = A): AppliedStep => {
  const from = tile(2, 0, 0);
  return {
    before: state({
      activePlayer: attacker,
      groups: [[from, attacker, 2]],
      trails: [[victim, [...victimTrail]]],
    }),
    after: state({
      activePlayer: attacker,
      groups: [[cutAt, attacker, 2]],
      trails: [
        [victim, [victimTrail[2]]],
        [attacker, [from]],
      ],
    }),
    move: step(from, cutAt, 2),
  };
};

export const garrison = tile(0, 1, 0);

/** A's move converts B's 3-stack on A's ground. */
export const convertStep = (): AppliedStep => {
  const from = tile(4, 0, 0);
  const to = tile(4, 0, 1);
  return {
    before: state({
      groups: [[from, A, 1], [garrison, B, 3]],
      territory: [[garrison, A], [bHome, B]],
    }),
    after: state({
      groups: [[to, A, 1], [garrison, A, 3]],
      territory: [[garrison, A], [bHome, B]],
    }),
    move: step(from, to, 1),
  };
};

/** C had one head and nothing else; A's fight wipes it, so C vanishes. */
export const vanishStep = (): AppliedStep => {
  const from = tile(0, 0, 0);
  const to = tile(1, 0, 0);
  return {
    before: state({ groups: [[from, A, 4], [to, C, 1]] }),
    after: state({ groups: [[from, A, 1], [to, A, 2]] }),
    move: step(from, to, 3),
  };
};

/** Default labels: the letter itself (a hot-seat with no names). */
export const letters = (letter: string): string => letter;

export const labels =
  (table: Readonly<Record<string, string>>) =>
  (letter: string): string =>
    table[letter] ?? letter;

export const allSteps = (): readonly AppliedStep[] => [
  heavyCombatStep(),
  lightCombatStep(),
  routineStep(),
  closureStep(),
  occupiedCaptureStep(),
  cutStep(),
  convertStep(),
  vanishStep(),
];

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;


/** App's playback refs, at rest: 1×, no catch-up, no skip, nothing spectated. */
export const refsFor = (over: Partial<PlaybackFxRefs> = {}): PlaybackFxRefs => ({
  prefs: { current: DEFAULT_PREFS },
  catchUp: { current: { active: false } },
  skip: createSkipControl(),
  spectated: () => false,
  labelOf: letters,
  ...over,
});
