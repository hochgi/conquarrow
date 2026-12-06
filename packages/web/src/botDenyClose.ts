/**
 * P114 — how much of an enemy's next-turn close a step takes away.
 * Adapter only. Pure: no clock, no RNG, no I/O, no `rules`.
 *
 * Skeleton: every export throws. Phase 3 implements the Terms table.
 */

import type { ArrowId, GameState, GeometryPort, PlayerId } from '@conquarrow/contracts';
import { BOT_DENY_CLOSE, BOT_RIVALRY, type BotDenyClose, type BotRivalry } from './botRivalry';

const notImplemented = (): never => {
  throw new Error('P114: not implemented');
};

export type PendingClose = {
  readonly tip: ArrowId;
  readonly heads: number;
  readonly allowance: number;
  readonly reach: number;
  readonly arrows: number;
  readonly shares: number;
  readonly loot: number;
};

export type CloseRelief = {
  readonly enemy: PlayerId;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly followUp: boolean;
};

export const pendingCloses = (
  _geometry: GeometryPort,
  _state: GameState,
  _enemy: PlayerId,
): readonly PendingClose[] => notImplemented();

export const closeThreat = (
  _geometry: GeometryPort,
  _state: GameState,
  _enemy: PlayerId,
): number => notImplemented();

export const closeRelief = (
  _geometry: GeometryPort,
  _origin: GameState,
  _after: GameState,
  _me: PlayerId,
): readonly CloseRelief[] => notImplemented();

export const denyCloseCredit = (
  _geometry: GeometryPort,
  _origin: GameState,
  _after: GameState,
  _me: PlayerId,
  _config: BotDenyClose = BOT_DENY_CLOSE,
  _rivalry: BotRivalry = BOT_RIVALRY,
): number => notImplemented();

export const isDenial = (_reliefs: readonly CloseRelief[]): boolean => notImplemented();

export const closeReliefTags = (_reliefs: readonly CloseRelief[]): readonly string[] => notImplemented();
