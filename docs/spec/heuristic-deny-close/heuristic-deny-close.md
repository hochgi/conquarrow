# heuristic-deny-close — the heuristic seat values stopping an enemy close

> **Status: awaiting review** (P114). Phases 1–5 of `/spec-to-ship` have run on this branch (spec, red suite,
> implementation, verify + mutation + simulator gate, review — see the packet's *Result* and the handoff).
> Nothing here is merged yet. Gilad's 2026-12-06 answers on the three product questions (D6, D8, D9 below)
> are recorded; formal acceptance of the spec is still pending.

**Packet:** [P114 — The heuristic seat values denying an enemy close](../../design/packets/P114-deny-close.md)
**Issue:** [#149](https://github.com/hochgi/conquarrow/issues/149) "[12] Heuristic: value attacks that deny an enemy close (don't gate losing attacks)".
**Depends on:** P53 (beam, `evaluate`), P54 (`loot`), P55 (one enemy reply), P59 (missions), P81 (finalist score),
P85 (tempo horizon: tips, `homewardPath` reach, the intercept race), P110 (`BOT_RIVALRY`, leader weights), P108
(agent offer rows), P113 (local export heuristic stamp).
**SPEC:** none. **No game rule is added, changed, or implied.** Nothing is owed to SPEC §11. Speed (§3), combat
(§6.2), cuts (§6.1), conversion (§6.3) and closure (§7) are read, never changed. This packet decides only how the
heuristic seat weighs them, and what the agent offer says about them.
**Layer:** `packages/web` (new pure module `botDenyClose.ts`; wiring in `botRivalry.ts`, `botTempo.ts`,
`findings.ts`, `botMission.ts`, `botSearch.ts`, `matchLog.ts`, `localExport.ts`, `resume.ts`) and
`packages/byok-offer` (`prompt.ts`, one row tag and its legend). No `contracts`, `rules-core`, `geometry-*`,
infra or AWS change. No port method, route, or MCP tool is added.
**Features:** [core](./heuristic-deny-close.core.feature) · [edge cases](./heuristic-deny-close.edge-cases.feature) ·
[SCENARIOS.md](./SCENARIOS.md) (the agent offer is delivered over MCP and to BYOK seats).
**Baseline data:** [`P114-baseline.md`](../../design/packets/data/P114-baseline.md). **Sim script:** [`scripts/p114-sim.ts`](../../../scripts/p114-sim.ts).

Counts: 13 core scenarios, 22 edge-case scenarios, 3 SCENARIOS.md diagrams with 7 `alt`/`opt` paths, 12 invariants.
No §11 item and no ADR change.

## Purpose

In the 2026-12-03 playtest (Gilad plus five heuristic seats) 5 of the 9 bot attacks were 1-for-1 chip trades, mostly
pushed by P110's `leaderPull`. The first idea was a gate: forbid an attack that does not land. Gilad decided
against it (2026-12-04), in his words:

> RE: 2 loosing attacks can still be beneficial. Consider a big stack you can only attack. Its size is a perfect
> power of 2. In exactly log_2(size) + 1 it closes. You need to delay it just 1 turn so you could reach its trail and
> cut (+ convert since its trying to take a chunk of your land, and is standing on it). The loosing attack reduces
> its size by 1, so it gets 1 less travel distance, and can't close. Then you can cut. Now... this is a very
> human-like HL thinking. Explicitly coding this smells like overfit logic. But I wouldn't want to block it.
> Especially since heuristic moves are also offered for agents that might be able to reason at such HL thinking

The arithmetic behind it is SPEC §3 and §6.2, nothing new:

- `speed(N) = 1 + floor(log2 N)`, so a stack of `2^k` heads walks `k + 1` steps a turn and a stack of `2^k − 1`
  walks `k`. A power of two is exactly where losing one head costs a step.
- One attacking head (a 2-stack sends 1, keeping its stay-behind) against `D ≥ 2` defenders loses its head and kills
  exactly one: the loss weights are `D² : 1·(1 + D)`, the defender's loss is `floor(D(D+1)/D²) = 1`.
- So when an enemy stack of `h` heads stands on its own trail exactly `speed(h)` grain steps from its territory, a
  one-head attack takes it to `h − 1` heads and stops this turn's close **if and only if `h` is a power of two**.

This packet does **not** code that rule. It adds one general reading, *how much of an enemy's next-turn close a
step takes away*, and the power-of-two case falls out of it (scenario E19 checks `h = 2 … 16` and finds exactly
2, 4, 8 and 16). Losing attacks stay legal and are never filtered out. The issue's own wording: "a general 'deny
close' term instead of a gate … scaled by the land that close would take … Don't add a power-of-2 special case".

## What exists today (read before changing anything)

- **P55/P81 already look one enemy reply ahead.** The live seat's finalist score is `evaluate(terminal)` plus the
  worst reachable enemy reply's damage (`botSearch.ts:scoreWithReplies`). If the reply search finds the enemy
  close, a plan that stops it already scores better. But the reply search runs on a small budget
  (`REPLY_BEAM 3`, `REPLY_MAX_PLAN 4`, `REPLY_MAX_APPLIES 40`), a losing attack is not a finding (P110
  `attackOdds`), so the beam only expands it when fewer than `BRANCH = 6` ranked steps exist, and nothing values
  the cut the denial makes possible next turn.
- **The greedy `chooseMove` never attacks to deny.** It takes the first finding by kind priority
  (`findings.ts:bestFindingMove`). Online heuristic seats (`online-api/src/pages-heuristic.ts`) and the agents'
  "weak one-ply baseline" sentence (`byok-offer/src/prompt.ts:greedyBaselineLines`) both use it.
- **Measured on fixtures (main `8dd3b96`):** on G1 the beam already plays the attack, but incidentally (it plays
  the same attack on G3, where it stops nothing); on B1 and G7 neither the beam nor `chooseMove` denies; on G11
  (no follow-up) the beam does not attack. See *Fixtures*.
- **Self-play baseline:** 3117 (bot turn, enemy) pairs with a pending close in 6 × 240 turns, but only 15 where a
  single attack step would remove it. The term matters in few positions; see *Simulator gate*.

## Terms

Vocabulary is AGENTS.md's. *Point* vs *vertex*, *head* vs *stack*, *cut* vs *crossing* are as defined there.
"Me" is the seat being scored; "E" is any other seat in `state.players`.

| term | definition |
|---|---|
| **tip** (of E) | P85's term: a group of E standing on an arrow of E's own trail (trail non-empty). Read in arrow-id order |
| **next-turn allowance** of a tip | `speed(heads)`. The group's `spent` and `speedOverride` are ignored: the reading is E's next fresh turn |
| **reach** of a tip | `homewardPath(geometry, state, E, tip, allowance).distance` — grain BFS from the tip to the first arrow of E's territory, capped at the allowance. Groups and other players' territory do not block it (P85's "enemy turns to close" uses the same search). It is `allowance + 1` when no landing is within the cap |
| **pending close** | a tip with `heads ≥ 1` whose reach is `≤` its allowance: E can land it on E's next turn |
| **claimed set** of a pending close | the union of (E's trail arrows whose territory owner is not E) and (the arrows of that `homewardPath`'s `path`, which starts at the tip and excludes the landing, whose territory owner is not E). A set of arrow ids: an arrow counts once |
| **close loot** of a pending close | `loot(shares, arrows)` from `botClose.ts` (P54: `100·s(s+1)/2 + 25·a` under `BOT_DRIVE` 1/1), where `arrows` = size of the claimed set and `shares` = how many claimed arrows are a border arrow of at least one spawner vertex in `state.spawners` (one count per arrow, however many spawners it borders). The interior a close would also fill is **not** estimated (same as P54/P85 sortie loot) |
| **threat** `T(state, E)` | the max close loot over E's pending closes; `0` when E has none (no trail, no tip, or every tip out of reach) |
| **relief** of a step or plan, for E | `Δ(E) = max(0, T(origin, E) − T(after, E))`, where `origin` is the state before and `after` the state after. A rise is not a penalty here (the P55 reply already prices it) |
| **follow-up** against E, at `after` | E has no tip at `after` (the threatening stack was wiped or converted), **or** P85's intercept race against E is won at `after`: `raceAgainst(geometry, after, me, E) !== undefined` (my turns to reach a bare mark of E's trail, through no other player's territory, `≤` E's turns to close) |
| **follow-up factor** `f(E)` | `1` with a follow-up, else `BOT_DENY_CLOSE.delayOnly` |
| **leader weight** `w(E)` | P110's `leaderWeights(origin, me, materialOf(origin, shareValues(geometry, origin)))` with `BOT_RIVALRY`, read from `origin` |
| **deny credit** `C(origin, after, me)` | `BOT_DENY_CLOSE.weight × Σ over E ≠ me, in state.players order, of w(E) × Δ(E) × f(E)`. Summed as floats in that order, nothing else |
| **denial** (of a step) | a step with at least one E where `Δ(E) > 0` **and** `f(E) = 1` |
| **delay** (of a step) | a step with at least one E where `Δ(E) > 0` and no follow-up against that E |

## Flow

```mermaid
flowchart TD
  O[origin state, me to move] --> T0["T(origin, E) for every E ≠ me<br/>(pending closes → max close loot)"]
  T0 -->|every T = 0| Z[credit 0, no deny_close finding, no tag]
  T0 -->|some T > 0| S[a step or a whole plan → after]
  S --> T1["T(after, E) for the E with T(origin, E) > 0"]
  T1 --> D{"Δ(E) = max(0, T0 − T1) > 0 ?"}
  D -->|no| Z2[nothing for E]
  D -->|yes| F{"E has no tip at after,<br/>or raceAgainst(after, me, E) won?"}
  F -->|yes| FU["f = 1 · denial"]
  F -->|no| DL["f = delayOnly · delay"]
  FU --> C["credit += weight · w(E) · Δ · f"]
  DL --> C
  C --> U1[live beam: added to the terminal's score, like the sortie credit]
  FU --> U2["findings: one deny_close finding for the step (denials only)"]
  FU --> U3["offer row tag denies_close:E"]
  DL --> U4["offer row tag delays_close:E"]
```

## Decisions (recorded BSSN — adapter choices, not game rules)

- **D1 One reading, no special case.** Everything is `T` before and after. An attack that shrinks a stack, a cut
  that strips the trail the close would claim, a close of mine that moves E's landing out of reach, a wipe, a
  conversion: each relieves the threat by the same arithmetic. No code may test for a power of two, for
  `count === 1`, or for "the attack lost". (Invariant 11 is the mutation guard for this.)
- **D2 Next turn only.** A pending close is one E can land on its next turn. Closes two or more turns away are
  P85's intercept race and P55's reply, unchanged. `TEMPO_TURN_CAP` and the P85 constants are not touched.
- **D3 Loot is P54's.** `loot(shares, arrows)` over the claimed set, the same projection P85 uses for my own sortie
  (`sortieOf`), applied to E. Interior fill is not estimated (cost; matches P54/P85).
- **D4 Max per enemy, sum over enemies.** Several tips of one enemy share one trail, and the first landing claims
  most of it, so an enemy's threat is the max, not the sum. Different enemies are summed (relieving two is worth
  both).
- **D5 Follow-up decides the full value.** Gilad's example is a one-turn delay that makes a cut possible. A delay
  with no way to cut before E closes anyway is worth `delayOnly` of it. "Way to cut" is P85's existing won race,
  read at `after`, not a new search. A threatening stack that is gone at `after` needs no follow-up.
- **D6 Weights live next to `BOT_RIVALRY`.** `botRivalry.ts` gains
  `BotDenyClose = { readonly weight: number; readonly delayOnly: number }` and
  `BOT_DENY_CLOSE: BotDenyClose = { weight: 0.5, delayOnly: 0.25 }`. `weight 0.5` is `SORTIE_CREDIT`: an
  enemy's next-turn close is credited at the rate P85 credits my own pending sortie. `delayOnly 0.25` halves it
  again for a bare delay. They are bot weights, not balance values: no force, radius, density, speed, combat
  number, or `dominationN` appears anywhere in this packet. `weight: 0` is the pre-P114 seat **bit for bit**
  (invariant 1; sim gate S0). **2026-12-06 (Gilad):** `{ weight: 0.5, delayOnly: 0.25 }` are provisional starting
  values. They stay in this config object, never hardcoded in the logic, and are refined via playtests over time.
  Phases 2–4 of this packet do not retune them (see *Simulator gate*); a later playtest retune edits only
  `BOT_DENY_CLOSE`.
- **D7 The live beam adds the credit to the terminal.** `botSearch.ts:liveCredit(search, state)` returns
  `liveSortieCredit(…) + denyCloseCredit(search.geometry, search.origin, state, search.me)`, memoised in the
  existing `creditMemo`. Every site that adds `liveCredit` today (incomplete ranking, finalist scoring, the
  P85/P91 comparisons) therefore sees it; nested searches (`withReplies: false`, the enemy reply) do not, exactly
  like the sortie credit. `origin` is the turn's start state, so a plan of several steps is credited once for its
  net relief.
- **D8 A denial is a finding; a delay is not.** `FindingKind` gains `'deny_close'`. In `collectFindings`, for every
  legal step, after the `cut` push and before the `attack` block: when `BOT_DENY_CLOSE.weight > 0` and the step is
  a denial (`state` = the call's state, `after` = the step's state), push
  `{ kind: 'deny_close', from, goal: exit, cost: 1, reward: C(state, after, me), score: scoreOf(reward, 1), move }`.
  The existing `push` dedups by move key, so a step already pushed as `close` or `cut` stays that kind, and a
  winning attack that denies becomes `deny_close` instead of `attack`. A delay gets no finding: the greedy chooser
  and the agents' baseline only spend a head when the denial can be cashed in. **2026-12-06 (Gilad):** a pure delay
  (no follow-up) stays beam-credit only, never a greedy or agent finding — the spec default for now, to be
  revisited in playtests. `attackOdds` is untouched: a losing attack is still not an `attack` finding.
- **D9 Priority.** `bestFindingMove`'s order becomes `close, claim_share, cut, deny_close, intercept, attack,
  close_path, approach_spawner, merge_pair`. A close, a share, or a cut is still taken first (fixtures G6, G8).
  **2026-12-06 (Gilad):** keep `cut` ranked above `deny_close` in `chooseMove` (G6 unchanged) — the spec default
  for now, to be revisited in playtests.
- **D10 Missions keep a denial.** `botMission.ts:onMissionStep` returns `true` for a step that matches a
  `deny_close` parent finding (by `from` and `exit`, the existing `findingMatches`), before the mission loop, for
  every mission. No `MissionKind` is added and no gate (`gateCut`, `gateIntercept`, `gateBank`, kite, staging,
  dirt) changes.
- **D11 Readings never apply moves.** `T`, relief, follow-up and credit read states the caller already has. They
  never call `rules.apply` or `legalMoves`, so the search's `MAX_APPLIES` budget and the P55 reply budget are
  unchanged. Each reading short-circuits: with `weight 0` nothing is read; an enemy with `T(origin, E) = 0` is
  skipped before any read of `after`; `raceAgainst` runs only for an enemy with `Δ > 0`.
- **D12 The offer says it, the same way to every agent.** `byok-offer/src/prompt.ts:annotateStep` appends, after
  the existing tags, one tag per enemy with `Δ(E) > 0` for that row's step, in `state.players` order:
  `denies_close:<seat>` with a follow-up, `delays_close:<seat>` without. The tag is a board fact: it does not depend
  on `BOT_DENY_CLOSE`. The LEGAL_MOVES legend sentence gains:
  ` denies_close:<seat>: that seat could close next turn and cannot after this step, and you can reach its trail before it closes later; delays_close:<seat>: it cannot close next turn after this step, but you cannot reach its trail before it closes later.`
  Both the MCP door (`offerText`) and a BYOK seat (`buildUserPrompt`) render rows through `annotateStep`, so the
  two agents get byte-identical rows for the same state (P108's "one builder, one text"). The baseline sentence
  follows `chooseMove`, so it now names a denial when there is one and nothing better (D9).
- **D13 The local export says which weights were played.** `HeuristicStamp` gains an optional
  `denyClose: { weight: number; delayOnly: number }`. `heuristicStamp()` copies `BOT_DENY_CLOSE` into it;
  `storedStamp` copies it when present; `readHeuristic` keeps it only when both fields are numbers and otherwise
  drops **only** `denyClose` (the rest of the stamp stays; a P113 save without it still parses). The v2 export
  writes it inside `heuristic`. No version number changes.
- **D14 Reach.** `collectFindings` and `bestFindingMove` are shared by every heuristic path, so the local seat,
  the online heuristic seat (`pagesHeuristic` → `chooseMove`), the BYOK fallback and the agents' baseline all
  change together. `online-api` and `byok-offer` compile the bot files: add `../web/src/botDenyClose.ts` to the
  `include` lists of `packages/byok-offer/tsconfig.json` and `packages/online-api/tsconfig.json` (P110 did the
  same for `botRivalry.ts`).
- **D15 Out of scope.** Interior-fill estimates; a threat two or more turns away; blocking a landing by standing on
  it; any change to `attackOdds`, `leaderPull`, the reply budget, or P85 caps; conversion exposure of my own lump
  (backlog, P110 D8); changing the D6 defaults during phases 2–4 (they are provisional and are refined later via
  playtest, by editing only `BOT_DENY_CLOSE`).

## Module surface (what phase 2 compiles against)

`packages/web/src/botDenyClose.ts` — pure, no clock, no RNG, no I/O, no `rules`:

| export | contract |
|---|---|
| `type PendingClose = { tip: ArrowId; heads: number; allowance: number; reach: number; arrows: number; shares: number; loot: number }` | one pending close |
| `pendingCloses(geometry, state, enemy): readonly PendingClose[]` | every pending close of `enemy`, sorted by tip id; `[]` when none |
| `closeThreat(geometry, state, enemy): number` | `T(state, enemy)` |
| `type CloseRelief = { enemy: PlayerId; before: number; after: number; delta: number; followUp: boolean }` | one enemy's relief |
| `closeRelief(geometry, origin, after, me): readonly CloseRelief[]` | one entry per E ≠ me with `delta > 0`, in `origin.players` order |
| `denyCloseCredit(geometry, origin, after, me, config = BOT_DENY_CLOSE, rivalry = BOT_RIVALRY): number` | `C(origin, after, me)`; `0` without reading anything when `config.weight === 0` |
| `isDenial(reliefs: readonly CloseRelief[]): boolean` | some entry has `followUp` |
| `closeReliefTags(reliefs: readonly CloseRelief[]): readonly string[]` | `denies_close:<E>` / `delays_close:<E>` per entry, same order |

`packages/web/src/botTempo.ts` gains `raceAgainst(geometry, state, me, enemy): Intercept | undefined`, the
existing private `wonRace` exported under that name (no behaviour change; `interceptOf` keeps calling it).

`packages/web/src/botRivalry.ts` gains `BotDenyClose` and `BOT_DENY_CLOSE` (D6).

## Fixtures

Every board is a SMALL_MATCH or THREE_MATCH opening (`makeMatch({ playerCount: 2|3, R: 7, homeOffset: 5,
dominationN: 5, spawnerSeed: 1 })`) with **all groups and trails removed**, territory and spawners kept, then the
listed trails and groups added (`spent: 0`, no `speedOverride`). Two seats: seats `A` (index 0) and `B` (index 1),
**B to move**. Three seats: `A`, `B`, `C`, **A to move**. Arrow ids below drop the `tiling:a:` prefix
(`-1,4,0` is `tiling:a:-1,4,0`). They were found with the P85 helpers (`findTrail`, first free predecessor of the
tip by id, `arrowAtDistance` for the follow-up group) and then frozen; the test support file builds them from
these literals, not by searching. Readings marked *measured* were computed on main `8dd3b96` with this spec's
Terms (`/workspace/conquarrow-notes/analysis/p114/fixtures-literal.ts`, output beside it); *pre-P114* is what the
current code does, so a test that expects the post-P114 value is red today.

Shared trails: `T4 = [-1,7,2  -1,6,2  -1,5,2  -1,4,0]` (tip `-1,4,0`, reach 3 from A's land);
`T4b = [-1,8,2  -1,7,2  -1,6,2  -1,5,2]` (tip `-1,5,2`, reach 4).

| id | board | step under test | measured readings | pre-P114 | expected after P114 |
|---|---|---|---|---|---|
| **G1** Gilad, 4-stack | A trail T4, A 4 @ `-1,4,0`; B 2 @ `-2,4,0`, B 1 @ `-1,4,1` | attack `-2,4,0 → -1,4,0` ×1 | T₀(A)=750 (6 arrows, 3 shares); after: A 3 heads, allowance 2 < reach 3, T₁=0; race won → f=1; **C = 375** | chooseMove `-2,4,0→-1,4,2`×1 (approach_spawner) | `deny_close` finding for the attack, reward 375; chooseMove = the attack |
| **G2** Gilad, 16-stack (the playtest's "1 v 16") | A trail `[-1,14,2 -1,13,2 -1,12,2 -1,11,2 -1,10,0]`, A 16 @ `-1,10,0`; B 2 @ `-2,10,0`, B 1 @ `-1,10,1` | attack `-2,10,0 → -1,10,0` ×1 | T₀=225 (9 arrows, 0 shares); A 15 heads, allowance 4 < reach 5; race won; **C = 112.5** | chooseMove `-2,10,0→-1,10,2`×1 | `deny_close` reward 112.5; chooseMove = the attack |
| **G3** not a power of two | G1 with A **6** @ `-1,4,0` | same attack | T₀=750; A 5 heads, allowance still 3 = reach; T₁=750; **C = 0** | beam already plays this attack (incidental) | no `deny_close` finding; credit 0 for that step and for every terminal of the turn; chooseMove unchanged `-2,4,0→-1,4,2`×1 |
| **G4** power of two, still closes | G1 with A **8** @ `-1,4,0` | same attack | T₀=750; A 7, allowance 3 = reach 3; **C = 0** | — | as G3 |
| **G5** nothing pending | A trail T4b, A 4 @ `-1,5,2`; B 2 @ `-2,5,0`, B 1 @ `-1,10,2` | attack `-2,5,0 → -1,5,2` ×1 | allowance 3 < reach 4 → T₀=0 | chooseMove = cut `-2,5,0→-1,5,0`×1 | unchanged; no `deny_close`; no tag on any row |
| **G6** a better move exists (a cut) | G5 with A **8** @ `-1,5,2` | (a) cut `-2,5,0 → -1,5,0` ×1; (b) attack `-2,5,0 → -1,5,2` ×1 | T₀=1175 (7 arrows, 4 shares). (a) T₁=400, no follow-up → C = 96.875, a *delay*; (b) A 7, T₁=0, race won → **C = 587.5**, a *denial* | chooseMove = (a) | findings hold `cut` for (a) and `deny_close` reward 587.5 for (b); chooseMove = (a), the cut (D9); offer row (a) tagged `delays_close:A`, row (b) `denies_close:A` |
| **G7** two threats (3 seats) | B trail `[-1,6,2 -1,5,2 -1,4,2 -1,3,2 -1,2,1]`, B 4 @ `-1,2,1`; C trail `[-1,1,2 -1,0,2 -1,-1,2 -1,-2,0]`, C 4 @ `-1,-2,0`; A 2 @ `-2,2,0`, A 2 @ `-2,-2,0` | (a) attack on C `-2,-2,0 → -1,-2,0` ×1; (b) attack on B `-2,2,0 → -1,2,1` ×1 | T₀(B)=775, T₀(C)=1150; w(B)=1.0408, w(C)=0.9592 (4 d.p.); (a) race vs C won → **C = 551.5521** (4 d.p.), denial; (b) no follow-up → C = 100.8255, delay | chooseMove `-2,-2,0→-1,-2,1`×2 (merge_pair); beam `-2,2,0→-1,2,2`×2, endTurn | exactly one `deny_close` finding, for (a), reward 551.5521 (±1e-4); chooseMove = (a); the larger loot wins over the larger leader weight |
| **G8** own close vs denial | G1 plus B trail `[2,-4,0 3,-4,0 4,-4,0]`, B 1 @ `4,-4,0` | (a) close `4,-4,0 → 5,-4,2` ×1; (b) G1's attack | (b) C = 375, denial | chooseMove = (a); beam = (a), (b), `-2,4,0→-1,4,1`×1, `-1,4,1→-2,5,0`×2, endTurn | findings hold `close` (a) and `deny_close` (b); chooseMove = (a); beam plan still contains both (a) and (b) |
| **G9** chip trade, nothing to deny | A 3 @ `-1,4,0` (no trail); B 2 @ `-2,4,0` | attack `-2,4,0 → -1,4,0` ×1 (a 1-for-1) | A has no tip → T₀=0 | not a finding (attackOdds) | unchanged: still legal, still offered as a row, no `deny_close`, no tag, credit 0 |
| **G10** a landing wipes the tip | A trail `[-1,7,2 -1,6,2 -1,5,0]`, A 1 @ `-1,5,0`; B 4 @ `-2,5,0` | attack `-2,5,0 → -1,5,0` ×3 (lands) | T₀=175; A has no tip after → follow-up, **C = 87.5** for counts 1, 2 and 3 | finding `cut` (the landing crosses the trail) | the finding stays `cut` (pushed first); the live credit 87.5 applies; offer row tagged `cut,…,denies_close:A` |
| **G11** delay only | G1 without B 1 @ `-1,4,1` | G1's attack | T₁=0 but race lost → f=0.25, **C = 93.75**, a delay | beam `-2,4,0→-1,4,2`×2, `-1,4,2→-1,3,0`×2, endTurn | no `deny_close` finding; chooseMove unchanged; the live terminal after the attack carries +93.75; row tagged `delays_close:A` |
| **B1** beam, Gilad with follow-up | A trail `[-1,8,2 -1,7,2 -1,6,2 -1,5,2 -1,4,0]`, A 4 @ `-1,4,0`; B 2 @ `-2,4,0`, B 1 @ `-1,10,2` | G1's attack | T₀=1175; race won; **C = 587.5** | beam `-2,4,0→-1,4,2`×2, `-1,4,2→-1,3,0`×2, endTurn (no attack) | `chooseTurnBeam` plan contains the attack `-2,4,0 → -1,4,0` ×1 |

**Power-of-two sweep (E19).** Two seats, B to move, A a stack of `h` heads on the tip of the trail below, B 2 on the
listed attacker arrow, nothing else; step = attack ×1. Measured: relief (`T₁ = 0 < T₀`) for `h ∈ {2, 4, 8, 16}`
and for no other `h` in `2 … 16`.

| reach `d = speed(h)` | `h` | A trail (tip last) | attacker | T₀ |
|---|---|---|---|---|
| 2 | 2, 3 | `-1,9,2 -1,8,2 -1,7,2 -1,6,2` | `-2,6,0` | 425 |
| 3 | 4 … 7 | T4 | `-2,4,0` | 750 |
| 4 | 8 … 15 | T4b | `-2,5,0` | 1175 |
| 5 | 16 | G2's trail | `-2,10,0` | 225 |

## Invariants (EARS)

1. While `BOT_DENY_CLOSE.weight` is 0, the system shall return credit 0, emit no `deny_close` finding, and choose
   the same `chooseMove` and `chooseTurnBeam` output as main `8dd3b96` for every board in this spec and in the P85
   and P110 suites.
2. The system shall never return a negative deny credit.
3. The system shall return credit 0 and no relief when `after` is `origin`.
4. The system shall return threat 0 for a seat with no trail, an empty trail, or no group on its trail.
5. The system shall not change `T(state, E)` when only groups of other seats are added, removed or resized
   (groups never block the reach; the claimed set reads trails and territory only).
6. When a tip's reach is greater than its allowance, the system shall not count it as a pending close.
7. The system shall emit a `deny_close` finding only for a step with some enemy `Δ > 0` and a follow-up against it,
   with reward equal to `denyCloseCredit(state, after)` for that step.
8. The system shall use `f ∈ {1, delayOnly}` only.
9. The system shall score two copies of one board bit-identically, whatever the insertion order of their maps
   (enemies walked in `players` order, tips by arrow id, spawner borders as a set).
10. The system shall render, for one state and one seat, the same row tags through `offerText` and
    `buildUserPrompt`, and a row carries `denies_close:E` or `delays_close:E` exactly when `closeRelief` has an
    entry for E with `followUp` true or false.
11. The system shall not branch on head counts, powers of two, attack outcomes or move counts in `botDenyClose.ts`:
    relief comes only from comparing `T` before and after (mutating `speed`'s input in a test changes the result,
    a literal power-of-two check would not survive E19).
12. The deny readings shall not call `RulesPort.apply` or `legalMoves` (the apply budgets are unchanged).

## Simulator gate

Advisory, not CI, but **required before review**: run by phase 4 (verify), numbers pasted into the packet's
*Result* and the PR body. Script: `scripts/p114-sim.ts` (committed with this spec; read its header). Baseline
(below, raw JSON in [`data/P114-baseline/`](../../design/packets/data/P114-baseline/)) was run on main `8dd3b96`
with `ARM=main`, seeds 1–6, `TURNS=240`, six processes in parallel on the dev box.

Run, from the repo root, after phase 3 (24 runs; six at a time, ~7 min per batch):

```bash
VN=$(ls -d node_modules/.pnpm/vite-node@*/node_modules/vite-node/vite-node.mjs)
mkdir -p /tmp/p114
for arm in off on mixA mixB; do
  for s in 1 2 3 4 5 6; do SEED=$s TURNS=240 ARM=$arm node "$VN" scripts/p114-sim.ts > /tmp/p114/$arm-$s.json & done; wait
done
```

Baseline (pooled over seeds 1–6, or the mean of the six seeds):

| yardstick | baseline |
|---|---|
| lead ratio r10 / r20 / r30 / r40, mean of seeds | 1.418 / 1.708 / 2.380 / 2.908 |
| converted heads (bot heads lost to closes), pooled | 100 (of 653 born) |
| threat turns / denied / **denied by attack** / deniable by one attack, pooled | 3117 / 35 / **13** / 15 |
| attacks / 1v1 / losing, pooled | 129 / 20 / 23 |
| closes, pooled | 438 |
| secs per run, mean (6 parallel) | 404 |

Gate (every line must hold; a failed line is reported to Gilad, not tuned away):

| id | check | threshold |
|---|---|---|
| **S0** identity | `ARM=off` output equals the baseline JSON for each seed, every field except `arm` and `secs` | exact |
| **S1** the term fires | pooled `threatDeniedByAttack` of `on` | **> 13** |
| **S2** close losses | pooled `converted` of `on` | **≤ 110** (baseline 100, +10% noise allowance) |
| **S3** snowball | mean lead of `on` at r10 / r20 / r40 | **≤ 1.49 / 1.79 / 3.05** (baseline +5%) |
| **S4** not weaker | Σ final material of the P114 seats ÷ Σ final material of the weight-0 seats, pooled over `mixA` and `mixB`, seeds 1–6 (A/C/E in `mixA`, B/D/F in `mixB`; the mirror cancels seat bias, see the baseline's even share 0.437–0.612) | **≥ 0.95** |
| **S5** cost | mean `secs` of `on` ÷ mean `secs` of `off`, same batch size and machine | **≤ 1.15** |
| info | pooled `attackOneForOne`, `attackLosing`, `threatDenied`, `threatClosedNext`, `closes` of `on` vs baseline | report only (losing attacks are allowed, D1) |

Why these numbers: the baseline shows only ~15 positions per 1440 turns where one attack removes a pending close, so
self-play cannot show a large effect on the snowball. S1 proves the term acts; S2–S4 prove it does no harm; the
real test is Gilad's next playtest with the P113 export (which now stamps `denyClose`). If S1 fails while every
scenario is green, the term is correct but idle in self-play: report it and stop; do not raise `weight`.

## Implementation plan (phases 2–3, sized for one file at a time)

Each step ends with `pnpm verify` green before the next (a full run takes ~7 min; while iterating, run the touched
test files with `pnpm vitest run <path>`). Commit after every step. Do not edit a test to make code pass; a red
test that looks wrong is a question for the spec, written in the handoff.

**Phase 2 — red (test-author).** Write these files; every `describe` starts with its scenario id (`C1 …`, `E19 …`,
`I3 …`, `SCENARIOS.md 2 …`):

1. `packages/web/test/heuristic-deny-close.support.ts` — `denyBoard(id)` building every fixture above from the
   literal ids (two- and three-seat openings with groups and trails cleared); the E19 sweep boards; a spec oracle
   `specThreat`, `specRelief`, `specCredit` written from *Terms* only (import `homewardPath`, `loot`, `speed`,
   `leaderWeights`, `materialOf`, `shareValues`, and P85's test oracle `specInterceptOf`-style race from
   `tempo-race.support.ts`; never import `botDenyClose.ts` into the oracle).
2. `packages/web/test/heuristic-deny-close.core.test.ts` — C1–C12.
3. `packages/web/test/heuristic-deny-close.edge-cases.test.ts` — E1–E22.
4. `packages/web/test/heuristic-deny-close.invariants.test.ts` — invariants 1–12 (fast-check where the invariant
   ranges over inputs: map-order shuffles, `h` sweeps, random group placement of other seats).
5. `packages/byok-offer/test/heuristic-deny-close.offer.test.ts` — SCENARIOS.md 3 (builds G1/G6/G9/G11 from
   literals with `makeMatch` from `@conquarrow/geometry-tiling`; no import from `packages/web/test`).
6. `packages/online-api/test/heuristic-deny-close.scenarios.test.ts` — SCENARIOS.md 1, through the MCP door as
   `agent-context-v2.scenarios.test.ts` does (`@hochgi/test-kit`, store seeded with G6's state).
7. `packages/web/test/heuristic-deny-close.byok.test.ts` — SCENARIOS.md 2 (BYOK seat prompt for G6).
8. `packages/web/test/heuristic-deny-close.stamp.test.ts` — C13, E20–E22 (stamp, save round-trip, export).
9. Skeletons so the suite compiles and fails on behaviour, not imports: `botDenyClose.ts` with every export from
   *Module surface* throwing `new Error('P114: not implemented')`; `BOT_DENY_CLOSE` exported with the D6 values;
   `raceAgainst` exported; `'deny_close'` in `FindingKind`. Then run the new files and confirm every failure is
   the skeleton error or a wrong value, never a compile error.

**Phase 3 — green (coder), in this order:**

1. `botRivalry.ts`: `BotDenyClose`, `BOT_DENY_CLOSE` (D6).
2. `botTempo.ts`: rename nothing; add `export const raceAgainst = wonRace;` (or export `wonRace` under that name).
3. `botDenyClose.ts`: `pendingCloses` → `closeThreat` → `closeRelief` → `isDenial` → `closeReliefTags` →
   `denyCloseCredit`, exactly the *Terms* table. Spawner borders: build the set once per call from
   `state.spawners` and `geometry.borderArrows`. Walk `origin.players`; skip `me`; skip E with `T(origin, E) = 0`
   before touching `after` (D11).
4. `findings.ts`: `deny_close` push (D8) and the priority list (D9). Compute `T(state, E)` once per
   `collectFindings` call, before the step loop, only when `weight > 0`.
5. `botMission.ts`: the `onMissionStep` line (D10).
6. `botSearch.ts`: `liveCredit` adds `denyCloseCredit` (D7). No other edit.
7. `packages/byok-offer/src/prompt.ts`: tags in `annotateStep` (after `course.tags`) and the legend sentence (D12).
   `packages/byok-offer/tsconfig.json` and `packages/online-api/tsconfig.json`: add `../web/src/botDenyClose.ts`.
8. `matchLog.ts`, `localExport.ts`, `resume.ts`: `denyClose` in the stamp (D13).
9. If an **existing** test now fails, read why. Allowed fixes, nothing else: (a) a test that pins the exact legend
   text or a full offer snapshot gains the D12 sentence/tags; (b) a frozen pre-output pin (P85
   `p85-pre-outputs.json`, the P53/P110 head-to-head pins) is run with `BOT_DENY_CLOSE.weight = 0` in that test,
   as P110 did for P85 invariant 8 — and the handoff lists each such test. Any other existing failure: stop and
   write it in the handoff for review.

**Phase 4 — verify:** `pnpm verify`; `pnpm test:mutation:changed --tests heuristic-deny-close,findings.test,intercept-findings,heuristic-anti-snowball,heuristic-tempo-horizon`
(the full reaching set times out, as in P110; widen `--tests` until no changed line reports "no coverage");
`pnpm test:mutation:online-api` (online-api compiles the bot files); the simulator gate.

**If B1 (beam) stays red while every finding/credit scenario is green:** do not change weights or the search.
Record the plan the beam chose and both plans' scores in the handoff and stop for Gilad.

## Acceptance gates

- `pnpm verify` exits 0 (also run by the pre-push hook; never `--no-verify`).
- `pnpm test:mutation:changed` exits 0 on every changed line, in every package; exit 1 (nothing mutated / no test
  reaches) is a failure, extend `scripts/stryker-changed.mjs` scope as P110 did. Report the score **both with and
  without ignored mutants** (`stryker-changed: score` line plus the ignored count).
- Zero suppressions preferred. A suppression is allowed only when it holds as an invariant **for all inputs**, is
  scoped to the exact operand (one `// Stryker disable next-line <Mutator>: <reason>` on that operand, never a file
  or block), and the reason names the invariant. The reviewer judges each one.
- `pnpm test:mutation:online-api` reported against its baseline (P110: 80.42%).
- Every scenario id here has a test whose name starts with that id; every SCENARIOS.md `alt`/`opt` has a probed test.
- Simulator gate S0–S5 run and reported.
- Docs say **awaiting review** until Gilad accepts; the packet row in `02-work-packets.md` says so too.
