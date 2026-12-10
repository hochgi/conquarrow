# mcp-batch-refusal — message flows

**Spec:** [overview](./mcp-batch-refusal.md) ·
[core](./mcp-batch-refusal.core.feature) ·
[edge cases](./mcp-batch-refusal.edge-cases.feature)

Two flows: the MCP `move` door (1) and the BYOK seat turn (2). Participants are
the doors and the leaf seams a test probes: the MCP door and `ObjectStore`
(`@hochgi/test-kit` fake) for diagram 1, the injected chat-completion
`fetchImpl` for diagram 2. `@conquarrow/byok-offer`'s `explainRefusal` and
`formatRefusal` are pure and are covered by plain unit and property tests, not
as diagram participants of their own beyond the Builder lifeline. Tests live in
`packages/online-api/test/mcp-batch-refusal.scenarios.test.ts` (diagram 1),
`packages/web/test/mcp-batch-refusal.byok.test.ts` (diagram 2) and
`packages/byok-offer/test/refusal.*.test.ts` (rows, wording, caps, E16, E17).
Every literal `;` inside mermaid is escaped `#59;`; none appears.

Decisions (2026-12-10, Gilad): MCP stays **atomic**; entries after an entry that
ends the match are **ignored on both seats**; no refusal logging is built. No
decision is left open, so no branch below is an option any more.

## 1. MCP `move` with a refused entry

```mermaid
sequenceDiagram
  participant Agent
  participant Door as MCP door
  participant Store as ObjectStore
  participant Builder as byok-offer
  Agent->>Door: tools/call move {handle, moves, endTurn, why?, plan?}
  alt not this seat's turn, or the game is over
    Door-->>Agent: stop true, reason not-your-turn or game-over (unchanged)
    Note over Store: no entry is looked at, nothing written
  else the reply is not usable
    Door-->>Agent: error "reply is not usable", stop false (unchanged)
    Note over Store: nothing written
  else empty moves and endTurn false while a step remains
    Door-->>Agent: the current offer, version unchanged (unchanged)
  else an entry is refused before the match ends
    Door->>Builder: explainRefusal(rules, offer, position at entry k, entry k, k, of)
    Builder-->>Door: RefusalDetail (entry, of, submitted, step, code, reason, hint)
    Door->>Builder: formatRefusal(detail, nothing applied)
    Builder-->>Door: sentence ending "Nothing was applied#59; state and version are unchanged."
    Note over Store: atomic: state, version and log unchanged, no write
    Door-->>Agent: isError, error sentence, stop false, refused with applied 0, no offer
  else every entry up to the end applies, and an entry ends the match
    Note over Door: the walk stops after the entry that set winner. Later entries are ignored, not refused.
    Door->>Store: one conditional put of the position after the ending entry, log lines
    Door->>Builder: formatMatchEnded(entry N, winner, ignored N+1..M)
    Builder-->>Door: note "The match ended at entry N (winner won). Entries N+1-M were ignored."
    Door-->>Agent: applied true, stop true, summary, matchEnded {entry, winner, ignored}, note (not an error)
  else every entry applies and the match goes on
    Door->>Store: one conditional put of the position and log lines
    Door-->>Agent: applied true and the offer, or stop true (unchanged)
  end
```

What the agent can rely on after a refusal:

- `refused.entry` and `refused.of` say which entry and how many were sent. Both are zero-based and `entry < of`.
- `refused.code` is one of `unknown_row`, `end_turn_row`, `rejected`, `not_offered`.
- `refused.applied` is `0`: MCP is atomic, so state, version and log are unchanged. The sentence says the same in words.
- On a refusal `isError` is always `true` and `stop` is `false`. A match that ended is not a refusal: it is a success with the match-ended note.
- `rejected` text is the engine's own message, so it is a SPEC §6.2 / §6.3 sentence the engine already enforces (stay-behind, allowance, self-convert). Nothing new is invented.

## 2. BYOK seat turn with a refused entry

```mermaid
sequenceDiagram
  participant Seat as BYOK seat
  participant Builder as byok-offer
  participant Model as chat completions (fetchImpl)
  Seat->>Builder: buildUserPrompt(position, offer, about)
  Builder-->>Seat: user prompt
  Seat->>Model: chat/completions, system + user
  Model-->>Seat: reply text
  alt the text is not a usable batch
    Note over Seat: greedy-v1 finishes the seat-turn, no refusal detail (unchanged)
  else an applied entry ends the match
    Note over Seat: stop at the win. Later entries are ignored, not added to the illegal tail
    Seat->>Builder: formatMatchEnded(entry N, winner, ignored)
    Builder-->>Seat: match-ended note, kept in lastError. No further completion
  else every entry applies
    Note over Seat: unchanged, no Your last reply line
  else an entry is refused
    Seat->>Builder: explainRefusal(rules, offer, position at entry k, entry k, k, of)
    Builder-->>Seat: RefusalDetail
    Seat->>Builder: formatRefusal(detail, outcome)
    Builder-->>Seat: sentence
    alt the prefix is empty
      Note over Seat: greedy-v1 finishes the seat-turn, no further completion
      Note over Seat: lastError is the sentence, replacing "illegal tail indices"
    else the prefix is nonempty and no legal step remains
      Note over Seat: the prefix stays, force endTurn, no further completion
      Note over Seat: lastError is the sentence
    else the prefix is nonempty and a legal step remains
      Note over Seat: the prefix stays, endTurn is ignored, lastError is the sentence
      Seat->>Builder: buildUserPrompt(post-prefix position, about.refusal = sentence)
      Builder-->>Seat: prompt whose head line is "Your last reply: ..."
      Seat->>Model: chat/completions again
    end
  end
```

The BYOK seat keeps its legal-prefix semantics. Only what the model is **told**
changes. The MCP door (atomic) and the BYOK seat (prefix kept) still differ on
whether the prefix is applied; they now agree on the sentence that says so, and
`BATCH_RULE` is neutral between them. When the prefix is empty BYOK falls back to
the greedy heuristic and the door cannot, because an agent seat is never driven
by the heuristic chooser.

When an applied entry ends the match, the BYOK seat stops at the win as it does
today (`byokBot.ts:444`, `:487`). Later entries of that reply are ignored, not
added to the illegal tail, and the match-ended note goes to `lastError`. No model
is asked again, so there is no prompt line for it.

## Coverage map

| scenario | diagram | branch |
|---|---|---|
| C1–C6, E1–E6 | 1 | an entry is refused (detail rows) |
| C7 | 1 + 2 | same sentence on both |
| C8, C13, E9, E15 | 2 | BYOK prefix empty / prefix nonempty / latest only |
| C9, E8, E10b | 1 | MCP atomic refusal |
| C12, E13 | 1 + 2 | every entry applies / empty moves |
| C14–C17, E7, E7b, E7e | 1 | an entry ends the match, later entries ignored |
| E7c | 2 | BYOK ignores trailing entries after the win |
| E7d | 1 | a refusal before the match ends |
| E10 | 1 | a lost conditional write |
| E11, E12 | 1 | not this seat's turn, game over |
| E14 | 1 | the reply is not usable |
| E16, E17, E2, E3, E4 | pure byok-offer tests | explainer and caps |
| E18 | 1 + 2 | shared `BATCH_RULE` |
