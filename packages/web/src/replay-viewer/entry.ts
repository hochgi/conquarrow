/**
 * P119 D9 — entry points, as one declarative list.
 *
 * Each entry point names its surface, its label and when it is offered. A
 * surface renders whatever `entryOffers` returns, so adding or removing an
 * entry point is one line here (or one id in `VIEWER_CONFIG.entryPoints`).
 * `watch` turns a target into a location: an online game is addressable
 * (`#/g/<g>/<n>/replay`), a local log is handed over in memory (`#/replay`).
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameNumber, GroupHash, LibraryGameStatus } from '@conquarrow/contracts';
import type { MatchLog } from '../matchLog';
import { formatReplayHash, REPLAY_LOCAL_HASH } from '../online-hash';
import type { EntryPointId, ViewerConfig } from './config';

export type ReplayTarget =
  | { readonly kind: 'online'; readonly groupHash: GroupHash; readonly gameNumber: GameNumber }
  | { readonly kind: 'live'; readonly log: MatchLog }
  | { readonly kind: 'last-match' }
  | { readonly kind: 'picker' };

export type EntrySurface = 'lobby' | 'lobby-row' | 'hud';

/** What a surface knows. Each entry point reads only its part. */
export interface EntryContext {
  readonly row?: {
    readonly status: LibraryGameStatus;
    readonly groupHash: GroupHash;
    readonly gameNumber: GameNumber;
  };
  readonly board?: {
    readonly winner: string | undefined;
    /** The online game on screen; absent for a local match. */
    readonly online?: { readonly groupHash: GroupHash; readonly gameNumber: GameNumber } | undefined;
    readonly log: MatchLog;
  };
  readonly hasLastMatch?: boolean;
}

export interface EntryPoint {
  readonly id: EntryPointId;
  readonly surface: EntrySurface;
  readonly label: string;
  readonly offer: (context: EntryContext) => ReplayTarget | undefined;
}

export const ENTRY_POINTS: readonly EntryPoint[] = [
  {
    id: 'lobby-row',
    surface: 'lobby-row',
    label: 'Watch',
    offer: ({ row }) =>
      row !== undefined && (row.status === 'won' || row.status === 'lost')
        ? { kind: 'online', groupHash: row.groupHash, gameNumber: row.gameNumber }
        : undefined,
  },
  {
    id: 'hud-game-over',
    surface: 'hud',
    label: 'Watch replay',
    offer: ({ board }) => {
      if (board?.winner === undefined) return undefined;
      return board.online === undefined ? { kind: 'live', log: board.log } : { kind: 'online', ...board.online };
    },
  },
  { id: 'open-file', surface: 'lobby', label: 'Open a log file…', offer: () => ({ kind: 'picker' }) },
  {
    id: 'last-match',
    surface: 'lobby',
    label: 'Review last match',
    offer: ({ hasLastMatch }) => (hasLastMatch === true ? { kind: 'last-match' } : undefined),
  },
];

export interface EntryOffer {
  readonly id: EntryPointId;
  readonly label: string;
  readonly target: ReplayTarget;
}

/** The offers for a surface, in list order, among the enabled entry points. */
export const entryOffers = (
  surface: EntrySurface,
  context: EntryContext,
  config: ViewerConfig,
  points: readonly EntryPoint[] = ENTRY_POINTS,
): readonly EntryOffer[] =>
  points.flatMap((point) => {
    if (point.surface !== surface || !config.entryPoints.includes(point.id)) return [];
    const target = point.offer(context);
    return target === undefined ? [] : [{ id: point.id, label: point.label, target }];
  });

/** `location.hash`, injected. */
export interface HashPort {
  get(): string;
  set(hash: string): void;
}

/**
 * The local log the viewer at `#/replay` opens. Memory only, so a refresh
 * loses it and shows the picker (E47). Read, not taken: a remount (React's
 * strict mode, Back then Forward) opens the same log again.
 */
export interface Handoff {
  put(target: ReplayTarget): void;
  current(): ReplayTarget | undefined;
}

export const createHandoff = (): Handoff => {
  let held: ReplayTarget | undefined;
  return {
    put: (target) => {
      held = target;
    },
    current: () => held,
  };
};

/** Open the viewer on a target. */
export const watch =
  (ports: { readonly hash: HashPort; readonly handoff: Handoff }) =>
  (target: ReplayTarget): void => {
    if (target.kind === 'online') {
      ports.hash.set(formatReplayHash(target.groupHash, target.gameNumber));
      return;
    }
    ports.handoff.put(target);
    ports.hash.set(REPLAY_LOCAL_HASH);
  };

/** The props a surface needs: its offers and what a tap does. */
export interface ReplayEntryProps {
  readonly offers: readonly EntryOffer[];
  readonly onWatch: (target: ReplayTarget) => void;
}
