/**
 * Stress child for the "bot turn hung the page" repro hunt (backlog: Heuristic seat).
 * One process = one job. Prints one JSON line per event on stdout; the parent
 * (stress-bot-hang.mjs) timestamps lines and acts as the watchdog, because a
 * hung planner cannot report on itself.
 *
 *   MODE=game   PLAYERS=2..6 SEED=n [TURNS=cap] [WALL_MS=cap] MOVES_FILE=path
 *   MODE=replay LOG=path/to/match-log.json [WALL_MS=cap]
 *
 * game:   every seat is the live heuristic (`chooseTurnBeam`, as `playBotTurn`).
 * replay: re-apply a recorded log; at every turn start, time the live bot on
 *         that position for the seat to move (whoever played it). The recorded
 *         moves, not the bot's, advance the game.
 * Events: S (turn start), T (turn done, ms), D (done), E (error).
 * MOVES_FILE gets one JSON array per finished turn: replaying them from
 * `makeMatch(config)` reproduces the start state of the turn that follows.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { makeMatch, makeTiling } from '../packages/geometry-tiling/src/index.ts';
import { makeRules } from '../packages/rules-core/src/index.ts';
import { chooseTurnBeam } from '../packages/web/src/botSearch.ts';

const mode = process.env.MODE ?? 'game';
const FROM = Number(process.env.FROM ?? 0);
const WALL_MS = Number(process.env.WALL_MS ?? 25 * 60_000);
const out = (o: object): void => void process.stdout.write(`${JSON.stringify(o)}\n`);

const geo = makeTiling();
const rules = makeRules(geo);
const t0 = Date.now();

const heads = (s: any): number => {
  let n = 0;
  for (const g of s.groups.values()) n += g.heads;
  return n;
};
const land = (s: any): number => s.territory.size;
const info = (s: any) => ({ heads: heads(s), land: land(s), groups: s.groups.size });

const timed = (s: any, me: string) => {
  const a = performance.now();
  const moves = chooseTurnBeam(geo, rules, s, me as any);
  return { moves, ms: performance.now() - a };
};

let config: any;
let recorded: any[] | undefined;
if (mode === 'replay') {
  const log = JSON.parse(readFileSync(process.env.LOG!, 'utf8'));
  config = log.config;
  recorded = log.moves;
} else {
  config = {
    playerCount: Number(process.env.PLAYERS ?? 6),
    R: 7,
    homeOffset: 5,
    dominationN: 5,
    spawnerSeed: Number(process.env.SEED ?? 1),
  };
}
out({ k: 'I', mode, config, log: process.env.LOG ?? null });
let s: any = makeMatch(config);
let turn = 0;
let reason = 'end';
try {
  if (mode === 'replay') {
    let i = 0;
    const done = new Set<number>();
    const moves = recorded!;
    while (true) {
      if (i >= FROM && !done.has(i)) {
        done.add(i);
        const me = s.activePlayer;
        out({ k: 'S', turn, seat: me, move: i });
        const r = timed(s, me);
        out({ k: 'T', turn, seat: me, move: i, ms: Math.round(r.ms), n: r.moves.length, ...info(s) });
        turn++;
        if (Date.now() - t0 > WALL_MS) { reason = 'wall'; break; }
      }
      if (i >= moves.length) break;
      const m = moves[i]!;
      try { s = rules.apply(s, m); } catch (e) { reason = `replayErr@${i}`; out({ k: 'E', where: 'apply', move: i, msg: String(e) }); break; }
      i++;
      if (m.kind === 'endTurn' && s.winner !== undefined) break;
    }
  } else {
    const cap = Number(process.env.TURNS ?? 600);
    for (; turn < cap && s.winner === undefined; turn++) {
      const me = s.activePlayer;
      out({ k: 'S', turn, seat: me });
      const r = timed(s, me);
      const moves = r.moves;
      out({ k: 'T', turn, seat: me, ms: Math.round(r.ms), n: moves.length, ...info(s) });
      if (moves.length === 0) { reason = 'emptyTurn'; out({ k: 'E', where: 'empty', turn }); break; }
      for (const m of moves) s = rules.apply(s, m);
      if (process.env.MOVES_FILE) appendFileSync(process.env.MOVES_FILE, `${JSON.stringify(moves)}\n`);
      if (s.activePlayer === me && s.winner === undefined) { reason = 'sameSeatAfterTurn'; out({ k: 'E', where: 'seat', turn }); break; }
      if (Date.now() - t0 > WALL_MS) { reason = 'wall'; turn++; break; }
    }
    if (s.winner !== undefined) reason = 'winner';
    else if (reason === 'end') reason = 'cap';
  }
} catch (e) {
  reason = 'exception';
  out({ k: 'E', where: 'throw', turn, msg: String((e as Error)?.stack ?? e).slice(0, 1500) });
}
out({ k: 'D', reason, turns: turn, winner: s.winner ?? null, secs: Math.round((Date.now() - t0) / 1000), ...info(s) });
