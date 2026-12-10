# mcp-batch-refusal — a refused batch names the entry, the reason, and what was applied

**Packet:** [P118 — A refused agent batch names the entry and the reason](../../design/packets/P118-mcp-batch-refusal-detail.md)
**Issue:** [#162](https://github.com/hochgi/conquarrow/issues/162)
**Related:** [#161](https://github.com/hochgi/conquarrow/issues/161) / [#163](https://github.com/hochgi/conquarrow/issues/163) (merged as P117), [#165](https://github.com/hochgi/conquarrow/issues/165) (dry run, reuses this explainer)
**Amends:** [remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md) invariant 10 and the "all or nothing" paragraph, [agent-context-v2](../agent-context-v2/agent-context-v2.md) D8 and SCENARIOS 6a / 6b, [byok-batch-turn](../byok-batch-turn/byok-batch-turn.md) (only the text the model sees; the apply semantics stay)
**Features:** [core](./mcp-batch-refusal.core.feature) · [edge cases](./mcp-batch-refusal.edge-cases.feature) · [message flows](./SCENARIOS.md)

**Status:** spec, **awaiting review** until Gilad accepts. **Decisions (2026-12-10, Gilad):** MCP stays **atomic** (option a); entries after an entry that ends the match are **ignored on both seats**; no refusal logging is built, and an audit log is tracked separately ([Decisions](#decisions-2026-12-10-gilad)). No decision is open.

**No game rule.** Nothing is owed to SPEC §11. `apply`, `legalMoves`, `contracts` and the match log's move lines are read, never changed. If this disagrees with SPEC.md, SPEC wins.

## Purpose

When an agent's `move` reply has an entry that is unknown or not legal at the moment it is reached, the MCP door answers with one fixed string and no hint which entry failed or why. A BYOK seat is worse off in a different way: it silently keeps the legal prefix and re-prompts, and the model is never told which entry failed (the reason lives only in the telemetry field `lastError`). In online game 000007 the MCP agent lost two full rounds to this against a snowballing opponent.

This packet adds one pure explainer, in `@conquarrow/byok-offer`, that turns "entry k of the reply did not apply" into a structured detail plus one sentence. The MCP door and the BYOK seat both build that sentence from that one function, so identical context holds by construction ([agent-context-v2 D7](../agent-context-v2/agent-context-v2.md)). It does not change which entries are legal.

## What exists today (grounded in `upstream/main` @ `5c9c5da`)

| Seat | Behaviour on a bad entry | Where | What the agent or model is told |
|---|---|---|---|
| **MCP door** | **Atomic.** The first entry that does not resolve or is not legal now voids the whole reply. State, version and log stay unchanged. | `applyPrefix` `packages/online-api/src/mcp-door.ts:1393-1412` returns `undefined`; the caller answers at `:1336-1339` | `{ error: 'an index is unknown or illegal now', stop: false }`, `isError: true`, no offer, no entry, no reason |
| **BYOK seat** | **Legal prefix kept.** The failing entry and everything after it is dropped. A nonempty prefix re-prompts from the post-prefix state (or forces `endTurn` when no step remains). An **empty** prefix falls back to the greedy heuristic for the rest of the seat-turn. `endTurn` is ignored while a tail is illegal. | `applyMappedPrefix` `packages/web/src/byokBot.ts:433-458`, `afterPrefix` `:476-` (`:490-503` empty prefix), loop `:591-` | Nothing about the failure. `lastError = "illegal tail indices: …"` (`:485`) goes to telemetry only; the next prompt has the new offer and no explanation |
| **Both** | Same text: `BATCH_RULE` (`packages/byok-offer/src/prompt.ts:41`) says one entry "that is not legal then spoils the reply". True for MCP, false for BYOK | | |

Resolution and legality, shared by both seats:

- `resolveEntry(offer, entry)` (`packages/byok-offer/src/parse.ts:83`) maps an integer to row `offer[entry]` **only if it is a step**; otherwise `undefined` (out-of-range, negative, or the trailing `endTurn` row). A step object resolves to itself, built as a plain literal (no `step()` constructor check).
- Legal now = a member of `rules.legalMoves(at)` (`mcp-door.ts:324` `legalNow`; `byokBot.ts:424` `stepIsLegalNow`). `endTurn` is always the **last** row of `legalMoves` (`packages/rules-core/src/movement.ts:486`), so row numbers of the offer and of `legalMoves` coincide.
- `rules.apply` rejects with `ContractViolation` and a human sentence (`movement.ts:49`, `moversFor` `:344-366`, `requireStayBehind` `:148-155`). Probed on `upstream/main` (opening position, 64 candidate steps over the offered arrows, counts 1–4): `apply` throws **iff** the step is not in `legalMoves`. 0 mismatches. The spec pins that as a property rather than assuming it (invariant 11).
- Engine sentences seen: `the group on <arrow> has spent 1 of its 1`, `<arrow> holds 3 heads, so 99 cannot step`, `<x> is not an out-arrow of the target of <arrow> — movement follows the grain`, `not an arrow of this tiling: <id>`, `attack from <a> onto <p> on <b> must leave at least one head behind (heads=1, count=1)`, `step onto enemy territory without a territory-grade trail would convert`. They echo ids the agent typed.
- A reply that is **malformed** (non-array, non-integer entry, step object with `count < 1` or missing field) never reaches resolution: `replyEntries` (`parse.ts:67`) returns `undefined` for the whole list and the door says `reply is not usable` (`mcp-door.ts:1324`). **Unchanged by this packet** (see Out of scope).

## Terms

| term | meaning here |
|---|---|
| **entry** | one element of the reply's `moves` array: an integer row of the offer the reply answers, or a step object `{from, exit, count}` ([agent-context-v2 D8](../agent-context-v2/agent-context-v2.md)). |
| **entry index** `entry` | zero-based position of an entry in `moves`. Same base as row numbers. `of` is `moves.length`. |
| **submitted** | the entry exactly as sent (an integer, or the three step fields). Echoed clipped (see Output shape). |
| **step** | the `StepMove` `resolveEntry` made of the entry, when it made one. Absent for `unknown_row` and `end_turn_row`. |
| **refused entry** | the **first** entry that does not apply. Entries after it are never tried and never reported (invariant 6). |
| **prefix** | entries `0 .. entry-1`, all of which applied. |
| **code** | closed set: `unknown_row`, `end_turn_row`, `rejected`, `not_offered` (see below). |
| **reason** | one line of human text. For `rejected` it is the engine's own `ContractViolation` message, verbatim, clipped. |
| **hint** | optional second sentence, only when the entry is an integer row at position ≥ 1: rows keep the numbers of the offer the reply answers; earlier entries did not renumber them. This is the stale-row trap `BATCH_RULE` warns about and the likely cause of both refusals in game 000007. |
| **applied** | how many entries of this reply changed state. `0` means state and version are unchanged. |
| **refusal sentence** | the one-line English rendering of detail + outcome, built only by `formatRefusal`. |

### Codes

| code | when | reason text |
|---|---|---|
| `unknown_row` | an integer entry that is not a row of the answered offer: negative, or `≥` the number of rows | `row N is not in the offer (rows 0-M)` — `M` is the last **step** row. |
| `end_turn_row` | an integer entry that names the trailing `endTurn` row of `legalMoves` | `row N is endTurn; send endTurn:true instead of a row` |
| `rejected` | a resolved step for which `rules.apply(at, step)` throws `ContractViolation` | the exception's message, verbatim |
| `not_offered` | a resolved step that `apply` accepts but is not in `legalMoves(at)` (defensive; invariant 11 says it cannot happen) | `not one of the legal steps at this point` |

A step after an entry that **ended the match** is not a refusal code. It is ignored ([Decided 2](#decided-2-entries-after-an-entry-that-ends-the-match-are-ignored-on-both-seats)).

## Output shape

### `RefusalDetail` (pure, `@conquarrow/byok-offer`)

```
entry:     number              zero-based
of:        number              moves.length
submitted: number | {from, exit, count}   as sent; ids clipped to REFUSAL_ID_CAP
step?:     {from, exit, count}  when resolved
code:      'unknown_row' | 'end_turn_row' | 'rejected' | 'not_offered'
reason:    string               one line, no CR or LF, at most REFUSAL_TEXT_CAP characters
hint?:     string               present iff submitted is an integer and entry >= 1 (and code is not end_turn_row)
```

`REFUSAL_ID_CAP` and `REFUSAL_TEXT_CAP` are presentation caps named in `byok-offer` (like `SEAT_NAME_CAP`, `PLAN_CAP`). They bound what an agent-typed string can add to a reply. They are not balance values. Arrow ids in real positions are short; the cap only matters for hostile or garbled input. A clipped string ends with `…`.

### The sentence (`formatRefusal(detail, outcome)`)

```
entry <k> of <n> (<what>) is refused: <reason>.<hint> <outcome>
```

- `<what>`: integer with a step → `row 7: from=<F> exit=<E> count=<C>`; integer without a step → `row 99`; step object → `step from=<F> exit=<E> count=<C>`.
- `<hint>` (when present): ` Rows keep the numbers of the offer you answered; entries 0-<k-1> did not renumber them.`
- `<outcome>` says what was applied **for the seat that sent the reply**. `outcome` is an input to the formatter, so one formatter serves both seats. MCP is atomic, so on the door it is always **nothing applied**; BYOK keeps its legal prefix, so on BYOK it can be **prefix applied**:
  - **MCP (always), and BYOK when the prefix is empty:** MCP prints `Nothing was applied; state and version are unchanged.` BYOK has no version, so it prints `Nothing was applied.`
  - **BYOK, prefix nonempty:** `Entries 0-<k-1> were applied; entry <k> and any after it were not.` (`Entry 0 was applied` when the prefix is one entry.) Appended when the reply said `endTurn: true`: ` endTurn was not honoured.`

Example, MCP, the stale-row case from game 000007's shape:

```
entry 2 of 3 (row 7: from=<F> exit=<E> count=1) is refused: the group on <F> has spent 1 of its 1. Rows keep the numbers of the offer you answered; entries 0-1 did not renumber them. Nothing was applied; state and version are unchanged.
```

The exact wording is pinned by tests written from these templates; a reviewer changes the template and the tests together.

### MCP `move` result on a refusal

`isError: true` always (the reply as sent did not succeed). Block 0 is JSON:

```
{ error: <refusal sentence>, stop: false,
  refused: { ...RefusalDetail, applied: <number>, ... } }
```

- `applied: 0`. State, version and the log are unchanged. No offer block. (The agent still holds the offer it answered, and its rows are still valid because nothing changed. This is why no second `observe` is needed: the sentence says which entry to fix.)
- The sentence's outcome is always `Nothing was applied; state and version are unchanged.`
- Not-your-turn, game-over and lost-write answers keep their current shapes and take precedence over refusal detection (they are decided before entries are looked at, or after the write).

### BYOK, same text

`OfferAbout` (`packages/byok-offer/src/about.ts:32`) gains an optional `refusal?: string`, rendered by `aboutHeadLines` as one line `Your last reply: <refusal sentence>` right after the `Seat …` line. Because the door and the BYOK seat both pass `about` into `renderUserPrompt` ([D7](../agent-context-v2/agent-context-v2.md)), the same sentence reaches both through the same builder.

- Nonempty prefix with an illegal tail → the BYOK re-prompt carries `refusal` (outcome: prefix applied). BYOK has no version, so its outcome sentence does not print one.
- Empty prefix → the seat falls back to the greedy heuristic and **does not re-ask the model** (unchanged, `byok-batch-turn` invariant 3); the sentence goes to `lastError` and nowhere else. The model is never asked again, so there is nobody to be told.
- `lastError` for a tail refusal becomes the refusal sentence, replacing `illegal tail indices: …`.
- Only the latest reply's refusal is shown. A later clean reply clears it.

### `BATCH_RULE`

Today: "Every entry is checked when it is reached; one that is not legal then spoils the reply." That is wrong for BYOK today, which keeps its legal prefix. Proposed text, true for **both** seats (MCP atomic, BYOK prefix), kept as the single shared constant:

> Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.

## Decisions (2026-12-10, Gilad)

### Decided 1 — MCP stays atomic (option a)

Gilad decided option **(a)**: an MCP `move` reply with a refused entry changes nothing (state, version and log), and the answer names the entry, the reason and that nothing was applied. **(b), MCP applying the legal prefix like BYOK, is rejected:** it would reverse the documented "all or nothing" rule of [remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md) ("This is not the web loop") and take away the "nothing happened" guarantee that a free model can rely on without reading carefully, while naming the entry already removes the blind-guess harm seen in game 000007.

The two seats therefore still differ in **what is applied**, and the sentence says so for each:

| Seat | Refused entry after a legal prefix | Outcome sentence ends with |
|---|---|---|
| MCP door | nothing applied, whole reply refused | `Nothing was applied; state and version are unchanged.` |
| BYOK | legal prefix kept, tail dropped | `Entries 0-<k-1> were applied; entry <k> and any after it were not.` (or `Nothing was applied.` when the prefix is empty) |

`BATCH_RULE` stays neutral ("the answer names it, says why, and says what was applied"), so one text is true for both. A divergence no wording removes: when the prefix is **empty**, BYOK falls back to the greedy heuristic and MCP cannot, because an agent seat is never driven by the heuristic chooser. Option (c), BYOK atomic too, is not taken.

### Decided 2 — entries after an entry that ends the match are ignored on both seats

Gilad: "once a move causes winning (regardless if to you, or someone else - e.g. 'suicide attack' losing you the last stack, when you have no shares)".

**Rule.** Once any entry of a reply ends the match, whoever wins, every later entry of that reply is **ignored** on both seats: it is not tried, not applied and not refused. The ending entry and the entries before it stand. The result text says the match ended at entry N and that later entries were ignored.

**How the engine ends the match (verified).** Losses are resolved on the tail of every applied move: `apply` = `resolveLosses(dispatch(...))` (`packages/rules-core/src/movement.ts:528-531`; P37, [immediate-loss](../immediate-loss/immediate-loss.md)). `resolveLosses` (`packages/rules-core/src/victory.ts:332-340`) removes every seat that qualifies, and `withWinner` (`victory.ts:308-313`) sets `winner` when exactly one seat survives. A seat is lost when `T = 0`, or when `S = 0` and `H = 0` (`lostFrom`, `victory.ts:155-160`). So the match ends on the ending move itself, whether the mover won it or the mover's own move eliminated the mover (the last seat standing is another player). After that, `legalMoves` returns nothing (`movement.ts:473`) and `apply` refuses any further move with `the match is over: <winner> has won` (`movement.ts:529`, `matchOver` `:78`).

**Probed on `upstream/main` @ `5c9c5da`** (a scratch test, deleted afterwards), for Gilad's "suicide attack" example:

- **Your own move can make another player win. Verified.** A 3-seat position where A owns no territory (T=0) but still has 3 heads, C has no territory and no heads, and B is healthy. A is already lost by the predicate, but the loss has only been resolved on the tail of an applied move, so A can still be offered and play a step. When A steps (count 1, 2 or 3), the tail of `apply` vanishes A and sets `winner` to B, the only surviving seat. Probed result: after the step A has H=0 and `winner` is B.
- **An attack that removes the attacker's own last head: not found.** A has one territory arrow that borders no spawner (T=1, S=0) and a 2-head stack; its `count=1` attack on a 5-head B stack on neutral ground costs A the attacking head, leaving A with T=1, S=0, H=1, which is not lost, so the match goes on. Stay-behind (SPEC §6.2) keeps one head on `from`, and self-convert steps are refused ([refuse-self-convert](../refuse-self-convert/refuse-self-convert.md)). **Flag for Gilad:** if "suicide attack" means some other mechanism, the rule above is unchanged (it depends only on `winner` being set after an entry), but the C15 fixture should use that mechanism.

**Today, read from the code.**
- **MCP door:** `applyPrefix` (`packages/online-api/src/mcp-door.ts:1393-1412`) checks `legalNow` for the next entry; after a win `legalMoves` is empty, so the next entry fails and the door voids the **whole** reply, ending entry included (`:1336-1339`).
- **BYOK:** `applyMappedPrefix` stops at the win (`packages/web/src/byokBot.ts:444`) and `afterPrefix` returns `stop` when `at.winner` is set (`:487-489`). Later entries are **not** added to `illegalIndices`, so BYOK already ignores them silently, but says nothing about it.

**Proposed, both seats.** The walk stops after the entry that set `winner`. Later entries are recorded as `ignored: { from: N+1, to: n-1 }` (entry indices, zero-based) and the result carries a match-ended note. It is a **success**, not an error: `isError` is not set for this reason, `stop: true`, and the summary is included as on today's game-over answer (`mcp-door.ts:1366-1369`).

Note text (one shared builder, so both seats print the same words):

```
The match ended at entry <N> (<winner> won). Entries <N+1>-<M> were ignored.
```

- One later entry: `Entry <N+1> was ignored.`
- The ending entry is the last entry: no note.
- `<winner>` is the seat that won, which may be the mover or another seat.

Where each seat shows it:
- **MCP:** the JSON result of the winning `move` gains `matchEnded: { entry: N, winner, ignored: [first, last] }` and the sentence is appended to the result's text block. `endTurn` in the reply is moot: the match is over.
- **BYOK:** the seat stops at the win as today, so no model is asked again. The note goes to `lastError` and to the game-over summary area only if one exists; BYOK does not re-prompt. (If no later entries exist nothing is added.)
- **Interaction with a refusal:** if an entry is refused **before** any entry ends the match, the refusal rules above apply unchanged. A later entry after the match ends is never a refusal.

### Decided 3 — no refusal logging; the game log is for replays

Gilad: "game log is not a log. I'd keep those separate. a game/match log is for replays … What you talk of, is an audit/event log. Or even just a regular log. I'm not sure I want this yet … we're already exceeding free tier usage". Refused batches are **not logged** by P118, and the game log gets no new line type. Applicative / audit / event logging is tracked in a separate issue, [#173](https://github.com/hochgi/conquarrow/issues/173), marked **not building yet, cost-sensitive**. Reason it must stay out of the game log: `parseLogLine` (`packages/online-api/src/game-log.ts:75-77`) skips only lines keyed `agentReply`; any other line without a `move` key is parsed as a **bare move**, so a new record type there would corrupt replay.

## Flow

```mermaid
flowchart TD
  R["move reply, entries 0..n-1"] --> U{"every entry usable?"}
  U -- no --> NU["reply is not usable (unchanged)"]
  U -- yes --> W["walk entries in order"]
  W --> E{"entry k resolves and applies?"}
  E -- yes --> NEXT{"more entries and no winner?"}
  NEXT -- yes --> W
  NEXT -- no --> OK["success paths (unchanged)"]
  E -- no --> X["explainRefusal(offer, position at k, entry k)"]
  X --> S["formatRefusal(detail, outcome)"]
  S --> A1["MCP (atomic, decided): nothing applied, error + refused"]
  S --> BY["BYOK: keep legal prefix, Your last reply line, re-prompt or greedy"]
  W --> END{"an applied entry set winner?"}
  END -- yes --> IG["stop; later entries ignored; match-ended note (decided 2)"]
```

## Where the code lives (BSSN, online/infra: decided here)

- New pure module `packages/byok-offer/src/refusal.ts`: `explainRefusal`, `formatRefusal`, `REFUSAL_ID_CAP`, `REFUSAL_TEXT_CAP`, `RefusalDetail`, `RefusalOutcome`; exported from `index.ts`. No React, no fetch, no clock, no random. It reads `RulesPort.legalMoves` / `apply` on the position it is handed and never writes; the catch of `ContractViolation` is its only effect-like step and returns data. It does not go through `applyLogged`, persist, or advance ([#165](https://github.com/hochgi/conquarrow/issues/165)'s dry run must reuse it and keep the same rule).
- `applyPrefix` (`mcp-door.ts:1393`) returns `{ game, logged } | { refusal, applied }` instead of `undefined`. The caller builds the result from the explainer.
- `applyMappedPrefix` / `afterPrefix` (`byokBot.ts:433`, `:476`) call the same explainer for the first refused entry and pass the sentence to the next completion's `about.refusal` and to `lastError`.
- `OfferAbout.refusal`, `aboutHeadLines` (byok-offer), `BATCH_RULE` text.
- Tool description of `move` already embeds `BATCH_RULE` (`mcp-door.ts:1057`), so it follows the constant. No new tool, argument or result block name.
- The match-ended note is built by the same `byok-offer` module (`formatMatchEnded(entry, winner, ignored)`), from `state.winner` after each applied entry.
- The walk in both seats (`applyPrefix`, `applyMappedPrefix`) stops after the entry that set `winner`, before looking at the next entry.
- No `contracts`, `rules-core`, `geometry-*`, infra, AWS, ADR or SPEC.md change. No new always-on cost. No big behavioural shift: it is a better error, and the ignored trailing entries after a match end (decided 2) change an MCP reply from "voided" to "applied up to the win".

## Out of scope

- A malformed reply (`reply is not usable`) still does not name the bad entry. It is the same blind-refusal shape; a follow-up can reuse the formatter with a new code. Not filed.
- Any refusal, audit or event logging (decided 3; separate issue #173, not building yet), a dry run ([#165](https://github.com/hochgi/conquarrow/issues/165)), enemy-move feed ([#164](https://github.com/hochgi/conquarrow/issues/164)), life-line tags ([#166](https://github.com/hochgi/conquarrow/issues/166)).
- Changing which entries are legal, the offer rows, or `resolveEntry`.
- The `the position changed; observe and try once` lost-write error (`mcp-door.ts:1363`, `:1386`).

## Invariants

1. When an entry does not apply, the system shall name the **first** such entry by its zero-based index and the reply length.
2. The system shall echo the entry as submitted, clipped to `REFUSAL_ID_CAP`, and the resolved step when one exists.
3. The `code` shall be one of the four listed; `reason` shall be one line, at most `REFUSAL_TEXT_CAP` characters; for `rejected` it shall be the engine's `ContractViolation` message.
4. The MCP `error` text, the MCP `refused` detail, the BYOK `Your last reply:` line and the BYOK `lastError` shall all come from `formatRefusal` over the same `RefusalDetail`. For the same detail and the same outcome they are the same string. (The BYOK outcome differs from the MCP one only in what it says was applied and in not printing a version.)
5. The refusal shall say what was applied: `applied` and the outcome sentence.
6. Entries after the refused one shall not be tried and shall not be reported as refused.
7. When every entry applies, the system shall add no `refused` field and no `Your last reply:` line.
8. When an entry is refused, the MCP door shall leave state, version and the log unchanged (atomic, decided 2026-12-10).
9. When a BYOK reply has a nonempty legal prefix and a refused entry, the BYOK seat shall keep that prefix, and the sentence shall say which entries were applied.
10. Building a refusal shall be a read: it shall not write the store, the log, or any state, and shall not change what is legal.
11. For a resolved step, `rejected` or `not_offered` shall be reported **iff** the step is not a member of `rules.legalMoves(position)`; `apply` throws iff the step is not offered.
12. The hint shall be present iff the submitted entry is an integer, `entry ≥ 1`, and the code is not `end_turn_row`.
13. `BATCH_RULE` shall be the one shared constant and shall be true of both seats.
14. Not-your-turn, game-over, lost-write and `reply is not usable` answers shall keep their current shapes.
15. When an applied entry sets `winner`, on either seat, the system shall not try, apply or refuse any later entry of that reply, and the entries up to and including that one shall stand.
16. When later entries were ignored because the match ended, the result shall say at which entry the match ended, who won, and which entries were ignored; the match-ended note shall not be an error.
17. P118 shall write no refusal record anywhere: not to the game log, not to CloudWatch, not to a new store.

## Counts

See the end of [SCENARIOS.md](./SCENARIOS.md) and the feature files: 15 core scenarios, 23 edge-case scenarios (E16 is an outline), 17 invariants, 2 SCENARIOS.md diagrams. 0 open decisions: all three decided 2026-12-10 by Gilad. 0 SPEC §11 items, 0 ADRs. No unexpected cost.
