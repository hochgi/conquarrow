# P110 — The heuristic seat resists the leader snowball

> **Not a game-rule change.** Only how the local heuristic seat weighs the board.
> No SPEC.md edit. No contracts, rules-core, protocol or AWS change.

**Status:** awaiting review. **Depends on:** P21, P23, P53, P54, P57, P85. **Issue:**
[#127](https://github.com/hochgi/conquarrow/issues/127) (first slice, from the 2026-11-25 match analysis).
**Spec:** [heuristic-anti-snowball](../../spec/heuristic-anti-snowball/heuristic-anti-snowball.md)
(no SCENARIOS.md: not a protocol delivery).

## Symptom

Gilad, after a 6-seat match on 2026-11-25: "once I take the lead with enough shares, it's a
snowball grinding until game over." The replay showed bots trading land with each other while
the leader grew, valuing a 1/12 share like a 1/3 share, and making 1-vs-8 attacks that never landed.

## Decisions

See the spec, D1–D8. In short:

1. A share is worth `force / meanForce` of its spawner (board-relative, read from the state).
2. Every enemy term in `evaluate` is weighted by that enemy's material lead over the mean of the
   live enemies; weights sum to the live-enemy count, so pressure is redirected, not added. One
   live enemy (two-seat play) weighs 1.
3. Findings: a cut pays `70 × w(victim)`, an attack `55 × w(defender)`, and an attack is only a
   finding when the (deterministic) fight lands or takes more heads than it costs.
4. All three are in `BOT_RIVALRY = { leaderPull: 2, shareForce: 1, attackOdds: true }`
   (bot weights, not balance values). `{0, 0, false}` is the pre-P110 seat.

## Reach

`evaluate` and `collectFindings` are shared by every heuristic path: the local seat
(`playBotTurn` / beam), the greedy `chooseMove` (online-api `pagesHeuristic`, BYOK fallback).
So online heuristic seats change too. byok-offer and online-api compile the bot files, so their
`tsconfig.json` includes list `botRivalry.ts`.

## Result (advisory, 2026-12-01)

6-seat self-play A/B, seeds 1–3 (the `pnpm bots` openings), 240 turns (40 rounds) each, legacy
rivalry `{0, 0, false}` vs the default (table and script: [`data/P110-sim-summary.md`](./data/P110-sim-summary.md)).
"Damage" is the material (D2) an enemy lost during the actor's turn; "leader" is the actor's strongest enemy at turn start.

| | damage that went to the actor's strongest enemy | total damage dealt | leader's material ÷ mean of the rest at r40 |
|---|---|---|---|
| pre-P110 | 36.7% (s1 33.7, s2 41.3, s3 33.6) | 22 866 | 1.55 / 4.18 / 4.08 (mean 3.27) |
| P110 | 53.3% (s1 51.5, s2 27.8, s3 71.7) | 42 569 | 2.10 / 3.87 / 2.29 (mean 2.75) |

Bots aim more at the leader (pooled 37% → 53%; spreading evenly over 5 enemies would be 20%)
and fight almost twice as much. The r40 lead is smaller on two seeds out of three and larger on
one (seed 1). Seed 2 got *less* leader-directed. Three seeds is a small sample, so this shows a
direction, not a guarantee. The real test is Gilad's next 6-seat game. The P110 row was run on
`aac2d70`, where an attack also paid if it "landed". The final rule (exchange only) emits the
same findings for every fight tried up to 12 v 12, so the numbers carry over, but it was not re-run.

## Out of scope

Conversion exposure (lump left where an enemy close converts it), and the rules levers
(conversion yield, catch-up income, `SPAWNER_BANDS` per match) — backlog.
