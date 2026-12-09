# agent-offer-combat-owner — destination owner, combat preview, shared teaching

**Packet:** [P117 — Agent offer: combat preview, destination owner, shared teaching](../../design/packets/P117-agent-offer-combat-owner-teaching.md)
**Issues:** [#161](https://github.com/hochgi/conquarrow/issues/161) ·
[#163](https://github.com/hochgi/conquarrow/issues/163)
**SPEC:** read [§4](../../../SPEC.md), [§6.2](../../../SPEC.md), [§6.3](../../../SPEC.md).
**No game rule is added, changed, or implied.** Nothing is owed to SPEC §11.
The packet changes agent-offer text only; `apply`, `legalMoves`, combat,
conversion, and match logs are read, never changed. If this disagrees with
SPEC.md, SPEC wins.

**Layer:** `@conquarrow/byok-offer` (`formatLegalMoves`, `annotateMove`,
`buildUserPrompt`, `offerText`, shared `AGENT_TEACHING_NOTE`, `COMBAT_PREVIEW_LEGEND`,
`EXIT_OWNER_LEGEND`, pure `resolveBattleWith` over `RulesPort.combatLosses`
matching rules-core `resolveBattle`); MCP door (`tools/list`, `observe`,
`move`); web BYOK `buildSystemPrompt`. **Protocol:** MCP `tools/call`, BYOK
chat-completions; see
[SCENARIOS.md](./SCENARIOS.md). No `contracts`, `geometry-*`, match-log, board
map, `STATE_JSON`, heuristic, web human-UI, infra, or AWS change.

**Features:** [core](./agent-offer-combat-owner.core.feature) ·
[edge cases](./agent-offer-combat-owner.edge-cases.feature) ·
[SCENARIOS.md](./SCENARIOS.md).

**Counts:** 12 core scenarios · 16 edge-case scenarios · 14 invariants ·
4 SCENARIOS.md diagrams · 0 `alt` / `opt` / `par` diagram branches · 0 SPEC §11
items · 0 ADRs. Online/infra BSSN recorded in P117; no unexpected cost; no big
behavioural shift (offer facts only, generated from existing state + `apply` /
`resolveBattle`).

## Purpose

An agent reading a legal step currently sees `combat` only when an enemy stack
stands on the destination, not *how* the fight resolves. It sees `onto_home`
only when the destination is already my territory; every other destination's
owner must be guessed. It receives no explicit shared teaching for stay-behind,
count-1 attacks, entering enemy territory, or conversion. This packet prints
facts already fixed by SPEC, one shared teaching note, and legend lines. No
move becomes legal or illegal; no tag changes which row `apply` accepts.

## Terms

| term | meaning here |
|---|---|
| **row** | one numbered `LEGAL_MOVES` step `[i]`, printed by `formatLegalMoves`. |
| **from** | source arrow `move.from`. |
| **exit** / **destination** | destination arrow `move.exit`. Called *exit* in printed rows. |
| **me** | `state.activePlayer` / `me` passed to `annotateMove`. |
| **owner** | `state.territory.get(move.exit)`. `undefined` prints `none`; `me` prints `me`; any other `PlayerId` prints that id. |
| **combat** | existing tag printed iff destination holds a group whose `owner !== me`. |
| **A** | attacking heads `move.count`. Printed before `v`. |
| **D** | defender heads on destination. Printed after `v`. |
| **a-X** | attacker heads lost, `X = A - resolveBattle(A,D).aRem`. |
| **d-Y** | defender heads lost, `Y = D - resolveBattle(A,D).dRem`. |
| **land** | `yes` iff `resolveBattle(A,D).aRem > 0 && resolveBattle(A,D).dRem === 0`; printed `land=yes` / `land=no`. |
| **combat clause** | `combat=AvD a-X d-Y land=Z`, printed only on `combat` rows. Example `combat=2v3 a-2 d-3 land=no`. |
| **stay-behind** | SPEC §6.2: an attack may not empty `from`; at least one head remains; a lone head cannot attack. |
| **life line** | SPEC §6.3 territory-grade stretch connecting a stack on enemy land to its own territory. Stack grade and dormant do not protect. |
| **territory grade** | SPEC §6.1 anchor grade; read, never re-defined. Entering enemy territory uses SPEC §6.3's territory-grade `from`. |

## Output shape

One step row remains one line. The new `exit_owner=` value is a `tags=` entry.
The new `combat=` clause is a separate clause, not a `tags=` value. `combat=`
spacing contains no commas; `tags=` remains comma-joined. Current clauses stay.

```
[i] step from=… exit=… count=… … trailLen=N combat=AvD a-X d-Y land=Z advances=… tags=combat,exit_owner=…
```

When no combat clause applies, `combat=` is absent. When no other tags apply,
`tags=exit_owner=…` still prints because `exit_owner=` always applies. `onto_home`
still prints iff destination territory is `me`, alongside `exit_owner=me`.
`combat=` appears before `advances=` / `denies=`, after `trailLen=`, before
`tags=`. `endTurn` has no `exit_owner`.

## Flow

```mermaid
flowchart TD
  S["legal step"] --> O["destination territory owner"]
  O --> M{"owner == me?"}
  M -- yes --> OM["exit_owner=me + onto_home"]
  M -- no --> N{"owner == none?"}
  N -- yes --> ON["exit_owner=none"]
  N -- no --> OE["exit_owner=<seat>"]
  S --> C{"destination holds enemy group?"}
  C -- no --> P["no combat clause; combat tag absent"]
  C -- yes --> R["resolveBattle(count, defender.heads)"]
  R --> CP["combat=AvD a-X d-Y land=Z + combat tag"]
```

## Legend additions

The `LEGAL_MOVES` legend appends:

- `exit_owner=me|none|<seat>: who owns destination territory; onto_home means me`
  rendered precisely as `exit_owner=me`, `exit_owner=none`, or
  `exit_owner=<seat>`; `onto_home` synonymous with `exit_owner=me`.
- `combat=AvD a-X d-Y land=yes|no: combat preview; A=count attacking, D=defender
  heads, X/Y heads lost, land=yes iff attacker lands` with `a-` / `d-` spelling;
  `land=no` / `land=yes`. Exact rendered line is stored in
  `COMBAT_PREVIEW_LEGEND`.

No legend for `combat=` says anything `resolveBattle` does not print.

## Shared teaching note

`AGENT_TEACHING_NOTE` is exported from `@conquarrow/byok-offer`. Both doors
receive the *same string*. BYOK `buildSystemPrompt(me, reasoning)` appends it
after verbatim `docs/byok-teaching.md`, before `BOARD_MAP_NOTE`. MCP
`tools/list` appends it to `observe` and `move` tool descriptions. No other
system prompt, tool, result block, or formatter gets a drifting second teaching
source.

The short note says:

1. **Stay-behind.** An attack may not empty `from`; a lone head cannot attack;
   at least one head must remain on `from`.
2. **Count-1.** From any stack with stay-behind, `count=1` kills a single
   defender at no attacker cost when `D=1`; when `D≥2` it trades 1-for-1 and
   does not land; read `combat=`. `D=1` prints `combat=1v1 a-0 d-1 land=yes`;
   `D≥2` prints `a-1 d-1 land=no`, with `AvD` printing the actual `D`, e.g.
   `combat=1v3 a-1 d-1 land=no`.
3. **Entering enemy territory.** A step onto another player's territory is legal
   only when `from` is my territory, or `from` is in my trail and that stretch
   is territory grade.
4. **Conversion.** A stack on enemy land with no life line to its own territory
   converts intact to the seat that owns the land; stack grade and dormant do
   not protect.
5. **Facts.** `exit_owner`, `combat`, `combat=`, `onto_home` name outcomes;
   they are not orders. `combat=` spells `a-` attacker loss, `d-` defender
   loss, `land=` whether attacker lands.

Every sentence cites SPEC §4, §6.2, §6.3; nothing is invented. The full BYOK
teaching file gains only `combat`, `combat=`, `combat=AvD…`, `exit_owner` in
its tag list; it does not gain a drifting second copy of `AGENT_TEACHING_NOTE`.

## Invariants

1. The system shall print `exit_owner=me`, `exit_owner=none`, or
   `exit_owner=<seat>` on every legal step row.
2. When destination territory owner is `me`, then `exit_owner=me` shall print.
3. When destination territory owner is `me`, then `onto_home` shall print.
4. When destination has no territory owner, then `exit_owner=none` shall print.
5. When destination territory owner is another `PlayerId`, then
   `exit_owner=<seat>` shall print that id.
6. `exit_owner` shall depend only on `state.territory.get(move.exit)`, not on
   `combat`, `cut`, `near_trail`, trails, or destination stacks.
7. When destination holds no enemy group, then `combat` shall not print.
8. When destination holds no enemy group, then `combat=` shall not print.
9. When destination holds an enemy group, then `combat` shall print.
10. When destination holds an enemy group, then `combat=AvD a-X d-Y land=Z`
    shall print with `A=move.count`, `D=destination.heads`,
    `X=A-resolveBattle(A,D).aRem`, `Y=D-resolveBattle(A,D).dRem`, `Z=yes` iff
    the attacker lands, else `no`.
11. `combat=` output shall equal the actual `apply` combat outcome for that
    step: attacker losses, defender losses, and whether attacker lands.
12. The `combat=` preview shall not change legality, `apply`, match logs, or
    which `combat` rows are offered.
13. The `LEGAL_MOVES` legend shall document `exit_owner=` and `combat=`, and
    retain `onto_home` + `combat`.
14. `AGENT_TEACHING_NOTE` shall be the one shared teaching source; BYOK and MCP
    shall include identical content, covering stay-behind, count-1 attacks,
    territory-grade entry onto enemy land, conversion with no life line, and
    the new `combat=` / `exit_owner=` facts; `SPEC.md` shall win on conflict.
