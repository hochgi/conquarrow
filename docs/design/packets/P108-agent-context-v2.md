# P108 — Agent context v2 (first slice): seats, starvation, since your last turn, honest step counts

> **Not a game-rule change.** byok-offer (the shared builder: seat table,
> starvation line, recent-events block, row tempo slot, batch rule),
> online-api (the door builds `about` from the invite and `log.jsonl`; the
> `move` schema), web (the BYOK seat builds `about` from its seats and local
> log). No SPEC.md edit, no new route, no AWS change. MCP and BYOK get the
> same text from the same builder.
> Breaking: the LEGAL_MOVES tempo slot (`spd` is the group's allowance,
> `then=` added), the offer gains blocks, and `move`'s schema is stricter.

**Status:** awaiting review. **Depends on:** P92, P93, P106, P107. **Issue:**
[#123](https://github.com/hochgi/conquarrow/issues/123) (first slice).
**Spec:** [agent-context-v2](../../spec/agent-context-v2/agent-context-v2.md) ·
[SCENARIOS](../../spec/agent-context-v2/SCENARIOS.md).

## Symptom

From the P93–P97 playtests:

- The offer named seats by letter only.
- It said nothing about what happened since the agent's last turn.
- It hid the starvation clock in `STATE_JSON`.
- A split row read `left=-1` for a legal step.
- The `move` schema declared neither integer indices nor `why` / `plan`.
- No text said that every index in a reply refers to the same offer.

## Decisions

See the spec's D1–D7. In short:

1. A seat table (kind, name, `you` / `also you` / `your owner`).
2. A starvation line read from the state.
3. "Since your last turn": the P107 log events of every move from the start of the agent's last completed turn, one line per turn.
4. Row tempo: `spd` = the allowance of the group on `from`, `left` = `spd − spent` (≥ 1), and `then=` the steps the stack on `exit` keeps. The `-1` was the display, not an illegal row.
5. The `move` schema: integer `moves` items, plus `why` and `plan` strings.
6. The batch rule is stated (indices stay; no `{from, exit, count}`).
7. One builder, so the door's offer block equals the BYOK prompt for the same `about`.

## Scope

Issue #123 is M–L. This packet ships the header, the history and the protocol
fixes. The next slice (P109) is the geometry hints:

- a closing path per exposed tip and per outward step;
- stuck-tip reason lines;
- trimming or dropping `STATE_JSON` once those hints replace what it carries.

## Gilad's answers (2026-11-29, follow-up after the merge)

1. **Local seats.** A local game is one screen, so no seat reads `your owner`: humans read `Player <letter>`, the offered BYOK seat reads `Agent (you)`, and any other model seat reads `Agent`. This was already the behaviour; the follow-up pins it in the spec and with a test over every local seat kind.
2. **Window length.** Stays one turn.
3. **Walking one stack twice in one reply.** Wanted (a loop out into enemy ground and back to close a trail ends on the tile it started from). That is P109. The follow-up rewords the batch rule as what the engine does today instead of "move each stack at most once per reply".

## Cost

- The door: per offer, one profile read per bound user and one read of `log.jsonl`, parsed whole (a 2,000-move log is about 370 KB).
- The BYOK seat: per turn, one replay of the local match log from the opening; events are computed for the window only.
- The offer grows by the starvation line, the batch rule, ` then=k` per row, the seat table (one line per seat) and the history (one line per turn in the window, at most 12 events each).

## Tests

- `packages/byok-offer/test/agent-context-v2.*.test.ts`: the seat table, the starvation line, the window and its rendering, the row tempo with a property test over played positions, and the identical-text invariant.
- `packages/online-api/test/agent-context-v2.scenarios.test.ts`: SCENARIOS 1–3.
- `packages/web/test/agent-context-v2.byok.test.ts`: SCENARIOS 4. `agent-context-v2.tracked-state.test.ts`: the setter that keeps the log the seat reads.
- `packages/online-api/test/agent-context-v2.about.test.ts`: one profile read per bound user.
- Changed: the door tests compare against `doorOfferText` (the builder's text for the rig's about); the P75/P80 goldens compare every row field except the tempo fields (`withoutTempo`), which agent-context-v2 pins; the P75 budget measures P75's text without P108's lines.
