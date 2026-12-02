/**
 * The bridge from App's refs to the pure P111 pieces: one call that presents a
 * batch the way playback needs it — at the effective speed while spectated,
 * nothing while skipping, plus the batch's caption.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { AppliedStep, GameState, InviteSeat } from '@conquarrow/contracts';
import type { Prefs } from '../prefs';
import type { SeatKind } from '../seatPlan';
import { labelForLocalSeat, labelForOnlineSeat } from '../seatLabel';
import { localConfigKind, type LocalLogSeat } from '../turnBanner';
import { captionOverlays, type SeatLabelOf } from './caption';
import { effectiveSpeed, type CatchUp } from './catchUp';
import { scaleOverlays } from './plan';
import { presentSteps, type FxOverlay, type PresentOptions } from './present';
import type { SkipControl } from './skip';

export interface PlaybackFxRefs {
  readonly prefs: { readonly current: Prefs };
  readonly catchUp: { readonly current: CatchUp };
  readonly skip: SkipControl;
  /** True when `state`'s seat to move is watched, not played, by this human. */
  readonly spectated: (state: GameState) => boolean;
  /** The P105 label for a seat letter. */
  readonly labelOf: SeatLabelOf;
}

/** The slice of the online host a seat label reads. */
export interface SeatLabelHost {
  board(): { readonly seats?: readonly InviteSeat[] | undefined } | undefined;
  adapter(): {
    inviteSeats(): readonly InviteSeat[] | undefined;
    userHash(): string | undefined;
  };
}

export interface SeatLabelRefs {
  readonly host: { readonly current: SeatLabelHost | undefined };
  /** True while the match on the board is an online one. */
  readonly online: { readonly current: boolean };
  readonly seatConfigs: { readonly current: ReadonlyMap<string, { readonly kind: SeatKind }> };
  readonly log: { readonly current: { readonly seats: readonly LocalLogSeat[] } | undefined };
}

/**
 * P105 labels from App's refs, read at call time — the same inputs the
 * elimination toast uses. Online: the chair in `players` order. Local: the
 * configured kind, else the log's. No log and no host: the bare letter.
 */
export const seatLabelOf =
  (refs: SeatLabelRefs): SeatLabelOf =>
  (letter, players) => {
    const host = refs.online.current ? refs.host.current : undefined;
    if (host !== undefined) {
      return labelForOnlineSeat({
        letter,
        players: players.map((p) => String(p)),
        seats: host.board()?.seats ?? host.adapter().inviteSeats(),
        userHash: host.adapter().userHash(),
      });
    }
    const log = refs.log.current;
    return log === undefined
      ? letter
      : labelForLocalSeat({
          letter,
          configKind: localConfigKind(refs.seatConfigs.current.get(letter)),
          logSeats: log.seats,
        });
  };

/** The playback speed for a batch: the effective speed while spectated, else 1×. */
export const playbackSpeedFor = (
  steps: readonly AppliedStep[],
  refs: PlaybackFxRefs,
): number => {
  const [first] = steps;
  if (first === undefined || !refs.spectated(first.before)) return 1;
  return effectiveSpeed(refs.prefs.current.playbackSpeed, refs.catchUp.current);
};

/**
 * Overlays for one batch. Without refs (tests, tools) this is `presentSteps`.
 * While a skip is active there are none: the board simply shows the result.
 */
export const presentPlayback = (
  steps: readonly AppliedStep[],
  options: PresentOptions,
  refs: PlaybackFxRefs | undefined,
): readonly FxOverlay[] => {
  if (refs === undefined) return presentSteps(steps, options);
  if (refs.skip.active()) return [];
  const speed = playbackSpeedFor(steps, refs);
  return [
    ...scaleOverlays(presentSteps(steps, options), speed),
    ...captionOverlays(steps, refs.labelOf, { seq: options.seq, speed }),
  ];
};
