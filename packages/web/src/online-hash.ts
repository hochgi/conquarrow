/**
 * Hash routes `#/invite/<token>` and `#/g/<groupHash>/<gameNumber>`; P119 adds
 * `#/g/<groupHash>/<gameNumber>/replay[/<move>]` and `#/replay`.
 *
 * @see docs/spec/online-web/online-web.md
 */

import type { GameNumber, GroupHash, InviteToken } from '@conquarrow/contracts';

export type PagesHash =
  | { readonly kind: 'lobby' }
  | { readonly kind: 'invite'; readonly token: InviteToken }
  | { readonly kind: 'game'; readonly groupHash: GroupHash; readonly gameNumber: GameNumber }
  | {
      readonly kind: 'replay';
      readonly groupHash: GroupHash;
      readonly gameNumber: GameNumber;
      /** The frame to open on; 0 when the suffix is absent or not a whole number (E42). */
      readonly at: number;
    }
  | { readonly kind: 'replay-local' };

/** P119: a local replay's route. The log itself is never in the URL. */
export const REPLAY_LOCAL_HASH = '#/replay';

/** True for both replay routes: the host stays quiet on them (D10). */
export const isReplayRoute = (
  route: PagesHash,
): route is Extract<PagesHash, { readonly kind: 'replay' | 'replay-local' }> =>
  route.kind === 'replay' || route.kind === 'replay-local';

const withHash = (hash: string): string => (hash.startsWith('#') ? hash : `#${hash}`);

export const parsePagesHash = (hash: string): PagesHash => {
  const trimmed = withHash(hash);
  const invite = /^#\/invite\/([^/]+)$/.exec(trimmed);
  const inviteToken = invite?.[1];
  if (inviteToken !== undefined) {
    return { kind: 'invite', token: inviteToken };
  }
  const game = /^#\/g\/([^/]+)\/([^/]+)$/.exec(trimmed);
  const groupHash = game?.[1];
  const gameNumber = game?.[2];
  if (groupHash !== undefined && gameNumber !== undefined) {
    return { kind: 'game', groupHash, gameNumber };
  }
  const replay = /^#\/g\/([^/]+)\/([^/]+)\/replay(?:\/([^/]*))?$/.exec(trimmed);
  if (replay?.[1] !== undefined && replay[2] !== undefined) {
    const suffix = replay[3] ?? '';
    return {
      kind: 'replay',
      groupHash: replay[1],
      gameNumber: replay[2],
      at: /^\d+$/.test(suffix) ? Number(suffix) : 0,
    };
  }
  if (trimmed === REPLAY_LOCAL_HASH) return { kind: 'replay-local' };
  return { kind: 'lobby' };
};

/** P119 O3: `#/g/<g>/<n>/replay`, with `/<move>` when a frame past 0 is named. */
export const formatReplayHash = (groupHash: GroupHash, gameNumber: GameNumber, at = 0): string =>
  `${formatGameHash(groupHash, gameNumber)}/replay${at > 0 ? `/${String(at)}` : ''}`;

export const formatInviteHash = (token: InviteToken): string => `#/invite/${token}`;

export const formatGameHash = (groupHash: GroupHash, gameNumber: GameNumber): string =>
  `#/g/${groupHash}/${gameNumber}`;

export const copiedInviteUrl = (
  origin: string,
  pathname: string,
  token: InviteToken,
): string => `${origin}${pathname}${formatInviteHash(token)}`;
