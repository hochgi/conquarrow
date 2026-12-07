# Stress hunt for the Nov 6 bot-turn hang (2026-12-07)

**Question.** On 2026-11-06 a local bot turn did not finish in hours at move 580
(backlog, *Heuristic seat*). Was it a hang we can reproduce?

**Result.** No hang in 20,003 timed bot turns. The slowest turn took 32.5 s;
p50 1.7 s, p99 12.2 s. Gilad's rule (2026-12-07): without a repro a fix can't be
verified, so the item is **iced**. Revive it only with a captured log.

## What was timed (read this before quoting the numbers)

The harness (`scripts/stress-bot-hang.mjs` + `scripts/stress-bot-hang-child.ts`,
on branch `stress-bot-hang` `af2a060`, **not on main**) calls
**`chooseTurnBeam`** (`packages/web/src/botSearch.ts`), the local full-turn beam
planner that `playBotTurn` runs in the browser page. Each timed unit is **one
whole bot turn** (all its moves).

It does **not** call `chooseMove` (`packages/web/src/opponent.ts`), the greedy
per-step chooser that the online server uses for heuristic seats
(`packages/online-api/src/pages-heuristic.ts`). So:

- the 32.5 s max and p99 12.2 s are **local full-turn** times, with 7 jobs
  sharing 8 cores;
- they **do not bound one online server step**, and they are not evidence
  either way for the advance-progress residual
  ([#159](https://github.com/hochgi/conquarrow/issues/159),
  [spec](../../spec/advance-progress/advance-progress.md) *Known residual*).

No per-step timing of the online chooser exists yet.

## Runs

Two builds: `main` `cc04761` and the 2026-11-05 build `a5acaea` (P89).

| kind | main | nov6 |
|---|---|---|
| self-play games (2–6 seats) | 10 | 3 |
| recorded playtests replayed (14 logs) | 14 | 14 |

41 jobs in all. In replay mode the recorded moves advance the game; at each
turn start the live bot plans that turn and the planning time is recorded.

## Files

- `analysis.txt`: percentiles per run kind, by seat count, by turn index and by
  heads on the board; the 8 slowest turns; job end reasons; watchdog flags.
- `nov6-tail/main.jsonl`, `nov6-tail/nov6.jsonl`: the saved 11-06 log replayed
  from move 540 to 583 on both builds (44 timed turns each). Moves 575–583 took
  2.0–3.4 s on main and 1.9–3.7 s on nov6.

## Caveats in the data

- **Replay errors.** 8 replay jobs stopped early with
  `ContractViolation: … is held by X, not the active player`: 4 on each build
  (the 11-03 and 11-04 logs mid-way, the 11-14 194-move and 11-15 logs at move 0).
  These are replay-input mismatches, not hangs, but they cut some coverage.
- **Self-play mostly hit the wall clock.** 11 of 13 self-play games ended on the
  time budget, not with a winner.
- **Watchdog flags.** The 21 listed flags were the orchestrator falling behind
  on reading stdout, not hangs: the flagged turns came in batches with all 7
  workers at once, and each still reported under 60 s by the child's own timer
  (the slowest flagged turn is the 32.5 s one; see the flags list at the end of
  `analysis.txt`).
