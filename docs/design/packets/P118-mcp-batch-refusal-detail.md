# P118 — A refused agent batch names the entry and the reason

> **Not a game-rule change.** Online-api, `byok-offer`, web BYOK seat, docs,
> tests. No `SPEC.md`, `contracts`, `rules-core`, `geometry-*`, movement, combat,
> match-log move line, infra or AWS change. No new `SPEC.md` §11 item. No new
> always-on cost.

**Status:** spec, awaiting review. **One decision is Gilad's** ([below](#open-decisions)); the spec is written so the refusal detail works under either answer.
**Depends on:** P92 (remote agent MCP), P108 / P109 (agent context v2, D7 one builder, D8 step objects), P117 (offer facts both seats share), `byok-batch-turn` invariants 2 and 3.
**Issue:** [#162](https://github.com/hochgi/conquarrow/issues/162) (first of the playtest-000007 series to touch the *reply* side; related #161 / #163 shipped as P117).
**Spec:** [mcp-batch-refusal](../../spec/mcp-batch-refusal/mcp-batch-refusal.md),
[core](../../spec/mcp-batch-refusal/mcp-batch-refusal.core.feature),
[edge cases](../../spec/mcp-batch-refusal/mcp-batch-refusal.edge-cases.feature),
[SCENARIOS.md](../../spec/mcp-batch-refusal/SCENARIOS.md).

## Problem

When an MCP `move` reply has an entry that is unknown or not legal at the
moment it is reached, the door voids the whole reply and answers with the fixed
string `an index is unknown or illegal now` (`mcp-door.ts:1338`). It names no
entry and no reason, and carries no offer. In online game 000007 the MCP agent
lost two full rounds this way; the likely cause is the stale-row trap that
`BATCH_RULE` already warns about. The BYOK seat has the mirror gap: it keeps the
legal prefix (`byokBot.ts:433-503`) but its model is never told which entry
failed. `BATCH_RULE` says "one that is not legal then spoils the reply", which
is false for BYOK today.

## Decisions

1. **One pure explainer.** `@conquarrow/byok-offer` gains `explainRefusal`
   (offer, position at the entry, entry → `RefusalDetail`) and `formatRefusal`
   (`RefusalDetail`, outcome → one sentence). Closed code set: `unknown_row`,
   `end_turn_row`, `rejected` (the engine's own `ContractViolation` message,
   verbatim and clipped), `not_offered` (defensive), `match_over`
   (decision 2 only). Detail carries the zero-based entry index, the reply
   length, the entry as submitted, the resolved step, code, reason and an
   optional stale-row hint (integer entry at position ≥ 1).
2. **Identical context by construction.** The MCP `error` text, the MCP
   `refused` JSON, the BYOK next-prompt head line (`Your last reply: …`, a new
   `OfferAbout.refusal`) and BYOK `lastError` all come from `formatRefusal`.
   `explainRefusal` only reads: no store write, no log append, no `advance`
   ([#165](https://github.com/hochgi/conquarrow/issues/165)'s dry run reuses it
   and inherits the same purity rule).
3. **Neutral `BATCH_RULE`.** One shared constant, true of both seats and both
   options: "Every entry is checked when it is reached. The first one that is not
   legal stops the reply there: the answer names it, says why, and says what was
   applied."
4. **Bounded echo.** Agent-typed ids and engine text are clipped to named
   presentation caps (`REFUSAL_ID_CAP`, `REFUSAL_TEXT_CAP`), one line, no CR/LF.
   Not balance values.
5. **Unchanged:** `reply is not usable`, not-your-turn, game-over, lost-write
   answers; which entries are legal; the offer rows; BYOK's prefix semantics and
   its greedy fallback on an empty prefix.

## Open decisions

1. **MCP atomic or legal prefix? (Gilad)** Recommendation **(a) keep MCP
   atomic, name the entry**; revisit (b) after playtests with named reasons.
   Reasons: the observed harm is a *blind* refusal, which naming fixes; atomic
   gives a hard "nothing happened" guarantee free models can rely on; the
   server was deliberately not made the web loop; (b) is a small later switch
   (outcome sentence, one version bump, attach the offer). Full table in the
   spec. (c) BYOK atomic: not recommended, not specced. No option can make an
   empty-prefix refusal match BYOK, because an agent seat is never driven by the
   heuristic chooser.
2. **A step after an entry that already won the game.** Today the door voids
   the whole winning reply (read from `movement.ts:473` and `mcp-door.ts:1404`,
   not yet exercised end to end); BYOK stops quietly. Recommendation: ignore the
   trailing entries on both seats (`@d2-ignore`); alternative `match_over`.
3. **Log refused batches?** Defer to a follow-up issue. `parseLogLine`
   (`game-log.ts:75-77`) treats any unknown line key as a bare move, so a new
   `agentRefusal` line would corrupt replay unless it learns it. Not in this
   packet.

## Scope

**In:** `packages/byok-offer/src/refusal.ts` (new), `index.ts`, `prompt.ts`
(`BATCH_RULE`), `about.ts` (`OfferAbout.refusal`, `aboutHeadLines`);
`packages/online-api/src/mcp-door.ts` (`applyPrefix`, the `move` answer);
`packages/web/src/byokBot.ts` (`applyMappedPrefix` / `afterPrefix`, `lastError`);
spec amendments below; this packet; `docs/design/02-work-packets.md`,
`docs/design/backlog.md`. Tests: `packages/byok-offer`, `packages/online-api`,
`packages/web`. Existing tests that pin the old string and must be rewritten with
the code: `packages/online-api/test/agent-context-v2.scenarios.test.ts` (6a, the
two `an index is unknown or illegal now` expectations),
`packages/online-api/test/remote-agent-mcp.edge-cases.test.ts` (`A bad index …`,
`A legal index followed by an illegal one …`).

**Docs amended when an option is accepted:** `remote-agent-mcp` invariant 10 and
the "all or nothing" paragraph and SCENARIOS 10; `agent-context-v2` D8 bullet
"The door is still all or nothing", SCENARIOS 6a / 6b and its scenarios;
`byok-batch-turn` (the model-visible text only). Each carries an "Amended by
P118" note now so a reader of the old text is pointed here.

**Out:** `reply is not usable` naming the bad entry (same shape, not filed), a
refusal log line, a dry run (#165), the enemy-move feed (#164), life-line tags
(#166), `contracts`, `rules-core`, `geometry-*`, any deploy.

## Verification

`pnpm verify`; `pnpm test:mutation:changed`; reviewer reads spec ↔ tests ↔ code,
every `SCENARIOS.md` path and every suppression. Report the Stryker score with
and without ignored mutants. PR `🤖:`. No §11, ADR or SPEC edit. Docs say
"awaiting review" until Gilad accepts.
