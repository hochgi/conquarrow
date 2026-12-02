# library-archive — finished games age out of the lobby into an Archived list

**Packet:** [P112 — Auto-archive finished games](../../design/packets/P112-library-archive.md)
**SPEC:** no game rule is read or changed. Leaving (resigning) a game that is
still being played is **won't-do**: the game is asynchronous, like chess by
mail, so a player simply comes back another day (packet, "Won't do").
**Builds on:** [game-management](../game-management/game-management.md) (P96 D8–D11),
[online-game-library](../online-game-library/online-game-library.md) (P45),
[online-library-identity](../online-library-identity/online-library-identity.md) (P46).
**Replaces:** P96 D10 ("auto-archive — not built").
**Layer:** `packages/contracts` (`LibraryList`, `LibraryCounts`),
`packages/online-api` (`library-archive.ts`, `library-listing.ts`, `entry-env.ts`,
`http.ts`), `packages/web` (`online-parse.ts`, `online-pages.ts`,
`online-shell-ui.ts`, `Lobby.tsx`, `App.tsx`), `infra/template.yaml`
(two optional parameters).
**Features:** [server core](./library-archive.server.core.feature) ·
[server edge cases](./library-archive.server.edge-cases.feature) ·
[web core](./library-archive.web.core.feature) ·
[web edge cases](./library-archive.web.edge-cases.feature) ·
[sequence diagrams](./SCENARIOS.md)

## Purpose

P96 collapsed and paged Finished. The list still only grows: every old
playtest stays in Finished for ever. Gilad's call (2026-12-02): the lobby always
shows the last 10 finished games and every game with activity in the past 30
days, both configurable; older finished games move to an Archived list that
stays browsable and opens for replay.

## Terms

| Term | Means |
|---|---|
| **policy** | `{keepRecent, archiveDays}`: how many of the newest finished games are always shown, and how many days of activity are always shown |
| **activity time** | `lastActivityAt`, else `startedAt`; absent on both = **undated** |
| **age** | server clock now minus the activity time |
| **recent** | one of the caller's `keepRecent` most recently active finished, non-hidden games |
| **archived** | a finished, non-hidden game that is not recent and whose age is more than `archiveDays` days, or is undated |

## Decisions (online/web BSSN, recorded here)

### D1 — the policy is configuration

`ArchivePolicy = {keepRecent, archiveDays}`, both non-negative integers.
`DEFAULT_ARCHIVE_POLICY` (`{keepRecent: 10, archiveDays: 30}`) is the one place
the numbers are written. The HTTP Lambda reads `LIBRARY_KEEP_RECENT` and
`LIBRARY_ARCHIVE_DAYS` (`readEntryEnv`); an absent value, or one that is not a
string of decimal digits, reads as the default. `0` is valid: `keepRecent 0`
keeps no game by count, `archiveDays 0` keeps only games with activity at or
after now. `OnlineApiDeps.archive` carries the policy; absent reads as the
default. `infra/template.yaml` gains the optional parameters `LibraryKeepRecent`
and `LibraryArchiveDays` (default blank = the code's defaults) on the Lambda
that serves `/my-games`.

### D2 — which games are archived

For one caller, take their finished, non-hidden rows in listing order (P96 D8:
last activity newest first, then group hash ascending, game number descending).
A row at position `i` (from 0) is **archived** when

- `i >= keepRecent`, **and**
- it is undated, **or** `now - activityTime > archiveDays × 86 400 000` ms.

So a game is shown if it is among the newest `keepRecent`, or its activity is
within `archiveDays` days (a difference of exactly `archiveDays` days is within).
Consequences, each pinned by a test:

- Rows of `your-turn` and `waiting` are never archived, whatever their age.
- A hidden row is in Hidden only; it does not take one of the `keepRecent`
  places and is not counted as archived.
- The rule is per caller: members who hid different games see different splits.
- An activity time after `now` is not older than anything.
- An activity time that does not parse as a date counts as undated.
- Unhiding a game returns it to Finished or Archived by this rule.

### D3 — the listing

`LibraryList` gains `archived`; `LibraryCounts` gains `archived`;
`StartedGameRow` gains `archived: boolean` (true exactly for the rows D2 archives;
a hidden row is never `archived`). The web reads a missing or non-`true` value as false.

- `GET /my-games` answers `{lobbies, games, counts}` as in P96 D8, with
  Archived rows **not** in `games` and **not** in `counts.finished`;
  `counts.archived` is their number. `counts.finished` is the number of
  finished, non-hidden, non-archived rows; `games` still holds the first
  `FINISHED_PAGE` of them.
- `GET /my-games?section=archived&offset=O&limit=L` pages the archived rows in
  listing order, answering `{section, offset, limit, total, games}` with the
  same `O`/`L` bounds as the other lists. `section=finished` pages only
  non-archived finished rows.
- Opening an archived game, its export and its replay are the ordinary
  routes; a game's routes do not know it is archived.

### D4 — nothing is written, no wake

The archive is a view computed on each `GET /my-games`. No object is written
and no `libraryChanged` wake is sent when a game ages: nothing changed in the
store for any member to be told about. Ageing is seen at the lobby's next read
(sign-in, a wake for any other reason, tapping retry, reopening). A game that
finishes or is hidden is already a store change with its own reads.

### D5 — the lobby

My games lists Your turn, Waiting, Finished (collapsed), **Archived** and
Hidden. Archived is collapsed, shown only when `counts.archived` is not 0, and
sits between Finished and Hidden. Like Hidden it loads on tap ("Show"), then
"Show more" pages it. Rows are the same rows: name, seat chips, turns, last
activity, `Won by …`; tapping one opens it as any finished game (replay
included); Hide works on it. The pages port gains `archivedGames()`. A hide,
unhide or delete clears the held archived rows and reloads them when they had
been loaded.

## Flow

```mermaid
stateDiagram-v2
  [*] --> Playing: Start
  Playing --> Finished: won (Your turn / Waiting until then, never archived)
  Finished --> Archived: not in the 10 newest and older than 30 days (at read)
  Archived --> Finished: a newer game is hidden or deleted, or the policy is raised
  Finished --> Hidden: hide
  Archived --> Hidden: hide
  Hidden --> Finished: unhide (rule applies)
  Hidden --> Archived: unhide (rule applies)
```

## Invariants (EARS)

1. *Ubiquitous*: The server shall list as archived exactly the caller's finished, non-hidden games that are not among their `keepRecent` newest and are undated or older than `archiveDays` days.
2. *Ubiquitous*: No your-turn or waiting game shall be archived.
3. *Ubiquitous*: Every non-hidden finished game shall be in exactly one of `finished` and `archived`, and `counts.finished + counts.archived` shall equal the number of the caller's finished, non-hidden games.
4. *Ubiquitous*: Archive membership shall be computed for the caller alone and shall not depend on any other member's hides.
5. *Ubiquitous*: The numbers `keepRecent` and `archiveDays` shall come from the policy the server was given, never from the listing code.
6. *Unwanted*: If a policy value is absent or not a non-negative integer, then the server shall use the default for that value.
7. *Ubiquitous*: Listing shall write no object and send no wake.
8. *Ubiquitous*: Every page of `archived` shall be a slice of the listing order, and `games` shall hold no archived row.
9. *Ubiquitous*: An archived game shall open, export and replay as any finished game.
10. *Event-driven*: When a member hides or unhides a game, the lobby shall reload the archived rows it held.

## Counts

10 invariants · 4 feature files · 3 sequence diagrams.
