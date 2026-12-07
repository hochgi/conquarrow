# P114 handoff — heuristic values attacks that deny an enemy close

> Keep this file current with every commit. Notes copy: `/workspace/conquarrow-notes/p114-handoff.md`.
> Anyone (OpenCode) can continue from it.

## Goal
Issue [#149](https://github.com/hochgi/conquarrow/issues/149): value a step (usually a losing attack) that takes away
an enemy's next-turn close, as a general scoring term, never a gate. Heuristic seat only — **no rule change**.
Branch `p114-deny-close-spec` from `upstream/main` `8dd3b96`, pushed to `upstream` (hochgi/conquarrow). Merged in PR #155 (2026-12-06).

## State
- [x] Phase 1 — spec author (this branch): overview, core/edge features, SCENARIOS.md, packet doc, index row,
      baseline sim on main (seeds 1–6) and `scripts/p114-sim.ts`. **Status: awaiting review** (Gilad's 2026-12-06
      answers on D6/D8/D9 unblock phase 2; formal review of the rest is still pending).
- [x] Phase 2 — red (test-author). Suite compiles; failures are missing behaviour
      (`P114: not implemented`, missing `deny_close` / tags / stamp, or the pre-P114
      chooser). **Status of the spec stays awaiting review.**
- [x] Phase 3 — green (coder). `pnpm verify` exits 0 (9671 passed, 1 skipped). C12 (B1) green.
      No weight tuning, no suppressions, no existing-test edits. Spec status stays **awaiting review**.
- [x] Phase 4 — verify, mutation, simulator gate (all pass; see *Phase 4 result*).
- [x] Phase 5 — review: ship-ready, no must-fix kickbacks; all 5 suppressions accepted. Three text-only
      should-fixes applied before merge (SCENARIOS delay wording, one suppression comment clause, stale
      spec header). Spec status stays **awaiting review** until Gilad accepts.

## Read first
- Spec: `docs/spec/heuristic-deny-close/heuristic-deny-close.md` — Terms, D1–D15, *Module surface*, *Fixtures*
  (every number is exact and was computed on main with a probe; tests pin them), invariants 1–12, *Simulator gate*,
  *Implementation plan* (file-by-file, in order), *Acceptance gates*.
- `docs/spec/heuristic-deny-close/heuristic-deny-close.core.feature` (C1–C13), `.edge-cases.feature` (E1–E22),
  `SCENARIOS.md` (3 diagrams, 7 alt branches).
- Packet: `docs/design/packets/P114-deny-close.md`. Baseline: `docs/design/packets/data/P114-baseline.md`.

## Resume in OpenCode
Next stage: **phase 5 (review)**, then PR. Phase 4 gate passes (see *Phase 4 result* below).
Do not retune `BOT_DENY_CLOSE`. The spec status stays **awaiting review**.

```sh
cd /workspace/conquarrow && git fetch upstream && git checkout p114-deny-close-spec && git pull
export COREPACK_HOME=/home/box/.cache/corepack
# in OpenCode:
/spec-to-ship docs/design/packets/P114-deny-close.md     # resume at phase 2; phase 1 is done
```

Rules for the next stages (from the spec):
- Write the tests in the spec's *Implementation plan* phase 2 list; every test name starts with its scenario id.
  Skeletons throw `P114: not implemented`; failures must be behaviour, never compile errors.
- Never edit a test to make code pass. Existing-test failures: only the two allowed fixes in plan step 9;
  anything else, stop and write it here.
- If B1 (beam) stays red with every finding/credit scenario green: do not tune; record both plans' scores here.
- Weights only in `BOT_DENY_CLOSE` (`botRivalry.ts`); never hardcode balance values.

Commands:
```sh
pnpm vitest run packages/web/test/heuristic-deny-close.core.test.ts   # while iterating
pnpm verify                                                           # every step; pre-push hook runs it (~7 min). Never --no-verify.
pnpm test:mutation:changed --tests heuristic-deny-close,findings.test,intercept-findings,heuristic-anti-snowball,heuristic-tempo-horizon
pnpm test:mutation:online-api                                         # baseline 80.42% (P110)
# simulator gate (~7 min per batch of 6, 8 cores):
VN=$(ls -d node_modules/.pnpm/vite-node@*/node_modules/vite-node/vite-node.mjs); mkdir -p /tmp/p114
for arm in off on mixA mixB; do
  for s in 1 2 3 4 5 6; do SEED=$s TURNS=240 ARM=$arm node "$VN" scripts/p114-sim.ts > /tmp/p114/$arm-$s.json & done; wait
done
```
Mutation report: give the score both with and without ignored mutants; every Stryker suppression must hold for all
inputs and be scoped to the exact operand (one `// Stryker disable next-line <Mutator>: <invariant>`).

## Baseline (main 8dd3b96, seeds 1–6, 240 turns)
Converted 100 · born 653 · closes 438 · attacks 129 (1-for-1 20, losing 23) · threat turns 3117 · denied 35 ·
denied by attack 13 · deniable by one attack 15 · closed next 394. Mean lead r10/r20/r30/r40 1.418 / 1.708 / 2.380 /
2.908. Mean 404 s per seed. Seeds 1–3 reproduce P110's recorded leads.

Gate: S0 `off` = baseline exactly; S1 denied-by-attack (`on`) > 13; S2 converted ≤ 110; S3 lead r10/r20/r40 ≤
1.49 / 1.79 / 3.05; S4 mixA+mixB strength ratio ≥ 0.95; S5 secs on/off ≤ 1.15.

## Phase 2 result (red)

Fixture oracle (`assertFixtureOracle`) reproduces every Fixtures-table number on the literal boards, including
G7 within 1e-4 (551.552063…, 100.825467…, 652.377531…) and the E19 sweep (relief exactly at h = 2, 4, 8, 16).
Pre-P114 `chooseMove` / `chooseTurnBeam` on G1, B1, G8, G11 match the table. C12 is red because B1's beam is
still `-2,4,0→-1,4,2×2, -1,4,2→-1,3,0×2, endTurn`.

Green on purpose (already true, must stay true): E18 (apply counts), E20–E21 (a save without a numeric
`denyClose` keeps the rest), I1 chooser identity under `weight: 0`, I12 (the skeleton does not mention
`RulesPort`), SCENARIOS.md 1 `none`. Web has no fast-check; invariants 5/9/11 sweep the named ranges
exhaustively. I1 does not re-run the P85/P110 beam suites — those pins are phase 3 step 9, with `weight: 0`.

`botDenyClose.ts` is on the byok-offer and online-api `include` lists so the offer test typechecks. That is
plan step 7's include, done now; no production wiring.

### Spec gap (diagram 1 delay vs the offer's `cut` tag)

SCENARIOS.md 1 delay says the rows `-2,5,0 → -1,5,0` ×1 and ×2 "tags include cut and delays_close:A".
The offer's `cut` tag means the exit lies on an enemy trail (`prompt.ts` `cutOrNearTrailTags`). Those exits
are `-1,5,0`, which is not on A's trail, so the rows are `tags=homeward,near_trail:A` today. Findings still
classify the step as `cut` (`isCutMove`). The Fixtures table only requires `delays_close:A`. The delay test
asserts that tag and does not require the offer `cut` tag — a correct phase 3 (append deny tags, do not
retcon `cut`) would otherwise stay red. Reviewer: confirm the diagram's `cut` is loose language.

## Phase 3 result (green)

`pnpm verify` (2026-12-06) exits **0**. Typecheck passed. Lint passed (warnings only, all pre-existing;
none in the new `botDenyClose.ts` functions). Tests: 9671 passed, 1 skipped, 0 failed.

Targeted P114 suites (core, edge, invariants, stamp, byok, byok-offer offer, online-api scenarios):
72/72 green, including C12 (`chooseTurnBeam` on B1 contains `-2,4,0→-1,4,0×1`). No weight tuning.

**C2 test-fix kickback (test-author, not a production change).** The first C2 assertion checked the whole
offer for `denies_close:`. D12's legend, which SCENARIOS.md 1/2 require once, contains
`denies_close:<seat>`. Test-author scoped the negative assertions to offer rows (lines starting with `[`).
G5's rows stay untagged. Coder did not edit that test; the scope fix is in this commit because it landed
in the working tree before the phase-3 commit.

Step 9 existing-test fixes: **none**. No suppressions. Mutation not run (phase 4). Simulator gate not run
(phase 4).

SCENARIOS.md 1 delay: offer `cut` tag left as exit-on-enemy-trail. Delay rows get `delays_close:A` only.
The delay scenario test passed. Reviewer: confirm the diagram's `cut` is loose language.

Hotspot, not extracted: `collectFindings` was already over the complexity budget; the new denial is a
helper call, not a rewrite. `onMissionStep` was already over 12 and grew by one `if`.

## Phase 4 result (verify + mutation + simulator gate)

Verifier (read-only, re-run at HEAD `6a338c5`): `pnpm verify` exits **0** (360 files, 9683 passed,
1 skipped). `pnpm test:mutation:changed --tests heuristic-deny-close,findings.test,intercept-findings,heuristic-anti-snowball,heuristic-tempo-horizon`
exits **0**: score **100.00% (147/147 detected; ignored 38)** — with ignored in the denominator
**79.46% (147/185)**. Round-trip kickbacks closed on the way: C2 row-scope test fix (test-author),
I12 scan made Stryker-scaffolding-proof (`870b47b`), 30 survivors killed by spec-implied tests plus
5 scoped `// Stryker disable next-line ConditionalExpression` comments covering 9 mutants
(`dc82b28`; reviewer judges each), I9 wrapper `this` typing (`6a338c5`). No production behaviour
changed in the kickback rounds; step-9 existing-test fixes: none.

`pnpm test:mutation:online-api` (whole-package baseline, reported not gated): **80.64%**
((3108 killed + 21 timeout) / (5170 − 1290 ignored)), vs P110 baseline 80.42%.

Simulator gate (24 runs, seeds 1–6, 240 turns, arms off/on/mixA/mixB; this Mac, 18 cores):
**S0–S5 all pass.** S0 `off` equals the baseline JSON on every seed (all fields except `arm`/`secs`).
S1 `on` denied-by-attack **15 > 13**. S2 `on` converted **74 ≤ 110** (baseline 100). S3 `on` mean
lead r10/r20/r40 **1.418 / 1.655 / 2.772** ≤ 1.49 / 1.79 / 3.05. S4 mix strength ratio
**0.9625 ≥ 0.95** (211810 / 220071). S5 mean secs on/off **247.2 / 231.3 = 1.068 ≤ 1.15**.
Info, `on` vs baseline: attacks 128 (129), 1-for-1 21 (20), losing 23 (23), threat turns 3231
(3117), denied 35 (35), deniable-by-attack 10 (15), closed-next 429 (394), closes 462 (438).
Raw JSONs from this run are in the operator's temp dir, not the repo.

## Resolved 2026-12-06 (Gilad: leave weights tunable and refine as we playtest)
No open product questions remain. The three that were held for Gilad are now decisions (see the spec D6, D8, D9):
1. `BOT_DENY_CLOSE = { weight: 0.5, delayOnly: 0.25 }` are provisional starting values, explicitly tunable config
   (never hardcoded in the logic), to be refined via playtests over time. Phases 2–4 do not retune them.
2. A pure delay (no follow-up) stays beam-credit only, never a greedy or agent finding — the spec default for now,
   revisited in playtests.
3. Keep `cut` ranked above `deny_close` in `chooseMove` (G6 unchanged) — the spec default for now, revisited in
   playtests.

## Probes (not in repo)
`/workspace/conquarrow-notes/analysis/p114/` — fixture probes and outputs (`fixtures-literal.out`,
`fixtures-beam.out`), baseline JSONs.
