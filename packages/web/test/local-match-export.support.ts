/**
 * Builders for P113. The tiling and `makeRules` are the real ones; a refused
 * move, an unlisted seat, and a scripted winner pass their own `rules`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import {
  DEFAULT_MATCH_CONFIG,
  endTurn,
  mintPlayerId,
  type LogEvent,
  type MatchConfig,
  type Move,
  type PlayerId,
} from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { logEventsOf, makeRules } from '@conquarrow/rules-core';
import { BOT_RIVALRY } from '../src/botRivalry';
import type { LocalExportDeps, LocalExportResult, ReplayRules } from '../src/localExport';
import {
  createMatchLog,
  type BotMode,
  type ByokRunStats,
  type HeuristicStamp,
  type MatchLog,
  type MatchSummary,
  type SeatDriverLog,
} from '../src/matchLog';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../..');

export const geometry = makeTiling();
export const rules = makeRules(geometry);

export const A = mintPlayerId('A');
export const B = mintPlayerId('B');
export const C = mintPlayerId('C');
export const D = mintPlayerId('D');
export const E = mintPlayerId('E');
export const F = mintPlayerId('F');
export const Z = mintPlayerId('Z');

export const STARTED_AT = '2026-12-03T12:00:00.000Z';
export const EXPORT_AT = '2026-12-05T18:00:00.000Z';
export const EXPORT_MS = Date.parse(EXPORT_AT);

export const STAMP_BUILD = 'abc123def456';

export const STAMP: HeuristicStamp = {
  impl: 'beam-v1',
  rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
};

export const TWO: MatchConfig = DEFAULT_MATCH_CONFIG;
export const THREE: MatchConfig = { ...DEFAULT_MATCH_CONFIG, playerCount: 3 };
export const SIX: MatchConfig = { ...DEFAULT_MATCH_CONFIG, playerCount: 6 };

export const FORBIDDEN_NAMES = [
  'botSeat',
  'humanSeat',
  'apiKey',
  'groupHash',
  'withheldReplies',
] as const;

export const exportClock = (): number => EXPORT_MS;

export const iso = (ms: number): string => new Date(ms).toISOString();

export const tilingDeps = (
  apply: ReplayRules['apply'] = (state, move) => rules.apply(state, move),
  clock: () => number = exportClock,
): LocalExportDeps => ({
  geometry,
  rules: { apply },
  clock,
});

export const openLog = (args: {
  readonly config?: MatchConfig;
  readonly seats: readonly SeatDriverLog[];
  readonly moves?: readonly Move[];
  readonly startedAt?: string;
  readonly vsBot?: boolean;
  readonly botMode?: BotMode;
  readonly humanSeat?: PlayerId;
  readonly botSeat?: PlayerId;
  readonly summary?: MatchSummary;
  readonly byokStats?: ByokRunStats;
  readonly byokStatsBySeat?: Readonly<Record<string, ByokRunStats>>;
  readonly winner?: PlayerId;
  readonly build?: string;
  readonly heuristic?: HeuristicStamp;
  readonly loggedAt?: readonly (string | undefined)[];
  /** Default true. A pre-packet save passes false and records neither stamp. */
  readonly stamp?: boolean;
}): MatchLog => {
  const human = args.humanSeat ?? args.seats[0]?.player ?? A;
  const created = createMatchLog({
    config: args.config ?? THREE,
    vsBot: args.vsBot ?? false,
    botMode: args.botMode ?? 'human-hotseat',
    seats: args.seats,
    humanSeat: human,
    botSeat: args.botSeat,
    startedAt: args.startedAt ?? STARTED_AT,
  });
  return {
    ...created,
    ...(args.moves === undefined ? {} : { moves: args.moves }),
    ...(args.summary === undefined ? {} : { summary: args.summary }),
    ...(args.byokStats === undefined ? {} : { byokStats: args.byokStats }),
    ...(args.byokStatsBySeat === undefined ? {} : { byokStatsBySeat: args.byokStatsBySeat }),
    ...(args.winner === undefined ? {} : { winner: args.winner }),
    ...(args.stamp === false
      ? {}
      : { build: args.build ?? STAMP_BUILD, heuristic: args.heuristic ?? STAMP }),
    ...(args.loggedAt === undefined ? {} : { loggedAt: args.loggedAt }),
  };
};

const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
};

/**
 * A legal replay from the 2-seat opening that emits at least one `trailCut`.
 * Seed 1 finds one at ply 70. The rules engine is unchanged (E12), so the
 * sequence is stable.
 */
export const movesUntilTrailCut = (): readonly Move[] => {
  const rand = mulberry32(1);
  const opening = makeMatch(TWO);
  for (let game = 0; game < 8; game += 1) {
    let state = opening;
    const moves: Move[] = [];
    for (let i = 0; i < 80; i += 1) {
      const legal = rules.legalMoves(state);
      if (legal.length === 0) break;
      const steps = legal.filter((move) => move.kind === 'step');
      const pool = steps.length > 0 && rand() < 0.85 ? steps : legal;
      const move = pool[Math.floor(rand() * pool.length)];
      if (move === undefined) break;
      const before = state;
      const after = rules.apply(before, move);
      moves.push(move);
      if (logEventsOf(geometry, { before, after, move }).some((event) => event.kind === 'trailCut')) {
        return moves;
      }
      state = after;
      if (state.winner !== undefined) break;
    }
  }
  throw new Error('setup: seeded play produced no trailCut');
};

/** Prefer a step, then whatever else is legal, until `count` moves are logged. */
export const legalPrefix = (config: MatchConfig, count: number): readonly Move[] => {
  let state = makeMatch(config);
  const moves: Move[] = [];
  while (moves.length < count) {
    const offered = rules.legalMoves(state);
    const move = offered.find((candidate) => candidate.kind === 'step') ?? offered[0];
    if (move === undefined) throw new Error('setup: no legal move');
    moves.push(move);
    state = rules.apply(state, move);
  }
  return moves;
};

/** One step while each seat is active, with an endTurn between seats. */
export const stepsAndPasses = (config: MatchConfig): readonly Move[] => {
  let state = makeMatch(config);
  const moves: Move[] = [];
  const count = state.players.length;
  for (let i = 0; i < count; i += 1) {
    const move = rules.legalMoves(state).find((candidate) => candidate.kind === 'step');
    if (move === undefined) throw new Error(`setup: ${String(state.activePlayer)} has no step`);
    moves.push(move);
    state = rules.apply(state, move);
    if (i + 1 < count) {
      moves.push(endTurn());
      state = rules.apply(state, endTurn());
    }
  }
  return moves;
};

/** A step whose `logEventsOf` list is empty, or a setup error. */
export const quietStep = (config: MatchConfig = TWO): Move => {
  const opening = makeMatch(config);
  for (const move of rules.legalMoves(opening)) {
    if (move.kind !== 'step') continue;
    const after = rules.apply(opening, move);
    if (logEventsOf(geometry, { before: opening, after, move }).length === 0) return move;
  }
  throw new Error('setup: opening has no quiet step');
};

/** Independent replay. The export's `events` must equal these lists. */
export const eventsOfMoves = (
  config: MatchConfig,
  moves: readonly Move[],
  apply: ReplayRules['apply'] = (state, move) => rules.apply(state, move),
): readonly (readonly LogEvent[])[] => {
  const out: LogEvent[][] = [];
  let before = makeMatch(config);
  for (const move of moves) {
    const after = apply(before, move);
    out.push([...logEventsOf(geometry, { before, after, move })]);
    before = after;
  }
  return out;
};

export const trailCutCount = (events: readonly { readonly kind: string }[]): number =>
  events.filter((event) => event.kind === 'trailCut').length;

export const propertyNames = (value: unknown): readonly string[] => {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === 'object' && node !== null) {
      for (const [key, child] of Object.entries(node)) {
        found.push(key);
        walk(child);
      }
    }
  };
  walk(value);
  return found;
};

export const expectNoForbidden = (document: unknown): void => {
  const names = new Set(propertyNames(document));
  for (const forbidden of FORBIDDEN_NAMES) {
    expect(names.has(forbidden), forbidden).toBe(false);
  }
};

export const requireExport = (
  result: LocalExportResult,
): Extract<LocalExportResult, { ok: true }> => {
  expect(result.ok, result.ok ? '' : result.reason).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result;
};

export const mutateLeaderPull = (next: number, body: () => void): void => {
  const prior = BOT_RIVALRY.leaderPull;
  (BOT_RIVALRY as { leaderPull: number }).leaderPull = next;
  try {
    body();
  } finally {
    (BOT_RIVALRY as { leaderPull: number }).leaderPull = prior;
  }
};

export const readSrc = (...parts: readonly string[]): string =>
  readFileSync(join(here, '../src', ...parts), 'utf8');

export const viteConfigSource = (): string =>
  readFileSync(join(here, '../vite.config.ts'), 'utf8');

export const functionSource = (src: string, name: string): string => {
  const start = src.indexOf(`export const ${name}`);
  if (start < 0) throw new Error(`setup: ${name} is not exported`);
  const nextExport = src.indexOf('\nexport const ', start + 1);
  const nextDoc = src.indexOf('\n/**', start + 1);
  const cuts = [nextExport, nextDoc].filter((at) => at >= 0);
  const next = cuts.length === 0 ? -1 : Math.min(...cuts);
  return next < 0 ? src.slice(start) : src.slice(start, next);
};

export const objectCalls = (src: string, name: string): readonly string[] => {
  const needle = `${name}({`;
  const calls: string[] = [];
  let from = 0;
  while (from < src.length) {
    const start = src.indexOf(needle, from);
    if (start < 0) break;
    let depth = 0;
    let end = start + name.length + 1;
    for (; end < src.length; end += 1) {
      const ch = src[end];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          calls.push(src.slice(start, end + 1));
          break;
        }
      }
    }
    from = end + 1;
  }
  return calls;
};

export const downloadHandler = (app: string): string => {
  const start = app.indexOf('onDownloadLog');
  const end = app.indexOf('onNewMatch', start);
  if (start < 0 || end < start) throw new Error('setup: onDownloadLog handler missing');
  return app.slice(start, end);
};

export const recordSource = (app: string): string => {
  const start = app.indexOf('const record = useCallback');
  const end = app.indexOf('const pushFx', start);
  if (start < 0 || end < start) throw new Error('setup: record callback missing');
  return app.slice(start, end);
};

/** A checkout of the PR head has no local `main`. CI fetches it; try the remotes too. */
const diffBase = (): string => {
  for (const ref of ['main', 'origin/main', 'hochgi/main', 'upstream/main']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], {
        cwd: repoRoot,
        stdio: 'ignore',
      });
      return ref;
    } catch {
      // The next ref may exist.
    }
  }
  throw new Error('setup: no main ref to diff against');
};

export const changedPaths = (): readonly string[] => {
  const listed = (args: readonly string[]): readonly string[] =>
    execFileSync('git', [...args], { cwd: repoRoot, encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.length > 0);
  return [
    ...listed(['diff', '--name-only', diffBase()]),
    ...listed(['ls-files', '--others', '--exclude-standard']),
  ];
};

export const humanSeats = (players: readonly PlayerId[]): readonly SeatDriverLog[] =>
  players.map((player) => ({ player, kind: 'human' as const }));

export const jsonField = (text: string, key: string): unknown => {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  return (parsed as Record<string, unknown>)[key];
};
