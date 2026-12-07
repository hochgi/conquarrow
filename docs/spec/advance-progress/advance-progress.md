# advance-progress — an advance that outlives its invocation still makes progress

**Issue:** [#159](https://github.com/hochgi/conquarrow/issues/159) — "Online
advance: a step that outlives the Lambda timeout can stick a game forever".
**Builds on:** [P95 online-reliability](../online-reliability/online-reliability.md)
D2 (the advance), [P92 remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md)
(the MCP door's own advance), [match-log-v2](../match-log-v2/match-log-v2.md)
(log lines and the reply line). **ADR:** [0011 — the server is the source of
truth](../../adr/0011-server-is-source-of-truth.md).
**Layer:** `packages/online-api` only — `game-advance.ts` (the advance),
`game-handlers.ts` (heal, opening, browser POST), `mcp-door.ts` (agent move),
`api-types.ts` / `mcp-http.ts` (the `remainingMs` leaf), `http-event.ts` /
`http.ts` / `mcp-lambda.ts` (Lambda context wiring). No rules-core, contracts,
web or infra change: the Lambda timeouts stay 60 s
(`infra/template.yaml`), and no game rule is added — the fail-safe move is the
server's existing `endTurn` for a heuristic seat, already played today when a
seat is pass-only (P95 D2) or reaches `MAX_MOVES_PER_TURN`.
**Features:** [core](./advance-progress.core.feature) ·
[edge cases](./advance-progress.edge-cases.feature) ·
[sequence diagrams](./SCENARIOS.md)

## Purpose

The server advances heuristic seats synchronously inside the request that
landed there (a browser POST, a heal on read, an MCP `move`/`observe`, the
opening). `ADVANCE_BUDGET_MS` (20 s) is checked only *between* moves and is
measured from when the advance starts, not from the Lambda deadline; and the
whole advance is persisted once, after it returns. So an invocation killed
at the 60 s Lambda timeout loses every move the advance had already made —
and because the bot is deterministic, the next heal redoes the same work and
is killed again. The game sticks.

This packet makes progress durable at the granularity the work is done:

1. a **remaining-time gate** — never start a heuristic choice the invocation
   likely cannot finish and persist;
2. a **fail-safe end-turn** — when the gate trips, the active heuristic
   seat's turn is ended by the server instead of its expensive choice being
   retried on every load;
3. **checkpoints** — after each completed heuristic turn inside an advance,
   what is done so far is persisted at the version this request will publish,
   so a kill afterwards discards nothing finished.

Scope is only this hole (issue #159). General latency and moving the advance
to an async worker (backlog, ADR 0011) are out of scope.

## Terms

| Term | Means |
|---|---|
| **remaining time** | milliseconds until the Lambda runtime kills this invocation, injected as `remainingMs?: () => number` on `OnlineApiDeps` / `McpHttpDeps`. Absent (tests, local runs) means unknown, and the gate is off. |
| **reserve** | `ADVANCE_BUDGET_MS` (20 000 ms) reused as the gate threshold: a heuristic choice is not started when remaining time is *below* the reserve. At exactly the reserve it is started. |
| **checkpoint** | a persist, mid-advance, of the position and log lines completed so far, at the **target version** of the request (the version the request will finally publish — never a new version of its own), carrying `lastSubmit` forward exactly as the final persist does. A checkpoint never wakes or pings. |
| **completed heuristic turn** | an advance step after which the active seat changes away from a heuristic seat the server was playing — including the forced `endTurn` at `MAX_MOVES_PER_TURN`. |
| **fail-safe end-turn** | the server's logged `endTurn` (`by: 'server'`) applied for the active heuristic seat when the gate trips, after which the advance stops. The seat's already-applied steps stay applied; the turn is over. |
| **target version** | the one version a request publishes: heal `version + 1`, opening `0`, POST/move `version + 1`. Checkpoints and the final persist all write that version, each conditional on the body the previous write of this request produced. |

## Decisions (online BSSN, recorded here)

### D1 — the gate runs before a heuristic choice, and nowhere else

`advance` gains an options argument
`{ remainingMs?: () => number, checkpoint?: (progress) => Promise<void> }`
and becomes async (every caller already awaits). Before the server plays a
heuristic choice for the active seat — and only there: not for a pass-only
seat's `endTurn`, which is cheap, and not when the active seat is a human or
agent's, where the advance stops anyway — it reads `remainingMs()` when
present. Below the reserve it does not call the heuristic. The elapsed-budget
check (20 s from advance start) and `ADVANCE_MAX_MOVES` are unchanged and
still run first, at the top of the loop: an elapsed stop leaves the seat
mid-turn for the next request, as today; only the gate ends the seat's turn.

Why the reserve is the whole budget: the gate's question is "can this
invocation still finish a choice *and* the persist that follows?", and a
choice is what can take an unbounded slice of the budget. One full
`ADVANCE_BUDGET_MS` of headroom is the existing unit everything else is
already sized against (it is also what keeps a normal advance under API
Gateway's cap). A smaller constant would be a second magic number to defend.

### D2 — the gate fail-safe ends the turn, then stops

On a gate trip the advance applies the server's `endTurn` for the active
heuristic seat (logged `by: 'server'`, exactly like the pass-only and
`MAX_MOVES_PER_TURN` end-turns) and stops. It does not continue to the next
seat: the next seat's first choice would face the same low remaining time,
and one ended turn per request is progress the next request — with a fresh
invocation's full remaining time — continues from. The ended seat is never
retried for the choice the gate refused, because its turn is already over in
the persisted position.

### D3 — checkpoints persist completed heuristic turns, at the target version

The advance awaits `checkpoint({game, logged})` after each completed
heuristic turn, `logged` being every move this advance call has applied so
far. The caller that owns the persist (one shared helper for the HTTP doors,
the same shape in the MCP door) writes the not-yet-persisted slice —
prefix moves the caller applied before calling `advance` (the POST's own
move, an agent's moves) plus the advance's slice — at the target version,
conditional on the body its previous write returned, and remembers how much
it has persisted. Checkpointed log lines are stamped with the target
version, like the final persist's, and appear exactly once across
checkpoint + final writes of the request.

A seat that is pass-only *at its turn's start* checkpoints nothing (its
`endTurn` is one cheap `apply` and is carried by the next checkpoint or the
final persist); a heuristic seat that made choices and then has no legal
step completes its turn with the server's `endTurn` and checkpoints like any
other completed heuristic turn. A turn the elapsed budget stops mid-way is
covered by the final persist, as today.

### D4 — the final persist publishes the remainder; wakes happen once

When `advance` returns, the caller persists whatever slice remains
unpersisted — nothing, when the last checkpoint already wrote the final
position. Only then does the request wake (`stateChanged` to every bound
human) or ping (MCP), exactly once, as today. A checkpoint is invisible to
clients except that the position it wrote is what a later read — including
the heal after a kill — loads and continues from.

`lastSubmit` rides every checkpoint of a POST exactly as it rides the final
persist today, so a client retrying a POST whose invocation died after a
checkpoint is answered as a duplicate of the version that POST produced
(P95 D1), never applied twice.

### D5 — a lost checkpoint race is the existing lost race

If a checkpoint's conditional write fails with `PreconditionFailed`, the
advance stops there (the error propagates out of it) and the door takes the
lost-race path it already takes today: the heal serves the winner's loaded
position; a POST answers duplicate-or-412 (`afterLostRace`); an MCP `move`
answers the position-changed tool error. No wake comes from the losing
request, and it writes nothing further. A checkpoint failure that is *not*
a lost race propagates as the final persist's failures do today on that
path (POST: 500 result; heal and MCP: thrown), with earlier checkpoints
already durable.

### D6 — the MCP reply line rides the first persist

An agent `move`'s reply line (match-log-v2 D4) is written by whichever
persist of its request lands first — the first checkpoint when one fires,
else the final persist — exactly once, after that persist's move lines.
Moves an invocation loses after a checkpoint therefore never lose their
reply line: the line is already in the log the checkpoint appended.

### D7 — remaining time is a per-invocation leaf at the composition roots

`OnlineApiDeps.remainingMs` and `McpHttpDeps.remainingMs` are optional
clock-shaped leaves (adapter-leaf-dependencies: a clock is I/O here too).
`onlineDeps` forwards it. The HTTP Lambda handler takes the Lambda
`context` as its second argument and, when it provides
`getRemainingTimeInMillis`, builds the request's deps with
`remainingMs: () => context.getRemainingTimeInMillis()`; absent a context
the request runs with no `remainingMs` (existing handler tests, local
runs). The MCP Lambda does the same per event. No handler signature that
tests drive through `OnlinePort.handle` changes.

### Known residual

A single heuristic *call* is synchronous JS and cannot be interrupted once it
has started. The gate only decides whether to *start* a call: it refuses when
`remainingMs()` is below the reserve, `ADVANCE_BUDGET_MS` (20 s). Checkpoints run after each completed
heuristic turn, so they make earlier completed turns durable, but not the
earlier steps of the turn the call belongs to.

**Open question (untested, 2026-12-07).** The reserve is a fixed 20 s, but a
call can take longer than 20 s. So a heuristic call that takes between 20 s
and the time left in the invocation can be *started* with less time left than
it needs, run into the Lambda timeout (60 s), and be killed with that step
unsaved. Because the bot is deterministic, the next load starts the same call
again. From a standing start (about 60 s left) this needs a call of more than
about 60 s; later in an invocation, after earlier steps have used time, a
shorter call is enough. Example: 25 s left, the gate lets the call start
(25 ≥ 20), and a 30 s call outlives the invocation.

Nothing measured bounds one online step. The 2026-12-07 stress hunt timed
`chooseTurnBeam` (the local full-turn planner), not the server's per-step
`chooseMove`
([stress-2026-12-07](../../research/stress-2026-12-07/README.md)). Closing the
gap, if it is real, needs a larger or adaptive reserve, a cooperative/async
search, or the async worker ADR 0011 already reserves. None of that is built
here, and no code changes with this note.

This replaces earlier wording that put the residual only above ~60 s from a
standing start and said one step exceeding the budget is covered. A step is
covered only if the gate refuses it or it completes; a step started above the
reserve can still outlive the invocation.

## Flow

```mermaid
stateDiagram-v2
  [*] --> Advancing
  Advancing --> Advancing: completed heuristic turn<br/>checkpoint persist (same version, no wake)
  Advancing --> Stopped: choosing seat, winner, elapsed budget, move cap
  Advancing --> EndedForTime: gate trips<br/>server endTurn for the seat, then stop
  EndedForTime --> Stopped
  Stopped --> [*]: final persist of the remainder, one wake
```

## Invariants (EARS)

1. *Event-driven*: When an advance completes a heuristic seat's turn, the
   server shall checkpoint the position and every log line applied so far at
   the request's target version before playing the next seat.
2. *Ubiquitous*: Every log line stamped with a version shall be appended
   exactly once across that request's checkpoints and final persist, and the
   lines stamped `V` replayed from the position at `V - 1` shall reach the
   position persisted at `V`.
3. *Unwanted*: If `remainingMs` is present and reads below `ADVANCE_BUDGET_MS`
   before a heuristic choice, then the server shall not call the heuristic
   for that choice, shall apply its own `endTurn` for the active seat, and
   shall stop the advance.
4. *State-driven*: While remaining time is at or above the reserve, or
   `remainingMs` is absent, the gate shall not refuse a heuristic choice.
5. *Ubiquitous*: A checkpoint shall carry `lastSubmit` forward exactly as the
   request's final persist does, so a retried submit is a duplicate, never a
   second application.
6. *Ubiquitous*: Checkpoints shall not wake or ping; a request that persists
   moves shall wake or ping exactly once, after its final persist.
7. *Unwanted*: If a checkpoint loses its conditional write, then the advance
   shall stop and the door shall take its existing lost-race path, writing
   nothing further for that request.
8. *Event-driven*: When an invocation is lost after a checkpoint, the next
   read of the game shall continue the advance from the checkpointed
   position, and the checkpointed moves shall not be replayed or relogged.
9. *Ubiquitous*: The elapsed-budget stop and the move cap shall behave as
   before this packet, and neither shall end a seat's turn by itself.
10. *Ubiquitous*: At remaining time exactly equal to the reserve, the server
    shall start the heuristic choice.

## Counts

10 invariants · 2 feature files (6 core scenarios, 10 edge-case scenarios
including 1 outline) · 4 sequence diagrams, 9 paths (10 tests: diagram 4's
kill and resume are two tests). No SPEC.md change. No
envelope change. Residual recorded above and in the backlog.
