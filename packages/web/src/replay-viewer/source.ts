/**
 * P119 D1–D3 — three log formats, one `ReplayRecord`.
 *
 * Strict on what changes the board (`config`, the move list), lenient on what
 * only labels it (seats, names, dates). Recorded events, times, seats and reply
 * lines are ignored: events are recomputed from the frames. Never throws.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { MatchConfig, Move } from '@conquarrow/contracts';
import type { MatchLog } from '../matchLog';
import { parseMove } from '../moves';
import type { ViewerConfig } from './config';

export type ReplayFormat = 'online-export' | 'local-export' | 'match-log';

export type ReplaySeatKind = 'human' | 'heuristic' | 'byok' | 'agent';

/** A seat as the file labels it. Every field but `player` may be absent. */
export interface ReplaySeat {
  readonly player: string;
  readonly kind?: ReplaySeatKind;
  readonly name?: string;
  readonly owner?: string;
  readonly model?: string;
}

/**
 * What the file says the game ended as. `winner: null` is a recorded "no
 * winner"; an absent field is unknown and is never compared.
 */
export interface DeclaredEnd {
  readonly winner?: string | null;
  readonly activePlayer?: string;
  readonly turns?: number;
}

/** Why the move list ends early (D2). `index` is the first entry not used. */
export type Fault =
  | { readonly kind: 'bad-entry'; readonly index: number; readonly reason: string }
  | { readonly kind: 'limit'; readonly index: number };

export interface ReplayRecord {
  readonly format: ReplayFormat;
  readonly name?: string;
  readonly config: MatchConfig;
  readonly moves: readonly Move[];
  readonly fault?: Fault;
  readonly seats: readonly ReplaySeat[];
  readonly declared: DeclaredEnd;
}

export type SourceError =
  | { readonly code: 'not-json' }
  | { readonly code: 'too-large'; readonly limit: number }
  | { readonly code: 'not-a-log' }
  | { readonly code: 'unsupported-version'; readonly version: string; readonly accepted: string }
  | { readonly code: 'bad-config'; readonly reason: string }
  | { readonly code: 'bad-moves' }
  | { readonly code: 'unfinished' };

export type ParseResult =
  | { readonly ok: true; readonly record: ReplayRecord }
  | { readonly ok: false; readonly error: SourceError };

/** One line, at most `chars` characters, ending in `…` when cut. */
export const oneLine = (text: string, chars: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > chars ? `${line.slice(0, chars - 1)}…` : line;
};

type Json = Readonly<Record<string, unknown>>;

const asObject = (value: unknown): Json | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

const asText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

const wholeIn = (value: unknown, lo: number, hi: number): value is number =>
  Number.isInteger(value) && (value as number) >= lo && (value as number) <= hi;

/** D3: the setup is within bounds, or names the field that is not. */
export const checkConfig = (
  raw: unknown,
  config: ViewerConfig,
): { readonly ok: true; readonly config: MatchConfig } | { readonly ok: false; readonly reason: string } => {
  const c = asObject(raw);
  if (c === undefined) return { ok: false, reason: 'config is missing' };
  const { maxR, maxHomeOffset, minPlayers, maxPlayers } = config.configLimits;
  const { dominationN, R, homeOffset, playerCount, spawnerSeed } = c;
  if (!wholeIn(R, 1, maxR)) return { ok: false, reason: `R must be a whole number from 1 to ${String(maxR)}` };
  if (!wholeIn(homeOffset, 0, maxHomeOffset)) {
    return { ok: false, reason: `homeOffset must be a whole number from 0 to ${String(maxHomeOffset)}` };
  }
  if (!wholeIn(playerCount, minPlayers, maxPlayers)) {
    return {
      ok: false,
      reason: `playerCount must be a whole number from ${String(minPlayers)} to ${String(maxPlayers)}`,
    };
  }
  if (!wholeIn(dominationN, 0, Number.MAX_SAFE_INTEGER)) {
    return { ok: false, reason: 'dominationN must be a whole number, 0 or more' };
  }
  if (!Number.isSafeInteger(spawnerSeed)) return { ok: false, reason: 'spawnerSeed must be a whole number' };
  return { ok: true, config: { dominationN, R, homeOffset, playerCount, spawnerSeed: spawnerSeed as number } };
};

const SEAT_KINDS: Readonly<Record<string, ReplaySeatKind>> = {
  human: 'human',
  heuristic: 'heuristic',
  byok: 'byok',
  agent: 'agent',
  // Online export v1 named a heuristic chair `bot` (P96).
  bot: 'heuristic',
};

const seatOf = (raw: unknown): ReplaySeat | undefined => {
  const s = asObject(raw);
  const player = asText(s?.['player']);
  if (s === undefined || player === undefined) return undefined;
  const kind = SEAT_KINDS[String(s['kind'])];
  const name = asText(s['name']);
  const owner = asText(s['owner']);
  const model = asText(s['model']);
  return {
    player,
    ...(kind === undefined ? {} : { kind }),
    ...(name === undefined ? {} : { name }),
    ...(owner === undefined ? {} : { owner }),
    ...(model === undefined ? {} : { model }),
  };
};

const seatsOf = (raw: unknown): readonly ReplaySeat[] =>
  Array.isArray(raw) ? raw.flatMap((entry) => seatOf(entry) ?? []) : [];

const ENTRY = 'entry';

const movesOf = (
  list: readonly unknown[],
  config: ViewerConfig,
): { readonly moves: readonly Move[]; readonly fault?: Fault } => {
  const { maxMoves, reasonChars } = config.limits;
  const moves: Move[] = [];
  for (const raw of list.slice(0, maxMoves)) {
    try {
      moves.push(parseMove(raw, ENTRY));
    } catch (e) {
      const message = (e as Error).message.slice(ENTRY.length + 2);
      return { moves, fault: { kind: 'bad-entry', index: moves.length, reason: oneLine(message, reasonChars) } };
    }
  }
  return list.length > maxMoves ? { moves, fault: { kind: 'limit', index: maxMoves } } : { moves };
};

const declaredOfExport = (doc: Json): DeclaredEnd => {
  const winner = asText(doc['winner']);
  const activePlayer = asText(doc['activePlayer']);
  const turns = doc['turns'];
  return {
    winner: winner ?? null,
    ...(activePlayer === undefined ? {} : { activePlayer }),
    ...(wholeIn(turns, 0, Number.MAX_SAFE_INTEGER) ? { turns } : {}),
  };
};

const declaredOfLog = (doc: Json): DeclaredEnd => {
  const winner = asText(doc['winner']);
  return winner === undefined ? {} : { winner };
};

interface Shape {
  readonly format: ReplayFormat;
  readonly declared: DeclaredEnd;
}

const versionText = (value: unknown): string => {
  if (value === undefined) return 'none';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value);
};

/** Which of the three formats, or why none. */
const shapeOf = (doc: Json): Shape | SourceError => {
  const format = doc['format'];
  if (format === 'conquarrow-online-export') {
    const v = doc['formatVersion'];
    return v === 1 || v === 2
      ? { format: 'online-export', declared: declaredOfExport(doc) }
      : { code: 'unsupported-version', version: versionText(v), accepted: '1 or 2' };
  }
  if (format === 'conquarrow-local-export') {
    const v = doc['formatVersion'];
    return v === 2
      ? { format: 'local-export', declared: declaredOfExport(doc) }
      : { code: 'unsupported-version', version: versionText(v), accepted: '2' };
  }
  if (format !== undefined || doc['version'] === undefined) return { code: 'not-a-log' };
  return doc['version'] === 1
    ? { format: 'match-log', declared: declaredOfLog(doc) }
    : { code: 'unsupported-version', version: versionText(doc['version']), accepted: '1' };
};

const recordOf = (doc: Json, config: ViewerConfig): ParseResult => {
  const shape = shapeOf(doc);
  if ('code' in shape) return { ok: false, error: shape };
  const checked = checkConfig(doc['config'], config);
  if (!checked.ok) return { ok: false, error: { code: 'bad-config', reason: checked.reason } };
  const list = doc['moves'];
  if (!Array.isArray(list)) return { ok: false, error: { code: 'bad-moves' } };
  if (!config.allowUnfinished && typeof shape.declared.winner !== 'string') {
    return { ok: false, error: { code: 'unfinished' } };
  }
  const { moves, fault } = movesOf(list, config);
  const name = asText(doc['name']);
  return {
    ok: true,
    record: {
      format: shape.format,
      ...(name === undefined ? {} : { name }),
      config: checked.config,
      moves,
      ...(fault === undefined ? {} : { fault }),
      seats: seatsOf(doc['seats']),
      declared: shape.declared,
    },
  };
};

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/** D1: any of the three formats, from its text. */
export const parseReplaySource = (text: string, config: ViewerConfig): ParseResult => {
  const limit = config.limits.maxBytes;
  if (utf8Bytes(text) > limit) return { ok: false, error: { code: 'too-large', limit } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: 'not-json' } };
  }
  const doc = asObject(parsed);
  return doc === undefined ? { ok: false, error: { code: 'not-a-log' } } : recordOf(doc, config);
};

/** S2.8: the match that just ended on screen. No parse. */
export const recordFromMatchLog = (log: MatchLog, config: ViewerConfig): ParseResult =>
  recordOf(log as unknown as Json, config);
