# P114 handoff — heuristic values attacks that deny an enemy close

> Keep this file current with every commit. Notes copy: `/workspace/conquarrow-notes/p114-handoff.md`.
> Anyone (OpenCode) can continue from it.

## Goal
Issue [#149](https://github.com/hochgi/conquarrow/issues/149): value a step (usually a losing attack) that takes away
an enemy's next-turn close, as a general scoring term, never a gate. Heuristic seat only — **no rule change**.
Branch `p114-deny-close-spec` from `upstream/main` `8dd3b96`, pushed to `upstream` (hochgi/conquarrow). No PR yet.

## State
- [x] Phase 1 — spec author (this branch): overview, core/edge features, SCENARIOS.md, packet doc, index row,
      baseline sim on main (seeds 1–6) and `scripts/p114-sim.ts`. **Status: awaiting review** by Gilad.
- [ ] Phase 2 — red (test-author).
- [ ] Phase 3 — green (coder).
- [ ] Phase 4 — verify, mutation, simulator gate, PR.

## Read first
- Spec: `docs/spec/heuristic-deny-close/heuristic-deny-close.md` — Terms, D1–D15, *Module surface*, *Fixtures*
  (every number is exact and was computed on main with a probe; tests pin them), invariants 1–12, *Simulator gate*,
  *Implementation plan* (file-by-file, in order), *Acceptance gates*.
- `docs/spec/heuristic-deny-close/heuristic-deny-close.core.feature` (C1–C13), `.edge-cases.feature` (E1–E22),
  `SCENARIOS.md` (3 diagrams, 7 alt branches).
- Packet: `docs/design/packets/P114-deny-close.md`. Baseline: `docs/design/packets/data/P114-baseline.md`.

## Resume in OpenCode
Next stage: **phase 2 (red, @test-author)**, after Gilad accepts the spec (or answers the open questions below).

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

## Open questions for Gilad
1. Defaults `weight 0.5`, `delayOnly 0.25` — acceptable starting point? (Weight 0 is the old seat.)
2. A pure delay (no follow-up) is only beam credit, never a greedy/agent finding. Agree?
3. In `chooseMove` a cut outranks a denial (G6: the cut is played though the attack denies a bigger close). Keep,
   or rank `deny_close` above `cut`?

## Probes (not in repo)
`/workspace/conquarrow-notes/analysis/p114/` — fixture probes and outputs (`fixtures-literal.out`,
`fixtures-beam.out`), baseline JSONs.
