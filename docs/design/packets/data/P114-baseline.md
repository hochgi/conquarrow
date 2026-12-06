# P114 sim baseline (main `8dd3b96`, run 2026-12-06)

> Advisory data for the P114 simulator gate. **Status: awaiting review.**
> Script: [`scripts/p114-sim.ts`](../../../../scripts/p114-sim.ts). Raw output: [`P114-baseline/main-<seed>.json`](./P114-baseline/).

6 heuristic seats (`BOTS_MATCH_CONFIG`: R=7, homeOffset 5, dominationN 5), self-play, seeds 1–6, 240 turns (40 rounds)
each, `ARM=main`, six processes in parallel on the dev box (8 cores). Nobody won within 240 turns in any seed.
Seeds 1–3 reproduce the P110 "new" row of [`P110-sim-summary.md`](./P110-sim-summary.md) exactly (lead r10/r20/r30/r40),
so this sim and P110's agree.

Yardsticks:

- **lead** — top seat's material ÷ mean material of the other live seats, end of round (P110's definition and material:
  `120·heads + 25·territory + 100·force-weighted shares`).
- **converted** — heads that changed owner by SPEC §6.3 (`unitsConverted` events). Every seat is a bot, so this is
  "bot heads lost to closes".
- **threat turns** — (bot turn, enemy) pairs where that enemy had a *pending close* at the start of the bot's turn
  (spec Terms). **denied** — the enemy's threat is 0 at the end of the bot's turn. **denied by attack** — denied, and the
  bot's turn had a combat on that enemy's tip. **deniable** — some single legal attack step from the turn's start
  state brings that threat to 0. **closed next** — closes by an enemy that was still threatening at the end of some
  seat's turn before its own.
- **1v1** — combats the actor started where it lost 1, the defender lost 1, and it did not land.
- **even share** — final material of seats A, C, E ÷ all seats (seat-position noise for the mirrored strength test).

| seed | secs | lead r10 | r20 | r30 | r40 | converted | born | closes | attacks | 1v1 | losing | threat turns | denied | denied by attack | deniable | closed next | even share |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 396 | 1.43 | 1.88 | 2.79 | 2.10 | 35 | 116 | 72 | 27 | 7 | 8 | 513 | 9 | 2 | 3 | 66 | 0.437 |
| 2 | 332 | 1.24 | 1.79 | 3.16 | 3.87 | 14 | 101 | 65 | 22 | 4 | 4 | 435 | 8 | 3 | 4 | 56 | 0.458 |
| 3 | 438 | 1.31 | 2.21 | 1.72 | 2.29 | 16 | 129 | 77 | 37 | 5 | 6 | 559 | 3 | 2 | 0 | 70 | 0.496 |
| 4 | 379 | 1.59 | 1.59 | 2.26 | 3.04 | 8 | 86 | 69 | 13 | 0 | 0 | 501 | 4 | 2 | 1 | 64 | 0.612 |
| 5 | 466 | 1.45 | 1.38 | 1.81 | 1.74 | 18 | 111 | 75 | 9 | 0 | 0 | 562 | 8 | 3 | 7 | 67 | 0.472 |
| 6 | 415 | 1.49 | 1.40 | 2.54 | 4.41 | 9 | 110 | 80 | 21 | 4 | 5 | 547 | 3 | 1 | 0 | 71 | 0.437 |
| **pooled / mean** | **404** | **1.418** | **1.708** | **2.380** | **2.908** | **100** | **653** | **438** | **129** | **20** | **23** | **3117** | **35** | **13** | **15** | **394** | 0.485 |

What this says before any P114 code exists:

1. **Pending closes are everywhere, deniable ones are rare.** 3117 threat turns, but only 15 where one attack step
   would have removed the threat, and 35 where the threat was gone by the end of the bot's turn at all. Most threats
   are small (a short sortie one step from home). P114's term can only act on those 15-ish positions per 1440 turns,
   so the self-play effect on lead and converted heads will be small and noisy. That is why the gate below is
   "no regression plus the mechanism fires", not "the snowball is fixed".
2. **Seat position is noisy.** The even-seat share ranges 0.437–0.612 with identical code on every seat, so a
   head-to-head strength test must be mirrored (P114 on A/C/E, then on B/D/F) and pooled.
3. Most closes (394 of 438) were preceded by a pending close the seat before could see.

The thresholds that use these numbers are in the spec,
[heuristic-deny-close.md § Simulator gate](../../../spec/heuristic-deny-close/heuristic-deny-close.md#simulator-gate).
