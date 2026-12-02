# P112 — Auto-archive finished games

> **Not a game-rule change.** Lobby listing only: `packages/contracts` (one list
> name, one count), `packages/online-api` (the listing and its policy),
> `packages/web` (the lobby), `infra/template.yaml` (two optional parameters).
> No SPEC.md edit, no new route.
>
> **Status:** awaiting review (no PR yet). Decisions by Gilad 2026-12-02.
> **Depends on:** P45, P46, P96, P98. **Issue:**
> [#126](https://github.com/hochgi/conquarrow/issues/126).
> **Spec:** [library-archive](../../spec/library-archive/library-archive.md) ·
> [SCENARIOS](../../spec/library-archive/SCENARIOS.md).
> Draft: `/workspace/conquarrow-notes/issues-draft/09-game-management-followups.md`.

## Why

My games only grows. P96 paged and collapsed Finished, which keeps the first
screen short but leaves every old playtest in the one Finished list forever.
P96 D10 proposed an Archived list and left the age to a product call. Gilad
decided it on 2026-12-02.

## Gilad's decisions (the three items of #126)

| Item | Decision |
|---|---|
| **Auto-archive** | Build it. The lobby always shows the **last 10 finished games** and **every game with activity in the past 30 days**. Both numbers are configuration, not constants in the lobby code. Older finished games go to an **Archived** list that stays browsable and opens for replay. |
| **Leave or resign mid-game** | **Won't do.** Leaving needs nothing: the game is asynchronous, like chess by mail. A player can leave and come back on any later day, so there is no seat to hand over, no rule to write and no way to "leave". See *Won't do* below. |
| **Rename an open invite** | Skipped for now. Stays on the backlog. |
| *(new)* **Star a match** | A future idea: a starred match is always shown, whatever its age. Added to the backlog. |

## What ships

- `GET /my-games` splits the caller's **finished, not hidden** games into
  *Finished* and *Archived* (rule in the spec, D2). Archived rows are not in
  `games`; `counts` gains `archived`; `?section=archived` pages them like any
  other list.
- The policy is `{keepRecent, archiveDays}`, read from the HTTP Lambda's
  environment (`LIBRARY_KEEP_RECENT`, `LIBRARY_ARCHIVE_DAYS`) with the
  defaults 10 and 30 in one named constant. `infra/template.yaml` has two
  optional parameters; blank keeps the defaults.
- Lobby: an **Archived (n)** section after Finished, collapsed, only when its
  count is not 0, loaded on tap like Hidden, "Show more" paged. A row opens for
  replay exactly as a finished row does; Hide works on it.

## Won't do: leaving a game mid-play

Recorded here and in the backlog so it is not re-proposed.

A seat that "leaves" is a game rule (does it pass, become a heuristic, lose).
Gilad's answer is that none is needed: the game is asynchronous, like chess by
mail. Nobody has to stay; the seat waits for its player, and the player can
come back on another day. The listing already keeps an unfinished game in
*Your turn* or *Waiting* for as long as it lasts, so a game is never archived
out from under a player who left it. Hide stays finished-only (P96 D9).

## Not in this packet

- Renaming an invite before it starts (backlog, unchanged).
- Starring a match so it is never archived (backlog, future idea).
- A server-side "archive now" or "unarchive" action: the archive is a view of
  the listing, per user, computed on every read. Nothing is written.
- A library wake when a game ages out: nothing changed on the server, so there
  is nothing to announce (spec D5).

## Defaults chosen (design ambiguities)

1. **"Last 10 games" means the 10 most recently active finished games**, among
   the caller's non-hidden finished games. In-progress games are always listed
   and do not use up those slots.
2. **"Past 30 days" is inclusive**: activity exactly 30 days before the server
   clock is still in the lobby; one millisecond older is archivable.
3. **Activity is `lastActivityAt`, else `startedAt`.** A finished game with
   neither (before P46) is undated and counts as older than any age, so it is
   archived unless it is among the 10 most recent.
4. **A future activity time** (clock skew) is not older than anything.
5. **Hidden wins.** A hidden game is in Hidden and nowhere else; it does not use
   up one of the 10 slots. Unhiding puts it back in Finished or Archived by the
   rule.
6. **Archive is per user**, because hide is and the 10 slots are counted over
   the caller's own list.
7. **Config is the Lambda environment**, not a file: the repo's other server
   settings (`GOOGLE_CLIENT_IDS`, `MATCH_BUCKET`) travel that way.
   A value that is not a non-negative integer reads as the default.
8. **The lobby does not poll for ageing.** A lobby left open across a threshold
   shows the old split until its next read (any wake, sign-in or reopening).

## Gate

`pnpm verify` green. Stryker on the changed lines
(`pnpm test:mutation:changed`) and `pnpm test:mutation:online-api`, survivors
triaged. The web has no DOM tests: the PR text carries a manual phone check.
