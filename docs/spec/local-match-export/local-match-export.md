# local-match-export — a local game downloads as match log v2

**Packet:** [P113](../../design/packets/P113-local-match-export.md).
**Issue:** [#150](https://github.com/hochgi/conquarrow/issues/150).
**SPEC:** not edited. No game rule is touched. Events are a reading of a
state `rules.apply` already produced (`logEventsOf`, P107). The cut counter
is playtest telemetry (P32), not a SPEC §6 cut.
**Builds on:** [match-log-v2](../match-log-v2/match-log-v2.md) (the line
shape), [match-summary-telemetry](../match-summary-telemetry/match-summary-telemetry.md)
(the summary; its cut proxy is superseded here),
[local match resume](../../design/packets/P90-local-match-resume.md) (the
save stays version 1).
**Layer:** `packages/web` only (`localExport.ts`, `buildStamp.ts`,
`matchLog.ts`, `resume.ts`, `App.tsx`, `vite.config.ts`). No
`packages/online-api`, `packages/contracts`, or `packages/rules-core` edit.
**Features:** [core](./local-match-export.core.feature) ·
[edge cases](./local-match-export.edge-cases.feature).
**No `SCENARIOS.md`.** This is not a request between processes. The browser
writes a file. Online `GET …/export` is unchanged and already diagrammed.
Do not probe it with `@hochgi/test-kit`. The seam is the pure exporter, the
fold, and the resume parser.

## Purpose

A local playtest has to be comparable without re-running the bots. The
download carries the same move-line facts online has written since P107
(when, who, what the move did), plus the build and the heuristic settings
the match was started with, and a seat table instead of one `botSeat`.

## Terms

| Term | Means |
|---|---|
| **export** | the JSON file Download log writes for a local game |
| **line** | one applied move in `log`: `{v, at?, seat, by?, move, events}` |
| **seat** | `String(before.activePlayer)` for that move, from the replay |
| **stamp** | the build string and the heuristic settings stored on the match log at creation |
| **loggedAt** | the per-move ISO times stored beside `moves`; absent on a save from before this packet |
| **cut count** | the number of `trailCut` events in `log`, not the P32 trail-shrink proxy |

## Decisions (web BSSN, recorded here)

### D1 — the download is its own document

`format: "conquarrow-local-export"`, `formatVersion: 2`. It is not
`conquarrow-online-export`. That document requires `groupHash`,
`gameNumber` and `withheldReplies`, and its seat kinds have no `byok`.
P96 D1 already forbids local session fields on the online export. A local
file that claimed to be one would be a lie a script could not tell from a
server file.

The **line shape** is the online move line
([match-log-v2](../match-log-v2/match-log-v2.md) D3, D6):

```
{ "v": 1, "at": "<ISO>", "seat": "B", "by": "server", "move": { … }, "events": [ … ] }
```

`at` and `by` are omitted when this spec says they are absent. `events` is
always present, possibly `[]`. There is no reply line. A local BYOK seat
does not store offer indices; its kind, `model` and `byokStats` are the
record. Adding reply lines would invent data the log does not have.

`v` is the move's 1-based index in `moves` (the first move is `1`). Online
`v` is the server version of one write, shared by every move in that write.
Local has no server version. A reader must not treat the two `v`s as the
same counter. The field is the same; the meaning is local, and it is not
"fixed" later to share a batch version.

### D2 — what the file contains

```
{
  format: "conquarrow-local-export",
  formatVersion: 2,
  build?: string,                 // omitted when the save has none
  heuristic?: {                   // omitted when the save has none
    impl: "beam-v1" | "greedy-v1",
    rivalry: { leaderPull, shareForce, attackOdds }
  },
  startedAt, exportedAt,
  config,                         // the MatchConfig the match was opened with
  seats: [{ seat, player, kind, name, model? }],
  activePlayer, winner?, turns,
  summary,                        // the stored summary, with cuts replaced (D8)
  moves,                          // the logged moves, in order
  log,                            // one line per move, same order
  vsBot, botMode,
  byokStats?, byokStatsBySeat?
}
```

Not in the file, at any depth, as a property name: `botSeat`, `humanSeat`,
`apiKey`, `groupHash`, `withheldReplies`, `version` (the resume version).
`vsBot` and `botMode` stay: they describe this session, and they are not a
single-seat pointer. `byokStats` is copied when the log has it and omitted
when it does not. It has no key.

`turns` is the number of `endTurn` moves in `moves`. `winner` and
`activePlayer` come from the replayed state (`String(...)`). `winner` is
omitted when the replayed state has none. `exportedAt` is
`new Date(clock()).toISOString()` at export, not `startedAt`.

`replay(makeMatch(config), moves)` is the state the lines, `activePlayer`
and `winner` were read from. The opening is `makeMatch(log.config)`, the
same function resume uses.

### D3 — the seat table replaces `botSeat`

One row per `log.seats` entry, in that order:

| `kind` | `name` | `by` on that seat's lines |
|---|---|---|
| `human` | `Player A` … (`playerLetterLabel(index)`) | absent |
| `heuristic` | `AI` | `"server"` |
| `byok` | `BYOK` | absent |
| `agent` | `Agent` | absent |

`seat` is the 0-based index. `player` is `String(row.player)`. `model` is
included only when `kind` is `byok` and the seat log has a non-empty
`model`. `byok` is not rewritten as `agent`: an agent is a remote seat, and
the model id is what a playtest compares.

`by` is `"server"` exactly when the line's `seat` equals a row whose kind
is `heuristic`. That is the online vocabulary (`by` is only `"server"`),
used for the local analogue of the server advance: the program chose the
move. A human, BYOK or agent seat chose its own, so `by` is absent, as on
an online agent line. A line whose `seat` matches no row omits `by`.

The resume document still has `botSeat` and `humanSeat`. P90 reads them.
This packet does not remove them from the save. It only keeps them out of
the download.

### D4 — the stamp is what the match started with

`createMatchLog` requires `build: string` and `heuristic: HeuristicStamp`,
and stores copies. The rivalry copy is a new object with the three fields
(`leaderPull`, `shareForce`, `attackOdds`); a later mutation of
`BOT_RIVALRY`, or of the object passed in, does not change the stored
stamp. An empty `build` is stored as omitted.

`heuristicStamp(rivalry = BOT_RIVALRY)` returns
`{ impl: "beam-v1", rivalry: { …copy } }`. `beam-v1` is the chooser
`playBotTurn` uses. The app passes `BUILD_STAMP` and `heuristicStamp()`.
`logFromOnlineBoard` and the tutorial's `createMatchLog` do too. The online
Download log does not use this document (D9).

`BUILD_STAMP` is `buildStampFrom` of the Vite define
`__CONQUARROW_BUILD__`. `vite.config.ts` sets that define to
`git rev-parse --short=12 HEAD` at config load, from the repo root, and to
`"dev"` when that command fails. `buildStampFrom(raw)` returns `raw` when
it is a string with a non-whitespace character, and `"dev"` otherwise
(absent, `""`, whitespace). The exporter does not call git.

A save from before this packet has no stamp. The export omits `build` and
`heuristic`. It does not invent `"dev"` or read the live `BOT_RIVALRY` for
a game that did not record them.

### D5 — times are stored; events, seat and `v` are replayed

`at` cannot be replayed. `appendMoves` and `appendMovesWithSummary` take
`clock: () => number` and append one `new Date(clock()).toISOString()` per
move to `loggedAt`, in order. The clock is read once per move. A batch
whose clock does not advance shares a timestamp. That is honest for a
synchronous bot burst: this packet does not instrument the bot loop.

`seat`, `v` and `events` are computed at export, not stored. `events` of
line `i` equal `logEventsOf(geometry, { before, after, move })` for the
step the replay produced. They are not filtered and not reordered.
`sharesChanged` is included, because `logEventsOf` includes it.

`eventsOfBatch(geometry, rules, before, moves)` is that replay, one event
list per move. It throws if a move throws. The recorder uses it only to
count cuts (D8). The exporter runs its own replay. Neither stores the
event lists on the save: a later download on the same rules reads the same
events, and the save stays a move list plus small stamps. Resume of a
2 000-move game does not carry a second copy of the events.

### D6 — the resume save stays version 1

`MATCH_LOG_VERSION` stays `1`. `parseResumeLog` still rejects any other
version. It still rejects a bad move, a bad config, a bad seat kind. New
fields are optional, and a dirty one is dropped, not a resume error:

- `build`: a non-empty string is kept; anything else is omitted.
- `heuristic`: kept only when `impl` is `"beam-v1"` or `"greedy-v1"` and
  `rivalry` has `leaderPull` and `shareForce` as numbers and `attackOdds`
  as a boolean. Otherwise omitted. The three rivalry fields are copied.
- `loggedAt`: kept when it is an array. An entry that is not a non-empty
  string becomes a hole. A non-array is omitted. A longer array is kept;
  the export ignores entries past `moves.length`. A shorter array means
  the missing moves have no `at`.

A round-trip of a new save preserves `build`, `heuristic` and `loggedAt`.
A v1 save without those fields still parses and replays. `botSeat` stays
optional, as today.

### D7 — a line's `at`

Line `i` includes `at` when `loggedAt[i]` is a non-empty string. Otherwise
`at` is omitted, the same way a pre-P107 online line omits it. A save with
no `loggedAt` exports every line without `at`, and still has `seat`, `v`
and `events`.

### D8 — the cut count matches a replay of the file

Confirmed, not guessed. P32's cut proxy counts **one per logged batch** in
which some living player's trail set shrank and that player did not gain
territory. A replay that counts `trailCut` events counts **one per victim
per step**. The two disagree in both directions:

- one batch with two `trailCut` events is 1 in the proxy and 2 in the replay;
- a trail shrink the event layer does not call a `trailCut` (the dropped
  arrows were that player's own new territory, so they are not severed,
  while the net territory count did not rise) is 1 in the proxy and 0 in
  the replay.

The 2026-12-03 summary read 33 against a replay's 30: the proxy was higher.
That log is not in this repo, so this packet does not re-score it and does
not claim the new count of that game is 30. "A replay" here means counting
`trailCut` events, the record P107 writes. A second cut definition (chord
crossings only, claim strips excluded) is not introduced.

**Alignment.** `summary.cuts` on the export equals the number of `events`
in `log` whose `kind` is `"trailCut"`. `trailCutsOf` is that count.
`foldMatchSummary` adds the `trailCuts` number it is given; it no longer
inspects trail sizes. `closes`, `steps`, `endTurns` and `firstCloseAt`
stay the P32 rules. A close that is not a `trailCut` does not increment
`cuts`. A `trailCut` does not set `firstCloseAt`.

The recorder, when `before` is defined, calls `recordCuts(geometry, rules,
before, moves)`. That returns `trailCutsOf` of `eventsOfBatch(...).flat()`,
or `0` if the replay throws, and the caller still appends the moves and the
times. `record` in `App.tsx` calls `recordCuts`; it does not inline the
try/catch. The export recomputes cuts from
its own replay, so the file does not keep a `0` from a failed stamp. The
HUD of a game recorded and exported on the same rules matches the file.

An empty batch does not change the summary or the move list, and does not
read the clock. `trailCuts` on an empty batch is ignored.

### D9 — download paths

`exportLocalMatch(log, { geometry, rules, clock })` is pure. It does not
call `Date.now`, `Math.random`, git, or storage. It returns
`{ ok: true, document, text, filename }` or `{ ok: false, reason }`.
`text` is `JSON.stringify(document, null, 2) + "\n"`. `filename` is
`conquarrow-match-` plus `startedAt` with `:` and `.` replaced, plus
`.json` (the existing name). A throw from `makeMatch` or from a move is
`ok: false`, not a partial document. The reason is one line, the error
message, or `"could not export"` when there is none.

`downloadMatchLog` writes that text when `ok`, and `serializeMatchLog`
(the v1 save) when not. The button still saves a file. A failed export is
not labelled `formatVersion: 2`.

Lobby "Download saved log": parse the stored text. Parse failure downloads
the raw text as `conquarrow-resume.json`, as today. Parse success and
export success download the v2 text. Parse success and export failure
download the **raw stored text**, not a re-serialize, so unknown fields
survive. The pure decision is `savedDownloadText(raw, deps) → { text, filename }`.

Online Download log is unchanged: it still saves the server body from
`exportGame()` through `downloadJsonText`. It does not call
`exportLocalMatch`. A local game, including a finished one and a BYOK one
and a 2-seat tutorial, does not have to be resumable to export.

The in-game local button calls `downloadMatchLog` with the live log. The
clock at the DOM leaf defaults to `() => Date.now()`. Tests call the pure
functions and pass a clock.

### D10 — wiring

`App.tsx` `createMatchLog` calls pass `build: BUILD_STAMP` and
`heuristic: heuristicStamp()`. `record` passes `() => Date.now()` as the
clock and calls `recordCuts` when `before` is defined. `vite.config.ts`
defines `__CONQUARROW_BUILD__` as in D4. No other package changes.

## Flow

```mermaid
flowchart TD
  Start["createMatchLog stores build and heuristic copies"] --> Play["each logged move appends at from the clock"]
  Play --> Hud["summary.cuts adds trailCut events of the batch"]
  Hud --> Save["resume save stays version 1"]
  Save --> Down["Download log"]
  Down --> Replay["replay moves from makeMatch"]
  Replay -->|throws| Raw["raw v1 text, not formatVersion 2"]
  Replay -->|ok| Doc["conquarrow-local-export formatVersion 2"]
  Doc --> Lines["one line per move: v, at?, seat, by?, move, events"]
  Doc --> Seats["one row per chair, no botSeat"]
```

## Invariants

- **E1** When a local export succeeds, the document shall have
  `format` `"conquarrow-local-export"` and `formatVersion` `2`, and no
  property named `botSeat`, `humanSeat`, `apiKey`, `groupHash` or
  `withheldReplies`.
- **E2** When a line is written, its `v` shall be its 1-based index, its
  `seat` shall be the active player before that move, and its `events`
  shall equal `logEventsOf` for that step.
- **E3** When the line's seat kind is `heuristic`, the line shall have
  `by` `"server"`; otherwise `by` shall be absent.
- **E4** When a match is created, a later export shall report the `build`
  and `heuristic` stored then, not a later `BOT_RIVALRY` or the exporting
  process's stamp.
- **E5** The export's `summary.cuts` shall equal the number of `trailCut`
  events in `log`.
- **E6** When `loggedAt` has no non-empty string for a move, that line
  shall omit `at`.
- **E7** When replay of the logged moves throws, the download shall not be
  a `formatVersion` `2` document.
- **E8** A resume save whose `version` is `1` shall still parse, and a save
  whose `version` is not `1` shall still be rejected. A dirty `build`,
  `heuristic` or `loggedAt` shall not be the reason a save fails to parse.
- **E9** When the logged batch is empty, the system shall not change the
  summary or the move list, and shall not read the clock.
- **E10** `exportLocalMatch`, `foldMatchSummary`, `eventsOfBatch`,
  `trailCutsOf`, `heuristicStamp` and `buildStampFrom` shall not call
  `Date.now` or `Math.random`. The clock is an argument.
- **E11** The online Download log shall save the server body and shall not
  call `exportLocalMatch`.
- **E12** The rules engine shall be unchanged: no edit to
  `packages/rules-core` or `packages/contracts`.

## Out of scope

Marked against the rules-engine edge list. None of these are this packet:

- a cut landing mid-closure, a fork-stem cut, a coinciding chord, a
  traversal that is not a cut, a pincer whose arms land on different turns,
  a closure that encloses heads, a land bridge, an accumulator, a stack
  reduced to one head, a stranded head, a birth onto a contested arrow
  (SPEC §11 item 15), a cell far from the origin. The export records
  whatever `logEventsOf` already emits. It does not re-decide a cut.
- Reply lines, online export, removing `botSeat` from the resume save,
  per-move pace inside a bot burst, re-scoring the 2026-12-03 log.
- `closes` / `firstCloseAt`. They stay the P32 proxy.

## Tests that move

P32's cut-proxy tests encode a rule this packet removes. Update them so
`pnpm verify` can go green; do not keep an assertion that a trail shrink
increments `cuts`:

- `match-summary-telemetry.core.test.ts` — the superseded "enemy trail
  shrink is a cut" case.
- `match-summary-telemetry.edge-cases.test.ts` — the two superseded cases
  under "The cut proxy ignores the closer's own trail".
- `match-summary-telemetry.invariants.test.ts` — the test titled "When a
  player's trail shrinks and that player's territory count did not
  increase, the system shall increment cuts." Rewrite it to the P113 rule
  (`trailCuts` is what increments `cuts`), or delete it. The equality
  invariant gains `trailCuts` in its input tuple.
- Every `foldMatchSummary` / `appendMovesWithSummary` / `createMatchLog`
  call site gains the new arguments. `appendMoves` gains the clock.

The three `@superseded-P113` scenarios are not retested.

## Scenario count

10 core + 26 edge = **36** scenarios. **12** EARS invariants. No diagram
paths: no `SCENARIOS.md`. The one-line scenario uses the real tiling and `makeRules`, so `events` is
pinned to `logEventsOf`. A refused move, an unlisted seat, and a scripted
winner inject the `rules` argument; the opening is still
`makeMatch(log.config)`.
