# P109 — one reply may walk a stack twice

> **Not a game-rule change.** The engine already allows a stack to step again
> from where it landed. This packet lets one reply name that second step.
> No SPEC.md edit. No new route. No AWS change.

**Status:** awaiting review. **Depends on:** P61, P92, P108. **Issue:**
[#123](https://github.com/hochgi/conquarrow/issues/123).
**Spec:** [agent-context-v2](../../spec/agent-context-v2/agent-context-v2.md) (D8, E5, E7) ·
[SCENARIOS](../../spec/agent-context-v2/SCENARIOS.md) §6.

## Symptom

A stack that loops out through enemy ground and back to close ends on the tile
it started from. No single offer row is that circle. The reply had to take the
first step, then wait for the next offer to step back.

## Decisions

See D8. In short:

1. A `moves` entry is an integer row of the offer the reply answers, or a step
   `{"from", "exit", "count"}`.
2. Each entry is resolved when it is reached, against `rules.legalMoves` at
   that moment. The stack's allowance minus `spent` is the budget. Nothing new
   is counted.
3. The door is all or nothing. An unusable reply, an entry that resolves to
   nothing, or an entry that is not legal now writes nothing.
4. A BYOK seat keeps [byok-batch-turn](../../spec/byok-batch-turn/byok-batch-turn.md)
   invariants 2 and 3. An empty prefix finishes with `greedy-v1`. A nonempty
   prefix is kept, `endTurn` is ignored, and the seat re-prompts.
5. The log's `agentReply.moves` keeps the entries as sent. `resolved` keeps the
   applied steps.

## Out of scope

Closing-path hints, stuck-tip reason lines, and trimming `STATE_JSON`. Those
stay on the backlog under issue #123.
