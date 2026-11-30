# P109 handoff — agent context v2, rest of #123

> Keep this file current with every commit (a copy is in-repo at
> `docs/design/packets/P109-handoff.md`). Anyone (opencode) can continue from it.

## Goal
Finish issue #123 (draft `/workspace/conquarrow-notes/issues-draft/06-agent-context-v2.md`) after P108 (merged `e82cee1`, follow-up `06d5ea9`).
Branch `p109-agent-context-rest` from upstream/main `06d5ea9`. Push after every commit: `git push upstream p109-agent-context-rest`. No PR, no merge.

## Scope, in priority order (stop at a coherent boundary)
1. **Core — one reply may walk the same stack more than once.** Gilad's example: a 4-stack on its own tile at the enemy edge with 3 steps; a full circle returns to the same tile, so it must step out, trail through enemy ground, and step back to close. Must be identical on MCP and BYOK.
2. Closing-path hint per exposed tip / outward step (exit sequence + step count).
3. Reason line for stuck tips ("lone head can't attack", "self-convert refused").
4. Drop or trim `STATE_JSON` (dominationN/streaks already in the P108 starvation line).

## Decisions
- D1 (protocol). A reply's `moves` entries are either an **integer** (a row of the offer the reply answers, as today) or a **step object** `{"from": "<arrow id>", "exit": "<arrow id>", "count": n}`. Each entry is resolved **when it is reached**, against the position at that moment: an integer maps to the offer row, then (like an object) must be a legal step of the current position (`rules.legalMoves`). So a stack can be walked on from where it landed by naming the landing arrow as `from`. The engine's own legality (the stack's allowance minus spent) is the budget; nothing new is invented.
- D1b. Door stays all-or-nothing; BYOK keeps the legal prefix and falls back (unchanged).
- D1c. The log's `agentReply.moves` stores the raw entries (integers and objects); `resolved` already stores the applied steps.
- D1d. `move.inputSchema.moves.items` = `oneOf: [integer ≥ 0, object {from, exit, count}]`.
- D1e. Agents learn landing-arrow exits from the closing-path hint (scope 2) — rows/hints print exit ids. Until scope 2 ships, an agent can still chain toward arrows it sees in rows / `board`.
- Note: the pre-push hook runs `pnpm verify`, so a red-test commit cannot be pushed alone; it goes up with the next green commit.
- Never hardcode balance values; read config/rules.

## Current step
- [x] Branch + this handoff (commit 1).
- [x] Spec D8/E7 + SCENARIOS 6 (commit c3c6382), then a review kickback rewrote section 6 into 6a (door, all or nothing) and 6b (BYOK: empty prefix greedy-falls-back; nonempty prefix is kept and re-prompts). Integer-only sentences amended to D8's oneOf.
- [x] Red tests: `packages/byok-offer/test/agent-context-v2.multi-walk.test.ts`.
- [x] Code (core): byok-offer `parse.ts` (`ReplyEntry`, `replyEntries`, `resolveEntry`; `ParsedMoveBatch.indices` → `entries`), new BATCH_RULE; door `applyPrefix` + schema `oneOf`; web `applyMappedPrefix`; contracts `AgentReplyEntry`; export keeps step objects.
- [x] Verify passed after parser survivor kickback: `stryker-changed: score 100.00% (56/56 detected; ignored 38)` at `4e8d728`. No new suppressions.
- [x] Test-author covered every SCENARIOS 6a/6b alt (`1a374ad`). BYOK probes `fetchImpl`.
- [x] Gates, re-run after that commit: `pnpm verify` exit 0 (337 files, 9348 passed, 1 skipped). `stryker-changed: score 100.00% (56/56 detected; ignored 38)`. No new suppressions. Reviewer subagent could not run (credits); orchestrator checked the diagram tests against §6.
- [ ] Ship: PR, CI, squash-merge. Then scope 2 (closing-path hint), 3 (stuck reason), 4 (STATE_JSON).

## Gate commands
```
export COREPACK_HOME=/home/box/.cache/corepack
pnpm verify                      # typecheck + lint (17 warnings baseline) + tests
pnpm test:mutation:changed       # must be 100% or justified operand-scoped suppressions
pnpm test:mutation:online-api    # 0 survivors on changed lines: python3 /tmp/onchanged.py (diff vs upstream/main)
```
Pre-push hook re-runs verify (~7 min).

## Review rules (mandatory)
- SCENARIOS.md: every alt/opt branch has a test named with the diagram number.
- Report both mutation scores (changed-lines and online-api package).
- Zero suppressions, or justified operand-scoped ones that hold for ALL inputs.
- Hand-check key mutants. Adversarial self-review, then re-run gates.
- Packet/docs say "awaiting review". Write `/workspace/conquarrow-notes/pr-p109.md`, update `issues-draft/STATUS.md` and the draft 06 header.
