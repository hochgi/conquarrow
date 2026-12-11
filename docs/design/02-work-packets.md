# 02 — Work packets: index, dependencies, build order

> **Status:** Draft for review.
> Each packet is one encapsulated unit of work, sized for a single `/spec-to-ship`
> run (spec → tests → code → review → PR + Copilot + merge). A packet doc is the
> **phase-1 input**: it fixes scope, decisions, invariants and a scenario
> inventory; the spec-author turns those into Gherkin + EARS. No human gate
> between phases. Escalate only for unexpected cost, a big behavioral shift, or
> a SPEC.md game-rule gap.
>
> Everything here is derived from [`SPEC.md`](../../SPEC.md). The § references
> point at the section that owns the behaviour.

## MVP scope

MVP is **stateless, client-only, hot-seat** (SPEC §1). Two players alternating on
one machine, no save/resume, no server, no AI.

That trims the plan rather than reshaping it: **P12 leaves MVP**, and P11 becomes
the only adapter that ships. Nothing moves the other way — there was never a
persistence or netcode packet, because ADR 0001 kept both outside the core by
construction.

**P10 stays in, and its justification changes.** With no save/resume it is not a
product feature; it is the determinism detector, which is the reason it was
scheduled early in the first place.

## Packet index

| # | Packet | Layer | SPEC | Depends on | Gate / risk |
|---|---|---|---|---|---|
| P01 | Contracts: ports & DTOs | foundation | §2–7 | — | unblocked — §11 item 19 settled the `Move` DTO: one unit, one step |
| P02 | Fixture geometry (hand-authored boards) | foundation | §2 | P01 | **[packet doc written](./packets/P02-fixtures.md).** **No longer owes the green suite — P03 discharges it**, so P02 matches a suite already known satisfiable. Fixtures are **abstract conformant digraphs, not lattice sub-boards** (§11 item 29) — floor **7 points / 21 arrows / 14 vertices** (corrected from "near 6 and 18" while writing P02), and readability when a *rules* test fails is the whole point. **A fixture is finite where the real board is not** (§11 item 4), so its window at a large enough radius simply *is* the board — the sharpest remaining difference between the two implementations, and also its one hard limit: **on a finite board every ray closes, so no fixture can host even-odd fill**, and P05b and P07 test against the tiling — which is what split P05 in two. Slots must **alternate** in/out; the phase is free. No layout: an abstract board has no coordinates |
| P03 | Tiling generator | foundation | §2 | P01 | **[packet doc written](./packets/P03-tiling.md); taken next, ahead of P02.** A generator, not an extraction, and the maths is already validated against the artwork by a throwaway viewer. **Discharges the conformance debt** instead of P02 — 37 assertions, unedited. **§11 item 4 shrank this packet**: the board is unbounded, so `makeTiling()` takes no arguments, precomputes nothing, and the whole seam and board-floor surface is gone. Also owns the renderer's **layout** (a polygon per arrow), which is *not* on `GeometryPort`: item 29 made fixtures abstract digraphs, and those have no coordinates at all |
| P04 | Movement, stacks & the turn loop | rules | §2–4 | P01, P02 | **[packet doc written](./packets/P04-movement.md).** allowance is an **integer** — `speed(N) = 1 + floor(log₂ N)`, nothing carried between turns. No rationals on this path; exact rationals belong to the §7 accumulators (P08). First `RulesPort` / `rules-core` slice; trails and combat stay out (P05/P06) |
| P05 | Trails, sentries & crossings | rules | §2, §5, §6.1a | P04 | **[packet doc written](./packets/P05-trails-crossings.md); P05 was split, and P02's finiteness theorem is the seam.** Everything here is *local*, so it tests on a fixture board where a failure prints; closure and fill are not and cannot (§11 item 4), so they moved to P05b. A point presents `i × o` chords, not one — extracting them is this packet's job, and `chordsCross` is called once per chord. Owns §5's branch-anchor legality, whose prose admits three readings and only one avoids freezing the board: it constrains **what you may leave**, locally to what a move changes, because damage can legally empty a fork. **Landed.** The same sentence turned out to be ambiguous about the *amount* too, which the review caught and §11 item 35 settled — **one head per branch, not one per strand**, so a sibling arm carries a whole junction; no scenario discriminates the readings and three properties hold the decision |
| P05b | Closure, fill & land bridges | rules | §7 | P05 | **[packet doc written](./packets/P05b-closure-fill.md); taken next.** **A landing claims the trail walked *backwards along the grain* from the closing arrow** — which gives §7 both of its hardest passages at once: a fork's other arm is downstream so it stays open trail (the pincer survives), a cut fragment is upstream so salvage claims all of it, and a merge claims every in-arrow because the set holds no pairing (§6.1a). The same walk decides enclose-versus-strip, so there is no second gate. **even-odd fill is the subtlest logic in the game**, and it must read the trail's **arrow set** and use `chordsInterleave`, not `chordsCross` (§6.1a). **§11 item 4 made fill easier, not harder**: the board is a plane, so a ray escapes, every closed curve bounds, there is no girdling case and no homology anywhere. Fill is bounded by the trail's own extent, never by the board — but *not* by a fixture: on any finite board every ray closes, so this packet is the first that **cannot** use one. Owns the land bridge, the pincer, and the anchor-grade consequence (only territory grade closes). **Fill never enumerates a vertex** (§11 item 34): closure moves *tiles*, and every special's ownership follows from its three bordering arrows in thirds — so the minimal three-arrow closure takes a whole spawner and nothing sweeps vertices at all |
| P06 | Cuts, evaporation & combat | rules | §6 | P05 | **§6 was rebuilt twice after P01 landed.** Bidirectional evaporation, one kill per front, 1:1 per-move combat — then bare trail, **all-to-all points**, and **per-arrow halting** (a head does *not* shield the point ahead against fire; that range is combat's alone). Two grades of anchor, territory and stack, and conflating them breaks §6.3 |
| P07 | Territory & encirclement | rules | §7 | P05, P06 | conversion must conserve total heads exactly |
| P08 | Spawner economy | rules | §7 | P07 | exact rationals only — **the accumulator is the one thing in the game that banks**; blockades halt accrual and cost the share. Accrual takes *a* force per spawner and must never read its value: **no branch on 1/3 vs 1/12, no threshold against a constant** (§7, *placement and force are setup data*). MVP defaults are playtest-first (§11 items 12 and 25) and a retune must not change which scenarios pass |
| P09 | Match lifecycle, setup & victory | rules | §8, §9 | P07, P08 | **two win conditions, not one.** Elimination, plus **domination — every spawner share held for *N* consecutive turns** (§9, §11 item 32 resolved). Domination is what makes an unbounded board terminate: a runner past *R* holds no shares, so the clock starts when they leave and never depends on catching them. It also closed §9's turtle: a spawner is enclosable at the minimum size the game has (§11 items 16, 34), territory is contestable (§7), and closing around a garrison converts it (§6.3) — so **§9 carries no accepted risk** and **upkeep** is a shelved balance knob rather than a pending fix. **Owns the spawner tuning table**: which eligible vertices carry a spawner, the band *radii*, force per band, *N*, and the cutoff radius *R* past which there are none — one input read once at setup, not conditions spread through placement (§7). Also owns two-player placement, which must use the **reflection** `(i,j) ↦ (i+j,−j)`: 180° rotation reverses every arrow's grain and would hand player 2 a board running backwards |
| P10 | Replay & determinism harness | cross-cutting | — | P04, P09 | the primary detector of accidental nondeterminism |
| P11 | Renderer & hot-seat input | adapter | §2, §5, §7 | P03, P09 | **[packet doc written](./packets/P11-renderer-hotseat.md); landed.** Web SVG hot-seat: pan + clamped zoom, cull via `window`, trail at 50% opacity / territory solid, pluggable Galcon + HoMM-preview input. **The board is unbounded (§11 item 4), so deciding which arrows are on screen is this packet's central job** — P03's layout clips nothing and knows no viewport |
| P13 | Trail fire & anchors | rules | §5–6.3 | P05–P07 | **[packet doc](./packets/P13-trail-fire-anchors.md).** Halt-at-first (no kill); wipe/convert scrub trail; territory-root feeder cut; stack-grade freeze; dormant illegal |
| P21 | Findings planner | adapter | — | P11, P15 | **[packet](./packets/P21-findings-planner.md).** Deterministic findings list; heuristic + BYOK target locks. Web only |
| P22 | Simple trails | rules | §5–7 | P05–P07, P13 | **[packet](./packets/P22-beta-simple-trails.md).** **Landed.** No branch toll; dormant legal; no size-1 freeze. Firebreak-capped paint (D5) **superseded by P42**. |
| P23 | Intercept findings | adapter | — | P21 | **[packet](./packets/P23-intercept-findings.md).** **Ready to ship.** Timed `intercept` vs projected tip-frontier triangles; in-time gate; layout wired into heuristic + BYOK |
| P24 | Delivery harness | tooling | — | — | **[packet](./packets/P24-delivery-harness.md).** Grok 4.6 xhigh, Stryker, CRAP hint, complexity warn, `local-main` test-kit overlay (**retired by P68**), verify CI. Lands before the online track. Skips Gherkin. |
| ~~P12~~ | ~~AI opponent~~ | — | — | — | **out of MVP** (hot-seat). Kept in the graph because P10 exists partly to make it cheap later |
| P14 | Online ADR | architecture | — | ADR 0001, P10, P24 | **[packet](./packets/P14-online-adr.md).** **Landed** as [ADR 0002](../adr/0002-cheap-async-online.md). 3/6 seats, ≥2 humans for AWS, groupHash = sorted Google subs, rematch = next game number. |
| P15 | Local BYOK LLM bot | adapter | — | P11 | **[packet](./packets/P15-byok-llm-bot.md).** **Landed.** Browser-only OpenAI-compatible seat; legalMoves filter; keys never leave session. Pages-direct CORS: [ADR 0003](../adr/0003-pages-direct-byok.md). Local Pause + all-bot idle-pause: [bot-pause](../spec/bot-pause/bot-pause.md) |
| P16 | Online infra | adapter | — | P14 | **[packet](./packets/P16-online-infra.md).** SAM + OIDC CI + base-path `/conquarrow` — **personal AWS only, never employer** |
| P17 | Online auth & invites | adapter | — | P16 | **[packet](./packets/P17-online-auth-invites.md).** Google OIDC, lobby 3/6, ≥2 humans, `/my-games` |
| P18 | Online moves + WS | adapter | — | P17 | **[packet](./packets/P18-online-moves-ws.md).** `apply` + heuristic burst in one Lambda put; WS `stateChanged` |
| P19 | Online web adapter | adapter | — | P18 | **[packet](./packets/P19-online-web-adapter.md).** **Landed** (`9898041`, PR #5). Port + tests. Shell is P25. |
| P25 | Pages online shell | adapter | — | P19 | **[packet](./packets/P25-pages-online-shell.md).** GIS, Local\|Online lobby, hash/WS/visibility host, REST play on Pages |
| P26 | Playtest online UX | adapter | — | P17–P19, P25 | **[packet](./packets/P26-playtest-online-ux.md).** GET seats, frozen roster, lobby peek, 410 started ids, online auto-pass |
| P27 | Lobby follow-up | adapter | — | P25, P26 | **[packet](./packets/P27-lobby-followup.md).** Create wait, Online Player floor, GIS chooser after One Tap dismiss |
| P28 | Refuse self-convert | rules + adapter | §6.3, §4 | P04, P05, P07, P11, P22 | **[packet](./packets/P28-refuse-self-convert.md).** Self-convert steps illegal; opponent-caused convert unchanged; refused-target tooltip |
| P29 | Win board celebration | adapter | §9 (read) | P09, P11, P08 | **[packet](./packets/P29-win-board-celebration.md).** Dim the rest, shine winner shares, pulse winner stacks. Banner `{label} wins` (**P36 retired the how clause**). No splash |
| P30 | Local AI move playback | adapter | — | P11, P15 | **[packet](./packets/P30-ai-move-playback.md).** Plan once, play back with 400ms between local heuristic/BYOK moves. Online burst stays one put |
| P31 | Quieter selection chrome | adapter | §4 (read) | P11 | **[packet](./packets/P31-selection-chrome.md).** Quiet reach wash; min-count on hover/tap; path-only during send dialog; confirm when unique portion > 1; selected halo |
| P32 | Match summary telemetry | adapter | — | P11, P29 | **[packet](./packets/P32-match-summary-telemetry.md).** Playtest counters on the match log (steps / end-turns / skips / closes / cuts / firstCloseAt); HUD line only when over. Adapter proxies, not §7/§6 events |
| P33 | Encircled path on convert | rules | §6.3, §6.1 | P07, P13, P22 | **[packet](./packets/P33-encircled-path.md).** Playtest: leftover enemy trail chord after a winning enclosure. Convert wipes from converted arrows (halt-at-first); both fork arms evaporate; cut-created dormant stays |
| P34 | Ray-run route input | adapter | §4, §5 (prose) | P11, P31 | **[packet](./packets/P34-ray-run-input.md).** Playtest: equal-length routes to one arrow, adapter picked one. Draft a route by clicking straight **runs**; clickable set = unique-route arrows (straight, then optionally one turn); carry at the tip; Send commits. Retires the portion modal. Edits SPEC §5's interaction line |
| P35 | Count after route | adapter | §3, §5 (read) | P34, P31 | **[packet](./packets/P35-count-after-route.md).** Mobile playtest of P34: the carry was asked for before the route it pays for. A click drafts the run at full strength; the count control edits the **last** run, floored at what that run costs; a one-run draft with a forced count and a finished tip applies on the click; the control docks below the board |
| P36 | Losing conditions per seat | rules | §9, §11 32/44/45 | P08, P09 | **[packet](./packets/P36-starvation-per-seat.md).** 6-player log: a seat with no territory kept taking turns. Repeals §9's "lose your last head and you are out"; four cases over (territory, shares, heads); a lost seat **vanishes** and its land reverts to unowned; destitution is **per seat** (the old single holder/streak pair ended the match by array order). Loss resolves at the round boundary |
| P37 | Immediate loss | rules | §9, §11 44 | P36 | **[packet](./packets/P37-immediate-loss.md).** Playtest: encircling the last enemy territory did not end the match — deciding move 1242, `winner` set at 1246, and the dead seat took a turn at 1244. `resolveLosses` moves from `applyEndTurn` to the tail of `apply`. Repeals P36 invariants 11/12; resolves §11 item 44 **by dissolution** (no path un-owns a share). Share walk short-circuits (**invariant 16**) so five other packets' "enumerate no vertex" survives |
| P38 | A won match is over | rules + adapter | §9, §11 46 | P37, P29, P32 | **[packet](./packets/P38-won-is-over.md).** P37 opened a window inside a turn: at the win the seat still had allowance and `legalMoves` never read `winner`. Resolves §11 item 46 — `legalMoves` offers **nothing** (not even the pass), `apply` throws; the gate is at the *top* of `apply` so the deciding move still resolves every effect. Adapter: the celebration waits for that move's overlays instead of painting over them |
| P39 | Flicker-then-fade on vanish | adapter | §9, §11 45 | P36, P38 | **[packet](./packets/P39-seat-vanish-fx.md).** Resolves §11 item 45: a lost seat's trail still *clears* (no new §6.1 trigger). The adapter names `seatVanished` from the diff and presents flicker-then-fade, all remnant cells together — not `cutSnap` + `evaporate`. P32's cut proxy ignores a vanished seat's trail drop. |
| P40 | Birth on open trail is a cut | rules | §6.1, §7, §11 47 | P08, P13, P22 | **[packet](./packets/P40-birth-on-trail-is-cut.md).** Playtest: enemy spawn on bare trail left the trail intact. Birth onto another player's trail is `evaporateFromArrow` at the birth arrow; blockade and friendly merge unchanged. |
| P41 | Mirrored spawner field | setup | §2, §4, §7, §11 48 | P03, P08, P36 | **[packet](./packets/P41-mirrored-spawner-field.md).** Sample the thinning hash at the reflection orbit representative so the field is exactly mirror-symmetric like the homes. Density/force tables untouched; 120° parked. |
| P42 | Claim walk ignores firebreaks | rules | §6.1, §7, §11 42/49 | P05b, P22 | **[packet](./packets/P42-claim-walk-ignores-firebreaks.md).** Playtest: unanchored landing painted only up to a mid sentry. Repeals P22 D5 / item 42 — firebreaks halt evaporation, not the claim walk. **Landed.** |
| P43 | Interactive walkthrough tutorial | adapter | §4–§9 (read) | P11, P31, P34, P35 | **[packet](./packets/P43-tutorial.md).** **Landed** (`#29`). Eight lessons on the real engine. Rails never fake legality. |
| P44 | Tutorial mobile input + plain copy | adapter | — | P43, P31, P35 | **[packet](./packets/P44-tutorial-mobile-copy.md).** Playtest: fat-finger misses, Send undiscoverable, log formula in L0. Coarse `hitArrow` padding, rail auto-Send, stage banner, pan-to-from, plain copy. |
| P45 | Game library status | adapter | — | P17, P18, P25, P27 | **[packet](./packets/P45-game-library.md).** Signed-in Online **My games**: per-caller `won` / `lost` / `waiting` / `your-turn`. Stamp on persist; no new AWS. |
| P46 | Library row identity | adapter | — | P45 | **[packet](./packets/P46-library-row-identity.md).** My games rows: opponent labels, start time, caller seat colour. |
| P47 | Fork cut floods every arm | rules | §6.1, §6.1a, §11 50 | P06, P13, P22 | **[packet](./packets/P47-fork-cut-floods-every-arm.md).** Playtest: F interleaved D's trail; sibling fork arm survived. Region between firebreaks is undirected; cutter is not a firebreak. |
| P48 | Spectated-turn camera | web | — | P11, P13, bot-pause | **[packet](./packets/P48-spectated-turn-camera.md).** Camera performs turns this client did not drive: two-point fit per hop, no full-board beat, restore to last-selected stack. Local AI seats only; hot-seat and tutorial excluded. Adds a cogwheel with auto-focus + playback speed. |
| P49 | Online move-log replay | online + web | — | P48, P14–P20 | **[packet](./packets/P49-online-move-log-replay.md).** `log.jsonl` exists server-side but no route serves it; the client only ever gets a state snapshot, so remote turns have no per-move presentation at all. Replay from what this client last displayed, never from what the server stored; cold start installs the snapshot. Full FX parity with local. |
| P50 | Next stack cursor | web | — | P11 | **[packet](./packets/P50-next-stack-cursor.md).** *Skip group* was memoryless — with three or more movable stacks it ping-ponged between the two lowest arrow ids and never reached the third. Replaced by a real cursor: baseline `compareArrows` order, destination/remainder preemption after a committed step, per-seat turn anchoring on the stack acted on last. Emits no move; nothing skip-shaped is logged again. Web adapter only. |
| P51 | Delete `SkipMove` | contracts + rules-core + web + online | — | P50 | **[packet](./packets/P51-delete-skip-move.md).** Removes the move kind P50 stopped producing, plus the test/`.feature` sweep and the SPEC.md prose that had written a UI cursor up as a game rule. No behavioural delta except one deliberate one: a persisted or wire record naming `"skip"` is rejected, not translated — pre-P50 logs do not replay. |
| P52 | Spectated camera grouping | web | — | P48, P49 | **[packet](./packets/P52-spectated-camera-grouping.md).** P48's per-move hop dribbles micro pans between moves that were already on screen. Replaced by camera groups: greedy prefix at the zoom floor fixes the number of camera movements, a contiguous lexicographic-maximin DP redistributes moves across them, one merged tween per boundary, suppressed when the pan is negligible. Still inside a group; never spans a seat or a turn. |
| P53 | Bot turn search | web | §3, §6.2 (read) | P11, P21, P30 | **[packet](./packets/P53-bot-turn-search.md).** The heuristic bot could not perceive SPEC §3: in a committed 6-seat match half of all turns contained a *shuttle* (split, walk both parts one arrow onto the same destination, re-merge) and no seat's allowance ever exceeded its head count. Cause is per-step greedy choice — striding only beats shuttling after two of the bot's own plies. Ships a `chooseTurn` seam (`greedy-v1` frozen as baseline, `beam-v1` live), beam search over whole turn plans with `endTurn` as a searched decision, `findings.ts` demoted to move ordering, a symmetric size-scaled mobility term, and `pnpm bots` + a head-to-head test. |
| P54 | Closing & spawner value | web | §3, §7 (read) | P53 | **[packet](./packets/P54-close-and-spawner-value.md).** 11 closes in 71 turns across 6 seats, first at move 56 — there is a goal that walks the bot out (`approach_spawner`) and none that walks it home. Ships close value as a rate — `(shares×S + arrows×A) / turnsToClose × survival(exposure)` — so fast-and-small versus slow-and-big resolves by division rather than a tuned weight, plus a multi-step `close_path` goal, superlinear share value for taking all three of a vertex, and a replacement for the spawner mill guard. |
| P55 | Opponent ply & denial | web | §6.2, §6.3 (read) | P53, P54 | **[packet](./packets/P55-opponent-ply-and-denial.md).** Firebreaks, blocking, spawner denial and the *box* are four views of one thing — the enemy's best reply got worse — so they are searched, not enumerated. Ships one enemy reply, worst-case across enemies within grain-reach, reusing `beam-v1` at a small budget; replaces P54's `exposure` proxy with the real worst reply. Adds no new denial terms: P53's mobility gradient is what lets a bounded search build the box. |
| P56 | Home expedition | web | — | P53, P54 | **[packet](./packets/P56-home-expedition.md).** Playtest 2026-09-01: both AIs close a tiny home loop then mill the pinwheel. `SORTIE_SLACK` died after the first paint because `trackSortie` required `ownedTerritory ≤ 3` and `isSortieTerminal` treated any territory increase as a leave. Drops the cap; a 0-share paint is not an expedition; mill vs leave compares on `homeboundScore` (strips own-territory × `ARROW_VALUE_A`). Return-time only. No `evaluate` retune. |
| P57 | Campaign target | web | §7 (read) | P53–P56 | **[packet](./packets/P57-campaign-target.md).** Quiet-board 0-share dirt closes score zero unless they border or approach the one campaign vertex `V`. Findings aim at `V`, not nearest empty loop. `BotDrive` weights all 1. Personalities parked as P58. |
| P58 | Heuristic personalities | web | — | P57, P59 | **Parked.** Clone `BotDrive` into lobby presets (`raider` / `holder`, …). Do not ship until P59 is the live policy — three weight vectors over the 09:50 dirt painter are three dirt painters. No packet doc until unparked. |
| P59 | Mission and staging | web | §3, §7 (read) | P53–P57 | **[packet](./packets/P59-mission-and-staging.md).** Mission-conditioned beam: one of bank / cut / contest / deny per turn; 0-share close only as *staging* (remaining path to `V` drops); forbid a threatened kite (return trail ≥ `KITE_RATIO` × outbound and an enemy can reach it); P55 replies only on finalists. Not a worker. |
| P64 | BYOK hint, threat, plan | web | — | P63 | **[packet](./packets/P64-byok-hint-and-threat.md).** Tags are hints; one threat line; baseline names lump close/cut; persist + echo `plan`; tip-local spawners. Landed teaching+header; 2026-09-10 playtest showed plan echo of a tag-chase and two 0-share dirt closes. |
| P65 | Quiet-home leftover pass | web | — | P59 | **[packet](./packets/P65-quiet-home-pass.md).** 3-seat BSSN 20: a ready 2⁺ stack with leftover speed may not pass when a contest-advancing complete exists. Amends mission-and-staging. 2026-09-10: A r3 walked. |
| P66 | BYOK plan budget + dirt | web | — | P64 | **[packet](./packets/P66-byok-plan-budget-and-dirt.md).** Plan cap 80→512; `closes` without `share+N` is dirt; plan that names a tag is wrong; header dirt clause. Fixture: 2026-09-10 hits 5 / 9 / 13. Amends byok-hint-and-threat. |
| P67 | Conquarrow MCP | adapter | — | P01, P03, P09, P21, P38, P53, P64, P66 | **[packet](./packets/P67-conquarrow-mcp.md).** Stdio MCP over `legalMoves` / `apply` / observation+findings. Not a UI scrape, not raw `GameState`, not a Pages BYOK replacement. After P66 teaching lock. |
| P68 | test-kit at the I/O edges | tooling + online | — | P17, P18, P24 | **[packet](./packets/P68-test-kit-at-the-edges.md).** `@hochgi/test-kit*` is public, so P24's `local-main` overlay and `local-hygiene` hook retire. Committed kit tests at `online-api` edges only: real `S3Client` store via `createProbedS3Adapter`, `PostToConnection` via `createProbedMock`. Never in contracts / rules-core / geometry-*. Ports the `component-testing` skill. |
| P69 | Online hardening | online | — | P17, P18, P68 | **[packet](./packets/P69-online-hardening.md).** #63 follow-ups: `Bearer` scheme case-insensitive; `hydrateState` refuses a stored position outside `contracts` ranges (heads ≥ 1, phase 0..2, seated ids, one entry per key — never clamp or drop); retire the dead `moves.ts` stub. |
| P70 | Converted stack is spent | rules + web | §6.3, §11 40 | P07, P28, P33, P39, P48, P49 | **[packet](./packets/P70-convert-spent.md).** Playtest 2026-10-08: a same-turn walk hid a conversion. `spent` becomes `speed(heads)`. Hand-off on the tile. Spectated playback holds 1500 ms, unscaled, and frames an off-shot stack first. [ADR 0005](../adr/0005-converted-stack-is-spent.md). |
| P71 | Invite-only BYOK relay | online + web | — | P15, P68, P69 | **No packet doc yet.** A stateless Lambda route on the existing HTTP API forwards one BYOK or advisor request to a host that refuses the browser (`api.openai.com`, `api.typesafe.ai`). Google sign-in plus an invite list held in a GitHub secret; any `https:` host except loopback/private; key in `X-Upstream-Authorization`, never logged; reserved concurrency, route throttle, budget alert. One-click preset in the Proxy URL field. [ADR 0007](../adr/0007-invite-only-byok-relay.md). |
| P72 | Decision-API advisor | web | — | P15, P32, P79 | **[packet](./packets/P72-decision-api-advisor.md). Parked 2026-11-02: failed its P79 re-gate** ([ledger](../research/byok-benchmark.md)). Positions regressed (C#43 rewalk 0 → 1). The proxy mean rose from 0.326 to 0.385, but only 3 of 6 cells reached baseline: every first-seat cell rose and every second-seat cell fell. grok copied jev's top pick 23/25 on positions and 167/197 on the proxy, so it defers rather than weighs, as in the 2026-10-28 A/B (37/39). Branch `parked/p72-decision-api-advisor` (spec, code, `--advisor jev` bench arm). Reopen only with an annotation the model weighs, or with a decision model that is stronger alone. [ADR 0006](../adr/0006-decision-api-advisor.md). |
| P73 | Open the relay | online | — | P71 | **Parked.** Opening P71 beyond the invite list: host restriction, per-user quotas, rejecting callers at API Gateway's JWT authorizer before the Lambda bills. No packet doc until unparked. [ADR 0007](../adr/0007-invite-only-byok-relay.md). |
| P74 | BYOK teaching: the defensive half | docs | §2, §6.2, §6.3, §7, §9 | P15, P32, P64, P66, P79 | **[packet](./packets/P74-byok-teaching-defensive-half.md).** Playtest 2026-10-29: the prompt teaches every mechanic from the attacker's side and never explains `force`. Add the radial gradient (4:1 force, 6:1 density); give speed, merge and closure their defensive halves; name the rules `legalMoves` enforces by omission (self-convert, anchors); correct "territory = free movement" (still grain-bound) and soften "painted dirt"; reason from the losing conditions. Docs only, ≤ 25% token growth. **Parked 2026-10-30: failed the P79 gate** (cycle rewalks 6 → 7; branch `parked/p74-byok-defensive-half`). |
| P75 | Offer rows name the vertices they advance | web | §7 | P15, P32, P64, P66, P79 | **[packet](./packets/P75-offer-row-vertex-join.md).** `borders_spawner` is a boolean and the seat is left to join two tables by hand. Replace it with `advances=<vertex> h/3→h+1/3 force=n/d`, plus `double_fed` and `completes_spawner`. No new port method — `flankVertices` / `borderArrows` are already in scope. ≤ 15% offer growth. Independent of P74. **Shipped 2026-10-31 (#72): passed the P79 gate, cycle rewalks 6 → 0; proxy mean 0.144 → 0.272.** |
| P76 | BYOK horizon: delta and reachable spawners | web | §7, §9 | P79, P74/P75 results | **Parked 2026-11-01** (unpark when a longer-game measurement of grok shows a bleed or a missed goal; P80 and P75 fixed the audited failures). Was blocked on one design decision — [packet](./packets/P76-byok-horizon.md) sets out three shapes and recommends B (delta + bounded reachable-vertex summary). The offer is one step deep and has no memory, so a goal that becomes viable is invisible and a slow territorial bleed is unseeable. Shape C (candidate loops) is rejected: it relocates the decision into the adapter. Needs an ADR before `/spec-to-ship`. |
| P77 | The board selection model | web | — | P11, P48 | **[packet](./packets/P77-board-selection-model.md).** Not BYOK — the human input layer. Auto-select + apply-on-unambiguous-click + no visible selection state means once a seat has two stacks **there is no safe click**; it cost five turns in the 2026-10-29 playtest. Selection becomes explicit and visible, a click on a friendly stack always selects, apply-on-click is retired, `Next stack` reaches every stack, lit implies legal, and refusals say why. |
| P78 | Is combat reachable? | research | §6.2, §11 | P10, P07, P33, P79 | **[packet](./packets/P78-combat-reachability-probe.md).** Measurement only, no change. The 2026-10-29 match ran **605 steps · 62 closes · 7 cuts** with no head apparently ever killed in head-to-head combat — every death was capture inside a closure. Instrument a replay harness, score the archived logs plus a `homeOffset` × `R` × `playerCount` grid, and write `docs/research/combat-reachability.md`. May raise a §11 item; must not resolve one. |
| P79 | BYOK benchmark harness | tooling | — | P10, P15, P32 | **[packet](./packets/P79-byok-benchmark-harness.md).** Gates P74–P76 and the P72 re-gate: no BYOK change ships unless it measurably beats the current prompt. Headless BYOK-vs-heuristic matches through the real `playLlmBotTurn` / `playBotTurn`, 2 players × 3 spawner seeds × both seat orders, grok-4.7 with reasoning on (gate) and off (no regression). Score = faster win > survival land share > elimination. Noise floor from baseline run twice. Heuristic mirror (free) for seat bias and round cap. Cost checkpoint with the human before the full grid. |
| P80 | Interior stacks: `home_mill` is not waste | web | — | P15, P32, P64, P66, P79 | **[packet](./packets/P80-interior-mill-paralysis.md).** Audit of archived grok matches: a seat whose stacks sit inside its own territory passed **four turns running** — every row was `home_mill` ("wasted tempo") with `tipDist=0→0`, and `millOmit` withheld the suggestion. Rows from own territory print `edgeDist=a→b`; a step toward the edge is `to_edge`, not `home_mill`. **Shipped 2026-10-30 (#70): passed the P79 gate, interior passes 4 → 0.** |
| P81 | The heuristic seat finishes matches | web | — | P55, P78, P79 | **[packet](./packets/P81-heuristic-finishes-matches.md).** Defect (human, 2026-11-02): no heuristic-vs-heuristic match has ever ended (6/6 at 400 rounds, 16/16 at 100). There are two symptoms. In late game it sits idle while hoarding (seed 1: 2–4 steps per 40 rounds after round 160, 1,238 heads). Even when active, it never closes out a seat. Diagnose first, among three hypotheses: the beam horizon is shorter than the walk to the edge; the evaluation rewards hoarding; there is no finishing objective. Fix in the heuristic only. Acceptance, predeclared: ≥ 5/6 mirror cells and ≥ 12/16 P78 grid cells end within 200 rounds, and combat share stays ≥ 50 %. The BYOK proxy baselines must be re-measured afterwards. **Shipped 2026-11-02: mirror 6/6 end (rounds 55–95), reach 15/16, combat 78 %.** |
| P82 | BYOK long game and 3-player check | tooling | — | P79, P81 | **[packet](./packets/P82-byok-long-game-and-three-seats.md).** Measurement on the final combination (main after P72 resolves), proxy model: the 2-player grid at a 150-round cap, which gives rounds-to-win, the human's original BYOK target, measurable since P81; and the 3-player grid (`--players 3`, 9 cells) at K = 20 as a smoke check. It audits play after round 20 for bleeds and missed goals. A bleed or missed goal in ≥ 2 cells is the P76 unpark trigger. Caps: $5.00 + $1.50. **Ran 2026-11-02 ([research](../research/byok-long-game.md)): BYOK lost 6/6 long games (eliminated at r62–116; the cause is production, an opening walk past `tipDist` 17); P76 bleed trigger met; 3-player smoke check passes.** |
| P83 | BYOK opening: say how far home is, in turns | web | — | P79, P80, P75, P82 | **[packet](./packets/P83-byok-opening-close-near-home.md).** P82: the BYOK seat's opening walks one stack away from home with nothing to close, and loses every long game on production (income 1/4–1/2 at r20 vs the human reference's 2.78). Offer rows ending off own territory print `homeIn=t`, the portion's own turns to land home. The step that carries a portion past a 2-turn horizon is tagged `leaves_horizon`. The 17 sentinel prints as `none`. Each exposed tip shows `ifHome=+L share+S`, the claim of the shortest walk home. Bench: `matches` records each turn's `plan`/`why`. Gated on P82's long grid (income at r20 in ≥ 4/6 cells, plus a win or mean survival ≥ 95.3), with positions and K = 20 as no-regression checks. **Parked 2026-11-02: failed its P79 gate** ([ledger](../research/byok-benchmark.md)). The long-grid improvement passed: round-20 income rose above P82's in 4 of 6 cells, first closes came at r2–r6 in 5 cells (P82: r2–r40), and mean survival was ≥ 99.0 rounds against 85.3, with 0 wins. Positions regressed (C#43 rewalk 0 → 1, sum 2 > 1), so it does not merge. The proxy K = 20 mean was 0.439 (≥ 0.326). Branch `parked/p83-byok-opening` (spec, tests, code; reviewer PASS). $6.94 spent. |
| P84 | The heuristic seat never passes while a step is legal | web | — | P53, P59, P81 | **[packet](./packets/P84-heuristic-never-idle.md).** P81 follow-up and playtest 2026-11-02 item 2: the live beam ends its turn with a step legal (124 mirror seat-turns over 6 cells; playtest seat A passed 11 turns running). Diagnosed before the fix ([spec](../spec/heuristic-never-idle/heuristic-never-idle.md#diagnosis-recorded-before-the-fix)): P59's threatened-kite fallback picks `[endTurn]` (kite 0) in 70 % of cases, and P53's `IDLE_SLACK` keeps the pass in the rest. Fix: one never-idle guard at the live seat's return seam. It supersedes P53 EARS 11 / P65 / P59 edge 12 for the live seat; the nested reply search is unchanged. Acceptance, predeclared: 124 → 0, 13/13 playtest positions step, and P81's gates still hold. BYOK proxy baselines predate it. **Shipped 2026-11-03: never-idle 124 → 0, playtest 13/13, mirror 6/6 (rounds 44–83), reach 15/16, combat 79 %, 0.58 s/turn.** |
| P85 | The heuristic seat counts the race: tempo horizon | web | — | P55, P59, P81, P84 | **[packet](./packets/P85-heuristic-tempo-horizon.md).** Playtest 2026-11-03 ([findings](../research/playtest-2026-11-03/FINDINGS.md)): with P84 in, the human still wins easily (r38; r20 land 113 against 24 and 21). The human's diagnosis is that the seat's horizon is one turn: it never marches on an enemy trail it cannot cut this turn (`cutAvailable`), and the one-ply threat model (P55) with P59's threatened-kite gate keeps every trail short, even in an opening where rivals are 7–8 turns away (16 grain steps). Fix: race arithmetic, not deeper search. A safe window W (turns until an enemy can reach my trail) sizes the sortie; an intercept race (my turns to reach an enemy trail against its turns to close) drives a multi-turn march. Both are stateless and deterministic, in a new `botTempo.ts`. Diagnose first on both playtests and `mirror`; acceptance predeclared from baselines: fixtures ≥ 80 %, mirror r20 land and income ≥ 1.5×, and P81 and P84's gates still hold. **Shipped 2026-11-04 on the human's waiver of two missed gates**, r20 income 3.935 (1.23×, needs ≥ 4.791) and speed 1.49 s per turn (needs ≤ 0.89 s). Everything else held: r20 land 43.00 (1.77×), intercept fixtures 6/6, sortie fixtures 37/37, never idle, mirror 6/6 ending, reach 12/16, combat 82 %, stasis, determinism ([result](./packets/P85-heuristic-tempo-horizon.md#result-2026-11-04-two-gates-missed-shipped-on-the-humans-waiver), [ledger](../research/byok-benchmark.md#p85-2026-11-04-tempo-horizon-two-gates-missed-shipped-on-the-humans-waiver)). Diagnosis: 6 multi-turn missed intercepts and 37 small sorties, mainly from `evaluate`'s one-turn horizon ([spec](../spec/heuristic-tempo-horizon/heuristic-tempo-horizon.md)). Parked first, then shipped: the human judged the whole an improvement, to be checked by playtest and reverted if worse. |
| P86 | SPEC conflict resolution and code alignment | rules | — | — | **[packet](./packets/P86-spec-conflict-resolution.md).** Playtest 2026-11-04 ([findings](../research/playtest-2026-11-04/FINDINGS.md)): §6.3 says a trail-connected raider is never captured by claim alone, while §7 and P13's closure trail strip convert it when the close claims its arrow; the engine does both, depending on whether the raider's arrow was already the closer's land. Conflict 1 decided by the human: **§6.3 wins** (case: the log's moves #345 and #329 → #331). Then audit SPEC.md, the binding ADRs and the rules specs for every other place two sentences disagree, each with a concrete case; the human decides rule conflicts, prose is fixed BSSN; rewrite SPEC.md so each rule is stated once; align rules-core and its tests. **Shipped 2026-11-05:** [register](../research/spec-conflicts.md), SPEC rewrite, code alignment in P88 and P89. |
| P87 | A territory-grade raider survives a claim | rules | §6.1, §6.3, §7 | P07, P13, P33 | **[packet](./packets/P87-raider-survives-claim.md).** P86 Conflict 1, shipped on its own. Playtest 2026-11-04 move #345: C's 3-arrow close claimed the arrow under A ×1, whose trail still reached A's land, and P13's claim strip removed its mark before the §6.3 grade check, so it converted; a raider on C's existing land survives a close (#329) and converts only on a cut (#331). Decided by the human: §6.3 wins. Bare enemy trail inside a claim is still stripped. **Shipped 2026-11-04:** the claim keeps a raider's territory-grade stretch; #345 replay fixed, #329 → #331 unchanged; mirror move-identical, reach 2/16 cells changed (no large shift). Opened §11 item 51 (a neutral-standing raider's road home) for the human. |
| P88 | Align rules-core with the P86 rulings | rules | §6.1, §6.2, §6.3, §7 | P86, P87 | **[packet](./packets/P88-spec-alignment.md).** P86 register rows C2, R2, R3, D1, D2: a repelled attack neither cuts nor claims; the convert wipe runs from a converted arrow the claim took; a claim spares a territory-grade trail carrying its stack wherever it stands; a claim that takes the anchor is a root cut; only a clean feeder anchors. **Shipped 2026-11-05.** Mirror median 85 → 104 rounds, encirclement losses +46 % in reach ([ledger](../research/byok-benchmark.md)). |
| P89 | Conversion at the round boundary; a mutual wipe does not land | rules | §6.2, §6.3, §7 | P88 | **[packet](./packets/P89-boundary-convert-mutual-wipe.md).** SPEC §11 items 5 and 6, decided by the human: a battle that wipes both sides is the A = 0 outcome (no landing, mark, cut or claim; the defender's trail still evaporates from its arrow); conversion also runs at the round boundary, after births and birth-cuts and before the starvation tick. **Shipped 2026-11-05.** Small shift: mirror median 104 unchanged, reach 7/16 cells changed, combat losses −5 % ([ledger](../research/byok-benchmark.md)). |
| P90 | Resume a local match | web | — | P10, P48 | **[packet](./packets/P90-local-match-resume.md).** Playtest 2026-11-06: a back swipe on a phone lost the match, and a frozen tab lost a log with a hang in it. A local match saves to its own key after every move; the lobby offers Resume (replaying the log through `rules.apply`) and Download saved log; back and refresh ask before leaving. No game rule. **Shipped 2026-11-07;** to be checked on a phone. |
| P91 | The heuristic seat stops walking a ring of its own trail | web | — | P85 | **[packet](./packets/P91-heuristic-loop-of-doom.md).** Playtests 2026-11-06 and 2026-11-07: a seat walked a 3-arrow ring of its own trail (11-06: rounds 17–43; 11-07: moves 102–691) with a close in reach. Cause: P85's sortie credit pays for holding a sortie open, and re-walking the trail never spends it. Fix: the live credit pays only a turn that grew the trail. No game rule. **Shipped 2026-11-08.** Gates held: never idle 0, mirror 6/6. Large shift, not tuned: mirror median 104 → 71 (seed 1 winner B → A); reach 14/16 cells changed, four by more than 25 % ([ledger](../research/byok-benchmark.md#p91-2026-11-08-the-live-sortie-credit-pays-only-a-sortie-that-grew)). |
| P92 | Remote agent MCP seat | online | — | P17–P19, P66, P67, ADR 0002, ADR 0007, ADR 0009 | **[packet](./packets/P92-remote-agent-mcp.md).** A remote Streamable HTTP door at `mcp.games.hochgi.com/conquarrow` so Claude Code, Cursor, or OpenCode can join an online game as an `agent` seat. ≥1 human, no poll, invite link is the handle, moves checked by `apply`. Deletes `packages/mcp`. No game rule. |
| P93 | The agent can see the whole board | online | — | P92, P75, P03 | **[packet](./packets/P93-agent-board-map.md).** Smoke test 2026-11-14: the agent seat played blind (territory as a count, 12 of 58 spawners, a trail sample). `observe` and `move` take `board: "off" | "json" | "ascii" | "both"`: every territory arrow, trail arrow, stack and spawner as JSON, and/or a text map (any spawner force, written from its fraction) as its own content block. The offer leaves the JSON too: every result with an offer sends it as its own plain-text block. `boardMap` in `@conquarrow/byok-offer` draws it on the tiling's own layout, in the door and behind `pnpm board-map`. No summary lines. No game rule. Seats in the map are A–H: [ADR 0010](../adr/0010-board-map-seat-letters-a-h.md). |
| P94 | Online turn flow: every seat plays out, and a tap answers at once | web | — | P49, P48, P26 | **[packet](./packets/P94-online-turn-flow.md).** Playtest P93 (2026-11-15/16): the seats the server's burst plays after the human (F, A) jumped to their end state, because the client installed the snapshot after its own POST; and End turn gave no feedback on a phone while the POST waited for the burst. `submitMoves(moves)` replaces `submitMove`: one submit per commit, POSTed in order, then the P49 wake path replays from the displayed baseline. The controls lock and End turn shows a spinner until the submit settles; every outcome unlocks. No route or rule change. |
| P95 | Online reliability: the server is the source of truth | online | — | P18, P26, P49, P92, P94, ADR 0011 | **[packet](./packets/P95-online-reliability.md).** Playtest P95 (2026-11-16): End turn unlocked with no ack (a 401 or a 503 read as nothing), wakes stopped once the WebSocket idled out, a resumed phone showed an old board, and a lost seat held the game because nobody played its pass. Idempotent `POST /moves` (submit id), a server advance that passes every pass-only seat and plays heuristic seats on every write and read (budgeted), human-only browser door, a game-over summary in `GET` and `observe`, `GET …/version`, wakes to every device, a WS heartbeat route, payload-size logs; the client retries with the same id, holds a submit across re-auth, reopens and pings the socket, polls the version, and refreshes the token on resume. Reads SPEC §9; no game rule changed. |
| P96 | Match export and game management | online | — | P45, P46, P49, P92, P95, ADR 0012 | **[packet](./packets/P96-game-management.md).** Playtest P95 (2026-11-16): the online Download log held the browser's 3-move session with local fields (`vsBot`, `botSeat: "A"`), and My games only grew. `GET …/export` and an MCP `export` tool serve the server's whole log with seats by kind, name and owner (rival agent replies withheld until the game is won); games get an owner (the invite's creator), a name, a permanent delete behind the exact confirm "Yes, permanently delete this game", and a per-user hide for finished games; `/my-games` lists by section and last activity with counts and pages a section; the lobby shows Your turn / Waiting / Finished (collapsed) with Show more. No game rule. |
| P97 | The lobby shows who is signed in | web | — | P95, P96, ADR 0011 | **[packet](./packets/P97-signin-lobby.md).** After P95 the token lives in `localStorage` and the shell still read `sessionStorage`, so a signed-in phone kept "Sign in with Google" and never fetched My games, and a laptop with a leftover session token showed an empty list. The host's `signedIn()` is the only sign-in bit. A lobby credential reads `/my-games` once. The GIS button mounts once in a React-owned slot and never while signed in. The seat-A game is indexed; no backfill. No game rule. **Shipped 2026-11-17.** Phone check still open. |
| P98 | An expired sign-in looks signed out | web | — | P95, P97 | **[packet](./packets/P98-session-expired.md).** Issue #118. `signedIn()` requires a usable `exp`. An authenticated 401 clears the token, shows Sign in plus a note, and does not paint an empty library or a vanished create. A create answered 401 is retried once after the next lobby credential. No `online-api` change. No game rule. |
| P99 | Big-stack selection lag | web | — | P34, P35 | **[packet](./packets/P99-big-stack-selection.md).** Issue #121. Selecting a 16+ stack stalls because the reach wash walks `rules.apply` for every portion and keeps one. The wash walks the carry only. The set is unchanged. No game rule. **Shipped 2026-11-19.** |
| P100 | A refused Send says why and keeps the route | web | — | P94, P95, P98 | **[packet](./packets/P100-send-refusal.md).** Issue #129, first half. `submitMoves` returns one reason per guard instead of `refused` (breaking `SubmitOutcome` edit), every outcome but `sent` has a note (`illegal` too), a refusal restores the drawn route, and a cancelled pointer ends the drag. Self-heal, the replay watchdog and the turn re-fetch stay on the backlog. No game rule. |
| P101 | The turn banner never says "you" for a seat that isn't yours | web | — | P18, P49, P94, P96 | **[packet](./packets/P101-turn-banner.md).** Issue #120, items 1 and 2. `turnBannerCopy` owns the banner and the hint. Online kind and ownership come from the game seats, not the local plan. A spinner shows while it isn't the caller's turn and no replay is playing. The rest of #120 stays on the backlog. No game rule. |
| P102 | A lost seat is greyed out, with one toast, and a finished online game shows standings | web | — | P36, P37, P95, P101 | **[packet](./packets/P102-lost-seat-standings.md).** Issue #120, items 3 and 4. The seat line strikes and greys a lost seat. One toast per newly lost seat, silent on the first snapshot. Online game-over draws `summary` standings. No game rule. |
| P103 | Player-facing copy names stacks, not arrows, and the camera is free while a seat thinks | web | — | P48, P52, P77, P101, P102 | **[packet](./packets/P103-id-free-copy.md).** Issue #120, items 5–7 (the rest of it). `stackCopy.ts` owns the words: `Selected: 2 heads`, `Merge into your 3-stack, up-left`, `… stay where the last run began`, `the selected stack` in refusals (breaking `leftoverNote` edit: no `start`). A source scan fails any sentence template that splices an arrow id; agent prompts keep theirs. The camera lock reads `showingMoves`, so a seat's think is no longer locked. The `passing…` wait is network plus the replay pre-roll, not a client delay; on the backlog. No game rule. |
| P104 | A stuck Send heals itself | web | — | P49, P94, P95, P98, P100 | **[packet](./packets/P104-send-self-heal.md).** Issue #129, second half. A held submit heals on the next Send, poll or resume: `GET /me`, then the game; posted when the board is still at the held version (`held-sent`), dropped with a note when it moved or the user changed (`held-dropped`), no rebase. A replay untouched for `REPLAY_STALL_MS` (20 s, `replayStallMs` dep) is flushed to the latest snapshot and the Send answers `stale`. `not-your-turn` re-reads `/me` and the game once: same version sends, newer is `stale`. Breaking: two outcomes, `takeHealOutcome()` on the port. Pure decisions in `online-heal.ts`. No game rule. |
| P105 | One seat wording, with names, everywhere | contracts, online-api, web | — | P92, P96, P101, P102 | **[packet](./packets/P105-seat-labels.md).** Issue #119. One table in contracts (`seatLabel`/`labelInviteChair`): `you`, `your agent`, the owner's name, `<name>'s agent`, `Agent`, `Player X`, `waiting`, `AI`; reserved words and `Player <A–F>` are never a name. Members get `name` on invite (201, accept 200, the peek with a verified member bearer, never 401) and game bodies; the agent `label` is gone. Lobby roster, seat line, toast, standings and library rows use it. Seat A's option reads `Player (you)`; the kind selects share `--seat-kind-width`. Breaking: `InviteSeat.label`, `rosterOccupancy*`, `inGameRosterSummary`, `ownerNameFromLabel`, `agentLabel`, `seatsForClient` removed. Merged (#139). |
| P106 | Seat choice: the creator picks their seat | contracts, online-api, web | — | P92, P96, P105 | **[packet](./packets/P106-seat-choice.md).** Issue #119 follow-up (Gilad's 2b answer). Five online choices on every seat: `Player (you)` (`creator`), `Player`, `Agent (yours)` (`creator-agent`, reserved), `Agent`, `AI`. Create needs one `Player (you)` and two non-AI chairs. MCP join binds every chair reserved for the caller; observe/move play the active held seat. Breaking: `hostSeatIndex` removed; no `creator` → 422. Merged (#140). |
| P107 | Match log v2: time, seat, resolved replies, events | contracts, rules-core, online-api, web | — | P49, P92, P95, P96 | **[packet](./packets/P107-match-log-v2.md).** Issue #122. The event resolver moves to rules-core (types to contracts) and the web imports it. Every move line is `{v, at, seat, by?, move, events}` (compact log events per applied move, `by: "server"` for the advance); agent replies add `resolved` and `offerVersion`; the export is `formatVersion: 2` with kinds `human | agent | heuristic`. Breaking: export v2, `seats[].kind` `bot` → `heuristic`, reply `seat` lifted out of `agentReply`. Merged (#141). |
| P108 | Agent context v2 (first slice) | byok-offer, online-api, web | — | P92, P93, P106, P107 | **[packet](./packets/P108-agent-context-v2.md).** Issue #123, first slice. The shared offer gains a seat table (kind, name, you / also you / your owner), the starvation clock from the state, and "Since your last turn" (P107 log events from the agent's last completed turn). Row tempo is honest: `spd` is the group's allowance, `left` ≥ 1, `then=` added. `move` declares `why` / `plan` and the batch rule. Merged (#143). |
| P109 | One reply may walk a stack twice | byok-offer, contracts, online-api, web | — | P61, P92, P108 | **[packet](./packets/P109-agent-context-rest.md).** Issue #123. A reply entry is an integer row or `{from, exit, count}`, resolved when reached, on the door and a BYOK seat alike. The door stays all or nothing. BYOK keeps byok-batch-turn invariants 2 and 3. Closing-path hints, stuck reasons, and `STATE_JSON` stay on the backlog. |
| P110 | The heuristic seat resists the leader snowball | web | — | P21, P23, P53, P54, P57, P85 | **[packet](./packets/P110-ai-anti-snowball.md).** Issue #127, first slice. `botRivalry.ts`: force-weighted share value, per-enemy leader weight (normalised, one live enemy = 1) on enemy heads, territory, trail and shares in `evaluate` and on cut/attack findings; an attack is a finding only when it lands or takes more heads than it costs. `BOT_RIVALRY = {leaderPull 2, shareForce 1, attackOdds true}`; `{0,0,false}` is the pre-P110 seat. Merged (#146). |
| P111 | Event animations: slower, clearer beats | web | — | P30, P38, P39, P48, P49, P52, P70, P94, P107 | **[packet](./packets/P111-event-animations.md).** Issue #124. **Shipped** in PR #147. Design approved by Gilad 2026-12-02. Tier-1 beats lengthened, spectated steps wait for them, previous-colour hold until the fill arrives, one caption per major event (conversion heads summed over the named pair only), Settings slider scales spectated effects, Skip applies the rest of the burst at once, catch-up auto-2× past 8 s. No game rule. Spec: [event-pacing](../spec/event-pacing/event-pacing.md). Phone check remains on the backlog. |
| P112 | Auto-archive finished games | contracts, online-api, web, infra | — | P45, P46, P96, P98 | **[packet](./packets/P112-library-archive.md).** Issue #126, first slice. A finished, not-hidden game leaves Finished for a per-user Archived list when it is not among the caller's 10 most recent finished games and its last activity is older than 30 days. Both numbers are server configuration (`LIBRARY_KEEP_RECENT`, `LIBRARY_ARCHIVE_DAYS`). `GET /my-games` counts and pages `archived`; the lobby shows a collapsed Archived section that opens games for replay. Nothing is written, no wake. **Leave or resign mid-game: won't do** (the game is async, like chess by mail). Rename-invite and starring stay on the backlog. No game rule. Spec: [library-archive](../spec/library-archive/library-archive.md). **Shipped** in PR #148. Phone check and the review residuals remain on the backlog. |
| P113 | Local games export match log v2 | web | — | P32, P90, P107, P110 | **[packet](./packets/P113-local-match-export.md).** Issue #150. Local Download log writes `conquarrow-local-export` `formatVersion: 2`: move lines `{v, at?, seat, by?, move, events}`, a seat table instead of `botSeat`, and a header stamp of the build and `BOT_RIVALRY` from match start. Resume stays version 1. `summary.cuts` counts `trailCut` events. No game rule. Spec: [local-match-export](../spec/local-match-export/local-match-export.md). **Merged** in PR #153 (2026-12-06). |
| P114 | The heuristic seat values attacks that deny an enemy close | web, byok-offer | — | P54, P55, P85, P108, P110, P113 | **[packet](./packets/P114-deny-close.md).** Issue #149. **Merged** in PR [#155](https://github.com/hochgi/conquarrow/pull/155) (2026-12-06); spec awaiting review until Gilad accepts. A general deny-close term (no power-of-two special case): an enemy's next-turn close threat (P54 loot), relief per step, full value only with a follow-up (P85 race), `BOT_DENY_CLOSE = {weight 0.5, delayOnly 0.25}` next to `BOT_RIVALRY`, weight 0 = pre-P114. Beam credit, a `deny_close` finding after close/share/cut, offer tags `denies_close`/`delays_close` for MCP and BYOK alike, `denyClose` in the P113 stamp. Losing attacks are never gated. No game rule. Spec: [heuristic-deny-close](../spec/heuristic-deny-close/heuristic-deny-close.md). |
| P115 | MCP OAuth conformance and hardening | online-api, infra, docs | — | P92, P93, P95, P98, advance-progress, ADR 0009 | **[packet](./packets/P115-mcp-oauth-conformance-hardening.md).** Issue [#151](https://github.com/hochgi/conquarrow/issues/151). All 13 items: `invalid_client`, `invalid_grant`, `expires_in`, refresh `resource` optional + matching, `response_type=code`, corrupt stored OAuth JSON, no DCR + client matrix + in-repo/hosted CLI CIMD, hardened CIMD fetch (`redirect=manual`, timeout, byte cap, resolved-IP checks + injected resolver), non-empty `MCP_JWT_SECRET`, expiring removable OAuth tickets, `client_id` + `redirect_uri` bound atomic redeem, O(1) `refresh-index/<sha256>`, 60 s timeouts documented. No game rule. Spec: [mcp-oauth](../spec/mcp-oauth/mcp-oauth.md), [SCENARIOS](../spec/mcp-oauth/SCENARIOS.md). |
| P116 | MCP OAuth review follow-ups | online-api, infra, docs | — | P115, P92, P93, ADR 0009 | **[packet](./packets/P116-mcp-oauth-review-followups.md).** **Status:** spec **awaiting review**. Issue [#170](https://github.com/hochgi/conquarrow/issues/170). Confirmed P115 review findings: production wiring tests + invalid `Stryker` removal, complete SSRF ranges, DNS rebinding (pinned DNS if safe, else documented residual), refresh `invalid_grant`, atomic + crash-ordered + orphan-safe refresh rotation, `Cache-Control:no-store` + `Pragma:no-cache`, `McpJwtSecret` `MinLength`, S3 OAuth lifecycle, `Stryker` scope, `awaiting review`. No game rule. Spec: [mcp-oauth-review](../spec/mcp-oauth-review/mcp-oauth-review.md), [SCENARIOS](../spec/mcp-oauth-review/SCENARIOS.md). |
| — | advance-progress: an advance that outlives its invocation still makes progress | online-api | — | P95, P92 | **No packet number** (shipped by issue). Issue [#159](https://github.com/hochgi/conquarrow/issues/159). Remaining-time gate before each heuristic choice (reserve `ADVANCE_BUDGET_MS` 20 s) with a fail-safe server `endTurn`, and a checkpoint after each completed heuristic turn. **Merged** in PR [#167](https://github.com/hochgi/conquarrow/pull/167) (2026-12-07). Open question (untested): the 20 s gate does not cover a step of 20–60 s started with less time left than it needs. Spec: [advance-progress](../spec/advance-progress/advance-progress.md). |
| — | phone-viewport: the page stays one screen wide, and a signed-out game says so | web | — | P98 | **No packet number** (shipped by report). GIS's off-screen `#g_a11y_announcement` no longer widens the page; an expired online game offers sign-in in the HUD; refusals show under the action row. **Merged** in PR [#160](https://github.com/hochgi/conquarrow/pull/160) (2026-12-07). Phone check remains on the backlog. Spec: [phone-viewport](../spec/phone-viewport/phone-viewport.md). |
| P117 | Agent offer: combat preview, destination owner, shared teaching | byok-offer, online-api, web, docs | — | P92, P108, P114, SPEC §4 §6.2 §6.3 | **[packet](./packets/P117-agent-offer-combat-owner-teaching.md).** Issues [#161](https://github.com/hochgi/conquarrow/issues/161) + [#163](https://github.com/hochgi/conquarrow/issues/163). Every legal step prints `exit_owner=me`, `exit_owner=none`, or `exit_owner=<seat>`; every `combat` row prints `combat=AvD a-X d-Y land=yes|no` from pure `resolveBattleWith`, matching `resolveBattle`; `onto_home`, `combat`, and existing clauses stay. One shared `AGENT_TEACHING_NOTE` reaches MCP `observe` / `move` + BYOK: stay-behind, count-1, territory-grade entry onto enemy land, conversion with no life line. No game rule; no `SPEC.md` §11. Spec: [agent-offer-combat-owner](../spec/agent-offer-combat-owner/agent-offer-combat-owner.md), [core](../spec/agent-offer-combat-owner/agent-offer-combat-owner.core.feature), [edge cases](../spec/agent-offer-combat-owner/agent-offer-combat-owner.edge-cases.feature), [SCENARIOS](../spec/agent-offer-combat-owner/SCENARIOS.md). |
| P118 | A refused agent batch names the entry and the reason | byok-offer, online-api, web, docs | — | P92, P108, P109, P117, byok-batch-turn | **[packet](./packets/P118-mcp-batch-refusal-detail.md).** **Status:** shipped. Issue [#162](https://github.com/hochgi/conquarrow/issues/162). One pure `explainRefusal` / `formatRefusal` in `byok-offer`: the first refused entry by zero-based index, the entry as submitted, a closed reason code (`unknown_row`, `end_turn_row`, `rejected` with the engine's own message, `not_offered`), a stale-row hint, and what was applied. The MCP `error`/`refused` result, the BYOK next-prompt line `Your last reply:` and BYOK `lastError` come from the same sentence; `BATCH_RULE` becomes true for both seats. **Decided 2026-12-10 (Gilad):** MCP stays atomic; entries after an entry that ends the match are ignored on both seats, with a match-ended note; no refusal logging (audit / event logging is a separate issue, not building yet). No game rule. Spec: [mcp-batch-refusal](../spec/mcp-batch-refusal/mcp-batch-refusal.md), [core](../spec/mcp-batch-refusal/mcp-batch-refusal.core.feature), [edge cases](../spec/mcp-batch-refusal/mcp-batch-refusal.edge-cases.feature), [SCENARIOS](../spec/mcp-batch-refusal/SCENARIOS.md). |
| P119 | Replay viewer: watch a past game | web, docs | — | P10, P90, P96, P107, P112, P113 | **[packet](./packets/P119-replay-viewer.md).** **Status:** implemented, **awaiting review**. Supersedes the parked *Replay button* wish in P20. A read-only viewer for finished and archived games, online (the existing `GET …/export`, one request per open) and local (a file, the last match, the game just ended): play, pause, step either way, previous and next turn, jump, scrub, speed (0.5× to 8× or a turn per tick), a follow camera, a turn feed in step with the board, and a shareable URL. One record from three formats; the longest valid prefix plays and the fault or stop is stated; frames are recomputed with `rules.apply` and `resolveEvents` in time slices (measured 2 to 3 ms per move) and kept, so seeking back is free. Pure `replay-viewer/*.ts` core (one state machine, every tunable in `VIEWER_CONFIG`), plain-TS controller with injected timers, stateless components, one `happy-dom` test for the bridge hook, no `Stryker disable`. No game rule, no server change, no new cost. All six decisions made 2026-12-10 by Gilad, as recommended. Spec: [replay-viewer](../spec/replay-viewer/replay-viewer.md), [core](../spec/replay-viewer/replay-viewer.core.feature), [edge cases](../spec/replay-viewer/replay-viewer.edge-cases.feature), [SCENARIOS](../spec/replay-viewer/SCENARIOS.md). |
| P20+ | Deferred follow-ons | — | — | — | **[packet](./packets/P20-deferred-online-followons.md).** Viewers, fork, arena, replay button, Elo, online BYOK, under-18 GIS, admin panel |

## Dependency graph

```mermaid
flowchart TD
  P01["P01 contracts"] --> P02["P02 fixture geometry"]
  P01 --> P03["P03 tiling geometry"]
  P02 --> P04["P04 movement & turns"]
  P04 --> P05["P05 trails & crossings"]
  P05 --> P05B["P05b closure & fill"]
  P05 --> P06["P06 cuts & combat"]
  P05B --> P07["P07 territory & encirclement"]
  P06 --> P07
  P07 --> P08["P08 spawner economy"]
  P07 --> P09["P09 match lifecycle"]
  P08 --> P09
  P04 --> P10["P10 replay harness"]
  P09 --> P10
  P03 --> P11["P11 renderer & hot-seat input"]
  P09 --> P11
  P09 -.-> P12["P12 AI opponent — post-MVP"]
  P10 -.-> P12
  P24["P24 harness"] --> P14["P14 online ADR"]
  P14 --> P16["P16 SAM infra"]
  P16 --> P17["P17 auth + invites"]
  P17 --> P18["P18 moves + WS"]
  P18 --> P19["P19 web online adapter"]
  P19 --> P25["P25 Pages shell"]
  P25 --> P26["P26 playtest UX"]
  P26 --> P27["P27 lobby follow-up"]
  P27 --> P45["P45 game library"]
  P18 --> P45
  P45 --> P46["P46 library row identity"]
  P46 -.-> P20["P20+ wishes"]
  P07 --> P28["P28 refuse self-convert"]
  P11 --> P28
  P22["P22 simple trails"] --> P28
  P11 --> P29["P29 win board celebration"]
  P11 --> P30["P30 AI move playback"]
  P15["P15 BYOK"] --> P30
  P11 --> P31["P31 selection chrome"]
  P11 --> P32["P32 match summary"]
  P29 --> P32
  P07 --> P33["P33 encircled path"]
  P13["P13 trail fire"] --> P33
  P22 --> P33
  P13 --> P47["P47 fork-cut every arm"]
  P13 --> P48["P48 spectated-turn camera"]
  P48 --> P49["P49 online move-log replay"]
  P11 --> P50["P50 next stack cursor"]
  P50 --> P51["P51 delete SkipMove"]
  P49 --> P52["P52 spectated camera grouping"]
  P11 --> P43["P43 tutorial"]
  P43 --> P44["P44 tutorial mobile + copy"]
  P31 --> P44
  P35["P35 count after route"] --> P44
  P53["P53 bot turn search"] --> P54["P54 close value"]
  P53 --> P55["P55 opponent ply"]
  P53 --> P56["P56 home expedition"]
  P54 --> P56
  P54 --> P57["P57 campaign target"]
  P56 --> P57
  P53 --> P59["P59 mission and staging"]
  P54 --> P59
  P55 --> P59
  P57 --> P59
  P59 -.-> P58["P58 personalities — parked"]
  P59 --> P65["P65 quiet-home pass"]
  P64["P64 hint and threat"] --> P66["P66 plan budget + dirt"]
  P66 --> P67["P67 MCP"]
  P21 --> P67
  P18 --> P68["P68 test-kit at the edges"]
  P24 --> P68
  P68 --> P69["P69 online hardening"]
  P69 --> P71["P71 BYOK relay"]
  P15 --> P72["P72 advisor — parked"]
  P71 -.-> P72
  P71 -.-> P73["P73 open relay — parked"]
  P15 --> P79["P79 BYOK benchmark"]
  P79 --> P74["P74 teaching: defensive half"]
  P79 --> P75["P75 offer row ↔ vertex"]
  P79 --> P80["P80 interior mill"]
  P74 -.-> P76["P76 horizon — parked"]
  P75 -.-> P76
  P79 -.-> P72
  P79 --> P78["P78 combat probe"]
  P48 --> P77["P77 selection model"]
  P78 --> P81["P81 heuristic finishes"]
  P81 --> P82["P82 long game + 3 seats"]
  P82 --> P83["P83 BYOK opening"]
  P81 --> P84["P84 heuristic never idle"]
  P84 --> P85["P85 heuristic tempo horizon"]
  P86["P86 SPEC conflicts"] -.-> P87["P87 raider survives claim"]
  P86 -.-> P88["P88 spec alignment"]
  P88 --> P89["P89 boundary convert"]
  P10 --> P90["P90 local match resume"]
  P85 --> P91["P91 loop of doom"]
```

## Build order and why

**P01–P02 first, and P03 in parallel.** The tiling is fully known — the oriented
triangular lattice with alternating junctions (§2, §11 item 1) — so P03 generates
a board from two basis vectors rather than tracing an image, and there is no
measurement left anywhere in the plan. Keeping fixture geometry separate still
pays: rules packets test against small hand-authored boards with known adjacency,
which make failures readable, while both implementations answer to the same
`GeometryPort` and the same conformance suite. **With one measured exception:**
every ray closes on itself on a finite board, so even-odd fill reports *outside*
everywhere and P05b and P07 test against the tiling (§11 item 29, P02
measurement 2). That line is where the P05 split came from: the theorem draws it,
not a preference about packet size.

It pays by more than it looks, and §11 item 4 changed *why*. The old argument was
a size floor — the smallest conformant torus was 4×4, against a hand-authored
digraph's 7 points and 21 arrows. **The floor went with the wrap**, and what
replaced it is starker: the real board is now **unbounded**, so it cannot be
printed, diffed, or held whole in a failing test's output, while a fixture can.
That is the difference between a fixture you can read when a rules test fails and
one you cannot, and it is why P02 authors graphs rather than sub-boards.

**P03 is the closest thing to a hard prerequisite, and it used to be P02.** Until
one of them lands, 37 of P01's tests are pending rather than passing, so the repo
has no board and no rules packet can be tested against one. P03 is taken first
because it also produces a **visible** board, and because proving the suite
against the real tiling is worth more than proving it against a fixture.

**P04 → P05 → P06 → P07 is a genuine chain.** Closure needs movement; cuts need
trails to cut; territory needs both closure and the encirclement that combat
produces. Do not try to parallelise these — the interactions are the game.

**P05b and P06 are the one exception, and it is a fork rather than a
parallelisation.** Both need P05's trail state and neither needs the other:
evaporation reads *what a trail is* and *where it is anchored*, not *what a
closure claims*. They rejoin at P07, which needs both. The order between them is
therefore free, and **neither carries an open rules question** — item 34 turned out
not to be a gap, and item 35, the one P05 really did open, was closed by its own
review. So the tie-breaker is now taste: P05b is the harder logic and the first
packet that cannot use a fixture board, which is an argument for doing it while the
trail rules are freshly in mind.

**P08 after P07**, because a spawner share is ownership of an arrow *as
territory*, so there is nothing to accrue to until territory exists.

**P10 early enough to matter.** The replay harness is worth landing as soon as
there is a turn loop to replay. Its value is not regression coverage, it is that
it catches nondeterminism *while the core is still small enough to find it*.

## Post-playtest online track

Playtest changed seating (3 or 6 only) and landed local BYOK (P15). Online is a
**new adapter track**, not a rewrite of `SPEC.md`. Ship order after this
harness (P24):

1. **P14** — ADR 0002 (docs; skip red/green)
2. **P16** — SAM + DNS + OIDC on `hochgi/conquarrow`
3. **P17** — auth, invites, library
4. **P18** — moves, heuristic burst, WebSocket
5. **P19** — Pages adapter (`createOnlinePages`)
6. **P25** — Pages shell (GIS, lobby, host events)
7. **P26** — playtest lobby/HUD (GET seats, frozen roster, peek, 410 ids, online auto-pass)
8. **P27** — create wait, Online Player floor, GIS chooser after One Tap dismiss
9. **P45** — My games statuses (won / lost / waiting / your-turn)
10. **P20+** — wishes only (viewers, fork, arena, replay button, Elo, online BYOK)

One `/spec-to-ship` per packet.

## BYOK improvement delivery: where it stands (2026-11-02)

Every BYOK change is gated on the P79 harness. Gates, numbers and spend are in
the [ledger](../research/byok-benchmark.md).

- **Shipped:** P79 (harness), P77 (selection model), P80 (interior mill),
  P75 (re-walking is not advancing), P78 (combat is reachable), P81 (the
  heuristic finishes matches), P82 (long game and 3-player check).
- **Parked, each with its branch kept and not merged:** P74 (defensive prose),
  P72 (the jev advisor: grok copies its top pick 85–92 % of the time), P83
  (the opening's `homeIn`/`leaves_horizon` rows: the opening improved on the
  proxy, but C#43 regressed on positions), and P76 (horizon; no branch).

**Open work is tracked in the [backlog](./backlog.md).**

## Open items this plan inherits

Tracked in [`SPEC.md` §11](../../SPEC.md): **two tuning knobs, no remaining
structural rules question.** Item 45 (whether a lost seat's trail evaporates)
was resolved by P39: it still *clears*, and the adapter presents flicker-then-fade
rather than teaching a cut. No geometric measurement remains — items 1, 5, 16 and
29 are all resolved, so P03 generates rather than extracts. Nothing blocks P01,
P02 or P03.

**Items 30 and 31 are closed, and they closed by having their cause deleted.**
Both said the same thing — §7's fill and §8's setup were written for a plane while
the board was a torus — and **item 4 re-resolved the board to the plane** rather
than answering either on its terms. The trigger was sharper than item 30 had
realised: on a torus every lattice ray is a closed loop, so even-odd fill reports
*outside* for every tile of every enclosure, not merely for a girdling trail. Fill
was silently broken, not merely undefined at an edge case.

What that costs and pays across the plan:

- **P01** — reworked in place. `allPoints/allArrows/allVertices` became
  `window(centre, radius)` plus `seedPoint()`, and the two global assertions were
  restated locally. Suite went 28 → 37, all still pending
- **P03** — smaller. No `(n, m)`, no 4×4 floor, no seam, no wrap; a stateless
  generator that takes no arguments
- **P05b** — simpler. Even-odd fill is now correct as written, and there is no
  homology case to handle. It also cannot run on a fixture, and that is what split
  P05 in two
- **P09** — gains the radial gradient and loses the board size

Parked — **numbers only, and not open questions:**

- **item 11** — ~~board size `(n, m)`~~ → the spawner cutoff radius *R*, the band
  radii, force per band, and **item 32's *N***. MVP player count fixed at 2, placed
  by **reflection** — 180° rotation reverses the grain and is not a symmetry →
  **P09**

Closed since the last revision of this doc:

- **item 32** — nothing ended a match against a player who simply walks away.
  **Resolved: domination** — hold every spawner share for *N* consecutive turns and
  you win (§9). A win condition rather than a chase mechanic, which is what makes it
  work: a runner past *R* holds no shares, so the clock starts when they leave and
  never depends on catching them. Chosen over **upkeep**, which also killed the flee
  case but adds per-turn bookkeeping where domination reads ownership the board
  already carries. It closed §9's **turtle** as a side effect, by changing what the
  attacker must reach: a spawner is enclosable at the minimum size the game has, a
  shell is proof against cutting but not against closure, and closing around a
  garrison converts it → **P09** owns *N* and the victory check
- **item 36** — §7 said *even-odd fill*, and even-odd needs a closed curve that a
  claim is not. **Resolved: the wall is the player's ground and *enclosed* means
  cannot reach infinity** — no parity, no outline arc, no degenerate probe. A
  self-loop therefore claims its inside even without territory at both ends →
  **P05b**
- **item 35** — §5 and §6.1 priced a branch at two different numbers, and the
  memoryless trail could not tell them apart. **Resolved: one head per branch**,
  opened and closed by P05's review → **P05**
- **item 12** — spawner density, resolved as *non-uniform*: dense and fast in the
  contested centre, sparse and slow at home, nothing past *R*. MVP defaults are
  written down and explicitly playtest-first → **P09**

Items 11 and 12 are a single balance sweep against total spawner force, and want
a playable game rather than an argument — which is why P09 owns them and why the
replay harness (P10) lands right behind it. Item 32 belongs in the same
conversation: it is a victory-condition question, and P09 owns §9.

Neither is a blocker, and the reason is a constraint rather than an accident:
§7's *placement and force are setup data* keeps every one of these numbers on the
setup side of the port. Build against the defaults now; the sweep later is a
table edit, and if it turns out not to be, that is a defect in P08 or P09.

**Item 20 is closed and the plan used to say otherwise.** The two "residual carry
edges" it listed dissolved when §3 dropped banking — there are no carries to
forfeit or duplicate, so P04 inherits nothing from it.

An item with no packet owner is a scoping gap, not a decision. Say so rather than
absorbing it.

## Packet docs

Individual packet docs live in `./packets/PNN-<slug>.md`. Rules packets are
written just-in-time before `/spec-to-ship`. The **online track** (P14–P20) has
docs now because the architecture conversation already happened; Gherkin is
still written in phase 1 of each packet, not all at once.
