/**
 * P119 test support: the real engine, counted; real fixture logs; deterministic
 * generated logs (a 6-seat one included); document builders for each format.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GameState, MatchConfig, Move } from '@conquarrow/contracts';
import { DEFAULT_MATCH_CONFIG } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import type { MatchLog } from '../src/matchLog';
import { VIEWER_CONFIG, type ViewerConfig } from '../src/replay-viewer/config';
import type { TimelineDeps } from '../src/replay-viewer/timeline';

export const geometry = makeTiling();
export const rules = makeRules(geometry);

/** The real engine, with every `apply` and `makeMatch` counted. */
export const countedDeps = (): TimelineDeps & {
  readonly applies: () => number;
  readonly opens: () => number;
} => {
  let applies = 0;
  let opens = 0;
  return {
    rules: {
      apply: (state, move) => {
        applies += 1;
        return rules.apply(state, move);
      },
      legalMoves: (state) => rules.legalMoves(state),
    },
    makeMatch: (config) => {
      opens += 1;
      return makeMatch(config);
    },
    applies: () => applies,
    opens: () => opens,
  };
};

export const config3: MatchConfig = { ...DEFAULT_MATCH_CONFIG, playerCount: 3 };
export const config6: MatchConfig = { ...DEFAULT_MATCH_CONFIG, playerCount: 6 };

/**
 * Deterministic self-play: a fixed-seed linear congruential pick among the legal
 * moves, `endTurn` taken about one move in five. Stops early at a win.
 */
export const selfPlay = (config: MatchConfig, count: number, seed = 7): readonly Move[] => {
  let state: GameState = makeMatch(config);
  let x = seed;
  const moves: Move[] = [];
  while (moves.length < count && state.winner === undefined) {
    const legal = rules.legalMoves(state);
    if (legal.length === 0) break;
    x = (x * 1103515245 + 12345) % 2147483648;
    const steps = legal.filter((m) => m.kind === 'step');
    const pickEnd = steps.length === 0 || x % 5 === 0;
    const move = pickEnd ? legal.find((m) => m.kind === 'endTurn') : steps[x % steps.length];
    if (move === undefined) break;
    state = rules.apply(state, move);
    moves.push(move);
  }
  return moves;
};

const cache = new Map<string, readonly Move[]>();
/** A memoised self-play log, so many tests can share one. */
export const generated = (config: MatchConfig, count: number, seed = 7): readonly Move[] => {
  const key = `${JSON.stringify(config)}:${String(count)}:${String(seed)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const moves = selfPlay(config, count, seed);
  cache.set(key, moves);
  return moves;
};

export const replayAll = (config: MatchConfig, moves: readonly Move[]): GameState =>
  moves.reduce((s, m) => rules.apply(s, m), makeMatch(config));

const fixtureDir = join(__dirname, 'fixtures');
const repoRoot = join(__dirname, '../../..');

export const FIXTURES = [
  join(fixtureDir, 'playtest-2026-11-02.match-log.json'),
  join(fixtureDir, 'playtest-2026-11-03.match-log.json'),
  join(fixtureDir, 'playtest-2026-11-06.match-log.json'),
  join(fixtureDir, 'playtest-2026-11-07.match-log.json'),
  join(repoRoot, 'docs/research/playtest-2026-10-29/final-match-log.json'),
] as const;

export const readText = (path: string): string => readFileSync(path, 'utf8');

export const fixtureLog = (path: string = FIXTURES[0]): MatchLog => JSON.parse(readText(path)) as MatchLog;

/** A raw match log v1 document. */
export const matchLogDoc = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 1,
  config: config3,
  startedAt: '2026-11-02T13:53:06.766Z',
  vsBot: true,
  botMode: 'heuristic',
  seats: [
    { player: 'A', kind: 'human' },
    { player: 'B', kind: 'heuristic' },
    { player: 'C', kind: 'human' },
  ],
  humanSeat: 'A',
  moves: [],
  ...over,
});

/** An online export, formatVersion 2 unless overridden. */
export const onlineDoc = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: 'conquarrow-online-export',
  formatVersion: 2,
  name: 'Friday game',
  config: config3,
  seats: [
    { seat: 0, player: 'A', kind: 'human', name: 'Gilad' },
    { seat: 1, player: 'B', kind: 'heuristic', name: 'AI' },
    { seat: 2, player: 'C', kind: 'agent', name: 'Claude', owner: 'Ada' },
  ],
  version: 1,
  activePlayer: 'A',
  turns: 0,
  moves: [],
  log: [],
  withheldReplies: 0,
  ...over,
});

/** A local export, formatVersion 2 unless overridden. */
export const localDoc = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: 'conquarrow-local-export',
  formatVersion: 2,
  startedAt: '2026-11-02T13:53:06.766Z',
  exportedAt: '2026-11-02T14:53:06.766Z',
  config: config3,
  seats: [
    { seat: 0, player: 'A', kind: 'human', name: 'Player A' },
    { seat: 1, player: 'B', kind: 'byok', name: 'AI', model: 'gpt-x' },
    { seat: 2, player: 'C', kind: 'heuristic', name: 'AI' },
  ],
  activePlayer: 'A',
  turns: 0,
  moves: [],
  log: [],
  vsBot: true,
  botMode: 'heuristic',
  ...over,
});

export const text = (doc: unknown): string => JSON.stringify(doc);

export const withLimits = (limits: Partial<ViewerConfig['limits']>): ViewerConfig => ({
  ...VIEWER_CONFIG,
  limits: { ...VIEWER_CONFIG.limits, ...limits },
});

export { VIEWER_CONFIG };

/**
 * A seeded generator for property tests (no new dependency): `int(lo, hi)` is
 * inclusive and deterministic per seed, so a failure names its own input.
 */
export const prng = (seed: number): { readonly int: (lo: number, hi: number) => number } => {
  let x = seed >>> 0 || 1;
  return {
    int: (lo, hi) => {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      return lo + (x % (hi - lo + 1));
    },
  };
};

/** Strings, JSON values and near-logs, for "never throws" properties. */
export const hostileTexts = (count: number, seed = 11): readonly string[] => {
  const r = prng(seed);
  const atoms: readonly unknown[] = [null, 0, -1, 1.5, '', 'x', true, [], {}, [1], { kind: 'step' }, 1e308];
  const pick = (): unknown => atoms[r.int(0, atoms.length - 1)];
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const shape = r.int(0, 5);
    if (shape === 0) out.push(String.fromCharCode(...Array.from({ length: r.int(0, 12) }, () => r.int(0, 0x7e))));
    else if (shape === 1) out.push(JSON.stringify(pick()));
    else if (shape === 2) out.push(JSON.stringify({ version: 1, config: pick(), moves: pick() }));
    else if (shape === 3) out.push(JSON.stringify({ format: 'conquarrow-online-export', formatVersion: pick(), config: { ...config3, R: pick() }, moves: [pick(), pick()], seats: pick() }));
    else if (shape === 4) out.push(JSON.stringify({ format: 'conquarrow-local-export', formatVersion: 2, config: config3, moves: [pick()], seats: [pick(), pick()], winner: pick(), turns: pick() }));
    else out.push(JSON.stringify({ version: 1, config: config3, moves: [{ kind: 'step', from: pick(), exit: pick(), count: pick() }] }).slice(0, r.int(0, 80)));
  }
  return out;
};

/** A fake timer and clock port: scheduled tasks run only when a test says so. */
export interface FakeTimers {
  readonly ports: {
    schedule(delayMs: number, run: () => void): unknown;
    cancel(handle: unknown): void;
    now(): number;
    promptSignIn(): void;
    leave(): void;
  };
  /** Delays passed to `schedule`, in order. */
  readonly scheduled: number[];
  readonly cancelled: unknown[];
  readonly signIns: () => number;
  readonly leaves: () => number;
  /** Pending task delays, oldest first. */
  readonly pending: () => readonly number[];
  /** Run the oldest pending task with this delay (any delay when omitted). */
  readonly run: (delayMs?: number) => boolean;
  /** Run tasks with delay 0 (build slices) until none is left. */
  readonly drainSlices: (limit?: number) => number;
  /** Milliseconds the clock moves on every `now()` call. */
  setNowStep(ms: number): void;
}

export const fakeTimers = (): FakeTimers => {
  let t = 0;
  let step = 0;
  let seq = 0;
  let signIns = 0;
  let leaves = 0;
  const tasks = new Map<number, { readonly delay: number; readonly run: () => void }>();
  const scheduled: number[] = [];
  const cancelled: unknown[] = [];
  const run = (delayMs?: number): boolean => {
    for (const [id, task] of tasks) {
      if (delayMs === undefined || task.delay === delayMs) {
        tasks.delete(id);
        task.run();
        return true;
      }
    }
    return false;
  };
  return {
    ports: {
      schedule: (delay, task) => {
        seq += 1;
        tasks.set(seq, { delay, run: task });
        scheduled.push(delay);
        return seq;
      },
      cancel: (handle) => {
        cancelled.push(handle);
        tasks.delete(handle as number);
      },
      now: () => {
        t += step;
        return t;
      },
      promptSignIn: () => {
        signIns += 1;
      },
      leave: () => {
        leaves += 1;
      },
    },
    scheduled,
    cancelled,
    signIns: () => signIns,
    leaves: () => leaves,
    pending: () => [...tasks.values()].map((task) => task.delay),
    run,
    drainSlices: (limit = 100_000) => {
      let n = 0;
      while (n < limit && run(0)) n += 1;
      return n;
    },
    setNowStep: (ms) => {
      step = ms;
    },
  };
};

/** Let resolved promises settle. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};
