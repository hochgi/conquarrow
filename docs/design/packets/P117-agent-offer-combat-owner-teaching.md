# P117 — Agent offer: combat preview, destination owner, shared teaching

> **Not a game-rule change.** Exposes facts the rules engine already knows on
> every agent-offer step, and ships one shared teaching note to MCP and BYOK
> seats. No `SPEC.md`, `contracts`, `rules-core`, `geometry-*`, movement,
> combat, conversion, match-log, or AWS change. No new `SPEC.md` §11 item.

**Status:** in progress on this branch. **Depends on:** P92 (remote agent MCP), P108 (agent context v2),
P114 (offer tags shared by MCP + BYOK), SPEC §4, §6.2, §6.3.
**Issues:** [#161](https://github.com/hochgi/conquarrow/issues/161) (combat
outcome preview on attack rows, plus shared teaching) +
[#163](https://github.com/hochgi/conquarrow/issues/163) (destination owner tag).
**Spec:** [agent-offer-combat-owner](../../spec/agent-offer-combat-owner/agent-offer-combat-owner.md),
[core](../../spec/agent-offer-combat-owner/agent-offer-combat-owner.core.feature),
[edge cases](../../spec/agent-offer-combat-owner/agent-offer-combat-owner.edge-cases.feature),
[SCENARIOS.md](../../spec/agent-offer-combat-owner/SCENARIOS.md).

## Problem

The agent offer tags a row `combat` when the destination holds an enemy stack,
but never says how the fight resolves. It says `onto_home` only when the
destination is already my territory; it does not say whether any other
destination is neutral or enemy-owned. Agents infer conversion risk wrongly,
mistake empty enemy-territory arrows for attacks, and guess count-1 combat
outcomes. MCP agents receive no teaching text; BYOK agents receive
`docs/byok-teaching.md`, but not the combat / ownership / conversion notes in
this packet.

## Decisions

1. **Destination owner tag on every legal step.** Add `exit_owner=me` when the
   destination arrow's territory owner is `me`; `exit_owner=none` when no seat
   owns destination territory; `exit_owner=<seat>` when another seat owns
   destination territory. `<seat>` is that `PlayerId`. The value reflects
   `state.territory`, independent of `combat`, `cut`, `near_trail`, enemy
   trails, or an enemy stack on the arrow. Keep `onto_home` as the existing
   synonym for `exit_owner=me`. No tag is added for trail ownership.
2. **Combat preview on every `combat` row.** Keep `combat`; add
   `combat=AvD a-X d-Y land=Z`. `A = move.count`; `D = destination.heads`;
   `X = A - resolveBattle(A,D).aRem`; `Y = D - resolveBattle(A,D).dRem`;
   `Z = yes` iff `resolveBattle(A,D).dRem === 0 && resolveBattle(A,D).aRem > 0`
   (the attacker lands); otherwise `Z = no`. `Z` prints `land=yes` / `land=no`.
   `A` and `D` are positive integers; `X` / `Y` are non-negative integers. The
   preview is computed only for combat rows; non-combat rows print no `combat=`.
   `combat=` is not a second legality check; the row is printed only because
   `legalMoves` offered it and `apply` reproduces the same outcome.
   **Placement:** after `trailLen=N`, before `advances=` / `denies=` clauses,
   before `tags=`. `combat` remains in `tags=`. Format spelling is lowercase
   `combat=`, `a-`, `d-`, `land=`.
   **Example:** `combat=2v3 a-2 d-3 land=no`.
3. **Reuse combat core.** The combat arithmetic comes from pure
   `resolveBattle` (`packages/rules-core/src/combat.ts`), whose per-round losses
   are `RulesPort.combatLosses`. Because `@conquarrow/rules-core` exposes only
   its package root and shipped tests require no `packages/rules-core` diff,
   `@conquarrow/byok-offer` implements a pure `resolveBattleWith` fight-to-wipe
   helper over injected `RulesPort.combatLosses`; it does not copy `combatLosses`
   or change rules-core. Prove output equals `resolveBattle(A,D).{aRem,dRem}` and
   actual `apply`. No rounding, approximation, or float. `resolveBattle(A,D)`
   names the already-tested rules-core query in scenario arithmetic.
4. **Legend.** The `LEGAL_MOVES` legend gains one `exit_owner=` line and one
   `combat=` line, printed for MCP and BYOK identically because both use
   `formatLegalMoves`. `onto_home`, `combat`, existing tags and clauses stay.
   `exit_owner=me` is not a replacement for `onto_home`; both print on
   my-territory rows.
5. **Shared teaching note.** Add `AGENT_TEACHING_NOTE`, exported from
   `@conquarrow/byok-offer`. One short note, one source. BYOK `buildSystemPrompt`
   includes it after the existing `docs/byok-teaching.md` body. MCP `tools/list`
   includes it on `observe` (and `move`, because a seat may see only result
   help) without changing result text. The note teaches, in short:
   - **Stay-behind:** an attack may not empty `from`; a lone head cannot attack;
     at least one head must remain.
   - **Count-1 attacks:** from any stack with stay-behind, `count=1` kills a
     single defender at no attacker cost when `D=1`; when `D≥2` it trades
     1-for-1 and does not land; read `combat=`.
   - **Entering enemy territory:** a step onto another player's territory is
     legal only when `from` is my territory, or `from` is in my trail and that
     stretch is territory grade. (SPEC §6.3.)
   - **Conversion:** a stack on enemy land with no life line to its own
     territory converts intact to the seat that owns the land; stack grade and
     dormant do not protect. (SPEC §6.3.)
   - **Destination / combat tags:** `exit_owner=me`, `exit_owner=none`,
     `exit_owner=<seat>`, `onto_home`, `combat`, `combat=AvD a-X d-Y land=Z`;
     `combat=` and `exit_owner=` are facts, not orders.
   The note says where it conflicts, `SPEC.md` wins. No sentence invents a
   rule; every clause is read back to SPEC §4 / §6.2 / §6.3.
6. **`docs/byok-teaching.md`.** Keep it; append only tag-name updates for
   `combat`, `combat=`, `exit_owner` (no second copy of the short shared note).
   Full BYOK teaching remains verbatim `docs/byok-teaching.md`; the new shared
   note is additional. No MCP-only teaching source.

## Scope

**In:** `packages/byok-offer/src/prompt.ts`, `packages/byok-offer/src/teaching.ts`,
`packages/byok-offer/src/combat-preview.ts`, `packages/byok-offer/src/index.ts`,
`packages/online-api/src/mcp-door.ts`,
`packages/web/src/byokBot.ts`, `docs/byok-teaching.md`, `docs/spec/...`, this
packet, `docs/design/02-work-packets.md`, `docs/design/backlog.md`. Tests:
`packages/byok-offer`, `packages/online-api`, `packages/web`. No
`packages/rules-core` or `packages/contracts` diff.

**Out:** changing `apply`, `legalMoves`, combat losses, conversion, which steps
are offered, `Move`, `RulesPort`, `GeometryPort`, match log, `about`, `STATE_JSON`,
board map, agent heuristics, `web` human UI, removing `onto_home`, removing
`combat`, life-line / conversion-risk tags (#166), destination trail owner,
destination stack owner, combat `hold=`, combat losses in match-log `about`
(already there), refused-batch reasons (#162), enemy-move feed (#164), dry run
(#165). No generated `dist/` edits. No deploy.

## Verification

`pnpm verify`; `pnpm test:mutation:changed`; reviewer reads spec ↔ tests ↔
code, every `SCENARIOS.md` path, every suppression. PR `🤖:`. No §11, ADR, or
SPEC edit.
