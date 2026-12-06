# P114 — The heuristic seat values attacks that deny an enemy close

> **Not a game-rule change.** Only how the local heuristic seat (and the greedy chooser behind online heuristic
> seats and the BYOK fallback) weighs a step, plus two offer row tags for agents.
> No SPEC.md edit. No contracts, rules-core, protocol or AWS change.

**Status:** spec **awaiting review** (spec-author stage done; Gilad's 2026-12-06 answers on weights, delay findings
and ranking unblock phase 2; formal review of the rest is still pending). **Depends on:** P54, P55,
P85, P108, P110, P113. **Issue:** [#149](https://github.com/hochgi/conquarrow/issues/149).
**Spec:** [heuristic-deny-close](../../spec/heuristic-deny-close/heuristic-deny-close.md),
[core](../../spec/heuristic-deny-close/heuristic-deny-close.core.feature),
[edge cases](../../spec/heuristic-deny-close/heuristic-deny-close.edge-cases.feature),
[SCENARIOS.md](../../spec/heuristic-deny-close/SCENARIOS.md) (the offer tags reach MCP and BYOK agents).
**Baseline:** [data/P114-baseline.md](./data/P114-baseline.md). **Handoff:** [P114-handoff.md](./P114-handoff.md).

## Symptom

Gilad's power-of-two example (issue #149, quoted verbatim in the spec overview): a lone head attacking a
power-of-two stack loses the head but drops the stack below the power of two, so it walks one grain step less and
cannot close next turn — and the attacker gets the turn it needs to cut. The P110 `attackOdds` gate (rightly)
stops offering losing attacks as an `attack` finding, and nothing else in the seat values what the attack buys.

## Decisions

See the spec, D1–D15. In short:

1. No power-of-two rule. A general reading: an enemy *threat* `T` is the best P54 close loot among its tips that
   can reach home next turn; a step's *relief* is `T(before) − T(after)` per enemy.
2. Full value only with a *follow-up* (the tip is gone, or I win P85's race to its trail); otherwise it is a
   *delay* worth `delayOnly` of it. Credit `C = weight × Σ_E w(E) × Δ(E) × f(E)`, `w` = P110 leader weight.
3. Weights `BOT_DENY_CLOSE = { weight: 0.5, delayOnly: 0.25 }` in `botRivalry.ts`, next to `BOT_RIVALRY`.
   These are provisional starting values, explicitly tunable config (never hardcoded in the logic), to be
   refined via playtests over time (Gilad, 2026-12-06). `weight: 0` is the pre-P114 seat, bit for bit.
4. The beam adds `C` in `liveCredit`; findings gain `deny_close` (denials only). A pure delay stays beam-credit
   only, never a greedy or agent finding (spec default for now, revisit in playtests). In the greedy chooser a
   cut stays ranked above `deny_close` (spec default, G6 unchanged, revisit in playtests). Missions never filter
   a denial out.
5. Losing attacks are never gated: P114 adds value, it removes nothing.
6. Offer rows tag `denies_close:<seat>` / `delays_close:<seat>`, identically for MCP and BYOK agents.
7. The P113 local export stamp gains `denyClose`.

## Reach

`collectFindings`, `chooseMove` and the beam's `liveCredit` are shared by the local seat, online-api
`pagesHeuristic` and the BYOK fallback, so all heuristic seats change. byok-offer and online-api compile the bot
files: their `tsconfig.json` include lists gain `botDenyClose.ts`.

## Baseline (main 8dd3b96, 2026-12-06)

6-seat self-play, seeds 1–6, 240 turns: 100 heads lost to conversion, 3117 threat turns, 35 denied, only 13 by an
attack and 15 positions where one attack could have denied. Mean lead r10/r20/r30/r40 1.418 / 1.708 / 2.380 /
2.908. Gate S0–S5 in the spec's *Simulator gate*.

## Result (2026-12-06, simulator gate)

24 runs (arms off/on/mixA/mixB × seeds 1–6, 240 turns): **S0–S5 all pass**. S0 `off` = baseline exactly
every seed. S1 `on` denied-by-attack **15 > 13**. S2 `on` converted **74 ≤ 110** (baseline 100).
S3 `on` mean lead r10/r20/r40 **1.418 / 1.655 / 2.772** (caps 1.49 / 1.79 / 3.05). S4 mix strength
ratio **0.9625 ≥ 0.95**. S5 secs on/off **1.068 ≤ 1.15**. Mutation: changed-lines **100% (147/147,
38 ignored)**; online-api baseline **80.64%** (P110: 80.42%). Full figures in
[P114-handoff.md](./P114-handoff.md) *Phase 4 result*.
