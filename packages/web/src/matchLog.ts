/**
 * Adapter-side match record for playtest review.
 *
 * Same shape P10 expects: setup config + ordered moves. The core never sees this —
 * `makeMatch(config)` rebuilds the opening, `replay` folds the moves.
 */

import type { GameState, MatchConfig, Move, PlayerId } from '@conquarrow/contracts';
import type { SeatDriverSummary, SeatKind } from './seatPlan';

export const MATCH_LOG_VERSION = 1 as const;

export const LAST_MATCH_STORAGE_KEY = 'conquarrow:last-match';

/** Aggregate how chairs were driven — never includes API keys. */
export type BotMode = SeatDriverSummary;

export interface ByokRunStats {
  readonly llmHits: number;
  readonly llmFallbacks: number;
  /** Last fallback reason, if any (CORS / HTTP / parse). No secrets. */
  readonly lastError: string | undefined;
  /** Sum of `usage.prompt_tokens` when that field is a number. Missing = 0. */
  readonly promptTokens?: number;
  /** Sum of `usage.completion_tokens` when that field is a number. Missing = 0. */
  readonly completionTokens?: number;
  /** Completions whose `finish_reason` is `length` or `max_tokens`. Missing = 0. */
  readonly lengthOuts?: number;
  /** Nested/last-usable-batch recoveries. Missing = 0. */
  readonly salvageParses?: number;
  /** Token budget sent on a seat-turn’s POSTs; fold keeps max. Missing = 0. */
  readonly maxTokens?: number;
}

/** Per-seat driver metadata persisted in the match log (no secrets). */
export interface SeatDriverLog {
  readonly player: PlayerId;
  readonly kind: SeatKind;
  /** Model id when kind is byok — never the API key. */
  readonly model?: string;
}

/**
 * Lightweight playtest counters. Folded on each logged apply; never rules-core.
 * Close = some player's territory count grew. Cut = the `trailCuts` count the
 * caller passes (P113) — the number of `trailCut` events, not a trail-size proxy.
 */
export interface MatchSummary {
  readonly steps: number;
  readonly endTurns: number;
  readonly closes: number;
  readonly cuts: number;
  /** Index into `moves` when territory first grew for anyone; undefined if never. */
  readonly firstCloseAt: number | undefined;
}

export const emptyMatchSummary = (): MatchSummary => ({
  steps: 0,
  endTurns: 0,
  closes: 0,
  cuts: 0,
  firstCloseAt: undefined,
});

/** One scan of a territory map → count of arrows per owner. */
const territoryCounts = (state: GameState): Map<PlayerId, number> => {
  const counts = new Map<PlayerId, number>();
  for (const owner of state.territory.values()) {
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return counts;
};

/** Players in before ∪ after whose territory count increased. */
const territoryGainers = (before: GameState, after: GameState): ReadonlySet<PlayerId> => {
  const beforeCounts = territoryCounts(before);
  const afterCounts = territoryCounts(after);
  const gainers = new Set<PlayerId>();
  const players = new Set<PlayerId>(before.players);
  for (const player of after.players) players.add(player);
  for (const player of players) {
    if ((afterCounts.get(player) ?? 0) > (beforeCounts.get(player) ?? 0)) {
      gainers.add(player);
    }
  }
  return gainers;
};

/**
 * Count of `trailCut` events the caller already replayed (P113). The fold adds
 * this number; it does not inspect trails.
 */
export interface CountedCuts {
  readonly trailCuts?: number;
}

/** Pure fold of one applied batch into running counters. Cuts add `trailCuts`. */
export const foldMatchSummary = (
  summary: MatchSummary,
  moves: readonly Move[],
  before: GameState,
  after: GameState,
  movesLoggedBefore: number,
  cuts?: CountedCuts,
): MatchSummary => {
  if (moves.length === 0) return summary;
  let steps = summary.steps;
  let endTurns = summary.endTurns;
  for (const m of moves) {
    switch (m.kind) {
      case 'step':
        steps += 1;
        break;
      case 'endTurn':
        endTurns += 1;
        break;
    }
  }
  const closed = territoryGainers(before, after).size > 0;
  const closes = summary.closes + (closed ? 1 : 0);
  const nextCuts = summary.cuts + (cuts?.trailCuts ?? 0);
  let firstCloseAt = summary.firstCloseAt;
  if (closed && firstCloseAt === undefined) {
    // Index of the first move in this batch within the full log.
    firstCloseAt = movesLoggedBefore;
  }
  return { steps, endTurns, closes, cuts: nextCuts, firstCloseAt };
};

/** One-line HUD / review string. */
export const formatMatchSummary = (summary: MatchSummary): string => {
  const parts = [
    `${String(summary.steps)} steps`,
    `${String(summary.endTurns)} end-turns`,
    `${String(summary.closes)} closes`,
    `${String(summary.cuts)} cuts`,
  ];
  if (summary.firstCloseAt !== undefined) {
    parts.push(`first close @ move ${String(summary.firstCloseAt)}`);
  }
  return parts.join(' · ');
};

/** HUD line when the match is over; unset while play continues. */
export const matchSummaryLine = (
  over: boolean,
  summary: MatchSummary | undefined,
): string | undefined =>
  over && summary !== undefined ? formatMatchSummary(summary) : undefined;

/** Which chooser the stamp records. `beam-v1` is what `playBotTurn` uses. */
export type HeuristicImpl = 'beam-v1' | 'greedy-v1';

/** The three rivalry weights, copied at match creation so a later edit cannot move them. */
export interface HeuristicRivalry {
  readonly leaderPull: number;
  readonly shareForce: number;
  readonly attackOdds: boolean;
}

/** Build-time heuristic settings stored on the match log (P113 D4). */
export interface HeuristicStamp {
  readonly impl: HeuristicImpl;
  readonly rivalry: HeuristicRivalry;
  /**
   * P114 D13. Absent on a save from before this packet. A reader keeps it only
   * when both fields are numbers, and otherwise drops only this field.
   */
  readonly denyClose?: {
    readonly weight: number;
    readonly delayOnly: number;
  };
}

export interface MatchLog {
  readonly version: typeof MATCH_LOG_VERSION;
  readonly config: MatchConfig;
  /** ISO timestamp from the adapter clock — review metadata only. */
  readonly startedAt: string;
  /** Build the match was started with. Absent on a save from before P113, and when the stamp was empty. */
  readonly build?: string;
  /** Heuristic settings the match was started with. Absent when the save recorded none. */
  readonly heuristic?: HeuristicStamp;
  /**
   * One ISO time per logged move, in order. A hole (missing or not a non-empty
   * string) is a move with no `at`. Absent on a save from before P113.
   */
  readonly loggedAt?: readonly (string | undefined)[];
  /** True when at least one seat is non-human. */
  readonly vsBot: boolean;
  readonly botMode: BotMode;
  readonly seats: readonly SeatDriverLog[];
  readonly byokStats: ByokRunStats | undefined;
  readonly byokStatsBySeat: Readonly<Record<string, ByokRunStats>> | undefined;
  /** First human seat, if any — else seat A. */
  readonly humanSeat: PlayerId;
  /** First AI seat, if any. */
  readonly botSeat: PlayerId | undefined;
  readonly moves: readonly Move[];
  readonly winner: PlayerId | undefined;
  /** Playtest counters; always present on new logs. */
  readonly summary: MatchSummary;
}

/** A blank build is omitted. A present stamp is a new rivalry object. */
const storedStamp = (
  build: string | undefined,
  heuristic: HeuristicStamp | undefined,
): { readonly build?: string; readonly heuristic?: HeuristicStamp } => {
  const kept = build !== undefined && build.trim().length > 0 ? build : undefined;
  const denyClose = heuristic?.denyClose;
  const copied =
    heuristic === undefined
      ? undefined
      : {
          impl: heuristic.impl,
          rivalry: {
            leaderPull: heuristic.rivalry.leaderPull,
            shareForce: heuristic.rivalry.shareForce,
            attackOdds: heuristic.rivalry.attackOdds,
          },
          ...(denyClose === undefined
            ? {}
            : { denyClose: { weight: denyClose.weight, delayOnly: denyClose.delayOnly } }),
        };
  return {
    ...(kept === undefined ? {} : { build: kept }),
    ...(copied === undefined ? {} : { heuristic: copied }),
  };
};

/** One ISO time per move. The caller has already rejected an empty batch. */
const stampedAt = (count: number, clock: () => number): readonly string[] => {
  const times: string[] = [];
  for (let i = 0; i < count; i += 1) times.push(new Date(clock()).toISOString());
  return times;
};

const withTimes = (
  log: MatchLog,
  moves: readonly Move[],
  clock: (() => number) | undefined,
): MatchLog => {
  if (clock === undefined) return log;
  return { ...log, loggedAt: [...(log.loggedAt ?? []), ...stampedAt(moves.length, clock)] };
};

export const createMatchLog = (args: {
  readonly config: MatchConfig;
  readonly vsBot: boolean;
  readonly botMode: BotMode;
  readonly seats: readonly SeatDriverLog[];
  readonly humanSeat: PlayerId;
  readonly botSeat: PlayerId | undefined;
  readonly startedAt?: string;
  /** Stored at creation. Empty is omitted. */
  readonly build?: string;
  /** Stored at creation, as a copy of the three rivalry fields. */
  readonly heuristic?: HeuristicStamp;
}): MatchLog => {
  const anyByok = args.seats.some((s) => s.kind === 'byok');
  return {
    version: MATCH_LOG_VERSION,
    config: args.config,
    startedAt: args.startedAt ?? new Date().toISOString(),
    ...storedStamp(args.build, args.heuristic),
    vsBot: args.vsBot,
    botMode: args.botMode,
    seats: args.seats,
    byokStats: anyByok ? { llmHits: 0, llmFallbacks: 0, lastError: undefined } : undefined,
    byokStatsBySeat: anyByok ? {} : undefined,
    humanSeat: args.humanSeat,
    botSeat: args.botSeat,
    moves: [],
    winner: undefined,
    summary: emptyMatchSummary(),
  };
};

export const appendMoves = (
  log: MatchLog,
  moves: readonly Move[],
  clock?: () => number,
): MatchLog => {
  if (moves.length === 0) return log;
  return withTimes({ ...log, moves: [...log.moves, ...moves] }, moves, clock);
};

/** Append moves, stamp times, and fold summary from before→after. */
export const appendMovesWithSummary = (
  log: MatchLog,
  moves: readonly Move[],
  before: GameState,
  after: GameState,
  clock?: () => number,
  trailCuts?: number,
): MatchLog => {
  if (moves.length === 0) return log;
  const summary = foldMatchSummary(log.summary, moves, before, after, log.moves.length, {
    trailCuts: trailCuts ?? 0,
  });
  return { ...appendMoves(log, moves, clock), summary };
};

const EMPTY_BYOK_STATS: ByokRunStats = {
  llmHits: 0,
  llmFallbacks: 0,
  lastError: undefined,
};

const addByokStats = (prev: ByokRunStats, delta: ByokRunStats): ByokRunStats => ({
  llmHits: prev.llmHits + delta.llmHits,
  llmFallbacks: prev.llmFallbacks + delta.llmFallbacks,
  lastError: delta.lastError ?? prev.lastError,
  promptTokens: (prev.promptTokens ?? 0) + (delta.promptTokens ?? 0),
  completionTokens: (prev.completionTokens ?? 0) + (delta.completionTokens ?? 0),
  lengthOuts: (prev.lengthOuts ?? 0) + (delta.lengthOuts ?? 0),
  salvageParses: (prev.salvageParses ?? 0) + (delta.salvageParses ?? 0),
  maxTokens: Math.max(prev.maxTokens ?? 0, delta.maxTokens ?? 0),
});

export const withByokStats = (
  log: MatchLog,
  delta: ByokRunStats,
  seat?: PlayerId,
): MatchLog => {
  if (log.byokStats === undefined && log.byokStatsBySeat === undefined) return log;
  const aggregate = addByokStats(log.byokStats ?? EMPTY_BYOK_STATS, delta);
  let bySeat = log.byokStatsBySeat;
  if (seat !== undefined) {
    const key = String(seat);
    bySeat = {
      ...(bySeat ?? {}),
      [key]: addByokStats(bySeat?.[key] ?? EMPTY_BYOK_STATS, delta),
    };
  }
  return {
    ...log,
    byokStats: aggregate,
    ...(bySeat === undefined ? {} : { byokStatsBySeat: bySeat }),
  };
};

export const withWinner = (log: MatchLog, winner: PlayerId | undefined): MatchLog =>
  log.winner === winner ? log : { ...log, winner };

export const serializeMatchLog = (log: MatchLog): string => `${JSON.stringify(log, null, 2)}\n`;

/** Persist for post-game review. No-ops outside a browser, or when storage refuses (private window, full quota). */
export const saveMatchLog = (log: MatchLog): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LAST_MATCH_STORAGE_KEY, serializeMatchLog(log));
  } catch {
    // A refused write must not break the move that triggered it.
  }
};

export const loadLastMatchLog = (): MatchLog | undefined => {
  if (typeof localStorage === 'undefined') return undefined;
  const raw = localStorage.getItem(LAST_MATCH_STORAGE_KEY);
  if (raw === null || raw.length === 0) return undefined;
  try {
    const parsed = JSON.parse(raw) as Omit<MatchLog, 'summary'> & {
      readonly summary?: MatchSummary;
    };
    if (parsed.summary === undefined) {
      return { ...parsed, summary: emptyMatchSummary() };
    }
    return { ...parsed, summary: parsed.summary };
  } catch {
    return undefined;
  }
};

/** Save JSON text as a file (P96: the online export is saved as the server sent it). */
export const downloadJsonText = (text: string, filename: string): void => {
  if (typeof document === 'undefined') return;
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};


