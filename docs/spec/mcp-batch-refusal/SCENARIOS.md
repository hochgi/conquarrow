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

Open decision 1 is drawn as an `alt` in diagram 1: `option A` (MCP atomic) and
`option B` (MCP applies the legal prefix). A reviewer who accepts one deletes
the other branch and its tagged scenarios. Open decision 2 (a step after a
game-deciding entry) is drawn as an `alt` with both variants.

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
  else every entry applies
    Door->>Store: one conditional put of the position and log lines
    Door-->>Agent: applied true and the offer, or stop true (unchanged)
  else an entry is refused
    Door->>Builder: explainRefusal(offer, position at entry k, entry k)
    Builder-->>Door: RefusalDetail (entry, of, submitted, step, code, reason, hint)
    alt option A, MCP atomic
      Door->>Builder: formatRefusal(detail, nothing applied)
      Builder-->>Door: sentence
      Note over Store: state, version and log unchanged, no write
      Door-->>Agent: isError, error sentence, stop false, refused with applied 0, no offer
    else option B, MCP applies the legal prefix, prefix empty
      Door->>Builder: formatRefusal(detail, nothing applied)
      Builder-->>Door: sentence
      Note over Store: nothing written, same as option A
      Door-->>Agent: isError, error sentence, stop false, refused with applied 0, no offer
    else option B, prefix nonempty, a legal step remains, endTurn is not honoured
      Door->>Builder: formatRefusal(detail, prefix applied)
      Builder-->>Door: sentence
      Door->>Store: one conditional put of entries 0..k-1, one version bump, one agentReply line
      alt the conditional put loses
        Door-->>Agent: error "the position changed; observe and try once", stop false
        Note over Store: nothing written, no refusal detail
      else the put wins
        Door->>Builder: offerText(post-prefix position, about.refusal = sentence)
        Builder-->>Door: offer with head line "Your last reply: ..."
        Door-->>Agent: isError, error sentence, applied true, refused, the new offer
      end
    else option B, prefix nonempty, no legal step remains
      Door->>Store: one conditional put of entries 0..k-1 then the turn ends and the burst
      Door-->>Agent: isError, error sentence, applied true, stop true, refused, no offer
    end
  end
  opt open decision 2, an earlier entry already decided the game
    alt D2 ignore
      Note over Door: later entries are ignored, the reply finishes as a win with the summary
    else D2 refuse
      Note over Door: the next entry is refused with code match_over, then the option branch above
    end
  end
```

What the agent can rely on after a refusal:

- `refused.entry` and `refused.of` say which entry and how many were sent. Both are zero-based and `entry < of`.
- `refused.code` is one of `unknown_row`, `end_turn_row`, `rejected`, `not_offered`, `match_over`.
- `refused.applied` is `0` (state, version and log unchanged) or the number of entries applied. The sentence says the same in words.
- `isError` is always `true`. `stop` is `false` unless option B's last step ended the turn.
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
  else every entry applies
    Note over Seat: unchanged, no Your last reply line
  else an entry is refused
    Seat->>Builder: explainRefusal(offer, position at entry k, entry k)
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

The BYOK seat keeps its prefix semantics under every option (option C, which
would change that, is not specced). Only what the model is **told** changes.
Under option A the MCP door and the BYOK seat still differ on whether the
prefix is applied; they now agree on the sentence that says so. Under option B
they agree on both, except that BYOK's empty prefix falls back to the greedy
heuristic and the door cannot.

## Coverage map

| scenario | diagram | branch |
|---|---|---|
| C1–C6, E1–E6 | 1 | an entry is refused (detail rows) |
| C7 | 1 + 2 | same sentence on both |
| C8, C13, E15 | 2 | prefix empty / prefix nonempty / latest only |
| C9, E8a | 1 | option A |
| C10, C11, E8b, E9, E10 | 1 | option B branches |
| C12, E13 | 1 + 2 | every entry applies / empty moves |
| E7i, E7r | 1 | opt, open decision 2 |
| E11, E12 | 1 | not this seat's turn, game over |
| E14 | 1 | the reply is not usable |
| E16, E17, E2, E3, E4 | pure byok-offer tests | explainer and caps |
| E18 | 1 + 2 | shared `BATCH_RULE` |
