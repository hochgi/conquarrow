# P118 — A refused agent batch names the entry and the reason

> **Not a game-rule change.** Online-api, `byok-offer`, web BYOK seat, docs,
> tests. No `SPEC.md`, `contracts`, `rules-core`, `geometry-*`, movement, combat,
> match-log move line, infra or AWS change. No new `SPEC.md` §11 item. No new
> always-on cost.

**Status:** spec, awaiting review. **All three decisions are decided (2026-12-10, Gilad)** ([below](#decisions-2026-12-10-gilad)).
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
   verbatim and clipped), `not_offered` (defensive). Detail carries the zero-based entry index, the reply
   length, the entry as submitted, the resolved step, code, reason and an
   optional stale-row hint (integer entry at position ≥ 1).
2. **Identical context by construction.** The MCP `error` text, the MCP
   `refused` JSON, the BYOK next-prompt head line (`Your last reply: …`, a new
   `OfferAbout.refusal`) and BYOK `lastError` all come from `formatRefusal`.
   `explainRefusal` only reads: no store write, no log append, no `advance`
   ([#165](https://github.com/hochgi/conquarrow/issues/165)'s dry run reuses it
   and inherits the same purity rule).
3. **Neutral `BATCH_RULE`.** One shared constant, true of both seats: "Every entry is checked when it is reached. The first one that is not
   legal stops the reply there: the answer names it, says why, and says what was
   applied."
4. **Bounded echo.** Agent-typed ids and engine text are clipped to named
   presentation caps (`REFUSAL_ID_CAP`, `REFUSAL_TEXT_CAP`), one line, no CR/LF.
   Not balance values.
5. **Unchanged:** `reply is not usable`, not-your-turn, game-over, lost-write
   answers; which entries are legal; the offer rows; BYOK's prefix semantics and
   its greedy fallback on an empty prefix.

## Decisions (2026-12-10, Gilad)

1. **MCP stays atomic (option a).** A refused MCP `move` reply changes nothing
   (state, version, log) and the answer names the entry, the reason and that
   nothing was applied. Option (b), MCP applying the legal prefix like BYOK, was
   rejected: it would reverse the documented "all or nothing" rule of
   remote-agent-mcp and remove the "nothing happened" guarantee. BYOK keeps its
   legal-prefix behaviour, and the refusal text still says what was applied for
   each seat.
2. **Entries after an entry that ends the match are ignored on both seats,**
   whoever wins, including a move by which the mover loses and another player
   wins. The ending entry and the ones before it stand. The result text says
   the match ended at entry N and which later entries were ignored; it is not an
   error. Today the MCP door voids the whole winning reply (read from
   `movement.ts:473` and `mcp-door.ts:1404`); BYOK already stops quietly
   (`byokBot.ts:444`).
3. **No refusal logging.** The game/match log is for replays and stays
   separate. Applicative / audit / event logging is tracked in a separate issue,
   [#173](https://github.com/hochgi/conquarrow/issues/173), **not building
   yet, cost-sensitive**. `parseLogLine` (`game-log.ts:75-77`) parses any unknown
   line key as a bare move, so a new record type in the game log would corrupt
   replay.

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

**Docs to amend when the spec is accepted** (MCP stays atomic, so remote-agent-mcp invariant 10 is reworded, not reversed; the ignored-trailing-entries rule is added): `remote-agent-mcp` invariant 10 and
the "all or nothing" paragraph and SCENARIOS 10; `agent-context-v2` D8 bullet
"The door is still all or nothing", SCENARIOS 6a / 6b and its scenarios;
`byok-batch-turn` (the model-visible text only). Each carries an "Amended by
P118" note now so a reader of the old text is pointed here.

**Out:** `reply is not usable` naming the bad entry (same shape, not filed),
any refusal, audit or event logging (separate issue #173, not building yet), a dry run (#165), the enemy-move feed (#164), life-line tags
(#166), `contracts`, `rules-core`, `geometry-*`, any deploy.

## Verification

`pnpm verify`; `pnpm test:mutation:changed`; reviewer reads spec ↔ tests ↔ code,
every `SCENARIOS.md` path and every suppression. Report the Stryker score with
and without ignored mutants. PR `🤖:`. No §11, ADR or SPEC edit. Docs say
"awaiting review" until Gilad accepts.
