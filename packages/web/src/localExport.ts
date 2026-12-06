/**
 * P113 — a local game downloads as match log v2.
 *
 * Pure replay and a thin DOM download. The exporter does not call `Date.now`,
 * `Math.random`, git, or storage. The clock is an argument; the button's
 * default clock lives only in {@link downloadMatchLog}.
 *
 * @see docs/spec/local-match-export/local-match-export.md
 */

import type { GameState, GeometryPort, LogEvent, Move } from '@conquarrow/contracts';
import { playerLetterLabel } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { logEventsOf, makeRules } from '@conquarrow/rules-core';
import type { BotRivalry } from './botRivalry';
import { BOT_DENY_CLOSE, BOT_RIVALRY } from './botRivalry';
import { downloadJsonText, serializeMatchLog } from './matchLog';
import type { BotMode, ByokRunStats, HeuristicStamp, MatchLog, MatchSummary, SeatDriverLog } from './matchLog';
import { parseResumeLog } from './resume';
import type { SeatKind } from './seatPlan';

/** The rules the exporter replays with. Opening is still `makeMatch(log.config)`. */
export interface ReplayRules {
  apply(state: GameState, move: Move): GameState;
}

/** Injected I/O the pure exporter is allowed to read. No clock of its own. */
export interface LocalExportDeps {
  readonly geometry: GeometryPort;
  readonly rules: ReplayRules;
  readonly clock: () => number;
}

export interface LocalExportSeat {
  readonly seat: number;
  readonly player: string;
  readonly kind: SeatKind;
  readonly name: string;
  readonly model?: string;
}

export interface LocalExportLine {
  readonly v: number;
  readonly at?: string;
  readonly seat: string;
  readonly by?: 'server';
  readonly move: Move;
  readonly events: readonly LogEvent[];
}

/** `conquarrow-local-export` / `formatVersion` 2. Not an online export. */
export interface LocalExportDocument {
  readonly format: 'conquarrow-local-export';
  readonly formatVersion: 2;
  readonly build?: string;
  readonly heuristic?: HeuristicStamp;
  readonly startedAt: string;
  readonly exportedAt: string;
  readonly config: MatchLog['config'];
  readonly seats: readonly LocalExportSeat[];
  readonly activePlayer: string;
  readonly winner?: string;
  readonly turns: number;
  readonly summary: MatchSummary;
  readonly moves: readonly Move[];
  readonly log: readonly LocalExportLine[];
  readonly vsBot: boolean;
  readonly botMode: BotMode;
  readonly byokStats?: ByokRunStats;
  readonly byokStatsBySeat?: Readonly<Record<string, ByokRunStats>>;
}

export type LocalExportResult =
  | {
      readonly ok: true;
      readonly document: LocalExportDocument;
      readonly text: string;
      readonly filename: string;
    }
  | { readonly ok: false; readonly reason: string };

export interface DownloadText {
  readonly text: string;
  readonly filename: string;
}

const RESUME_FILENAME = 'conquarrow-resume.json';

/** The existing match-file name: drop `:`, turn `.` into `-`. */
export const matchFilename = (startedAt: string): string =>
  `conquarrow-match-${startedAt.replaceAll(':', '').replaceAll('.', '-')}.json`;

const oneLineReason = (err: unknown): string => {
  const message = err instanceof Error ? err.message : '';
  // Stryker disable next-line MethodExpression -- D9 names the reason as one line of the error message, not a trim. Removing trim leaves that line when the message has no surrounding whitespace; a trim rule is not in the spec.
  const line = message.replaceAll('\n', ' ').trim();
  return line.length > 0 ? line : 'could not export';
};

const keptBuild = (build: string | undefined): string | undefined =>
  build !== undefined && build.trim().length > 0 ? build : undefined;

const seatName = (kind: SeatKind, index: number): string => {
  switch (kind) {
    case 'human':
      return playerLetterLabel(index);
    case 'heuristic':
      return 'AI';
    case 'byok':
      return 'BYOK';
    case 'agent':
      return 'Agent';
  }
};

const seatRow = (row: SeatDriverLog, index: number): LocalExportSeat => {
  const model =
    row.kind === 'byok' && row.model !== undefined && row.model.length > 0 ? row.model : undefined;
  return {
    seat: index,
    player: String(row.player),
    kind: row.kind,
    name: seatName(row.kind, index),
    ...(model === undefined ? {} : { model }),
  };
};

const heuristicPlayers = (seats: readonly SeatDriverLog[]): ReadonlySet<string> => {
  const ids = new Set<string>();
  for (const row of seats) if (row.kind === 'heuristic') ids.add(String(row.player));
  return ids;
};

/** A non-empty, non-blank stamp. Whitespace is not an `at`. */
const atOf = (
  loggedAt: readonly (string | undefined)[] | undefined,
  index: number,
): string | undefined => {
  const stamp = loggedAt?.[index];
  if (typeof stamp !== 'string' || stamp.trim() === '') return undefined;
  return stamp;
};

const lineOf = (
  index: number,
  before: GameState,
  move: Move,
  events: readonly LogEvent[],
  loggedAt: readonly (string | undefined)[] | undefined,
  heuristic: ReadonlySet<string>,
): LocalExportLine => {
  const seat = String(before.activePlayer);
  const at = atOf(loggedAt, index);
  const by = heuristic.has(seat) ? ('server' as const) : undefined;
  return {
    v: index + 1,
    ...(at === undefined ? {} : { at }),
    seat,
    ...(by === undefined ? {} : { by }),
    move,
    events,
  };
};

interface ReplayedExport {
  readonly state: GameState;
  readonly lines: readonly LocalExportLine[];
  readonly cuts: number;
}

/** `makeMatch(config)`, then each logged move. Throws if opening or a move throws. */
const replayExport = (log: MatchLog, deps: LocalExportDeps): ReplayedExport => {
  const heuristic = heuristicPlayers(log.seats);
  const lines: LocalExportLine[] = [];
  let state = makeMatch(log.config);
  let cuts = 0;
  for (const [index, move] of log.moves.entries()) {
    const before = state;
    const after = deps.rules.apply(before, move);
    const events = logEventsOf(deps.geometry, { before, after, move });
    cuts += trailCutsOf(events);
    lines.push(lineOf(index, before, move, events, log.loggedAt, heuristic));
    state = after;
  }
  return { state, lines, cuts };
};

const endTurnCount = (moves: readonly Move[]): number => {
  let turns = 0;
  for (const move of moves) if (move.kind === 'endTurn') turns += 1;
  return turns;
};

const documentOf = (
  log: MatchLog,
  deps: LocalExportDeps,
  replayed: ReplayedExport,
): LocalExportDocument => {
  const build = keptBuild(log.build);
  const winner = replayed.state.winner;
  return {
    format: 'conquarrow-local-export',
    formatVersion: 2,
    ...(build === undefined ? {} : { build }),
    ...(log.heuristic === undefined ? {} : { heuristic: log.heuristic }),
    startedAt: log.startedAt,
    exportedAt: new Date(deps.clock()).toISOString(),
    config: log.config,
    seats: log.seats.map(seatRow),
    activePlayer: String(replayed.state.activePlayer),
    ...(winner === undefined ? {} : { winner: String(winner) }),
    turns: endTurnCount(log.moves),
    summary: { ...log.summary, cuts: replayed.cuts },
    moves: log.moves,
    log: replayed.lines,
    vsBot: log.vsBot,
    botMode: log.botMode,
    ...(log.byokStats === undefined ? {} : { byokStats: log.byokStats }),
    ...(log.byokStatsBySeat === undefined ? {} : { byokStatsBySeat: log.byokStatsBySeat }),
  };
};

const copyRivalry = (rivalry: BotRivalry): HeuristicStamp['rivalry'] => ({
  leaderPull: rivalry.leaderPull,
  shareForce: rivalry.shareForce,
  attackOdds: rivalry.attackOdds,
});

/** A copy of `BOT_DENY_CLOSE`, not the config object itself (D13). */
const copyDenyClose = (): NonNullable<HeuristicStamp['denyClose']> => ({
  weight: BOT_DENY_CLOSE.weight,
  delayOnly: BOT_DENY_CLOSE.delayOnly,
});

/** `{ impl: "beam-v1", rivalry: copy, denyClose: copy }`. Default rivalry is `BOT_RIVALRY`. */
export const heuristicStamp = (rivalry: BotRivalry = BOT_RIVALRY): HeuristicStamp => ({
  impl: 'beam-v1',
  rivalry: copyRivalry(rivalry),
  denyClose: copyDenyClose(),
});

/**
 * One `logEventsOf` list per move, replaying `moves` from `before`.
 * Throws if a move throws.
 */
export const eventsOfBatch = (
  geometry: GeometryPort,
  rules: ReplayRules,
  before: GameState,
  moves: readonly Move[],
): readonly (readonly LogEvent[])[] => {
  const out: (readonly LogEvent[])[] = [];
  let state = before;
  for (const move of moves) {
    const after = rules.apply(state, move);
    out.push(logEventsOf(geometry, { before: state, after, move }));
    state = after;
  }
  return out;
};

/** How many events have `kind` `"trailCut"`. */
export const trailCutsOf = (events: readonly LogEvent[]): number => {
  let count = 0;
  for (const event of events) if (event.kind === 'trailCut') count += 1;
  return count;
};

/**
 * D8: the cut count the recorder passes. `trailCutsOf` of the flattened
 * replay, or `0` if that replay throws. The caller still appends the moves.
 */
export const recordCuts = (
  geometry: GeometryPort,
  rules: ReplayRules,
  before: GameState,
  moves: readonly Move[],
): number => {
  try {
    return trailCutsOf(eventsOfBatch(geometry, rules, before, moves).flat());
  } catch {
    return 0;
  }
};

/**
 * Pure local download. Does not call `Date.now`, `Math.random`, git, or storage.
 * A throw from `makeMatch` or from a move is `{ ok: false }`, not a partial document.
 */
export const exportLocalMatch = (log: MatchLog, deps: LocalExportDeps): LocalExportResult => {
  try {
    const replayed = replayExport(log, deps);
    const document = documentOf(log, deps, replayed);
    return {
      ok: true,
      document,
      text: `${JSON.stringify(document, null, 2)}\n`,
      filename: matchFilename(log.startedAt),
    };
  } catch (err) {
    return { ok: false, reason: oneLineReason(err) };
  }
};

/**
 * D9 in-game choice, no DOM. `ok` writes the v2 text; not `ok` writes
 * `serializeMatchLog` — never a `formatVersion` 2 document.
 */
export const inGameDownloadText = (log: MatchLog, deps: LocalExportDeps): DownloadText => {
  const result = exportLocalMatch(log, deps);
  if (!result.ok) return { text: serializeMatchLog(log), filename: matchFilename(log.startedAt) };
  return { text: result.text, filename: result.filename };
};

/**
 * Lobby "Download saved log". Parse failure, or parse success and export
 * failure, returns the raw stored text as `conquarrow-resume.json`.
 */
export const savedDownloadText = (raw: string, deps: LocalExportDeps): DownloadText => {
  const parsed = parseResumeLog(raw);
  // `=== false` so Stryker's `!==` is killed by the success test. `!parsed.ok`
  // hides a non-equivalent `if (true)` that downloads the raw file for a
  // successful export (D9).
  // Stryker disable next-line ConditionalExpression -- D9: `if (false)` is equivalent (a failed parse has no log, export throws, the next check returns the raw file). The non-equivalent `if (true)` is the same outcome as `===` → `!==`, which the success test kills. Stryker cannot disable one replacement of this mutator.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-boolean-literal-compare -- D9: keep the comparison Stryker can flip
  if (parsed.ok === false) return { text: raw, filename: RESUME_FILENAME };
  const result = exportLocalMatch(parsed.log, deps);
  if (!result.ok) return { text: raw, filename: RESUME_FILENAME };
  return { text: result.text, filename: result.filename };
};

/**
 * The in-game button. Writes the v2 text, or the version-1 save when export
 * fails. The clock defaults to `Date.now` — tests call the pure functions.
 */
// Stryker disable next-line BlockStatement -- no DOM harness; D9: tests call the pure functions. inGameDownloadText holds the v1-vs-v2 decision and is tested.
export const downloadMatchLog = (log: MatchLog, filename?: string): void => {
  const geometry = makeTiling();
  const chosen = inGameDownloadText(log, {
    geometry,
    rules: makeRules(geometry),
    // Stryker disable next-line all -- no DOM harness; D9: the leaf clock is Date.now. inGameDownloadText holds the v1-vs-v2 decision and is tested.
    clock: () => Date.now(),
  });
  // Stryker disable next-line all -- no DOM harness; D9: tests call the pure functions. inGameDownloadText holds the filename decision and is tested.
  downloadJsonText(chosen.text, filename ?? chosen.filename);
};
