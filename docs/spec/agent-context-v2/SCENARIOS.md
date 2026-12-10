# agent-context-v2 — sequence diagrams

Participants are the seams the tests probe:

- **Agent**: an MCP client calling `tools/call` (`observe`, `move`, `tools/list`).
- **Door**: `mcp-door.ts` (`offerResult`, `offerAbout`).
- **Store**: the object store (`invite`, `state.json`, `log.jsonl`).
- **Seat**: the web's BYOK seat (`playLlmBotTurn`), with its local match log.
- **Builder**: `@conquarrow/byok-offer` (`offerText` / `buildUserPrompt`, `recentWindow`, `recentFromMoves`).

[Overview](./agent-context-v2.md). Every `alt` and `opt` below has a test
whose name starts with the diagram number. The door paths are in
`packages/online-api/test/agent-context-v2.scenarios.test.ts`, the builder in
`packages/byok-offer/test/agent-context-v2.*.test.ts`, and the BYOK seat in
`packages/web/test/agent-context-v2.byok.test.ts`.

## 1. The door's offer says who is who and what happened

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  participant Store
  participant Builder
  Agent->>Door: observe {handle, board?}
  Door->>Store: invite, heal, state N
  alt stop (not seated / not your turn / game over — P92/P95 tests)
    Door-->>Agent: {stop: true, reason}
  else offer
    Door->>Store: get log.jsonl
    Door->>Door: about = seat rows (relation you / also you / your owner) + recent lines (P107 lines with seat and events; older lines skipped)
    Door->>Builder: offerText(state, seat, about)
    Builder-->>Door: offer text
    Door-->>Agent: JSON block, offer block (+ map)
  end
```

## 2. A move's next offer includes the moves it applied

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  participant Store
  participant Builder
  Agent->>Door: move {handle, moves, endTurn, why?, plan?}
  alt unusable / unknown index / raced (P92/P107 tests)
    Door-->>Agent: error, nothing written
  else applied
    Door->>Store: put state N+1, append lines
    alt the turn goes on
      Door->>Store: get log.jsonl (now with this call's lines)
      Door->>Builder: offerText(after, seat, about)
      Door-->>Agent: {applied, version, stop: false} + offer
    else the turn ended or the game is won
      Door-->>Agent: {applied, version, stop: true}
    end
  end
```

## 3. The `move` tool says what it takes

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  Agent->>Door: tools/list
  Door-->>Agent: move.inputSchema moves.items is oneOf an integer (minimum 0) or {from, exit, count}#59; why and plan are strings#59; description states the batch rule
```

## 4. A BYOK seat gives its model the same offer

```mermaid
sequenceDiagram
  participant Seat
  participant Builder
  alt not a BYOK seat, or no match log yet (byokSeatAbout)
    Seat->>Builder: buildUserPrompt(…) with no about: no seat table, no history
  else BYOK seat with a match log
  Seat->>Seat: seats = localOfferSeats: Player X / Agent / AI; relation you on the offered seat only (no owner, no also you locally)
  Seat->>Builder: recentFromMoves(geometry, opening, log moves, me)
  alt the log does not replay
    Builder-->>Seat: throws; about = {seats} only, the history block is left out
  else
    Builder-->>Seat: the window's recent lines
  end
  end
  loop each completion of the turn
    Seat->>Builder: buildUserPrompt(state, me, offer, …, about{seats, recent + this turn's lines})
    Seat->>Seat: apply the reply's legal prefix
    opt a step applied
      Seat->>Seat: append {seat, move, logEventsOf(before, after, move)} to recent
    end
  end
```

## 5. The builder renders the about blocks

```mermaid
sequenceDiagram
  participant Caller
  participant Builder
  Caller->>Builder: offer(state, seat, about?)
  opt about.seats
    Builder->>Builder: "Seats in turn order:" one row each (kind, name cut to one line, relation)
  end
  Builder->>Builder: "Starvation: … dominationN=<state> … Streaks: …" (always)
  alt about.recent undefined
    Builder->>Builder: no history block
  else recent given
    Builder->>Builder: recentWindow: from the start of this seat's last completed run
    alt window empty
      Builder->>Builder: "Since your last turn: nothing recorded yet."
    else
      loop each run
        alt the run has no printable event
          Builder->>Builder: "<seat>, <n> steps: nothing"
        else
          Builder->>Builder: events in order, at most 12, then "… +k more"
        end
      end
    end
  end
  Builder->>Builder: rows: spd = allowance of the group on from, left = spd − spent, then = what the stack on exit has left after apply (0 when none of the mover's stands there)
  Builder->>Builder: batch rule line, then the reply instruction
```

## 6. One reply walks a stack twice (P109 D8)

> **Amended by P118** ([mcp-batch-refusal SCENARIOS](../mcp-batch-refusal/SCENARIOS.md), shipped): 6a's two `an index is unknown or illegal now` branches and 6b's "lastError names the entries" gain the entry, the reason and what was applied; MCP stays atomic (decided 2026-12-10); entries after an entry that ends the match are ignored on both seats. The text below carries P118.

Two exchanges. The door and the BYOK seat do not recover the same way. A malformed entry never reaches resolution: the whole reply is unusable first. After a usable reply, BYOK recovery is [byok-batch-turn](../byok-batch-turn/byok-batch-turn.md) invariants 2 and 3. An empty `moves` with `endTurn: true` is that packet's pass, not a path here.

The door leaf is the object store. The BYOK leaf is the injected chat completion (`fetchImpl`). A scripted `playLlmBotTurn` that does not probe that fetch is not a 6b path.

### 6a. The door is all or nothing

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  participant Store
  Agent->>Door: tools/call move, a row then a step from where that row landed
  alt the reply is not usable
    Note over Door: not an array of integers or step objects, or endTurn is not a boolean. A zero count, a missing field, an array, a non-integer.
    Door-->>Agent: error "reply is not usable", stop false
    Note over Store: write nothing
  else an entry resolves to nothing
    Note over Door: unknown row, or a row that is not a step
    Door-->>Agent: error <refusal sentence>, stop false, refused applied 0, no offer
    Note over Store: write nothing
  else an entry is not legal now
    Note over Door: wrong from, over the allowance, or gone. An earlier legal entry does not save the reply.
    Door-->>Agent: error <refusal sentence>, stop false, refused applied 0, no offer
    Note over Store: write nothing
  else an applied entry ends the match
    Note over Door: stop at the win. Later entries are ignored, not refused.
    Door->>Store: put the position after the ending entry, append the move lines and agentReply
    Door-->>Agent: applied true, stop true, summary, matchEnded + match-ended note when entries were ignored
  else every entry applies and the match goes on
    Door->>Store: put the position after every entry, append the move lines and agentReply
    Note over Store: agentReply.moves is the entries as sent. resolved is the applied steps, in order.
    Door-->>Agent: applied true, the new offer, stop false while the turn goes on
  end
```

### 6b. The BYOK seat keeps only a nonempty prefix

```mermaid
sequenceDiagram
  participant Seat
  participant Model
  Seat->>Model: chat/completions, the offer
  Model-->>Seat: reply text
  alt the text is not a usable batch
    Note over Seat: greedy-v1 finishes the seat-turn. No step from this reply. llmFallbacks is 1.
  else usable, and no entry applies
    Note over Seat: unknown row, or not legal before any apply. greedy-v1 finishes the seat-turn. llmFallbacks is 1. lastError is the refusal sentence.
  else a legal prefix applied, then an entry fails
    Note over Seat: the prefix stays. The bad entry is not applied. endTurn is ignored. llmFallbacks is 0. lastError is the refusal sentence.
    alt no legal step remains
      Note over Seat: force endTurn. No further completion.
    else
      Seat->>Model: chat/completions again, the post-prefix offer; Your last reply carries what failed, why, and what was applied
    end
  else an applied entry ends the match
    Note over Seat: stop at the win. Later entries are ignored, not refused. lastError is the match-ended note when entries were ignored. No further completion.
  else every entry is legal now
    Note over Seat: every entry is played, in order. Each is checked against the position after the entries before it. No Your last reply line.
  end
```
