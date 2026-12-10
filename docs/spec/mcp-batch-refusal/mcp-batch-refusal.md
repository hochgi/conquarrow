# mcp-batch-refusal — a refused batch names the entry, the reason, and what was applied

**Packet:** [P118 — A refused agent batch names the entry and the reason](../../design/packets/P118-mcp-batch-refusal-detail.md)
**Issue:** [#162](https://github.com/hochgi/conquarrow/issues/162)
**Related:** [#161](https://github.com/hochgi/conquarrow/issues/161) / [#163](https://github.com/hochgi/conquarrow/issues/163) (merged as P117), [#165](https://github.com/hochgi/conquarrow/issues/165) (dry run, reuses this explainer)
**Amends:** [remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md) invariant 10 and the "all or nothing" paragraph, [agent-context-v2](../agent-context-v2/agent-context-v2.md) D8 and SCENARIOS 6a / 6b, [byok-batch-turn](../byok-batch-turn/byok-batch-turn.md) (only the text the model sees; the apply semantics stay)
**Features:** [core](./mcp-batch-refusal.core.feature) · [edge cases](./mcp-batch-refusal.edge-cases.feature) · [message flows](./SCENARIOS.md)

**Status:** spec, **awaiting review** until Gilad accepts. **One decision is open and is Gilad's:** [MCP atomic or legal prefix](#open-decisions). Scenarios that depend on it carry `@option-a` or `@option-b`; everything untagged holds under either.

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
| **code** | closed set: `unknown_row`, `end_turn_row`, `rejected`, `not_offered`, `match_over` (see below). |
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
| `match_over` | a step after an earlier entry decided the game **and** open decision 2 is "refuse" | `an earlier entry already won the match` |

## Output shape

### `RefusalDetail` (pure, `@conquarrow/byok-offer`)

```
entry:     number              zero-based
of:        number              moves.length
submitted: number | {from, exit, count}   as sent; ids clipped to REFUSAL_ID_CAP
step?:     {from, exit, count}  when resolved
code:      'unknown_row' | 'end_turn_row' | 'rejected' | 'not_offered' | 'match_over'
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
- `<outcome>` is the only part that depends on the open decision (`outcome` is an input to the formatter, so one formatter serves either option):
  - **nothing applied** (`@option-a`; and `@option-b` when the prefix is empty): `Nothing was applied; state and version are unchanged.`
  - **prefix applied** (`@option-b`, prefix nonempty): `Entries 0-<k-1> were applied (version <v>); entry <k> and any after it were not.` (`Entry 0 was applied` when the prefix is one entry.) Appended when the reply said `endTurn: true`: ` endTurn was not honoured.`

Example, `@option-a`, the stale-row case from game 000007's shape:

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

- `@option-a`: `applied: 0`. No `version` change, no offer block. (The agent still holds the offer it answered, and its rows are still valid because nothing changed. This is why no second `observe` is needed: the sentence says which entry to fix.)
- `@option-b`, prefix nonempty: `applied: <k>`, `version` is the new version, and the result carries the **offer after the prefix** in the same blocks as a successful `move` that has steps remaining (so `board` works the same). When no legal step remains after the prefix, the turn ends as on a normal finishing move: `stop: true`, no offer. The `refused` field is still present.
- `@option-b`, prefix empty: same as `@option-a`.
- When an offer is attached, its head lines carry `Your last reply: <refusal sentence>` (see BYOK).
- Not-your-turn, game-over and lost-write answers keep their current shapes and take precedence over refusal detection (they are decided before entries are looked at, or after the write).

### BYOK, same text

`OfferAbout` (`packages/byok-offer/src/about.ts:32`) gains an optional `refusal?: string`, rendered by `aboutHeadLines` as one line `Your last reply: <refusal sentence>` right after the `Seat …` line. Because the door and the BYOK seat both pass `about` into `renderUserPrompt` ([D7](../agent-context-v2/agent-context-v2.md)), the same sentence reaches both through the same builder.

- Nonempty prefix with an illegal tail → the BYOK re-prompt carries `refusal` (outcome: prefix applied; the version is not a BYOK concept, so the BYOK outcome omits `(version <v>)`; see invariant 4 for what "equal" means).
- Empty prefix → the seat falls back to the greedy heuristic and **does not re-ask the model** (unchanged, `byok-batch-turn` invariant 3); the sentence goes to `lastError` and nowhere else. The model is never asked again, so there is nobody to be told.
- `lastError` for a tail refusal becomes the refusal sentence, replacing `illegal tail indices: …`.
- Only the latest reply's refusal is shown. A later clean reply clears it.

### `BATCH_RULE`

Today: "Every entry is checked when it is reached; one that is not legal then spoils the reply." That is wrong for BYOK today and wrong for MCP under `@option-b`. Proposed text, true under **both** options and for **both** seats, kept as the single shared constant:

> Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.

## Open decisions

### 1. Should MCP stay atomic, or apply the legal prefix like BYOK? **(Gilad's call)**

The refusal detail above works under either choice. Only `outcome`, the `applied` count, the offer attachment, the version bump and the scenarios tagged `@option-a` / `@option-b` change.

| | **(a) MCP atomic, name the entry** | **(b) MCP applies the legal prefix, reports the tail** | **(c) BYOK atomic too** |
|---|---|---|---|
| What changes | Door returns the detail; state, version and log unchanged. BYOK still keeps its prefix | Door keeps entries `0..k-1`, one version bump, attaches the new offer, ignores `endTurn` while a tail is refused | BYOK throws away its prefix and falls back or re-asks |
| Guarantee to the agent | "A refusal never changes the game." Nothing to reconcile | "A refusal may have changed the game." Agent must read `applied` | as (a) for both seats |
| Matches BYOK | **No.** The two seats keep different semantics (now at least both explain themselves) | **Yes**, except one case that cannot match (below) | Yes, but reverses [byok-batch-turn](../byok-batch-turn/byok-batch-turn.md) invariants 2 and 3 |
| Risk | A long loop with one bad late entry costs the whole round, as in game 000007 | A multi-step combo (loop out, loop back to close) is half done when entry k fails; the agent must finish or repair it in the same turn. Free models that ignore `applied` will believe the board they planned | BYOK loses progress it keeps today |
| Spec / code touched | `remote-agent-mcp` inv. 10 reworded, not reversed; 6a stays "writes nothing" | inv. 10, the "all or nothing" paragraph, 6a and `agent-context-v2` D8 reversed; log line gains a prefix-only `resolved` (already supported); `endTurn` rule | as (b) plus BYOK flow |
| Size | S | S–M | M |

A divergence that **no option removes**: when the prefix is **empty**, BYOK falls back to the greedy heuristic and MCP cannot, because an agent seat is never driven by the heuristic chooser ([remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md), BSSN section). Under (b) an empty-prefix refusal therefore behaves like (a): nothing applied, the agent is told and calls again.

**Recommendation: (a), then revisit (b) with evidence.**

- The only observed harm is a *blind* refusal. Naming the entry and the reason removes that: the agent fixes one entry and resends. The cost of atomicity then is one extra call, not a lost guess.
- Atomic gives a hard guarantee ("nothing happened") that free models can rely on without reading carefully. (b) trades that for saved rounds and needs agents to read `applied`.
- The server is explicitly *not* the web loop ([remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md), "This is not the web loop. The web may apply a legal prefix … the server must not."). (b) reverses a deliberate, documented choice on the strength of two anecdotes.
- The neutral `BATCH_RULE` wording and the shared sentence already end the "same text, different semantics" surprise for the **model**: both seats are told exactly what happened.
- (b) stays a small switch later: only `outcome`, one version bump and the offer attachment differ. Playtest with the named reasons first; if refusals still cost rounds, take (b). Do (c) never: it reverses a shipped, tested BYOK behaviour for no observed harm.

What favours (b): the stale-row trap makes the *late* entry the common failure, so a long batch is often 90% good; (b) keeps 90% and the agent loses nothing but the tail.

Scenarios that depend on this choice: `@option-a` — C9, E8a; `@option-b` — C10, C11, E8b, E9, E10. Diagram 1 draws both as an `alt`. Everything else holds either way. Option (c) is **not specced** (not recommended); if chosen it needs its own BYOK scenarios and a reversal of byok-batch-turn invariants 2 and 3.

### 2. A step after an entry that already won the game (minor; Gilad's call)

Read from the code, not yet exercised end to end: after an entry decides the game, `rules.legalMoves` returns no moves (`movement.ts:473`), so the door's `legalNow` is false for any later entry and `applyPrefix` voids the **whole** reply, including the winning step. BYOK instead stops quietly at the win (`byokBot.ts:444`).

- **D2-ignore (recommended):** entries after a game-deciding entry are ignored, not refused, on both seats; the reply finishes as a win. An agent cannot foresee that an entry wins, and voiding a winning batch for a trailing step is never what it meant. Scenario E7i, tagged `@d2-ignore`.
- **D2-refuse:** keep today's door behaviour and name it with `match_over`. Scenario E7r, tagged `@d2-refuse`; BYOK stays quiet, so the seats differ.

### 3. Record refused batches in the game log? (defer; not in this packet)

Game 000007's analysis was blocked because "rejected batches are not in the export". Writing a playtest line for a refusal adds an S3 write on the failure path and a log-format change. A trap found while specifying: `parseLogLine` (`packages/online-api/src/game-log.ts:75-77`) skips only lines whose key is `agentReply`; any other bare key is parsed as a **move**. A new `agentRefusal` line would corrupt replay unless `parseLogLine` learns it, or the refusal rides on `agentReply` with a `refused` field. Recommend a follow-up issue; this packet only makes the detail available (`RefusalDetail` is already log-shaped). Under `@option-b` the stored `agentReply` already shows the refusal: `resolved` is shorter than `moves`.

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
  S --> A{"open decision 1"}
  A -- "(a)" --> A1["MCP: nothing applied, error + refused"]
  A -- "(b)" --> B1["MCP: apply 0..k-1, bump version, ignore endTurn, error + refused + offer"]
  S --> BY["BYOK: keep prefix, Your last reply line, re-prompt or greedy"]
```

## Where the code lives (BSSN, online/infra: decided here)

- New pure module `packages/byok-offer/src/refusal.ts`: `explainRefusal`, `formatRefusal`, `REFUSAL_ID_CAP`, `REFUSAL_TEXT_CAP`, `RefusalDetail`, `RefusalOutcome`; exported from `index.ts`. No React, no fetch, no clock, no random. It reads `RulesPort.legalMoves` / `apply` on the position it is handed and never writes; the catch of `ContractViolation` is its only effect-like step and returns data. It does not go through `applyLogged`, persist, or advance ([#165](https://github.com/hochgi/conquarrow/issues/165)'s dry run must reuse it and keep the same rule).
- `applyPrefix` (`mcp-door.ts:1393`) returns `{ game, logged } | { refusal, applied }` instead of `undefined`. The caller builds the result from the explainer.
- `applyMappedPrefix` / `afterPrefix` (`byokBot.ts:433`, `:476`) call the same explainer for the first refused entry and pass the sentence to the next completion's `about.refusal` and to `lastError`.
- `OfferAbout.refusal`, `aboutHeadLines` (byok-offer), `BATCH_RULE` text.
- Tool description of `move` already embeds `BATCH_RULE` (`mcp-door.ts:1057`), so it follows the constant. No new tool, argument or result block name.
- No `contracts`, `rules-core`, `geometry-*`, infra, AWS, ADR or SPEC.md change. No new always-on cost. No big behavioural shift: it is a better error and, under (b) only, a reversal of invariant 10 that the open decision flags.

## Out of scope

- A malformed reply (`reply is not usable`) still does not name the bad entry. It is the same blind-refusal shape; a follow-up can reuse the formatter with a new code. Not filed.
- A refusal log line (open decision 3), a dry run ([#165](https://github.com/hochgi/conquarrow/issues/165)), enemy-move feed ([#164](https://github.com/hochgi/conquarrow/issues/164)), life-line tags ([#166](https://github.com/hochgi/conquarrow/issues/166)).
- Changing which entries are legal, the offer rows, or `resolveEntry`.
- The `the position changed; observe and try once` lost-write error (`mcp-door.ts:1363`, `:1386`).

## Invariants

1. When an entry does not apply, the system shall name the **first** such entry by its zero-based index and the reply length.
2. The system shall echo the entry as submitted, clipped to `REFUSAL_ID_CAP`, and the resolved step when one exists.
3. The `code` shall be one of the five listed; `reason` shall be one line, at most `REFUSAL_TEXT_CAP` characters; for `rejected` it shall be the engine's `ContractViolation` message.
4. The MCP `error` text, the MCP `refused` detail, the BYOK `Your last reply:` line and the BYOK `lastError` shall all come from `formatRefusal` over the same `RefusalDetail`. For the same detail and the same outcome they are the same string. (The BYOK outcome differs from the MCP one only by omitting the version.)
5. The refusal shall say what was applied: `applied` and the outcome sentence.
6. Entries after the refused one shall not be tried and shall not be reported as refused.
7. When every entry applies, the system shall add no `refused` field and no `Your last reply:` line.
8. `@option-a` — When an entry is refused, the door shall leave state, version and the log unchanged.
9. `@option-b` — When an entry is refused after a nonempty legal prefix, the door shall apply exactly that prefix in one version bump, shall not honour `endTurn`, and shall attach the post-prefix offer (or end the turn when no legal step remains). When the prefix is empty it shall behave as `@option-a`.
10. Building a refusal shall be a read: it shall not write the store, the log, or any state, and shall not change what is legal.
11. For a resolved step, `rejected` or `not_offered` shall be reported **iff** the step is not a member of `rules.legalMoves(position)`; `apply` throws iff the step is not offered.
12. The hint shall be present iff the submitted entry is an integer, `entry ≥ 1`, and the code is not `end_turn_row`.
13. `BATCH_RULE` shall be the one shared constant and shall be true of both seats and both options.
14. Not-your-turn, game-over, lost-write and `reply is not usable` answers shall keep their current shapes.

## Counts

See the end of [SCENARIOS.md](./SCENARIOS.md) and the feature files: 13 core scenarios, 20 edge-case scenarios (E16 is an outline), 14 invariants, 2 SCENARIOS.md diagrams (13 `alt`/`else` branches and 1 `opt` in diagram 1, 6 branches in diagram 2). 3 open decisions (1 major, 2 minor). 0 SPEC §11 items, 0 ADRs. No unexpected cost.
