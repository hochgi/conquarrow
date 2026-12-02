# P111 — Event animations: slower, clearer beats (design)

> **Not a game-rule change.** Presentation only: `packages/web/src/fx/` and the
> existing opponent-playback path (`spectate.ts`, `conversionPlayback.ts`,
> Settings / `prefs.ts`). No SPEC.md edit, no contracts or rules-core change,
> no new route or AWS. The P107 resolver stays the single source of what
> happened; this packet only changes how long it is shown, what is highlighted,
> and how a long burst can be sped up or skipped.
>
> **Status:** approved design (Gilad, 2026-12-02, all four defaults);
> implementation in progress on `p111-event-animations`. **Depends on:** P30, P38, P39, P48, P49,
> P52, P70, P94, P107. **Issue:**
> [#124](https://github.com/hochgi/conquarrow/issues/124).
> Draft: `/workspace/conquarrow-notes/issues-draft/07-event-animations.md`.

## Symptom

Backlog, P92/P93 review 2026-11-16, and draft 07: conversions, battles,
encirclements and cuts play faster than a human can follow, now that every
seat replays (P94). Territory colour also snaps on at the instant of
`commitApplied`, while the arrows and the capture overlay are still moving.
`MAJOR_SEQUENCE_MS` is documented as a 700 ms budget, but a closure already
settles at 1200 ms (`captureFresh` offset 500 + duration 700), and the next
spectated step often starts after only a 400 ms gap — so the next move stomps
the previous beat.

## What already exists (inventory, from `upstream/main` @ `c5278a7`)

Events come from `resolveEvents` in rules-core (P107). `presentEvents` /
`presentSteps` map them onto overlays. The board always renders the committed
`after` state; overlays are additive and never gate own-turn input. The clock
enters at enqueue (`startedAt`); timings below are unscaled presentation
constants, not balance values.

### Event → overlay, durations and offsets (ms)

`settle` is `offset + duration`, plus the stagger cap (260) when the overlay
has a spatial cell walk. `cutSnap` lasts `FX_MS.cut * 0.6`. The sentry offset
(60) is hardcoded in `present.ts`, not in `FX_OFFSET_MS`.

| `GameEvent` | Overlay(s) | Offset | Duration (1×) | Typical settle |
|---|---|---|---|---|
| `moved` | `advance` | 0 (`closing`) | 220 | 220 |
| `trailLaid` | `trailLaid` | 0 | 200 | 200 |
| `stackSplit` | `divergence` | 0 | 300 | 300 |
| `sentryLeft` | `sentry` | **60** (hardcoded) | 280 | 340 |
| `stackMerged` | `convergence` | 0 | 300 | 300 |
| `combat` | `combat` | 0 | 320, or **440** if `attackerLost + defenderLost ≥ 3` | 320 / 440 |
| `enclosureClosed` | `loopPulse` on `boundary`, from `closingArrow` | 40 (`loop`) | 300 | 40+300+≤260 = **600** |
| `territoryCaptured` | `captureFill` (cells, from `fromArrow`) then `captureFresh` (outline only) | 220 / 500 | 400 / 700 | fill ≤880; fresh **1200** (the chain's last settle) |
| `territoryLost` | `lossRetract` | 260 | 420 | ≤940 |
| `trailCut` | `cutSnap` on `cutArrow` (if present) + `evaporate` on dropped trail | 0 / 90 | 252 / 420 | snap 252; evap ≤770 |
| `unitsConverted` | `conversion` | 300 | 700 | 1000 |
| `unitsProduced` | `emergence` | 560 + `min(i×90, 260)` | 320 | 880–1140 |
| `seatVanished` | `seatVanish` (flat remnants; not `evaporate`) | 360 | 520 | 880 |
| `turnPassed` | `turnHandover` | 0 | 260 | 260 |
| `matchWon` | none here (victory/celebration is P29/P38) | — | — | — |
| `sharesChanged` | log-only (`LogEvent`); not a `GameEvent` | — | — | — |

Other constants: `FX_STAGGER_MS` loop 22, captureFill 26, cut 38, produced 90,
lost 26; cap 260. `FX_STEP_GAP_MS` 130, cap 520 (extra offset per step when a
**batch** is presented in one enqueue — a human Send of a trip, or the coarse
fallback). `MAX_FX_CELLS` 120, `MAX_FX_ITEMS` 24 (lossy: oldest routine dropped
first). `MAJOR_SEQUENCE_MS` 700 is a stale tuning label, not a wait;
`queueSettleMs` is the real settle. Refusals (`presentRefusal`) last 320 and
are not events.

### Sequencing today

- **Within one apply:** overlays of that step share one `startedAt` and are
  staggered by causal offsets (parallel, not serial). This is the right shape
  for "the loop closed, *therefore* this ground is mine".
- **Spectated turns** (local heuristic / BYOK, and online `ownSeat === 'theirs'`):
  `applyMovesSequentially` commits **one move at a time**, then sleeps a gap.
  Ordinary gap is `BASE_TIMING.gapMs` 400, scaled by `playbackSpeed`
  (`groupTiming`). A converting spectated step waits
  `FX_OFFSET_MS.converted + FX_MS.converted + CONVERSION_HOLD_MS` = **1500**,
  **unscaled**; reduced motion uses the 500 hold only. Camera tween/hold are
  scaled; reduced motion zeroes the tween, not the hold or gap (P30: the gap
  is comprehension, not decoration).
- **Own human turns:** `commitApplied` is immediate. FX enqueue on top. Input
  is not gated. A multi-move Send is one enqueue with the 130 ms step gap
  (capped at 520), so a long trip's later steps start while earlier major
  overlays may still be running.
- **Catch-up:** P49 drains every pending replay batch in order and **skips
  nothing**. There is no Skip control. After enough piled-up moves the queue
  cap starts dropping routine overlays, but the player still waits out every
  gap and camera hop.

### Speed control today

Already shipped (P48), in the cogwheel, labelled **Opponent playback speed**:
a slider `0.5`–`3`, step `0.25`, default `1`, clamped by `clampSpeed`,
persisted at `localStorage['conquarrow:prefs']` (`playbackSpeed` next to
`autoFocus`). It scales camera tween, hold, restore, and the ordinary
spectated gap. **It does not scale overlay `durationMs` / `offsetMs`**, and it
does not scale the conversion hand-off gap. There is no Skip, and no in-replay
control — changing speed means opening the gear mid-burst.

`prefers-reduced-motion` already turns FX animations off and leaves the visible
base state for the overlay's lifetime (`styles.css`). Camera tweens hard-cut.

### Highlights today

- Move: `advance` from→to; trail cells flash `trailLaid`.
- Combat: ring + two opposed ticks on the fought arrow; floating `−N` for
  attacker and defender losses (offset +40). Heavy fights are a bigger ring.
- Closure: pulse walks the **boundary** from the closing arrow (which loop).
- Territory: the board's fill is already the new owner at t=0; `captureFill`
  is a flash on top; `captureFresh` is a temporary dashed outline (not a
  brighter fill, so it survives colour-blindness and expires). `lossRetract`
  pulls the previous owner's colour back.
- Cut: snap at the cut arrow, then the dropped trail evaporates outward.
- Conversion: ink transfers on the converted arrow (P70 four-beat hand-off).
- Elimination: remnant flicker (`seatVanish`), plus the existing P102 toast
  (out of scope to replace).
- No event caption line. Seat copy stays on the P105 table.

## Decisions (approved 2026-12-02)

### D1 — Same vocabulary, longer major beats, and do not stomp them

Keep the eleven metaphors and the causal offsets inside one apply. Retune only
the **tier-1** durations so a beat can be read at 1×, and make the **gap before
the next spectated step** at least the settle of that step's tier-1 overlays
(so a cut or closure is not overwritten 400 ms later). Routine (tier 2/3)
durations stay as they are.

Proposed 1× durations (presentation constants). Offsets stay in today's causal
order, except `captureFill` moves from 220 → 280 so the longer loop pulse is
visible before the flood starts. `MAJOR_SEQUENCE_MS` is rewritten to the
measured chain settle and remains a comment, not a wait.

| Constant | Today | Proposed 1× | Why |
|---|---|---|---|
| `combat` / `combatHeavy` | 320 / 440 | **560 / 720** | Time to read the `−N` floats |
| `closed` (`loopPulse`) | 300 | **520** | Time to see *which* loop |
| `captured` (`captureFill`) | 400 | **560** | Flood is the claim, not a flash |
| `captureFresh` | 700 | **700** (unchanged) | Linger marker; already long |
| `lost` | 420 | **560** | Matches the fill |
| `cut` (evaporate; snap = 0.6×) | 420 (snap 252) | **600** (snap 360) | Severing has to read as a cut, not a clash |
| `converted` | 700 | **800** | Still four beats (P70); each beat a little longer |
| `vanish` | 520 | **640** | One clear disappearance |
| `captureFill` offset | 220 | **280** | After the loop is on screen |
| routine `moved` / trail / split / merge / sentry / produced / refused / turn | as today | **unchanged** | Must not be celebrated |

Spectated gap at 1×: `max(ordinary 400, tier-1 settle of this step)`. Conversion
keeps its extra hold (500), but the whole conversion gap **scales with speed**,
like every other gap (today it does not). Reduced motion keeps a static
emphasis for the (scaled) lifetime and keeps the comprehension gap (P30);
decorative camera tweens stay zero.

A multi-move **own** commit (Send a trip) still does not gate input. Its
per-step extra offset becomes `max(i × 130, settle of earlier tier-1 overlays
in the batch)` so a close on step 3 is not capped into 520 ms of a 5-step trip.

### D2 — Territory: the flood is the first time the new colour appears

The board keeps rendering `after` (the state always wins; a dropped overlay
must not leave the wrong owner). For the duration of a capture, a new overlay
(`territoryHold`, or equivalent) covers each claimed cell with its **previous**
colour (or the empty fill) until that cell's fill delay elapses, then the
existing `captureFill` / `captureFresh` run. `lossRetract` is already the other
half of the swap. No rule, and no delayed authoritative paint.

### D3 — Highlights and an optional caption

Keep today's anchors (from/to, fought arrow, loop boundary, cut arrow,
converted arrow, remnant set) and the combat `−N` floats. The territory hold
in D2 is the missing highlight for "this ground changed hands".

One short HUD line for major events only, using the P105 seat labels, for the
duration of that beat. Examples: "Ada cut B's trail", "B closed a loop",
"3 of C converted to you", "A is out". Not a toast (the elimination toast
stays). Off by default under `prefers-reduced-motion`? No: a caption is not
motion; it still shows. See Q3.

### D4 — Extend the existing speed control; add Skip on the replay itself

Do **not** replace the shipped slider. `playbackSpeed` in Settings stays
`0.5`–`3`, step `0.25`, stored in `conquarrow:prefs`. It also scales overlay
offsets, durations, staggers, and every spectated gap (including conversion).

While a spectated burst is playing (local playback or online replay), a
**Skip** control sits on the board — same spirit as bot-pause: an in-the-moment
action, not behind the gear. Skip applies the remaining moves of the current
burst immediately, prunes the FX queue, hops the camera to the end (hard cut),
and calls `noteDisplayed` as today. A short "Skipped N moves" note is enough.
Skip does not apply to own-turn FX.

### D5 — Own vs opponent / bot / agent, and catching up after being away

- **Own human turns:** same overlay vocabulary and the 1× durations in D1.
  The opponent speed slider does not scale them (it is still *opponent*
  playback). Input stays ungated.
- **Spectated seats** (local heuristic, local BYOK, online anyone else's
  turn, including an agent): serial playback, D1 gaps, slider scales FX and
  gaps, camera as today, Skip available.
- **Catch-up** (tab away, reconnect, a queue of pending batches): still drain
  in order, but if the planned burst to the next moment it is your seat (or
  the end of the queue) would exceed **8 seconds at the current speed**,
  auto-shift to 2× for that burst and show **Skip to my turn** (skip applies
  everything until your seat, or the end). Under 8 s, play at the chosen
  speed; Skip is still there. Reduced motion does not auto-skip. See Q2.

Soft turn budget at 1×: 8 s per spectated seat-turn. If a long routine trip
would blow it, compress only tier-3 gaps; never shrink a tier-1 beat below
`(proposed 1× duration) / speed`. The queue cap (24) remains the backstop.

### D6 — Driven only by the shared resolver

No second event inference in the view. Captions, holds, and gaps read
`GameEvent`s (and `seatVanished` already in that list). The P86 leftover
(2026-11-07 move 333, a clean cut read as a repelled attack) is in scope as a
pin in the existing `event-legibility.*` suites, not as a new resolver.

## Out of scope

Banner and seat copy (cluster 03). Replacing the elimination toast. Victory
celebration retune (P29/P38). Border jitter on zoom (P95). Changing
`BOT_PLAYBACK_GAP_MS` as a separate constant — the spectated path already
goes through `groupTiming` / `stepPlaybackGapMs`; that is the one to generalise.
Agent-facing text (MCP and BYOK stay identical; this is a web presentation
packet).

## Tests

The web package has no DOM / jsdom tests. Visual motion is a **manual phone
check** written into the later PR body (a recorded game: combat, a cut, a
closure with a flood, a conversion, a seat vanish, 0.5× / 1× / 2×, Skip,
catch-up after leaving the tab, and `prefers-reduced-motion`).

Extract the scheduling into a pure module (working name
`packages/web/src/fx/plan.ts`), and put captions in a similarly pure helper:

- Given a list of events, speed, and reduced-motion, the planned offsets,
  durations, order, settle, and the recommended spectated gap.
- Scaling: every planned ms is `round(ms / clampSpeed(speed))` except where
  reduced motion zeroes a decorative tween (camera only).
- Catch-up: estimated burst length vs the 8 s threshold; Skip applies the
  suffix and reports how many moves were skipped.
- Territory hold: which cells, previous owner, and the delay at which the
  hold releases, in lockstep with `captureFill`.
- Caption strings for the major kinds, using injected labels.
- Existing `event-legibility.*`, seat-vanish, convert-spent, and spectate
  timing suites stay green; extend event-legibility for the move-333 cut case
  once that log is replayed through the P107 resolver.

Stryker on the new modules (and on any changed lines of `present.ts`,
`conversionPlayback.ts`, `stepPlaybackGapMs`). Report the score with and
without ignored mutants. No new suppressions unless operand-scoped and true
for all inputs. `pnpm test:mutation:online-api` is not required unless
online-api source changes (it should not).

## Size and risk

Web-only presentation. The main risk is making a 6-seat catch-up *longer*
if D1's major gaps land without D4/D5's Skip and auto-2×. That is why Skip
ships in the same implementation packet, not as a follow-up. Breaking: none
expected (prefs shape already has `playbackSpeed`; Skip is UI-only).

## Gilad's answers (2026-12-02)

All four defaults accepted:

1. **Speed control:** keep the Settings slider (`0.5`–`3`), which now also
   scales the effects; add an in-replay **Skip** on the board.
2. **Catch-up:** auto 2× when the queued burst would exceed 8 s at the current
   speed; Skip is always available while a replay plays.
3. **Captions:** yes, one HUD line on major events (combat, cut, conversion,
   closure, elimination), using the P105 seat labels.
4. **Territory:** the previous-colour hold, so the fill is what reveals the
   new owner.

Spec: [event-pacing](../../spec/event-pacing/event-pacing.md). Not a protocol
delivery (no HTTP, WebSocket or MCP change), so there is no SCENARIOS.md.

## Open questions (answered above)

1. **Speed control shape.** Keep the existing Settings slider (`0.5`–`3`) and
   have it also scale FX, plus an in-replay Skip? Or replace it with discrete
   `0.5× / 1× / 2× / Skip` buttons?
   **Default: keep the slider, add Skip on the board during replay.**
2. **Catch-up after being away.** Auto-shift to 2× when the queued burst to
   your seat would exceed 8 s at the current speed, with Skip to my turn
   always visible? Or never change speed automatically?
   **Default: auto 2× past 8 s; Skip always available during replay.**
3. **Captions.** One HUD line on major events (combat, cut, conversion,
   closure, elimination)?
   **Default: yes, using P105 seat labels.**
4. **Territory.** Cover claimed cells with their previous colour until the
   fill reaches them (board still holds `after`)? Or leave the instant snap
   and only keep today's fill flash?
   **Default: the previous-colour hold, so the flood is the first time the
   new colour appears.**

Tweaks to any 1× duration in the D1 table are welcome; those are starting
points, not locked numbers.
