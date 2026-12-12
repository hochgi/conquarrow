# replay-viewer — watch a past game move by move

**Packet:** [P119 — Replay viewer](../../design/packets/P119-replay-viewer.md)
**Issue:** none filed (Gilad approved the work in chat, 2026-12-10)
**Supersedes:** the parked "Replay button" wish in [P20](../../design/packets/P20-deferred-online-followons.md)
**Builds on:** [match-log-v2](../match-log-v2/match-log-v2.md) (the export's line shape), [game-management](../game-management/game-management.md) D1 (`GET …/export`), [local-match-export](../local-match-export/local-match-export.md) (the local file), [library-archive](../library-archive/library-archive.md) (finished and archived rows), [online-move-log-replay](../online-move-log-replay/online-move-log-replay.md) (P49, a different feature, see [Terms](#terms))
**Features:** [core](./replay-viewer.core.feature) · [edge cases](./replay-viewer.edge-cases.feature) · [message flows](./SCENARIOS.md)

**Status:** implemented, awaiting review ([as built](#as-built-2026-12-10)). **Decisions (2026-12-10, Gilad):** all six open decisions go with the recommendation, and the `happy-dom` dev dependency is approved ([below](#decisions-2026-12-10-gilad)). No decision is open.

**No game rule. No server change.** Nothing is owed to SPEC §11. The viewer only calls `makeMatch(config)` and `rules.apply` (the same two calls resume, the exporter and the server use), and `logEventsOf` (P107). It reads; it never writes game state. If this disagrees with SPEC.md, SPEC wins.

## Purpose

A finished game can be opened today, and it shows the final position and nothing else. A game can be downloaded as a log (HUD *Download log*, the lobby's *Download saved log*, the MCP `export` tool), and nothing in the product can play that log back. Gilad reviews agent and bot play by reading JSON. This packet adds a read-only viewer: pick a past game, watch it play, pause, step either way, jump to a turn, change the speed, and see who moved and what happened, with a move feed that follows the board.

It is built for his cost rule. The viewer adds **no endpoint, no storage and no server write**. An online replay is one call to the export route that *Download log* already uses. A local replay never touches the network.

## What exists today (verified on `upstream/main` `2626ae0`, 2026-12-10)

| Piece | Where | What it gives the viewer |
|---|---|---|
| Pure `replay(rules, initial, moves, options)` | `packages/rules-core/src/replay.ts:31` | Folds moves to the **final** state only. The viewer needs every intermediate state, so it uses `rules.apply` step by step and keeps `replay()` as the oracle its tests compare the last frame against. |
| `makeMatch(config)` | `packages/geometry-tiling/src/setup.ts:302` | The opening position from a log's `config`. Throws a plain `Error` on a config it cannot place. |
| `logEventsOf(geometry, {before, after, move})` | `packages/rules-core/src/log-events.ts:110` | The compact events (combat, cut, closure, conversion, elimination, win) of one move. The viewer recomputes them, so every format has them. |
| HUD *Download log* | `Hud.tsx:258` (button), `App.tsx:2474-2493` (handler) | Online: the server export text, saved as sent. Local: `downloadMatchLog(withWinner(log, …))`. |
| Lobby *Download saved log* | `Lobby.tsx:131-132`, `App.tsx:1892-1898` | Local saved match as match log v2 text (`savedDownloadText`), raw file when the export fails. |
| MCP `export` tool | `packages/online-api/src/mcp-door.ts:1092`, `:1120` | The same document as the browser route, from the same builder (`game-export.ts`). |
| Online export route | `packages/online-api/src/game-export.ts` (`buildGameExport`), web `online-pages.ts:1086` (`exportGame`) | `conquarrow-online-export`, `formatVersion: 2`: `config`, `seats`, `moves`, `log`, `winner`, `activePlayer`, `turns`. ~0.2 MB for a 900-move game (measured from the 2026-11-07 fixture: `moves` is 60 KB, a v2 line is about ×2.2). |
| Local export | `packages/web/src/localExport.ts` (`exportLocalMatch`, `savedDownloadText`) | `conquarrow-local-export`, `formatVersion: 2`. On any export failure the raw match log v1 (`MatchLog`, `version: 1`) is downloaded instead (`inGameDownloadText`, `savedDownloadText`). |
| Local save and last match | `resume.ts:27` (`conquarrow:resume`), `matchLog.ts` (`conquarrow:last-match`, `loadLastMatchLog`) | A strict `MatchLog` parser (`parseResumeLog`) and a save of the most recent local match, finished or not. |
| Opening a finished online game | `online-replay.ts:101` (`planFromWake`, no baseline → `install`), `online-pages.ts:687` (`planWake`) | The final position only. P49's `replay` there means live catch-up of a game that moved while the tab was away. |
| `parseLogLine` | `packages/online-api/src/game-log.ts:64-83` | Treats a line with no `move` and no `agentReply` as **the move itself** (`:77`). A garbage line therefore lands in the export's `moves` as an unchecked object. The viewer's strict per-entry `parseMove` is what catches it. |
| `parseMove` | `packages/web/src/moves.ts:22` | Strict move parser, an error names the entry. |
| `Board` | `Board.tsx:48` | Renders any `GameState`; its input props accept empty highlights. |
| `seatLabel`, `seatNames` | `packages/contracts/src/seat-label.ts:44`, `fx/caption.ts` | Seat labels (`AI`, `Player B`, `Ada's agent`, duplicates told apart as `AI (B)`). |
| P20's wish | `P20-deferred-online-followons.md:11` | "On a finished game URL: auto-play the log, speed control, hide legal-move HUD. Engine already has `replay()`. Not free UI." |

## Terms

| Term | Means |
|---|---|
| **record** | A parsed log, in one shape for every source: `config`, the move list, seat labels, and a few facts the file claims about its own end. |
| **frame** | The position after *k* moves, `k = 0 … N`. Frame 0 is the opening. Frame *k* has the events of move *k*−1 and who moved it. |
| **timeline** | The frames built so far, plus the move list. Built in time slices, never in one blocking call. |
| **buffered** | How many frames the timeline has built. The playhead never shows a frame past it. |
| **cursor** | The frame index the viewer wants to show, `0 … length`. What is on screen is `min(cursor, buffered)`. |
| **length** | The number of playable moves: the record's moves, minus anything after a stop (below). |
| **turn** | One `endTurn` move closes a turn, so turn *t* is the moves after the (t−1)th `endTurn` up to and including the t-th. The count of `endTurn` moves is `turns` in the exports (`turnsInLog`, `game-summary.ts:16`). A turn is not a round. |
| **fault** | The file's move list has an entry that is not a move, or is longer than the viewer's limit. Frames up to it are kept. |
| **stop** | `rules.apply` rejected move *i*. Frames up to *i* are kept. |
| **prefix rule** | The viewer plays the longest valid prefix and says where and why it stopped. It never plays a partial file silently and never refuses a file only because of a bad tail. |
| **pace** | The speed control: 0.5×, 1×, 2×, 4×, 8×, or **turns** (one turn per tick). |
| **catch-up replay** | P49's word for a live board playing the moves it missed. Not this feature. In code the viewer's names start with `viewer` or live in `replay-viewer/`, so a search for `replay` stays unambiguous. |
| **source** | Where a record comes from: an online game's export, a file, the last local match, or the match that just ended on this screen. |

## Scope, v1 (decided 2026-12-10)

**In**
- Watch a finished game from the lobby (Finished and Archived rows; Hidden too) and from the game-over HUD, online and local.
- Open a file: a downloaded online export (v1 or v2), a local export, or a raw match log v1. Works signed out, offline, and with no server.
- Review the last local match (the `conquarrow:last-match` slot).
- Play, pause, step forward and back, previous and next turn, jump to a turn, scrub to any move, restart, a speed control, a follow-the-action camera with pan and zoom.
- Show whose turn it is, the turn number, the move number, the seat's kind, the last move's one-line caption, and a move feed that stays in step with the board.
- A shareable URL for an online replay, with an optional starting move.
- Unfinished games are viewable wherever a log can be opened (a file, a typed URL). No button is added for them.
- Corrupt, truncated, empty, unfinished, wrong-version and drifted logs all end in a stated, tested outcome ([SCENARIOS](./SCENARIOS.md), [edge cases](./replay-viewer.edge-cases.feature)).

**Out (each is a later packet)**
- Battle, cut and closure animations (`fx/` queue). The board snaps per move; one caption line names the major event.
- Agent reasoning (`why`, `plan`) from reply lines. See O5.
- A server-side cache header for finished exports, a server-side snapshot or any new endpoint.
- Exporting a clip, a GIF, a video, a "best moments" jump list.
- Refactoring `App.tsx`'s pointer handlers; the viewer gets its own pure gesture module and `App.tsx` is left alone.
- Comparing two games, annotations, a chat or live "watch together".

## Decisions (2026-12-10, Gilad)

Gilad, 2026-12-10: "skimmed over it. sounds good. you can /spec-to-ship this!" Every question below is **decided as recommended**: O1 all four entry points; O2 unfinished games are replayable wherever a log opens, labelled, never followed live, with no button on live rows; O3 the URL shape below; O4 no auto-play; O5 no agent `why` / `plan` in v1; O6 no animations in v1. The `happy-dom` dev dependency is approved. He will play with it live and may send change requests, so each answer is a value in `replay-viewer/config.ts` or one entry of the declarative entry-point list, not code in the pure core. The original options are kept below for the record.

**O1. Where does the entry point live?**
Options: (a) a *Watch* button on lobby rows whose status is `won` or `lost` (Finished, Archived, Hidden), (b) a *Watch replay* button in the game-over HUD beside *Download log*, online and local, (c) *Open a log file…* in the lobby, (d) *Review last match* in the lobby (the single `conquarrow:last-match` slot), (e) the replay only by URL.
**Recommend (a) + (b) + (c) + (d).** All four are one `watchOffer` helper and one prop each; none adds logic to `App.tsx`. (c) is the only way to watch anything signed out or from another machine. (d) is the only way to watch a local game you did not download. If you want a smaller first cut, drop (d) first.

**O2. Can unfinished games be replayed?**
Options: (a) no, finished only; (b) yes wherever a log can be opened, with no new button; (c) yes, with a *Watch* button on live rows too.
**Recommend (b).** There is no hidden information to protect: the board is fully visible, every move is in the log, and the export already withholds other seats' agent replies mid-game and the viewer does not read reply lines at all. A game in progress opens to its current position at the end of the log, labelled *in progress*, and the viewer never follows it live (no polling, no socket). The one subtlety is that the export route heals a stalled game through `ensurePosition` (the same read-time advance that opening the game does, P95/ADR 0011). That is existing behavior of a route the HUD already calls, and it never fires for a finished game. The viewer adds no write path of its own.

**O3. What does a shared replay URL look like?**
Options: (a) `#/g/<group>/<game>/replay` and `#/g/<group>/<game>/replay/<move>`; (b) `#/replay/<group>/<game>`; (c) no URL, in-memory only.
**Recommend (a).** It extends the existing game route (`#/g/<group>/<game>`) as a suffix, so a copied game link is one word away from its replay. `<move>` is a 0-based frame index ("after *N* moves"), stable because logs only grow. Only members of the game can open it (the export requires membership, 401 and 403 are handled). A file or last-match replay uses `#/replay` and holds its content in memory only: the log is never put in a URL, and a refresh returns to the picker.

**O4. Does the viewer auto-play when it opens?**
Options: (a) paused at move 0 (or at the shared `<move>`); (b) playing.
**Recommend (a).** A deep link should land on the frame it names, and nothing should start moving before the person has seen the board (also kinder to reduced-motion users). One tap on *Play*.

**O5. Show agent reasoning (`why`, `plan`) in the feed?**
The export carries it for finished online games, and it is the best review tool for MCP agents. But aligning reply lines to moves (via `resolved` and `offerVersion`) is its own piece of work, and the data exists only online and only from P107 on.
**Recommend: defer to a follow-up packet.** v1 ignores reply lines entirely, so nothing a seat wrote is rendered.

**O6. Battle and closure animations in v1?**
**Recommend: not in v1.** The `fx/` pipeline is driven from `App.tsx`'s clock and queue. Reusing it means either another large effect in a second component or refactoring `App.tsx`. The viewer shows each position and a one-line caption, and the feed lists the events. The existing `presentSteps` is the natural follow-up for a single forward step.

## As built (2026-12-10)

Implemented on branch `spec-replay-viewer`, awaiting review. This section is the map from the spec to the code, the places where the code differs from the text below and why, and where a change request after a live try lands.

### Modules

All under `packages/web/src/replay-viewer/`.

| Module | Holds | Pure |
|---|---|---|
| `config.ts` | `VIEWER_CONFIG`: every tunable (paces, default pace, slice budget, tick timings, which events hold, key bindings, entry points, `allowUnfinished`, file and config limits, feed window, follow margin, zoom step, fit padding, board height) | yes |
| `source.ts` | `parseReplaySource`, `recordFromMatchLog`, `checkConfig` (D1, D2, D3) | yes |
| `timeline.ts` | `openTimeline`, `extendTimeline`, turn starts and labels, `divergence` (D4) | yes |
| `cursor.ts` | the cursor reducer (D6) | yes |
| `pacing.ts` | `tickDelayMs`, `paceLabel` (D7) | yes |
| `labels.ts` | seat names and badges (E22, E23, E27) | yes |
| `feed.ts` | event phrases, move lines, feed rows (D8) | yes |
| `camera.ts` | gestures, fit, follow, board size (D12) | yes |
| `keys.ts` | keys to commands (D13) | yes |
| `machine.ts` | `update(model, msg) → {model, effects}`: the whole viewer as one pure state machine | yes |
| `controller.ts` | runs the machine's effects (load, tick, build slice, sign in, leave) through injected ports | stateful, no I/O of its own |
| `view-model.ts` | `viewOf(model)`, the [copy table](#copy) | yes |
| `sources.ts` | online, file, last-match and live sources over injected ports; the per-tab export cache (D11) | yes |
| `entry.ts` | `ENTRY_POINTS`, `entryOffers`, `watch`, the in-memory handoff for `#/replay` (D9) | yes |
| `session.ts` | one replay route: picker or viewer, opening another log, sign-in flips, resize, dispose | stateful, no I/O of its own |
| `browser.ts` | the browser's ports (`location.hash`, the last-match slot read only, timers, clock, size, the shared online host) | the one module that touches `window` |
| `ReplayViewer.tsx`, `ViewerControls.tsx`, `ViewerFeed.tsx`, `ViewerStatus.tsx`, `ReplayOffers.tsx` | stateless components | no hooks |
| `ViewerHost.tsx` | the one hook module: a session per route, `useSyncExternalStore` | |

Plus `packages/web/src/Shell.tsx` (the route switch).

### Where the code differs from the text below, and why

1. **`limits.ts` and the pacing constants are folded into `config.ts`.** One typed object for every tunable is the seam for change requests (see below). `VIEWER_LIMITS` is `VIEWER_CONFIG.limits`; `VIEWER_CONFIG_LIMITS` is `VIEWER_CONFIG.configLimits`; `VIEWER_SLICE_MS` is `VIEWER_CONFIG.sliceMs`.
2. **`fetchExport` is on the web adapter, not on the contracts port.** `online-pages.ts` returns a `WebPagesPort` (the contracts `OnlinePagesPort` plus `fetchExport`), and `online-host.ts` a `WebOnlineHost` whose `adapter()` is that port; `online-runtime.ts` carries the wider type. `packages/contracts` is unchanged (P113's tests pin that). The viewer needs the export's failure reason (401, 403, 404, failed); `exportGame` (*Download log*) now calls `fetchExport`, so there is still one export request path.
3. **Events come from `resolveEvents`** (the function the live caption uses, P111), not `logEventsOf`. Same recomputation from the two states and the move; it yields `GameEvent`s, which the feed and the caption both phrase. Invariant 16 holds with that name.
4. **`machine.ts` and `controller.ts` instead of one `controller.ts`.** All decisions are in the pure machine and tested without timers; the controller only performs effects.
5. **Extra modules** `labels.ts`, `session.ts`, `browser.ts`, `ReplayOffers.tsx`; `camera-gesture.ts` and `follow.ts` are one `camera.ts`; `loaders.ts` is `sources.ts`.
6. **D9 names.** `watchOffer` / `watchActions` became one declarative `ENTRY_POINTS` list read by `entryOffers(surface, context, config)`; a surface renders whatever it returns.
7. **Extra copy**, each asserted verbatim: *This game has no winner yet, and this build opens finished games only.* (`unfinished`, reachable only if `allowUnfinished` is turned off), *Could not read that file. Choose it again.* (`read-failed`), *There is no last match saved on this device.* (`no-last-match`), *Loading the game…* (before the log arrives), *Final position* (the turn line at the end of a won game), *Turn n · label*, *Move k of N*, *Local match* / *Online game* (the title when the log has no name).
8. **The `#/replay` handoff is read, not taken.** React's strict mode mounts twice in development, and Back then Forward remounts; taking it would lose the log. It is still memory only, so a refresh shows the picker (E47).
9. **The HUD's *Watch replay* sits after the action row, not inside it**, so P77's fixed action slots do not move.
10. **E8's example.** No config inside the bound makes `makeMatch` throw today (it clamps), and `playerCount 1` is outside the bound, so it is `bad-config` before `makeMatch` runs. The E8 test injects a throwing `makeMatch`.
11. **The fit padding is 48 px** (24 clipped the homes slightly in the browser check).
12. **The sign-in retry is driven by the host's change notification, not by observing a signed-out prop.** An authenticated 401 clears the token inside the request path without re-rendering React, so the viewer could never see `signedIn` flip from `true` to `false`; a retry gated on that flip was a dead end. Now `Shell` hands `ViewerHost` the host's change counter (`usePagesHost().gen`) as `revision`, the effect re-runs `signedIn(...)` on every host notification, and the machine — not the session — decides whether to reload (`error.code === 'unauthorized' && !retried`). The door tests are `replay-viewer.online-retry.scenarios.test.ts` (S1.5, S1.6, S1.9); its last test mounts the real `Shell` with the runtime's change counter under test control, so deleting `revision={gen}` fails the suite.

### Found while testing

- The review of the green suite found the authenticated-401 retry was never exercised at the door, and the wiring was a dead end: `expireSession` clears the token without notifying React, so the `signedIn` prop never flipped. Fixed as deviation 12; `replay-viewer.online-retry.scenarios.test.ts` pins S1.5, S1.6 and S1.9 at the probed door with the mounted viewer.
- `docs/playtest/playtest-2026-11-03*.json` (one of the five fixtures) stops at move 265 under today's rules: `rules.apply` throws *held by C, not the active player*. The viewer shows moves 0 to 265 and the stop notice. The other four fixtures replay whole to their recorded winner. The invariant 6 test checks the accepted prefix of every fixture against `replay()`.

### Where a change request lands

| Request after trying it live | Change |
|---|---|
| Faster or slower playback, other speeds, a different default | `VIEWER_CONFIG.paces`, `defaultPace`, `timing` |
| Hold longer or shorter on a fight, a closure, an elimination; hold on other events | `VIEWER_CONFIG.timing.eventHoldMs`, `holdEvents` |
| Other keys | `VIEWER_CONFIG.keys` (data; `keys.ts` reads it) |
| Hide or add an entry point | `VIEWER_CONFIG.entryPoints` to hide; one entry in `ENTRY_POINTS` (`entry.ts`) to add, rendered by the surface already |
| Open only finished games | `VIEWER_CONFIG.allowUnfinished = false` (the copy exists) |
| Larger files or longer logs | `VIEWER_CONFIG.limits` |
| Feed shows more or fewer turns; other wording | `VIEWER_CONFIG.feedWindow`; phrases in `feed.ts`; every other string in `COPY` (`view-model.ts`) |
| Camera: zoom step, follow margin, padding, board height | `VIEWER_CONFIG.zoomStep`, `followMargin`, `fitPaddingPx`, `boardHeightFraction`, `minBoardHeightPx` |
| A new control or behaviour (loop, jump to next fight, …) | one message in `ViewerMsg` and its case in `machine.ts` (pure, testable), one button in `ViewerControls.tsx` |
| A new source (a URL, a pasted log) | one function returning a `ReplaySource` in `sources.ts`, one `ReplayTarget` kind in `entry.ts` |
| Animations (O6) or agent reasoning (O5) | presentation of a frame and its events: `view-model.ts` and the components; the timeline already keeps every frame and its events |

## Decisions (web BSSN, decided here)

### D1 — three sources, one record

`parseReplaySource(text)` accepts, by its `format` and `version` fields:

| Document | Recognised by | Read | Seat kinds |
|---|---|---|---|
| Online export | `format: "conquarrow-online-export"`, `formatVersion` 1 or 2 | `config`, `moves`, `seats`, `name`, `winner`, `activePlayer`, `turns` | `human`, `agent`, `heuristic`; v1's `bot` reads as `heuristic` |
| Local export | `format: "conquarrow-local-export"`, `formatVersion: 2` | `config`, `moves`, `seats`, `winner`, `activePlayer`, `turns` | `human`, `heuristic`, `byok`, `agent` |
| Raw match log | no `format`, `version: 1` | `config`, `moves`, `seats`, `winner` | `human`, `heuristic`, `byok` |

**Strict on what changes the board, lenient on what only labels it.** `config` and the move list decide the frames, so a bad one is an error or a fault. `seats`, names, owner, model, dates and `build` only label: a missing, short or odd one is dropped or defaulted, and never an error. The recorded `log` lines (their `events`, `at`, `seat`, `by`) and all reply lines are **ignored**: events are recomputed, the seat is `activePlayer` of the frame before the move, and times are not shown. One source of truth for events, and every format, including pre-P107 and local v1 files, gets them.

### D2 — the prefix rule

1. A move entry that does not parse (`parseMove`) ends the move list there: `fault {index, reason, kind: 'bad-entry'}`. Entries after it are not read.
2. A move list longer than `VIEWER_LIMITS.maxMoves` is cut there: `fault {kind: 'limit'}`.
3. `rules.apply` throwing on move *i* ends the timeline at *i*: `stop {index, reason}`. The reason is the engine's own `ContractViolation` message, one line, clipped to `VIEWER_LIMITS.reasonChars`.
4. The viewer shows frames `0 … length`, where `length` is the index of the first fault or stop, or the full move count. It states the fault or stop in a notice that stays on screen. The last frame shown is the last valid position.
5. The viewer does **not** require each move to be in `legalMoves` (the cost is high and `apply` already throws on an illegal move, a property P118 pins). The exception is still an error to the user only through the stop notice.

### D3 — the file and the config are bounded

`VIEWER_LIMITS = {maxBytes, maxMoves, reasonChars}` and `VIEWER_CONFIG_LIMITS` are named constants in `replay-viewer/limits.ts`, safety bounds, not balance. `maxBytes` and `maxMoves` are generous multiples of the largest log in the repo (895 moves, 94 KB). The config bound is derived from `DEFAULT_MATCH_CONFIG` (each of `R` and `homeOffset` at most a fixed multiple of its default, `dominationN` a non-negative integer, `playerCount` an integer `makeMatch` accepts), so a balance change moves it and no balance number is restated. A larger file is `too-large` before it is parsed. A config over the bound is `bad-config` before `makeMatch` runs, because `makeMatch` with a huge `R` builds a huge board.

### D4 — timeline: build once, in slices, keep every frame

Measured on `2626ae0` (this machine, node): `rules.apply` costs 2.0–3.0 ms per move on the five long fixtures (616 to 895 moves, `mirror-s1` 820), `logEventsOf` about 0.25 ms per move, and retaining all 895 states cost about 3 MB of heap (a GC-sensitive reading: 0 to 3 MB across the five fixtures; the engine shares structure between states, so the cost of keeping every frame is small). A 6-seat game was not measurable from fixtures (the repo holds none); a deterministic random self-play measured 0.16 ms per move to 1500 moves, which says nothing about a real long 6-seat game. **The spec does not assume a 6-seat number; the test plan measures one** (invariants 14, 15).

So an 895-move game takes about 2 s here and, at a conservative 4 to 6 times slower on a phone, 10 s. Building all of it in one call would freeze the UI. Therefore:

- `createTimeline` builds frame 0 only. `extendTimeline(timeline, rules, geometry, count)` appends up to `count` frames and returns a new timeline. Pure and immutable (it copies the frame array reference list, about a thousand pointers per slice).
- The controller drives it in slices: while the budget `VIEWER_SLICE_MS` is not spent (read from an injected `now`), extend by one, then yield through an injected `schedule`. A slice is therefore bounded in time, not in moves.
- Every frame is kept. Seeking back, stepping back, previous turn and scrubbing inside the buffered range apply **zero** moves.
- Seeking forward past `buffered` is the only wait. The cursor is accepted at once, the screen keeps showing the last buffered frame, the progress bar shows buffered against total, and the view says *Loading position*. When the buffer reaches the cursor the frame appears. Nothing is dropped and nothing is computed twice.
- Playback never outruns the buffer: a tick that would pass `buffered` does not advance; the controller waits for the next slice.

Rejected: keyframes every *K* moves (no benefit, apply is sequential from the opening and states share structure, so keeping all is cheaper than recomputing), a Web Worker (the state is Maps and Sets that would need a structured-clone round trip, and a build step), a snapshot endpoint (new server work and storage).

### D5 — pure core, thin shell, nothing between

```mermaid
flowchart LR
  subgraph Sources [Sources: I/O edges, injected]
    EXP["fetchExport(group, game)"]
    FILE["readFile(File)"]
    LAST["last-match store"]
    LIVE["match just ended on screen"]
  end
  subgraph Pure [replay-viewer/*.ts: pure]
    SRC["source.ts: parseReplaySource, recordFromMatchLog"]
    TL["timeline.ts: createTimeline, extendTimeline, turn math"]
    CUR["cursor.ts: reducer"]
    PACE["pacing.ts: tickDelayMs"]
    FEED["feed.ts: describeEvent, feedRows"]
    VM["view-model.ts: viewOf"]
    CAM["camera-gesture.ts, follow.ts"]
    KEYS["keys.ts: keyAction"]
  end
  subgraph Ctl [controller.ts: the only stateful TS]
    C["createViewerController(ports)"]
  end
  subgraph Shell [React: stateless components + one bridge]
    H["ViewerHost.tsx: useSyncExternalStore"]
    V["ReplayViewer.tsx, ViewerControls.tsx, ViewerFeed.tsx"]
    B["Board.tsx (existing)"]
  end
  EXP --> SRC
  FILE --> SRC
  LAST --> SRC
  LIVE --> SRC
  SRC --> TL
  TL --> C
  CUR --> C
  PACE --> C
  KEYS --> C
  C --> VM
  FEED --> VM
  CAM --> C
  VM --> H
  H --> V
  V --> B
```

- Every decision (what the file means, what frame is on screen, what a click does, how long a tick waits, what a label says, which buttons are enabled) is in a `.ts` module under `replay-viewer/` with no React and no I/O.
- `controller.ts` owns the only mutable state in the feature: the current `ViewerState`, the `Timeline`, the timer handle. Its I/O is four injected ports: `schedule`/`cancel` (timers), `now` (clock), and nothing else. It is plain TypeScript, tested with a fake timer port.
- The React components are **stateless functions of a view model**: `(view, dispatch) → element`. They have no `useState`, no `useEffect`, no branching beyond rendering `view` fields. The one hook is in `ViewerHost.tsx`, a bridge from the controller to `useSyncExternalStore`, plus the effect that starts and disposes the controller.
- `App.tsx` gets no logic. The route switch is a new `Shell.tsx` (`main.tsx` renders `<Shell />` instead of `<App />`), and the new buttons are props whose values come from the pure `watchOffer` helper (D9). `usePagesHost()` already returns one shared host (`online-runtime.ts` `shared`), so `Shell` and `App` use the same session without changing `App`'s signature.

### D6 — the cursor reducer

State: `{cursor, length, playing, pace, follow}`. Actions and what they do, all pure, all clamped to `0 … length`:

| Action | Effect |
|---|---|
| `play` | At `cursor = length` (and `length > 0`): cursor to 0, playing. Otherwise playing. `length = 0`: no change. |
| `pause` | playing false |
| `toggle` | `play` or `pause` |
| `step(+1)` / `step(−1)` | cursor ±1, playing false |
| `nextTurn` / `prevTurn` | cursor to the next turn start after it, or the turn start before it (if it is already on a turn start, the previous one); playing false. At the end, `nextTurn` stays; at 0, `prevTurn` stays |
| `seek(i)` | cursor to `clamp(i)`, playing false (a seek while playing pauses, like a video scrub) |
| `jumpTurn(t)` | cursor to the start of turn `t`, `t` clamped to `1 … turnStarts.length`; playing false |
| `toStart` / `toEnd` | cursor 0 or `length`, playing false |
| `setPace(p)` | pace, playing unchanged |
| `toggleFollow` | follow flipped |
| `tick` | When playing: cursor + 1 (or to the next turn start in `turns` pace). Reaching `length` sets playing false. Not playing: no change |

### D7 — pacing is presentation, not balance

`tickDelayMs(frame, pace)` returns how long to hold before the next tick: a base per move kind (a step, an `endTurn`), plus a hold when the frame's events include a combat, cut, closure, conversion, elimination or win, divided by the pace multiplier, never below a floor. In `turns` pace one tick is one turn and the delay is a fixed turn interval. The base numbers are named constants in `pacing.ts` (`PACE_*`). They are screen timing, like `fx/timing.ts`, and are not rule values. Every branch of `tickDelayMs` is pinned by an exact-value test.

### D8 — what the screen says

- **Header:** the game's name (online) or *Local match* and its start date; the seat line (each seat's label and kind badge: human, AI, BYOK, agent).
- **Turn line:** `Turn 12 · B (AI)` (turn 1 plus the `endTurn` moves before the shown frame, and the seat that is **to move** in it). At the last frame of a log that has a winner it reads *Final position*.
- **Move line:** `Move 345 of 895` (the shown frame index over `length`), and the buffer bar.
- **Caption:** one line for the last move's most important event, using the same wording as the live caption (`fx/caption.ts`): *B attacked C: −2 / −1*, *A closed a loop: 14 tiles*, *C is out*.
- **Feed:** one row per turn, newest and oldest bounded to a window of `VIEWER_FEED_WINDOW` turns around the current one. A row reads `Turn 12 · B (AI) · 5 steps · closed a loop (+14) · cut C's trail`. The current turn's row opens to list its moves, the shown one highlighted. A row or a move is a button that seeks. Rows are built from the frames' events and never from the file's own `events`.
- **End banner:** at the last frame, if `winner` is set: *C wins* (with the seat label). If there is none, *End of log*; an unfinished log adds *the game was still in progress*; the viewer does not say a match "ended without a winner" because the engine's terminal-but-unwon board is SPEC §11 item 44 and the viewer does not decide it.
- **Notices** are in the edge-case scenarios and the [copy table](#copy) below.

### D9 — entry points are props, decided by one pure helper

`watchOffer({source, finished, …}) → {hash} | undefined` and `watchActions(win)` in `replay-viewer/entry.ts` return the props `Lobby`, the library row and `Hud` receive. `App.tsx` only spreads them. The lobby row's *Watch* offer is for `status` `won` or `lost`. The HUD offer is for a board whose `winner` is defined (online or local). Both pass the location to `formatReplayHash`. No decision is made inside `App.tsx`.

### D10 — the route, and a host that stays quiet

`online-hash.ts` gains `PagesHash` kinds `replay` (`{groupHash, gameNumber, at?}`) and `replay-local` (`#/replay`), `formatReplayHash`, and `parsePagesHash` for `#/g/<g>/<n>/replay` and `#/g/<g>/<n>/replay/<digits>`. A non-numeric `<move>` is ignored (the replay opens at 0), and a larger one clamps to the last playable frame. Today every unknown hash parses to `lobby`, which is wrong for a replay in two places, found by reading `online-pages.ts` on `2626ae0`:

- `routeFromHash` (`:486`) and `poll` (`:992`) already do nothing for a route that is not a game or an invite, so a hash change and the poll timer are quiet.
- `becomeVisible` (`:1018`, its closing `refreshLobby()`) calls `refreshLobby`, a `GET /my-games`, on every focus, visibility or network-back event, whatever the route. `receiveStateChanged` calls `refreshLibrary()` for every socket push that is not the open game.

So a replay left on screen would re-read the whole library on every tab focus and every push. The host must treat a replay route as "no board, no library": `becomeVisible` and `receiveStateChanged` skip their library read for `replay` and `replay-local`. Everything else about them (token refresh, held-send heal, socket reopen) is unchanged. The tests probe `PagesApi.send` and assert that a replay opens with exactly one `GET /games/<g>/<n>/export` and that focus and a socket push add nothing ([SCENARIOS 6](./SCENARIOS.md#6-a-replay-route-keeps-the-host-quiet)).

### D11 — the online loader

`exportGame()` keeps its signature (HUD *Download log* still uses it). A new `fetchExport(groupHash, gameNumber)` returns `{ok: true, text}` or `{ok: false, reason}` with `reason` in `unauthorized | forbidden | not-found | failed`, using the same request path, token refresh and 401 handling. `exportGame` is rewritten in terms of it. No other online code changes. A 401 drops the token and offers sign-in; the viewer retries after the credential, once.

A finished game's export never changes, so an export whose `winner` is set is kept **in memory only**, keyed by group and game, for the life of the tab: leaving and re-opening the replay, or restarting playback, costs no second request. An export with no winner is never kept (the game can still move). Nothing is written to `localStorage` or `sessionStorage` (a 0.2 MB value per game is a quota risk, and a stale-data risk for a game that is not finished).

### D12 — camera

Pan and zoom reuse `viewport.ts` (`createViewport`, `panBy`, `zoomAt`, `centerOn`, `resize`). A new pure `camera-gesture.ts` turns plain pointer records (id, x, y, buttons) into `Viewport` changes: one pointer drags, two pointers pinch, the wheel zooms, a cancel clears. The React handlers do one thing: copy `{pointerId, clientX − rect.left, clientY − rect.top}` into that record and dispatch. Follow mode: when the frame changes by playback or a step, a pure `followViewport(viewport, layout, arrows)` recentres only if the move's arrows are outside a margin of the screen (same idea as `OFFSCREEN_MARGIN_FRACTION` in `spectate.ts`); a user pan or zoom turns follow off until it is turned on again. The initial view fits the board.

### D13 — keyboard

`keyAction(key, modifiers)` is pure: `Space` toggle, `←`/`→` step, `Shift+←`/`Shift+→` previous and next turn, `Home`/`End` start and end, `+`/`−` zoom, `Escape` leaves. Ignored when a modifier other than Shift is down, and when focus is in a text field or the speed control.

### D14 — leaving

*Back to lobby* sets the hash to the lobby and disposes the controller. A replay entered from the HUD returns to the lobby (the finished board on screen is not restored; the App remounts, which is what *New match* already does). The browser Back button does the same through `hashchange`.

### D15 — cost

| Item | v1 |
|---|---|
| New endpoints, Lambdas, tables, buckets, WebSocket frames | none |
| Server work for an online replay | one `GET …/export` (the route *Download log* calls today): one Lambda invocation, the S3 reads `ensurePosition` and the export already do, about 0.2 MB out for a 900-move game |
| Server work after the export arrives | none: no polling, no socket use beyond what the session already holds, no library read while on a replay route (D10) |
| Re-opening in the same tab | none (D11 in-memory cache) |
| Local replay | none |
| New storage | none |
| New dependency | one `devDependency`: `happy-dom` (tests only; see [Testing plan](#testing-plan-for-the-ui-layer)) |
| Bundle | the viewer is part of the existing Pages bundle; no new runtime dependency |

At family scale an online replay costs the same as pressing *Download log*, a few thousandths of a cent. The one thing that would change that is a future cache header or a snapshot endpoint, both out of scope.

## Flow

```mermaid
stateDiagram-v2
  [*] --> Resolving: open replay route / file / last match
  Resolving --> Loading: online: GET export
  Resolving --> Parsing: file, last match, live log
  Loading --> Parsing: 200
  Loading --> NeedSignIn: 401
  Loading --> Failed: 403, 404, network, 5xx
  NeedSignIn --> Loading: credential delivered (once)
  Parsing --> Failed: not json, too large, wrong format or version, bad config
  Parsing --> Ready: record (possibly with a fault)
  Ready --> Playing: play
  Playing --> Ready: pause, step, seek, end reached
  Playing --> Stalled: next frame not buffered
  Stalled --> Playing: buffer reaches the cursor
  Ready --> Ready: step, seek, turn, pace, follow
  Ready --> [*]: leave
  Failed --> Resolving: retry or choose another file
  Failed --> [*]: leave
```

## Copy

Exact strings are constants in `view-model.ts` and are asserted verbatim.

| Code | Where | Text |
|---|---|---|
| `not-json` | error | `This isn't a Conquarrow log: it isn't valid JSON, or the file was cut off. Download it again.` |
| `too-large` | error | `This file is larger than the viewer opens ({limit}).` |
| `not-a-log` | error | `This is JSON, but not a Conquarrow game log.` |
| `unsupported-version` | error | `This log is format version {v}. This build opens {accepted}.` |
| `bad-config` | error | `The log's match setup can't be opened: {reason}.` |
| `bad-moves` | error | `The log has no list of moves.` |
| `unauthorized` | error + sign in | `Sign in to watch this game.` |
| `forbidden` | error | `You are not a player in this game.` |
| `not-found` | error | `This game no longer exists.` |
| `failed` | error + retry | `Could not load the game. Try again.` |
| fault `bad-entry` | notice | `Played up to move {k}. Entry {k+1} of the file is not a move ({reason}), so the rest was not read.` |
| fault `limit` | notice | `Showing the first {k} moves. This log has more than the viewer's limit.` |
| stop | notice | `Played up to move {k}. Move {k+1} is not legal in this position ({reason}). The log may have been recorded under older rules.` |
| diverged | notice | `This log replays to a different ending than it recorded ({what}). It may have been recorded under older rules, so positions may differ from what was played.` |
| unfinished (at end) | end line | `End of log. The game was still in progress.` |
| no winner (at end) | end line | `End of log.` |
| winner (at end) | end line | `{label} wins.` |
| empty | notice | `No moves yet. This game has not started.` |
| loading | line | `Loading position… {buffered} of {total}` |

## Testing plan for the UI layer

Gilad's rule: no Stryker suppression justified only by "no DOM harness", and every suppression must hold for all inputs and be scoped to the exact operand. So the plan is to need **none**, and to make a surviving mutant a design signal. `pnpm test:mutation:changed` mutates every changed line in `packages/*/src/**/*.ts(x)`, so the `.tsx` files and the lines this packet adds to `Lobby.tsx`, `Hud.tsx`, `online-pages.ts`, `online-hash.ts` and `main.tsx` are all in play.

| Layer | What is in it | How it is tested | Mutants it must kill |
|---|---|---|---|
| 1. Pure modules | `source`, `timeline`, `cursor`, `pacing`, `feed`, `view-model`, `camera-gesture`, `follow`, `keys`, `entry`, `limits`, loaders (with injected ports) | Vitest unit tests with exact-value assertions, property tests with generated move lists and cursor-action sequences, fixtures from the repo's real logs | All of them. This is where the decisions live. |
| 2. Controller | `controller.ts`, fake `schedule`/`cancel`/`now` | Drive a timeline with a scripted clock: play, tick, stall, resume, seek, dispose; assert the exact timer calls (`schedule(delay)`) and snapshots | All |
| 3. Stateless components | `ReplayViewer`, `ViewerControls`, `ViewerFeed`, `LoadingScreen`, `ErrorScreen`, the `Lobby`/`Hud` additions | `renderToStaticMarkup` (the technique `event-pacing.render.test.ts` already uses) for every view-model branch, and calling the function component and invoking the returned elements' `onClick`/`onKeyDown`/`onChange` props to prove each control dispatches exactly its action. Class names asserted against `styles.css` (as `event-pacing.render.test.ts` does) | Conditional rendering, handler wiring |
| 4. Host and route | `online-hash`, `online-pages` (`fetchExport`, replay route), `online-host` | `@hochgi/test-kit` at the injected HTTP door (`PagesApi.send`), exactly as `session-expired.scenarios.test.ts`: assert method, path and order of every request, and that nothing else is sent | Every `alt` of [SCENARIOS](./SCENARIOS.md) |
| 5. The wiring | `ViewerHost.tsx`, `Shell.tsx` | Mounted tests under `happy-dom` (`// @vitest-environment happy-dom` on those files only; the global environment stays `node`), with a fake timer port: renders, clicks *Play*, advances fake time, asserts DOM text, unmounts and asserts the controller was disposed and no timer is left. `replay-viewer.dom.test.ts` drives the host and its controls, `replay-viewer.shell.test.ts` the route switch, and `replay-viewer.online-retry.scenarios.test.ts` the `Shell` → `revision` → retry composition, with the runtime's change counter controlled by the test | The `useSyncExternalStore` bridge, the start and dispose effect, the host-change counter reaching the viewer |
| 6. Fixtures and the oracle | the repo's real logs (`packages/web/test/fixtures/playtest-*.match-log.json`, `docs/research/playtest-2026-10-29/final-match-log.json`) plus a generated 6-seat log | Last frame equals `replay(rules, makeMatch(config), moves)` for every fixture. Winner equals the recorded winner. The 6-seat log is produced by a deterministic seeded self-play in the test support (no stored fixture), 1000+ moves | The "drift" and "6-seat" cases |
| 7. Cost counters | `apply` calls | A counting wrapper around `rules.apply`: building *n* frames costs exactly *n* applies, seeking back or inside the buffer costs 0, and playing does not re-apply. **No wall-clock assertions** (flaky). The wall-clock feel is a manual phone check in the PR body | Performance invariants |

`happy-dom` is the only new dependency, a `devDependency` of `packages/web`, used by one test file. It was checked on `2626ae0`: `pnpm --filter @conquarrow/web add -D happy-dom` installs under the repo's `minimumReleaseAge` rule, and a probe test with a `useSyncExternalStore` component, `createRoot`, `act` and `vi.useFakeTimers()` ran green under the per-file docblock with the global environment left on `node`. If Gilad would rather have no new devDependency, layers 1 to 4 stand unchanged and layer 5 shrinks to `renderToStaticMarkup` of `ViewerHost` plus a counted-fake test of the controller's `subscribe`/`getSnapshot` contract, and the effect lines stay as the one place a reviewer must look at by hand. That is a worse trade, so the spec recommends the dev dependency.

Things that usually force a suppression, and what this design does instead:

| Usual suppression | Replaced by |
|---|---|
| Timers and `Date.now` / `performance.now` in a hook | Injected `schedule`, `cancel`, `now` on the controller; the shell passes the real ones in `ViewerHost` (covered by layer 5) |
| DOM pointer events | A plain-record mapping function (tested) and handlers that only call it |
| `localStorage`, `File`, `fetch` | Injected ports: `lastMatch.read()`, `readFile(file)`, `fetchExport(g, n)` |
| `window.location.hash` | A `HashPort` (`get`, `set`) passed to `watchActions` and `Shell` |
| Scroll-into-view of the current feed row | Not done in v1: the feed is a bounded window around the current turn that re-renders, so the current row is always on screen without a DOM call |
| Class names and copy | `StringLiteral` is already excluded from mutation; the copy is asserted verbatim anyway |
| "Equivalent mutant" on a clamp or a ≥ | Boundary tests at `0`, `length−1`, `length`, `length+1` for every clamp; if a mutant is genuinely equivalent, the reviewer must see the invariant that makes it so, for all inputs, in the comment, scoped to that operand |

**Phone checks (manual, listed in the PR body, not a gate):** play an 895-move 3-seat log at 8× on a phone and confirm the page stays responsive while it buffers; pinch and drag on the board while playing; rotate; the feed on a narrow screen.

## Where the code lives (BSSN, decided here; as built: see [As built](#as-built-2026-12-10))

New, all under `packages/web/src/replay-viewer/` (the `src/` subfolders `fx/`, `input/`, `selection/`, `tutorial/` set the precedent):

`limits.ts`, `source.ts`, `timeline.ts`, `cursor.ts`, `pacing.ts`, `feed.ts`, `view-model.ts`, `camera-gesture.ts`, `follow.ts`, `keys.ts`, `entry.ts`, `loaders.ts`, `controller.ts`; and the components `ReplayViewer.tsx`, `ViewerControls.tsx`, `ViewerFeed.tsx`, `ViewerStatus.tsx`, `ViewerHost.tsx`; plus `packages/web/src/Shell.tsx`.

Changed, each by prop forwarding or a small tested function (no new decision in `App.tsx`): `online-hash.ts` (route kinds, `formatReplayHash`), `online-pages.ts` (`fetchExport`, quiet replay route), `online-host.ts` (expose `fetchExport`), `Lobby.tsx` and the library row (a *Watch* button, *Open a log file…*, *Review last match*, all props), `Hud.tsx` (*Watch replay*, a prop), `App.tsx` (spreads the props from `watchOffer` and `watchActions`; no other change), `main.tsx` (`<Shell />`), `styles.css`, `packages/web/package.json` (`happy-dom`).

Not touched: `packages/contracts`, `rules-core`, `geometry-*`, `online-api`, `infra/`, `SPEC.md`, the match log formats.

## Out of scope

See [Scope](#scope-v1-decided-2026-12-10). Also: any change to what a log records, backfilling pre-P107 logs, rewriting `App.tsx`, and live following of a game in progress.

## Invariants

1. The viewer shall write no game state, no server data and no browser storage that a replay needs; the only storage it reads is the `conquarrow:last-match` slot, and it never writes it.
2. An online replay shall send exactly one request to the server per open, `GET /games/{g}/{n}/export`, plus the one retry after a sign-in; opening the same game again in the same tab shall send none.
3. While a replay route is on screen, the host shall issue no library read, no `/version` poll and no `/log` read for it.
4. A record shall have the same shape whichever source produced it, and the frames built from the same `config` and moves shall be identical for every source.
5. Frame 0 shall equal `makeMatch(config)`, and frame *k* shall equal `rules.apply(frame k−1, move k−1)`.
6. For every fixture, the last frame of a complete timeline shall equal `replay(rules, makeMatch(config), moves)` by `stateDigest`-equality of the whole state.
7. The viewer shall never show a frame past `buffered`, and never show a frame the cursor did not name unless the cursor is past `buffered`.
8. Building *n* frames shall apply exactly *n* moves; seeking to or stepping to a frame already built shall apply none.
9. The cursor shall always satisfy `0 ≤ cursor ≤ length`, after every action, from every state.
10. `step(+1)` then `step(−1)` shall return the cursor to where it was, except at `length`; `seek(i)` then `seek(i)` shall change nothing.
11. When `tick` reaches `length`, playing shall be false; `play` at `length` shall restart from 0; `play` with `length = 0` shall change nothing.
12. Turn *t* shall start at move `0` for *t* = 1, and just after the (t−1)th `endTurn` for *t* > 1 when a move follows it; the label at frame *k* shall read turn 1 plus the `endTurn` moves among the first *k*; and the number of `endTurn` moves in a complete log shall equal the export's `turns`.
13. The seat named "to move" in a frame shall be that frame's `activePlayer`, and the seat shown for a move shall be the `activePlayer` of the frame before it, never a recorded `seat`.
14. A move list with an unparseable entry at *i* shall yield exactly the frames for moves `0 … i−1` and a fault naming *i*; an `apply` throw at *i* shall yield the same with a stop; neither shall hide the frames before it.
15. For any generated log, a 6-seat log included, `length` shall equal the number of leading moves `rules.apply` accepts, capped by the limit.
16. Event text shall come from recomputed `logEventsOf` events and shall be the same for a record whichever source it came from.
17. `parseReplaySource` shall return an error and no record for non-JSON, over-size input, an unknown `format`, an unsupported version, a missing or out-of-bound `config` and a missing move list, and shall never throw.
18. A label-only field that is missing or malformed (`seats`, names, owner, model, dates) shall not make a record an error.
19. The viewer shall not render any `agentReply` content, `why` or `plan`.
20. Every message in the [copy table](#copy) shall be reachable from exactly one code path and asserted verbatim.
21. When a log's recorded end (`winner`, `activePlayer`, `turns`) is present and differs from what the full replay produced, the diverged notice shall show; a recorded end that is absent shall never produce it.
22. The pure modules shall import nothing from React, the DOM, `fetch`, `localStorage` or `Date`; the React components shall hold no `useState` and no `useEffect`; the only hook module is `ViewerHost.tsx`.
23. The new code shall contain no `Stryker disable` comment.

## Counts

16 core scenarios, 49 edge-case scenarios (E6, E7, E18, E22, E27, E28, E34, E38, E42 and E43 are outlines), 23 invariants, 7 `SCENARIOS.md` diagrams with 41 paths, 0 open decisions (6 decided 2026-12-10 by Gilad). 0 SPEC §11 items. 0 ADRs. No unexpected cost: no new AWS resource, one new devDependency.
