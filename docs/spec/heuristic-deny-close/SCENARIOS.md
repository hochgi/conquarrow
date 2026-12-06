# heuristic-deny-close — sequence diagrams

**Status: awaiting review.** [Overview](./heuristic-deny-close.md).

The deny-close reading reaches an agent the same way on both doors: the offer's LEGAL_MOVES rows are built by one
function (`annotateStep` in `@conquarrow/byok-offer`), so an MCP agent and a BYOK seat read identical tags and the
identical legend. Participants are the seams the tests probe:

- **Agent**: an MCP client calling `tools/call` `observe`.
- **Door**: `packages/online-api/src/mcp-door.ts` (`observe` → `offerText`).
- **Store**: the object store (`state.json`, `log.jsonl`), seeded with board G6.
- **Seat**: the web's BYOK seat (`packages/web/src/byokBot.ts`, `buildUserPrompt`).
- **Builder**: `@conquarrow/byok-offer` (`renderUserPrompt`, `annotateStep`, the legend).
- **Reader**: `packages/web/src/botDenyClose.ts` (`closeThreat`, `closeRelief`, `closeReliefTags`).

Every `alt` branch below (7 in all) has a test whose name starts with the diagram number and the branch name, e.g.
`SCENARIOS.md 1 denial …`. Diagram 1 is `packages/online-api/test/heuristic-deny-close.scenarios.test.ts`,
diagram 2 `packages/web/test/heuristic-deny-close.byok.test.ts`, diagram 3
`packages/byok-offer/test/heuristic-deny-close.offer.test.ts`. Board ids are the overview's Fixtures table.

## 1. The door's offer tags the rows that take away a close

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  participant Store
  participant Builder
  Agent->>Door: observe {handle} (seat B, board G6)
  Door->>Store: state N, log.jsonl
  Door->>Builder: offerText(state, B, about)
  Builder-->>Door: offer text
  alt denial
    Door-->>Agent: row -2,5,0 → -1,5,2 ×1 tags include denies_close:A
  else delay
    Door-->>Agent: rows -2,5,0 → -1,5,0 ×1 and ×2 tags include cut and delays_close:A
  else none
    Door-->>Agent: every other row has neither denies_close nor delays_close
  end
  Door-->>Agent: legend holds the D12 sentence once
```

## 2. The BYOK seat's prompt carries the same tags

```mermaid
sequenceDiagram
  participant Seat
  participant Builder
  Seat->>Builder: buildUserPrompt(state G6, B, …)
  Builder-->>Seat: prompt text
  alt default weights
    Seat->>Seat: LEGAL_MOVES rows and legend equal diagram 1's, byte for byte, for the same state
  else weight 0
    Seat->>Seat: BOT_DENY_CLOSE.weight = 0 gives the identical prompt (#59; the tag is a board fact)
  end
```

## 3. The builder reads relief once per offered row

```mermaid
sequenceDiagram
  participant Builder
  participant Reader
  loop each offered step (after = the state annotateStep already computes with rules.apply)
    Builder->>Reader: closeRelief(geometry, state, after, me)
    alt no threat
      Reader-->>Builder: [] (every enemy T is 0, board G9#59; after is never read)
    else threat
      Reader-->>Builder: reliefs (G1 attack → A with followUp, G11 attack → A without)
    end
    Builder->>Builder: tags += closeReliefTags(reliefs), after course.tags
  end
```
