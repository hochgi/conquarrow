# event-pacing — major events read at 1×, a burst can be sped up or skipped

**Packet:** [P111 — Event animations: slower, clearer beats](../../design/packets/P111-event-animations.md)
**Issue:** #124. **SPEC:** none (presentation only; no game rule).
**Amends:** [convert-spent](../convert-spent/convert-spent.md) (hand-off 700 → 800 ms;
the spectated conversion gap now scales with playback speed) ·
[spectated-turn-camera](../spectated-turn-camera/spectated-turn-camera.md) (the
playback-speed preference also scales effects).
**Features:** [core](./event-pacing.core.feature) · [edge cases](./event-pacing.edge-cases.feature)

Not a protocol delivery: no HTTP, WebSocket or MCP request changes, so there is
no `SCENARIOS.md`. Skip and catch-up are client-side.

## Purpose

Since every seat replays (P94), conversions, fights, closures and cuts went by
faster than a person can read, and the next spectated step started 400 ms
later on top of a beat that runs 1200 ms. New territory also showed its new
colour before the fill reached it. This feature lengthens the major beats,
waits for them during spectated playback, holds the old colour under a
capture until the fill arrives, adds one caption per major event, and gives the
player a way to go faster (the existing speed slider, auto 2× on a long
catch-up) or skip.

## Scope

In: the tier-1 durations in `fx/timing.ts`; the per-step offset of a presented
batch; the spectated gap; scaling a spectated step's overlays by the playback
speed; the territory hold overlay; the caption overlay; Skip; catch-up speed.

Out: the rules, the resolver's events, the routine (tier 2/3) durations, the
camera choreography's own numbers, the elimination toast, banner copy, the
victory celebration, agent-facing text.

Every number here is a presentation constant in `fx/timing.ts` or
`fx/plan.ts`, never a balance value.

## Terms

| Term | Means |
|---|---|
| **speed** | `clampSpeed(prefs.playbackSpeed)`, in `[0.5, 3]` (P48) |
| **effective speed** | speed, raised to at least `CATCH_UP_SPEED` (2) while a catch-up is on |
| **scaled** | `round(ms / speed)` |
| **settle** | `max(offset + slowest cell delay + duration)` over a set of overlays |
| **tier-1 settle** | settle over the tier-1 overlays only; 0 when there are none |
| **spectated** | P48's predicate: a local non-human seat, or an online seat that is not the caller's |
| **burst** | the moves one playback applies: a local seat's planned turn, or every queued online replay batch |
| **catch-up** | an online burst whose estimated playback exceeds `CATCH_UP_THRESHOLD_MS` (8000) at speed |
| **major event** | `combat`, `trailCut`, `unitsConverted`, `enclosureClosed`, `seatVanished` |

## Beats (1×)

| Constant | Before | Now |
|---|---|---|
| `combat` / `combatHeavy` | 320 / 440 | 560 / 720 |
| `closed` (loop pulse) | 300 | 520 |
| `captured` (fill) | 400 | 560 |
| `lost` | 420 | 560 |
| `cut` (snap is 0.6×) | 420 | 600 |
| `converted` | 700 | 800 |
| `vanish` | 520 | 640 |
| offset `captureFill` | 220 | 280 |
| offset `sentry` | 60 (inline) | 60 (`FX_OFFSET_MS.sentry`) |
| `caption` | — | 1600 |
| `MAJOR_SEQUENCE_MS` (test-only ceiling) | 700 | 900 |

Routine durations do not change, and every routine duration stays below every
tier-1 duration.

## Batch offsets (own turn, one enqueue)

Step `i` of a batch starts at `max(min(i × 130, 520), max over j < i of
(start_j + tier-1 settle_j))`. A routine-only batch is unchanged; a step after a
major one waits for it. Input is never gated.

## Spectated gap

```mermaid
flowchart TD
  S{"spectated?"} -- no --> O["ordinary: scaled 400"]
  S -- yes --> C{"converted?"}
  C -- yes, motion --> CG["scaled 300 + 800 + 500"]
  C -- yes, reduced motion --> CH["scaled 500"]
  C -- no --> OG["scaled 400"]
  CG --> M{"reduced motion?"}
  CH --> M
  OG --> M
  M -- no --> MAX["max(base, tier-1 settle of the step's scaled overlays)"]
  M -- yes --> BASE["base"]
```

## Scaling

This spec owns scaling of effect budgets and spectated gaps by playback speed.
A spectated step's overlays have every offset, duration and cell delay scaled by
the effective speed. The human's own steps (not spectated) play at 1×.

## Territory hold

For each `territoryCaptured` of a presented step, a `territoryHold` overlay covers
the captured cells that hold no group in `after`, with the look they had in
`before`: the previous owner's territory, else a trail's owner (trail fill),
else empty. Each cell uses the capture fill's own delay, starts at 0 and lasts
`FX_OFFSET_MS.captureFill`, so it ends exactly when that cell's fill starts.
The board still renders `after`; the hold is an overlay, and losing it shows the
true state. A hold paints under every other overlay.

## Caption

One caption overlay per presented batch that has a major event, chosen by
priority `seatVanished` > `unitsConverted` > `trailCut` > `enclosureClosed` >
`combat`; the first event of that kind in the batch. Text, with `label` from the
P105 seat table (`labelForSeat`):

| Event | Text |
|---|---|
| `seatVanished` | `<P> is out` (`you are out`) |
| `unitsConverted` | `<n> of <from's> heads went to <to>` (n = heads summed over that pair in the batch) |
| `trailCut` | `<attacker> cut <victim's> trail` |
| `enclosureClosed` | `<player> closed a loop: <k> tiles` |
| `combat` | `<attacker> attacked <defender>: −<a> / −<d>` |

Possessive: `you` → `your`, otherwise `<label>'s`. The first letter is upper
case. Two seats with the same label are told apart as `<label> (<letter>)`
(two `AI` seats read `AI (B)` and `AI (C)`). Duration is `caption` scaled; tier 2.
The HUD shows the newest live caption; it fades out at the end of its duration.
The caption is chrome: the won-celebration never waits for it (`dueMs` skips
`caption` items), so a deciding move's banner is due exactly when it was before.

## Skip

While a burst plays, the board offers one Skip control:

| Playing | Catch-up | Offer |
|---|---|---|
| no | — | none |
| yes | no | `Skip` (mode `burst`) |
| yes | yes | `Skip to my turn` (mode `toMyTurn`) |

While Skip is active, playback applies every remaining move of the burst at
once: no sleep, no camera hook, and no new effects. Each move still goes
through the same commit, so the log and the final state are identical to an
unskipped burst. When the burst ends, a `burst` skip clears; a `toMyTurn` skip
stays on while the seat to move is still spectated and the match has no
winner. Pruning the FX queue, a hard cut of the camera to the end, and a
"Skipped N moves" note are not part of this delivery.

## Catch-up

When an online drain starts, the queued moves are replayed (pure `apply`) and
their spectated gaps summed at speed, stopping as soon as the sum passes the
threshold. Past it, the drain plays at the effective speed (≥ 2×) and the Skip
offer reads `Skip to my turn`. It ends with the drain. Local playback never
catches up. Reduced motion never skips by itself. An 8 s budget per spectated
seat-turn, and compressing only tier-3 gaps, are not part of this delivery.

## Invariants

1. Every tier-1 duration shall be longer than every tier-3 duration.
2. Scaling at speed 1 shall leave every overlay unchanged; at any speed it shall keep kinds, ids, order and the relative order of offsets.
3. The tier-1 settle of a scaled set shall equal the scaled tier-1 settle, within rounding.
4. While spectated with motion on, the gap after a step shall be at least that step's tier-1 settle.
5. The gap after a spectated step shall never be shorter than the ordinary scaled gap.
6. A batch's step offsets shall be non-decreasing in step order.
7. A territory hold cell shall end exactly when the same cell's capture fill starts.
8. A territory hold shall never cover a cell that holds a group in `after`.
9. Skip shall produce the same final state and the same applied moves, in order, as the unskipped burst.
10. A caption shall name seats only through the injected label function.
11. Catch-up speed shall never be lower than the chosen speed.
12. Equal inputs shall give equal overlays, gaps, captions and catch-up results (no clock, no randomness).

## Counts

- Scenarios: 17 core, 16 edge.
- Invariants: 12.
- No SPEC.md change. No §11 gap.
