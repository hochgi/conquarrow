# agent-offer-combat-owner — message flows

**Spec:** [overview](./agent-offer-combat-owner.md) ·
[core](./agent-offer-combat-owner.core.feature) ·
[edge cases](./agent-offer-combat-owner.edge-cases.feature)

One sequence diagram per protocol flow. Participants are the MCP door, BYOK
seat, store, shared builder, and model. Leaf the test may probe: `ObjectStore`;
`postToConnection` only if a notification would otherwise hide output; diagram 4
`ChatCompletionApi.post`, adapted as injected BYOK `fetchImpl`; no external LLM
network. Component tests at the Goldilocks seam use `@hochgi/test-kit` for
injected I/O at protocol edges, plus pure `@conquarrow/byok-offer` tests for row
bytes. Tests live in `packages/online-api/test/agent-offer-combat-owner.scenarios.test.ts`
for diagrams 1–3, `packages/web/test/agent-offer-combat-owner.byok.test.ts`
for diagram 4. **No `alt`, `opt`, or `par`.** Conditional *row contents* are
covered by scenario tests, not separate diagram branches. Every literal `;`
inside mermaid would be escaped `#59;`; no `;` occurs inside Mermaid.

## 1. MCP `observe` returns destination-owner + combat-preview facts

```mermaid
sequenceDiagram
  participant Agent
  participant Door as MCP door
  participant Store
  participant Builder
  Agent->>Door: tools/call observe {handle, board?}
  Door->>Store: read invite, state, log
  Door->>Builder: offerText(state, seat, about)
  Builder-->>Door: LEGAL_MOVES rows
  Note over Builder,Door: every step has exit_owner=me exit_owner=none or exit_owner=<seat>
  Note over Builder,Door: combat rows keep combat and add combat=AvD a-X d-Y land=Z
  Note over Builder,Door: combat=2v3 a-2 d-3 land=no is one rendered example
  Note over Builder,Door: legend documents combat= and exit_owner=
  Door-->>Agent: JSON block then offer block (+ map if asked)
```

Covered row contents: `exit_owner=me`, `exit_owner=none`, `exit_owner=D`,
`onto_home`, `combat`, `combat=`, `land=yes`, `land=no`, `a-`, `d-`, `AvD`,
non-combat absence. No `combat=` on non-combat. No tag is inferred from
`STATE_JSON`. No protocol fields are added; only printed offer content changes.

## 2. MCP `move` returns the next offer with the same facts

```mermaid
sequenceDiagram
  participant Agent
  participant Door as MCP door
  participant Store
  participant Builder
  Agent->>Door: tools/call move {handle, moves, endTurn, why?, plan?}
  Door->>Store: read state N
  Door->>Store: apply legal prefix
  Door->>Store: write state N+1 + log when steps remain
  Door->>Builder: offerText(state N+1, seat, about)
  Builder-->>Door: next LEGAL_MOVES rows
  Door-->>Agent: applied + version + offer block when steps remain
```

When steps remain the result's offer uses the same `formatLegalMoves` builder as
`observe`. `combat=`, `combat`, `exit_owner=`, `onto_home`, and legend lines
match `observe`. If the result has no offer no new offer fields are invented.

## 3. MCP `tools/list` shares teaching with BYOK

```mermaid
sequenceDiagram
  participant Agent
  participant Door as MCP door
  participant Builder
  Agent->>Door: tools/list
  Door->>Builder: AGENT_TEACHING_NOTE
  Builder-->>Door: shared short teaching note
  Door-->>Agent: observe + move + join + export tools
  Note over Door,Agent: observe + move descriptions include AGENT_TEACHING_NOTE
  Note over Door,Agent: stay-behind count-1 territory-grade conversion combat= exit_owner=
  Note over Door,Agent: no MCP-only teaching source
```

The note covers stay-behind; count-1 `D=1` / `D≥2`; count-1 kills one at no
attacker cost when `D=1`; count-1 trades 1-for-1 when `D≥2`; count-1 does not
land when `D≥2`. It covers territory-grade `from` before stepping onto enemy
territory; conversion of a stack on enemy land with no life line; conversion is
intact to the land's owner; `combat=`, `combat`, `exit_owner`, `onto_home` are
facts not orders. `SPEC.md` wins.

## 4. BYOK `observe`-equivalent turn receives shared teaching + same offer

```mermaid
sequenceDiagram
  participant Agent as BYOK seat
  participant Web as Web BYOK
  participant Builder
  participant LLM
  Agent->>Web: play BYOK turn
  Web->>Builder: buildSystemPrompt(seat, reasoning)
  Builder-->>Web: role + docs/byok-teaching.md + AGENT_TEACHING_NOTE + map legend
  Web->>Builder: buildUserPrompt(state, seat, moves, ...)
  Builder-->>Web: same rendered LEGAL_MOVES + legend
  Web->>LLM: system + user messages
  LLM-->>Web: JSON batch
  Web-->>Agent: applied steps + endTurn
```

BYOK `buildSystemPrompt` includes `AGENT_TEACHING_NOTE`; BYOK `buildUserPrompt`
receives the same `formatLegalMoves` output as MCP `offerText`. `combat=`,
`combat`, `exit_owner=`, `onto_home`, `COMBAT_PREVIEW_LEGEND`, and
`EXIT_OWNER_LEGEND` wording match MCP. No full-teaching rewrite; verbatim
`docs/byok-teaching.md` remains; no drifting second source.
