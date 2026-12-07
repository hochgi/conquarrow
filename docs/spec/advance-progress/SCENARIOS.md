# advance-progress — sequence diagrams

Participants are the seams the tests probe: **Client** (the browser door's
caller, or the agent on the MCP door), **API** (`createOnlineApi` and the
heal it runs), **Door** (`handleMcpHttp`), **Store** (the `ObjectStore`
leaf, backed by the probed S3 adapter) and **WS** (`PostToConnection`, a
counted fake). The heuristic and `remainingMs` are synchronous deps — counted
or scripted fakes, never probed. [Overview](./advance-progress.md).

Each diagram below, including every `alt`, is a component test in
`packages/online-api/test/advance-progress.scenarios.test.ts`. The component
is the API / door; the probed leaf is the store. A kill is simulated by the
scripted heuristic throwing after a checkpoint has landed — the observable
the diagram pins is what the store holds and what the next request does.

## 1. A heal checkpoints each completed heuristic turn

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant Store
  participant WS
  Client->>API: GET /games/g/n
  API->>Store: get state v7 (heuristic seats to play)
  Note over API: advance seat A#59; checkpoint put state v8 + log lines v8 (no wake)
  API->>Store: put state v8 (seat A done), log, summary
  Note over API: advance seat B#59; checkpoint put state v8 + log lines v8 (no wake)
  API->>Store: put state v8 (seat B done), log, summary
  Note over API: stops at the human seat#59; nothing left to persist
  API->>WS: stateChanged v8 to every bound human, once
  API-->>Client: 200 {version 8, state, seats}
  alt gate trips before a heuristic choice (remaining below the reserve)
    Note over API: heuristic not called#59; server endTurn for that seat logged#59; advance stops
    API->>Store: put state v8 with the end-turn line, log, summary
    API->>WS: stateChanged v8 once
    API-->>Client: 200 {version 8, state, seats}
    Note over Client: the next read continues from the seat after the ended one
  else a checkpoint loses its conditional write
    API->>Store: put state v8 rejected (precondition failed)
    API->>Store: get state (the winning writer's version)
    API-->>Client: 200 with the winning position, no wake from this request
  end
```

## 2. A browser move checkpoints the turns after it

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant Store
  participant WS
  Client->>API: POST /moves If-Match 4 {move, submitId s}
  API->>Store: get state v4
  Note over API: apply the human move#59; advance heuristic seat A#59; checkpoint put state v5 (lastSubmit s) + log lines v5, no wake
  API->>Store: put state v5 (human move + seat A), log, summary
  Note over API: advance heuristic seat B#59; checkpoint put state v5 + log lines v5, no wake
  API->>Store: put state v5 (seat B done), log, summary
  API->>WS: stateChanged v5 to every bound human, once
  API-->>Client: 200 {version 5, groupHash, gameNumber}
  alt gate trips before a heuristic choice
    Note over API: heuristic not called#59; server endTurn for that seat#59; advance stops
    API->>Store: put state v5 with the end-turn line (lastSubmit s), log, summary
    API->>WS: stateChanged v5 once
    API-->>Client: 200 {version 5, groupHash, gameNumber}
  end
```

## 3. An agent move checkpoints, and its reply line rides the first write

```mermaid
sequenceDiagram
  participant Agent
  participant Door
  participant Store
  participant WS
  Agent->>Door: tools/call move {moves, endTurn, why, plan}
  Door->>Store: get state v4 (via the heal)
  Note over Door: apply the agent moves#59; advance heuristic seat A#59; first checkpoint carries the reply line
  Door->>Store: put state v5 (agent moves + seat A), log + reply line, summary
  Note over Door: advance heuristic seat B#59; checkpoint put state v5 + log lines v5
  Door->>Store: put state v5 (seat B done), log, summary
  Door->>WS: ping bound humans for v5, once
  Door-->>Agent: {applied true, version 5, stop true}
  alt gate trips before a heuristic choice
    Note over Door: heuristic not called#59; server endTurn for that seat#59; advance stops
    Door->>Store: put state v5 with the end-turn line, log, summary
    Door->>WS: ping bound humans for v5, once
    Door-->>Agent: {applied true, version 5, stop true}
  else a checkpoint loses its conditional write
    Door->>Store: put state v5 rejected (precondition failed)
    Door-->>Agent: tool error {error: "the position changed#59; observe and try once", stop: false}
  end
```

## 4. A kill after a checkpoint loses nothing finished

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant Store
  participant WS
  Client->>API: GET /games/g/n
  API->>Store: get state v7 (heuristic seats A and B to play)
  Note over API: advance seat A#59; checkpoint put state v8 + log lines v8
  API->>Store: put state v8 (seat A done), log, summary
  API--xClient: invocation lost during seat B's first choice (no answer)
  Note over Store: holds v8 with seat A's moves logged once, stamped v8
  Client->>API: GET /games/g/n again
  API->>Store: get state v8 (seat A done, seat B to play)
  Note over API: advance resumes at seat B — seat A is not replayed
  API->>Store: put state v9 (seat B done), log, summary
  API->>WS: stateChanged v9 to every bound human, once
  API-->>Client: 200 {version 9, state, seats}
```
