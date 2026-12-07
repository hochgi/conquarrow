# heuristic-anti-snowball — the heuristic seat resists the leader

> **Status: awaiting review** (P110). Merged in PR #146 (2026-12-02); awaiting review until Gilad accepts.

**Packet:** [P110 — The heuristic seat resists the leader snowball](../../design/packets/P110-ai-anti-snowball.md)
**Depends on:** P53 (evaluate, beam), P21/P23 (findings), P54/P57 (close value, campaign), P85 (tempo horizon).
**SPEC:** none. **No game rule is added, changed, or implied.** Nothing is owed to SPEC §11.
Combat (§5), spawner force (§7) and starvation (§9) are read, never changed. This packet
decides only how *this bot* weighs them.
**Layer:** `packages/web` heuristic seat only. New pure module `botRivalry.ts`; wiring in
`botEvaluate.ts:evaluate` and `findings.ts:collectFindings`. No `contracts`, `rules-core`,
`geometry-*`, `byok-offer`, `online-api` or MCP change. No port method is added.
**Not a protocol delivery** (no request/response between processes), so there is no `SCENARIOS.md`.
**Features:** [core](./heuristic-anti-snowball.core.feature) · [edge cases](./heuristic-anti-snowball.edge-cases.feature)

## Purpose

Gilad's 6-seat match of 2026-11-25 (five heuristic seats, one human; notes in the dev
bot's `match-analysis-2026-11-26.md`): once the human led on shares the rest of the game
was a grind. The replay showed the AI side of the snowball:

1. **No leader awareness.** `evaluate` pooled every enemy's heads, territory, trail and
   shares; `collectFindings` paid a flat reward for a cut or an attack whoever the victim
   was. From round 25 on the bots took 32 territory and 18 shares from each other against
   45 and 32 from the leader, who already held 184 arrows.
2. **Force-blind shares.** `evaluate` counted shares (`shares·100 − enemyShares·90`). A
   1/12 share was worth a 1/3 share, so a seat played 35 rounds on outer shares only.
3. **Hopeless attacks.** The `attack` finding paid a flat 55 with no check of the fight:
   1 vs 4, 1 vs 5, 1 vs 8, 2 vs 4, 4 vs 8, 4 vs 10, none of which landed.

## Decisions

- **D1 Share value.** A seat's share value is the sum, over the spawner-border arrows it
  owns, of `1 − f + f · force(v) / meanForce`, where `meanForce` is the mean force of the
  spawners on this board, read from `state.spawners` (never a band table), and
  `f = BOT_RIVALRY.shareForce`. `f = 0` is one per share (pre-P110). A border arrow of two
  spawners counts once per spawner, as before. When every spawner has force 0 a share is 1.
- **D2 Material.** A seat's material is `120·heads + 25·territory + 100·shareValue` —
  `evaluate`'s own-side weights (`MATERIAL_WEIGHTS`). No new constant.
- **D3 Leader weight.** For the seat `me`, an enemy is *live* when its material is > 0.
  With at least two live enemies, each live enemy *e* gets
  `raw_e = 1 + k · max(0, material_e / mean − 1)` (mean over the live enemies, so `me`'s own
  material never moves a weight; `k = BOT_RIVALRY.leaderPull`), then
  `w_e = n · raw_e / Σ raw` over the *n* live enemies. Every other enemy, and every enemy
  when at most one is live, weighs 1. So the live weights sum to *n*: the bot does not get
  more aggressive overall, it **redirects** pressure to the leader. A two-seat game keeps
  every weight at 1.
- **D4 Evaluate.** Each enemy's heads, territory, trail and share value enter `evaluate`
  multiplied by that enemy's weight (`enemyTotals`: whole counts per seat, then one weighted sum
  in `state.players` order), with the pre-P110 coefficients (120, 18, 8, 90). The
  own-side share term is the share value (D1). Weights are read from the state being
  evaluated (evaluate has no root); everything is deterministic and walks `state.players`
  or sorted keys. `evaluate` takes an optional fifth argument `rivalry` (default
  `BOT_RIVALRY`); `{ leaderPull: 0, shareForce: 0 }` returns exactly the pre-P110 value.
- **D5 Findings.** `collectFindings` reads the weights once from its origin state. A `cut`
  pays `70 · max w` over the enemies whose trail the step shortened. An `attack` pays
  `55 · w(defender)`.
- **D6 Attack odds.** The fight is deterministic (§5), so the odds are exact: with
  `BOT_RIVALRY.attackOdds` (default on) an `attack` finding is emitted only when the
  defender's seat loses more heads in the step than the attacker's seat does (a landing
  pays — in every fight up to 12 v 12 a landing costs fewer heads than it wipes; a 2-for-3
  mutual wipe pays; a 1-for-1 trade does not). A losing fight can still be chosen by the search
  on its `evaluate` merits — a 1:1 trade with the leader now scores as a gain — but it is
  no longer advertised as a tactic.
- **D7 Defaults.** `BOT_RIVALRY = { leaderPull: 2, shareForce: 1, attackOdds: true }`.
  These are bot weights, not balance values: no force, radius, density or `dominationN` is
  written anywhere in this packet.
- **D8 Out of scope.** Conversion exposure (a lump left where an enemy close would
  convert it) is medium-sized and goes to the backlog. Rules levers (conversion yield,
  catch-up income, `SPAWNER_BANDS` in `MatchConfig`) are game decisions for Gilad.

## Superseded pin

P85 invariant 8 froze `evaluate`'s value at the P85 fixtures. P110 changes `evaluate` on
purpose, so invariant 8 now reads: *with the legacy rivalry `{0, 0, false}`, `evaluate`
returns what it did before P85*; the plan and `chooseMove` halves are unchanged.

## Invariants (EARS)

1. The system shall return, from `leaderWeights`, weight 1 for every enemy when at most one enemy is live.
2. When at least two enemies are live, the system shall return live weights that sum to the number of live enemies (within 1e-9).
3. The system shall return weight 1 for an enemy whose material is 0.
4. The system shall not change any weight when only `me`'s material changes.
5. When live enemies have equal material, the system shall weigh each of them 1.
6. When one live enemy has more material than another, the system shall weigh it at least as much (strictly more when `leaderPull > 0` and it is above the mean).
7. While `shareForce` is 0, the system shall value every owned spawner-border arrow at 1 per spawner.
8. While `shareForce` is 1, the system shall value an owned border of a spawner at `force / meanForce`.
9. With rivalry `{ leaderPull: 0, shareForce: 0 }`, `evaluate` shall equal its pre-P110 value.
10. With `attackOdds`, the system shall emit an `attack` finding only for a step that costs the defender's seat more heads than the attacker's.
11. The system shall score two copies of one board bit-identically, whatever the order of their maps (whole counts per seat first; floats summed in `state.players` / vertex-id order).

## Measured effect (advisory, not a CI gate)

See the packet's *Result* section: a 6-seat self-play A/B (`/workspace/conquarrow-notes/analysis/p110-sim.ts`,
same seeds as `pnpm bots`) comparing the legacy rivalry with the default.
