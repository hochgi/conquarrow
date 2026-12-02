# P110 handoff — heuristic AI resists the leader snowball

> Keep this file current with every commit. In-repo copy: `docs/design/packets/P110-handoff.md`.
> Anyone (opencode) can continue from it.

## Goal
Gilad's 6-way match (notes: `/workspace/conquarrow-notes/match-analysis-2026-11-26.md`): once the human leads on shares
it is a snowball grind; the heuristic seats keep hitting each other and value a 1/12 share like a 1/3 share.
Make the heuristic seat (packages/web bot code only — **no rule change**) resist the leader.
Branch `p110-ai-anti-snowball` from `hochgi/main` `5dec731` (P109). Push the feature branch to `hochgi` only. Ship is PR #146, squash-merged after CI is green.

## Scope, in order (stop at a coherent boundary)
1. Leader weighting in `botEvaluate.ts:evaluate` (enemy terms weighted per seat by material lead) and the
   same weight on `findings.ts` cut/attack rewards; strength-weighted (force-weighted) share valuation.
2. Attack odds check in `findings.ts` 'attack' (fight is deterministic: only offer it when it lands).
3. Stack (conversion) risk — only if cheap. Otherwise backlog.

## Decisions (draft, see spec `docs/spec/heuristic-anti-snowball/`)
- D1 Material of seat p = the evaluate own-side weights: `120·heads + 25·territory + 100·shareValue`. No new constant.
- D2 Share value = Σ owned spawner-border arrows × blend(1, force(v)/meanForce), meanForce = mean force of the
  spawners on this board (read from `state.spawners`, never `SPAWNER_BANDS`). Blend = `BOT_RIVALRY.shareForce` (1 = by force).
- D3 Leader weight raw_e = 1 + leaderPull·max(0, m_e/mean_live − 1); weights normalised over live enemies so Σw = #live enemies.
  One enemy ⇒ w = 1 (two-seat play keeps today's pressure). leaderPull in `BOT_RIVALRY` (bot weight, not a balance value).
- D4 Weights are read from the evaluated state (evaluate has no root); deterministic, iteration through `state.players`.
- D5 Findings: cut/attack reward × w(victim) (cut: max over shortened trails).
- D6 `attackOdds`: attack finding only when the fight lands OR the defender's seat lost more heads than ours (2-for-3 mutual wipe pays; 1-for-1 trade doesn't).
- Never hardcode balance values (forces, R, dominationN): read config/state.

## Current step
- [x] Branch + this handoff (commit 1).
- [x] Spec `docs/spec/heuristic-anti-snowball/` (md + core/edge features).
- [x] Tests `packages/web/test/heuristic-anti-snowball.{test,support}.ts` (one describe per scenario id).
- [x] Code: `botRivalry.ts` (BOT_RIVALRY, shareValues, materialOf, leaderWeights), `botEvaluate.ts:evaluate` weighted
      enemy terms + 5th arg `rivalry`, `findings.ts` cut/attack × weight + attack must land. botRivalry added to
      byok-offer + online-api tsconfig includes (they compile the bot files). P85 invariant 8 now pins evaluate under the
      legacy rivalry `{0,0,false}`.
- [x] Sim A/B done: `docs/design/packets/data/P110-sim-summary.md` (leader-directed damage 36.7% → 51.7%; r40 lead mean 3.27 → 2.72, 2 of 3 seeds better).
- [x] Docs: packet `P110-ai-anti-snowball.md`, 02-work-packets row, backlog (lump exposure, tune BOT_RIVALRY, rules levers).
- [x] `pnpm verify` green (pre-push hook on commit 8fca9c7).
- [x] Self-review round 1 fixes: attack gate → exchange odds (`attackPays`), dropped the equivalent `enemies.length < 2` branch,
      cutVictimWeight walks the weights map (enemies only), shareValues keys exactly the seats (E10, was red), tests C6/E10.
- [x] `scripts/stryker-changed.mjs --tests a,b` narrows the reaching tests (the full set's dry run timed out at 5 min: heuristic sweeps).
- [x] Round-1 mutation fixes: attack odds = exchange only (`attackPays`: defender seat loses more heads than ours);
      `enemyTotals` exported (whole counts per seat, then weighted sum in players order → bit-identical across map orders);
      spawners walked by `compareVertices` (rules-core), border walk is a bag; tests E11–E13, D7 pin.
- [x] Scoped mutation: `pnpm test:mutation:changed --tests heuristic-anti-snowball,findings.test,intercept-findings`
      → 100.00% (126/126), 2 ignored (ObjectLiteral, config-excluded) → 98.4% counting ignored. No suppressions.
- [x] Sim new arm re-run (`analysis/p110/new-*.json`; the earlier land-only arm kept as `newland-*`).
- [x] Hand mutants (5, all killed), round-2 self-review (comment fixes), packet Result updated (new arm 53.3%), pr-p110.md, STATUS.md.
- [x] online-api mutation: 80.42% package (baseline 80.20%), 60.3% with ignored; no online-api source changed.
- [x] Final push. Phase 4 verify passed (126/126, ignored 2). Phase 5 review approved. Shipping as #146.

## Gate commands
```
export COREPACK_HOME=/home/box/.cache/corepack
pnpm verify                      # typecheck + lint + tests (pre-push hook runs it too, ~7 min)
pnpm test:mutation:changed --tests heuristic-anti-snowball,findings.test   # full reaching set times out; report score with AND without ignored mutants
pnpm test:mutation:online-api    # online-api compiles the bot files (tsconfig include changed), so run it
pnpm bots                        # advisory bot-vs-bot table
```

## Review rules (mandatory)
- A green verify + 100% Stryker is NOT a review.
- Not a protocol packet (no HTTP/WS/MCP change) → no SCENARIOS.md; every spec branch (feature scenario) has a named test.
- Zero suppressions preferred; any suppression must hold for ALL inputs, operand-scoped, justified.
- Hand-check key mutants. Adversarial self-review, then re-run gates.
- Docs say "awaiting review". Write `/workspace/conquarrow-notes/pr-p110.md`, update `issues-draft/STATUS.md`.
