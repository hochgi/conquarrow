# Backlog

The one list of work that is known but not finished. Every session reads it
from the checkout. A packet in the [packet index](./02-work-packets.md) is the
detailed form of an item; this file is the short list and the order.

**How to keep it:**
- When work ships, delete its item in the same PR. Git keeps the history.
- When something new turns up (a playtest, a review note, a measurement),
  add an item with its source.
- When an item gets a packet, link it.
- Game-rule questions are the human's. Everything else, decide and record.

## Next

1. **P86 leftovers.** (Also check playtest 2026-11-07 move 333: A landed on
   C's empty trail arrow, a clean cut, but the human read the screen as a
   repelled attack; see whether `fx/events.ts` showed a battle.) Bot modules
   and test oracles that restate a rule
   (register, last table): the claim estimate in `findings.ts` /
   `botClose.ts`, "any trail drop is a cut" in `findings.ts` and
   `fx/events.ts`, and coincide-only cut tags in `byokBot.ts`. Suspected
   rows U1–U4.
2. **P88 shifted the bot games.** Mirror median 85 → 104 rounds; three
   3-player reach winners changed; encirclement losses +46 %
   ([ledger](../research/byok-benchmark.md)). Expected from the rulings. Worth
   a look when the heuristic seat's income work starts.
3. **Root-cut corners from the P88 review.**
   - **A re-mark of a dirty feeder.** `cuts.territoryRootCuts` cuts again
     when an enemy step re-marks a feeder that was already dirty, with no
     clean feeder left. This predates P88: the post-mark state cannot tell
     whether the feeder was clean before.
   - **A third seat's root cut can restore a grade.** With 3 or more seats,
     a claim root cut on seat C, which runs before conversion, can re-clean a
     feeder of seat B. B's group then keeps a mark on the closer's land that
     was not territory grade on the post-claim board (SPEC §7).
   - Both need a fixture first.
4. **P89 review: the boundary order has one untested step.** Nothing pins
   conversion running before the starvation tick at the round boundary
   (SPEC §7); swapping the two calls in `endRound` would likely pass. Needs a
   fixture where the tick and a conversion touch the same seat.

## Combat

- **No battle should wipe both sides.** The human, 2026-11-05: "not allow
  mutual destruction battles". Today 2 v 3, 3 v 4, 4 v 6, 5 v 7, … wipe both
  sides, and P89 treats that as the A = 0 outcome (the defender is still wiped). Revisit the §6.2 loss
  rule, for example the magnitude or cap step, so that one side always
  survives. This is a rules decision for the human.

## Heuristic seat

- **P91's mirror games got shorter; the playtest did not show a new loop.**
  Median 104 → 71, not tuned
  ([ledger](../research/byok-benchmark.md#p91-2026-11-08-the-live-sortie-credit-pays-only-a-sortie-that-grew)).
  [Playtest 2026-11-08](../research/playtest-2026-11-08/FINDINGS.md): the
  human (seat A) won at r39, sorties grew and closed, and the seat did not
  close too soon. No follow-up unless a later game rings.
- **The sortie credit can outweigh the close it prices.** P85 credits an
  open sortie at half its projected loot, on the premise that a pending
  close is worth less than a banked one. In the loop fixtures it is worth
  more: L1's credit is 3475 while the close adds 1696 to `evaluate`. P91
  stops it trapping the seat; resize it (or price it from the close's real
  gain), then re-run `mirror` and `reach` against the P91 ledger, not P89.
  Source:
  [P91 spec](../spec/heuristic-loop-of-doom/heuristic-loop-of-doom.md#diagnosis).
- **Income, not land, is the gap.** Playtest 2026-11-04: at r30 the human's
  income was 10.92 against the bots' 2.56; P85 missed its income gate
  (1.23×). The seat should value spawner shares, and close again after its
  opening sortie (9–10 closes in 42 rounds against the human's 38).
  Confirmed 2026-11-08, human as A: r20 income 7.81 against 3.50 and 2.67;
  bots closed on 8 and 6 turns against 22. No pass while a step was legal.
  Source: [11-04](../research/playtest-2026-11-04/FINDINGS.md),
  [11-08](../research/playtest-2026-11-08/FINDINGS.md). Do after P86, then
  playtest.
- **A lump is left where an enemy close converts it** (P110 out of scope). 2026-11-25 match: A's
  26-head stack sat on ground D could enclose and lost 24 heads in one step. Add a
  conversion-exposure term (reuse `botClose`/`botFinish` carve detection from the enemy's chair).
- **Tune P110's `BOT_RIVALRY`.** `leaderPull 2` is a first guess; the 3-seed A/B (packet
  P110 *Result*) moved leader-directed damage 36.7% → 53.3% but the r40 lead only on two seeds of
  three. Re-measure after Gilad's next 6-seat game; consider a weight read from the search root.
  The download now stamps the weights the match started with ([P113](packets/P113-local-match-export.md)).
- **Tune P114's `BOT_DENY_CLOSE`.** `{weight: 0.5, delayOnly: 0.25}` are provisional starting values
  (Gilad, 2026-12-06), refined via playtests over time by editing only that config object — the P113
  export stamps the weights a match started with (`denyClose`). Revisit then: pure delays as findings
  (currently beam-credit only) and `cut` ranked above `deny_close` in `chooseMove`.
- **Issues for heuristic strength.** Research: [#152](https://github.com/hochgi/conquarrow/issues/152).
  Trail join that grows a same-turn close (bots and agents miss it):
  [#158](https://github.com/hochgi/conquarrow/issues/158). P114 ranks `deny_close`
  above `close_path` in `bestFindingMove`, so #158's spec should say where a join sits.
- **A local bot burst shares one timestamp.** P113 stamps `at` when the batch is logged.
  A synchronous heuristic turn does not show per-move pace. Online does, because the server
  clocks each apply.
- **A local BYOK download has no reply line.** Offer indices are not stored. The seat's
  kind, model, and `byokStats` are the record. Source: P113.
- **Snowball rules levers (Gilad's call).** Conversion yield, catch-up income, `SPAWNER_BANDS`
  in `MatchConfig` (2026-11-25 match analysis, proposals 5–7).
- **The heuristic seat does not flank.** P92/P93 issue review 2026-11-16.
- **Cut-legal misses.** A P81-dominant seat sometimes ignores a cut that is
  legal this turn (5 races in mirror s2, seat B with 34–143 heads). Source:
  [P85 diagnosis](../spec/heuristic-tempo-horizon/heuristic-tempo-horizon.md).
- **A cut counts as "quiet"**, so for a dominant seat a staging walk can
  replace a cut. Source: P81 follow-ups.
- **Test and code hygiene from the P85 review:**
  - the restated P84 invariant 5 (`heuristic-never-idle.support.ts`
    `guardChangedSteppedTurns`) now only exercises `neverIdle`'s first line;
    restore a live-seat check over the playtest turns;
  - `onMissionStep` (`botMission.ts`) is at cyclomatic 14 (budget 12);
  - dead branch `if (heads < 1) continue;` in `botTempo.ts`;
  - the P85 spec's Module table says "nothing else is public" but
    `botTempo.ts` also exports the types `Sortie` and `Intercept`.

- **Iced: a bot turn hung the page (no repro).** Playtest 2026-11-06: at move 580 a
  bot turn did not finish in hours; the log was lost. Stress hunt 2026-12-07
  (branch `stress-bot-hang`, results in
  [stress-2026-12-07](../research/stress-2026-12-07/README.md)): 20,003 timed bot
  turns on main `cc04761` and on the 2026-11-05 build `a5acaea` (P89): 13 self-play
  games of 2 to 6 seats, 14 recorded playtests replayed, and the saved 11-06 log's
  last positions (moves 540 to 583) replayed on both builds. No hang: the slowest
  turn took 32.5 s (5 seats, 65 heads, 7 jobs sharing 8 cores); p50 1.7 s, p99
  12.2 s. Moves 575 to 583 of the 11-06 log took 1.9 to 3.7 s on both builds.
  **Caveat:** the harness timed `chooseTurnBeam`, the local full-turn planner
  (`playBotTurn`, the one that hung the page). It did not time the online server's
  greedy per-step `chooseMove` (`pages-heuristic.ts`), so these figures do not bound
  one online step and say nothing about the #159 residual. Without a repro, a fix
  can't be verified (Gilad, 2026-12-07), so this stays iced. Revive it only with a
  captured log: the P113 export stamps the build and bot settings. Late turns are
  still slow (several seconds, more on a phone); a Web Worker would still help the
  page stay responsive, but that is a UX item, not this bug. Source:
  [findings](../research/playtest-2026-11-06/FINDINGS.md).

## UX

- **Check P90 on a phone.** Resume after a back swipe, a refresh and a
  frozen tab; Back from the lobby leaves the app at once. The web package has
  no jsdom, so the history and unload hook is untested in CI.
- **P90 review tidy-ups.** `guardingLeave` and `lobbyResume` belong in
  `resume.ts`, not `App.tsx`; `resumeSaved` repeats `startMatch`'s seat setup
  (share `seatRuntimeFromPlan`); `downloadRawText` copies
  `downloadMatchLog`'s body; `ResumeMode.spectated` / `.replayed` are never
  set in production, so drop them; the doc comment at `App.tsx` ~331 sits
  above the wrong function.
- **Check P94 on a phone, online.** [P94](packets/P94-online-turn-flow.md):
  after End turn, the human's own move and every heuristic or agent seat's
  burst should animate, and End turn should read "Sending…" until the server
  answers. CI covers the adapter, not the render.
- **Send self-heal leftovers (after P104).** [P104](packets/P104-send-self-heal.md)
  heals a hold, flushes a stalled replay and re-checks `not-your-turn`, all
  client-side. Still open: a rebase of a hold across a moved board (P104 drops
  it with a note; a rebase needs the server to judge the move against the new
  board, P49 D7), and a server-side hold so a second device sees it. Check
  P104 on a phone with the P100 check below: let the token expire, Send (held),
  sign in again or come back to the tab — the held move goes out once with
  `Your waiting move was sent…`.
- **Check P100 on a phone, online.** Expire the session mid-game, sign in
  again, then Send on a 4-stack: a refusal note shows and the route stays
  drawn. Pinch during a route draw: the drag ends cleanly. Also covers P94's
  "one unlocked frame": a tap in that frame now says `replaying` and keeps
  the route instead of being lost.
- **Check phone-viewport on a phone (#160).** Expire a token mid-game on
  Android Chrome: the page stays one screen wide (no zoom-out to ~25% from
  GIS's `#g_a11y_announcement`), the in-game sign-in prompt shows and its
  Google chooser completes sign-in, a refusal is visible without scrolling
  the HUD, and a locked End turn names the held move. Source: the disclaimer
  in [`docs/spec/phone-viewport/phone-viewport.md`](../spec/phone-viewport/phone-viewport.md)
  (Counts). Review residuals, not blockers: the core scenario's "before the
  game name" order is unasserted (no `gameName` in the test variant);
  `GAME_SIGNED_OUT_COPY` text is pinned by constant identity only; the
  prompt's `role="alert"` wraps interactive content where the lobby uses
  `role="status"` for expiry copy.
- **Check P111 on a phone.** [P111](packets/P111-event-animations.md)
  (PR #147) lengthens the major beats, holds the old colour under a
  capture fill, captions the named conversion pair, scales spectated
  effects with the Settings slider, and adds Skip plus catch-up past 8 s.
  CI does not render. Play back a recorded game: combat, a cut, a closure
  with a flood, a conversion, a seat vanish, 0.5× / 1× / 2×, Skip, catch-up
  after leaving the tab, and `prefers-reduced-motion` (caption still shows;
  no flying camera). Review residuals, not blockers: under reduced motion
  `.fx-territory-hold` is `display: none` (packet D1 asked for a static
  emphasis), and a hold on a later batch step can end 1 ms off its fill
  after per-field rounding at 0.75× or 3× (invariant 7 is exact at 1×).
- **Seat choice (Gilad, 2026-11-26) — P106.** The creator is not pinned to
  seat A; every online seat offers `Player (you)`, `Player`, `Agent (yours)`,
  `Agent` and `AI`; create needs `Player (you)` picked (once); `Agent (yours)`
  may repeat. Shipped as [P106](packets/P106-seat-choice.md) (merged #140, 2026-11-26; awaiting review). Open: may
  the creator hold only `Agent (yours)` seats (no human seat)?
- **A BYOK seat reads `AI` on the seat line.** P105 follows P102's table
  (`byok` → `AI`). If a local BYOK seat should read `LLM` or the model
  name, that is one row in `seatLabel` plus its tests.
- **The banner's "is playing" sentence (cluster 03).** P105 feeds it names
  through `usableSeatName`, but another human still reads `B is playing…`
  by letter. Rewording the banner to the one table is cluster 03's.
- **Check P105 on a phone (360 px).** Lobby: the kind selects are one
  width (8.5 rem) and line up with the frozen roster column; a long name
  ends in `…`. Seat A reads `Player (you)`. Roster: `you`, the joiner's
  name, `waiting`, `AI`. In game: the seat line reads `A=you · B=Ada's agent
  · C=AI`. Library chips: no ` (you) (you)`. Standings and the toast use the
  same words.
- **The online `passing…` wait (#120 item 6).** P103 found no client delay:
  the pass posts at `setTimeout(…, 0)`. The wait is three sequential requests
  (POST `endTurn`, the reconcile's `GET` game, `GET …/log`) plus the replay's
  first camera group (`BASE_TIMING` × playback speed). Measure it on a phone
  first (network tab: how much is Lambda latency vs. the camera pre-roll).
  Faster needs an optimistic local pass, or a POST that returns the log
  window — a protocol change, so it gets a `SCENARIOS.md`. Pacing is #124.
- **Merge targets on the board (#120, playtest 2026-11-02 FINDINGS §1).**
  P103 labels each Merge button `Merge into your N-stack, <direction>`.
  Still open: a badge on the target tile, highlight the target while its
  button is hovered or focused, show the merge's speed price before Send, and
  stack the buttons vertically on a narrow screen.
- **Keep a pan made between two replayed seats.** P103 frees pan and zoom
  while a seat thinks, but the replay window's restore still returns to the
  camera saved before the first hop. Decide whether a pan made during a think
  should become the camera to restore to.
- **Check P103 on a phone.** Online 3-seat game with your agent plus an AI.
  While the agent thinks, pan and pinch — both work. While a batch replays,
  with auto-focus on, they don't. Select a stack next to two of your stacks:
  the strip reads `Selected: N heads · n of m` and each Merge button reads
  `Merge into your K-stack, <direction>` with the right direction. Lower the
  count: `… stay where the last run began`. No `tiling:` anywhere.
- **Feel-check P99 on a phone.** Select a 16+ stack. The markers should be the
  same wash as before and should appear without a long wait. CI counts
  `rules.apply` calls; it does not time the phone. Source: issue #121.
- **Post-P72 UX regressions.** Changes made when an agent played as the human
  seat through the Chrome extension suited the agent and cost a human more
  clicks. Research first: list the clicks and steps per turn today, find
  what changed after P72, and propose the shape of the turn UI before any
  code. The human decides the shape.

## Agent play (MCP)

- **Score logged agent replies.** [P92](packets/P92-remote-agent-mcp.md)
  records the reply on the match log, and since
  [P107](packets/P107-match-log-v2.md) the reply carries the moves its indices
  became (`resolved`) and its `offerVersion`. A harness that treats those
  records as free BYOK samples, and gates a prompt change on them, is not
  written.
- **Agent reply latency** (P107 open question). The reply line has no
  `latencyMs`: the server does not record when `observe` served the offer.
  Today the time is the reply's `at` minus the last line of the version
  before. Recording it exactly costs a write per `observe`.
- **Backfill pre-P107 match logs** (P107 open question). Games started
  before P107 export without `at`, `seat`, `by` or `events`. Seats and events
  could be recomputed at export time by replay; times cannot.
- **Agent context v2, rest (issue #123).** P109 shipped one reply walking
  the same stack more than once: a `moves` entry is an integer row or
  `{from, exit, count}`, resolved when reached. The door stays all or nothing.
  A BYOK seat still follows byok-batch-turn invariants 2 and 3. Still owed: a
  closing-path hint per exposed tip and for outward steps (the exit sequence
  and its step count), a reason line for a stuck tip ("lone head can't attack",
  "self-convert refused"), and dropping or trimming `STATE_JSON` (its
  `dominationN` and streaks are now also in the starvation line).
- **Agent offer gaps from playtest 000007 (2026-12-07).** Tracked as GitHub
  issues, re-checked against main `5114982` on 2026-12-07. P117 ships
  [#161](https://github.com/hochgi/conquarrow/issues/161) +
  [#163](https://github.com/hochgi/conquarrow/issues/163). P118 ships
  [#162](https://github.com/hochgi/conquarrow/issues/162): a refused batch names
  the first refused entry, why it was refused, and what was applied; MCP stays
  atomic, BYOK keeps its legal prefix, `BATCH_RULE` is neutral, and entries
  after a match-ending entry are ignored with a match-ended note. Still open:
  [#164](https://github.com/hochgi/conquarrow/issues/164) enemy moves, changed
  arrows and trail tips in the turn-start feed, and the 12-event cap;
  [#165](https://github.com/hochgi/conquarrow/issues/165) dry run for multi-step
  loops with BYOK parity;
  [#166](https://github.com/hochgi/conquarrow/issues/166) life-line and
  conversion-risk tags.
- **The advance still runs inside the request.** Since
  [P95](packets/P95-online-reliability.md) it is bounded by
  `ADVANCE_BUDGET_MS` (20 s, under API Gateway's 30 s cap) and what is left
  continues on the next read, and a gateway timeout is retried with the same
  submit id. Issue #159 ([advance-progress](../spec/advance-progress/advance-progress.md))
  added the remaining-time gate and a checkpoint after each completed
  heuristic turn, so a Lambda kill now discards nothing finished. Still
  open (untested, 2026-12-07): one heuristic call is synchronous and cannot be
  interrupted, and the gate refuses to start one only below a fixed 20 s
  reserve. A call that takes longer than the time left in the invocation (20 s
  up to ~60 s) can be started, outlive the invocation, and be retried on the
  next load. The
  stress hunt does not bound this: it timed `chooseTurnBeam`, not the server's
  `chooseMove` ([stress-2026-12-07](../research/stress-2026-12-07/README.md)).
  See [advance-progress](../spec/advance-progress/advance-progress.md) *Known
  residual*. Moving the advance to an async worker (ADR 0011) would free the
  request entirely.

## Online

- **Replay viewer (P119), implemented, awaiting review.** A read-only viewer for
  finished and archived games, online (the existing export) and local (a file,
  the last match). [P119](packets/P119-replay-viewer.md); Gilad decided all six questions on
  2026-12-10 as recommended. Not in v1, each its own later packet: battle
  and closure animations (reuse `presentSteps` for one forward step), agent
  `why` / `plan` in the feed (the export already carries them for finished
  games), a `Cache-Control` header for a finished game's export, and moving
  `App.tsx`'s pointer handlers into the viewer's pure `camera.ts`. Found while
  testing: `playtest-2026-11-03` no longer replays past move 265 under today's
  rules (the viewer shows the stop).
  Replaces the parked *Replay button* wish in
  [P20](packets/P20-deferred-online-followons.md).
- **Online shell UX from playtest P95 (R3).** Seat names and kinds in the
  shell and "your agent" on the owner's seat ship in P105 (issue #119).
  P101 ships the thinking indicator. P102 greys a lost seat in the in-game
  seat line and draws the game-over standings. No board input on an agent
  seat is already the server's 403 `agent-seat` (P95 D3).
- **Leave or resign mid-game is won't-do** (Gilad, 2026-12-02, P112): the
  game is async, like chess by mail, so a player can leave and come back on
  any day; no SPEC rule is needed. Do not re-propose it.
- **Check P112 on a phone.** [P112](packets/P112-library-archive.md)
  (PR #148). CI does not render the lobby. Archived sits between Finished
  and Hidden, collapsed, only when the count is not 0. Show, then Show more,
  pages it. A row opens for replay and still shows the seat chips. Hide
  works. With only archived games the lobby shows Archived, not "No games yet".
- **P112 review residuals, not blockers.** An unhide of a held archived row
  is not asserted (D5 / invariant 10; the tests only call `hideGame(..., true)`).
  An archived game's `GET …/log` is not asserted (invariant 9; open and export
  are). `docs/spec/game-management/game-management.md` D11 still says My games
  lists three sections; D5 is the rule the code follows.
- **Star a match** (future idea, P112). A starred match is always shown in
  the lobby, whatever its age, and is never archived. Needs a per-user pointer
  like hide, a star action on a row, and a rule for how it ranks.
- **Rename an open invite** (P96 deferred). The name is set at create and
  renamed only after Start.
- **Playtest R1 (P95) and R2 (P96) together.** Neither was played after
  delivery; the checklist is on the P96 PR.
- **P95 knobs to confirm in play.** The poll interval (`POLL_MS` 15 s), the
  heartbeat (5 min), and the token-refresh lead (5 min). A `GET` may now write
  (the read-time advance heals a stalled game); that is ADR 0011's choice.
- **A server session cookie is not designed.** P98 shows Sign in when the
  token is unusable, and a 401 no longer looks like an empty library. A
  browser can still suppress One Tap. A cookie or refresh token would remove
  the hourly Google expiry. Not designed.

## Security

- **known residual (P116): DNS rebinding.** `createCimdFetch` checks lexical
  host + resolved-IP output, then production `fetch` resolves again. Closing
  rebinding requires connecting to the checked address; it is not claimed
  closed. No other P116 SSRF range gaps known.

## BYOK seat

- **Stale proxy baselines.** `pbase81` (K = 20, mean 0.326) and P82's
  `long150` predate P84 and P85. Do not spend now. Re-measure them only when
  the next BYOK arm needs a gate (about $0.50 for K = 20 and about $5 for
  `long150`), or for free if the agent-play route above lands.
- **The BYOK opening loses on production** (P82). P83 (offer rows) is parked
  on a positions regression; unparking P76 is the other route. The human's
  call.
- **P74 retry** as tags or row fields rather than prose (grok acts on tags).
  Needs a new packet; do not merge `parked/p74-byok-defensive-half`.
- **`plan` as a list** (one job per stack): a JSON-contract change; needs a
  packet and an ADR.
- **A non-grok model check** of the final combination. Needs another
  provider's key.
- **Bench hygiene:**
  - `matches` results do not record the model's `plan`/`why` (P83 added it,
    but P83 is parked);
  - a cell can abort on its worker's spend share (`maxUsd ÷ workers`) well
    before the run's cap.

## Docs

- **`02-work-packets.md` carries history in its text.** Its "Open items this
  plan inherits" section narrates long-closed §11 items, and older rows use
  strikethroughs. Clean it to the AGENTS.md rule, alongside or after P86.
