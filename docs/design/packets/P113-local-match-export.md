# P113 — Local games export match log v2, with a build and bot-settings stamp

> **Not a game-rule change.** `packages/web` only: the local Download log
> becomes a v2 document, the resume save grows the facts that cannot be
> replayed (a per-move time, the build, the heuristic settings), and the
> playtest cut counter counts `trailCut` events. No SPEC.md edit, no new
> route, no AWS, no `online-api` change. Online Download log stays the
> server's export.
>
> **Status:** merged in PR [#153](https://github.com/hochgi/conquarrow/pull/153) (2026-12-06). **Depends on:** P32, P90, P107, P110.
> **Issue:** [#150](https://github.com/hochgi/conquarrow/issues/150).
> **Spec:** [local-match-export](../../spec/local-match-export/local-match-export.md).
> No `SCENARIOS.md`: the delivery is a file the browser writes, not a
> request between processes.

## Why

The 2026-12-03 playtest was a local 6-seat game. It exported the v1 local
format: no timestamps, no per-move events, no seat on the move, and nothing
saying which build or bot weights were played. Confirming P110 was live
meant re-running the bots against the log. `botSeat: "A"` named one bot in
a game with five. The summary's cut count read 33 where a replay counted 30.

## What ships

The decisions are the spec's D1–D9. In short:

1. Local Download log writes `conquarrow-local-export` / `formatVersion: 2`.
   Each move line is `{v, at?, seat, by?, move, events}`, the same line
   shape online has used since P107. The file is not an online export: no
   `groupHash`, no `withheldReplies`, and `byok` stays `byok`.
2. The header carries the build sha and the heuristic settings stored when
   the match started (`beam-v1` plus a copy of `BOT_RIVALRY`).
3. The seat table replaces `botSeat` and `humanSeat` in the export. The
   resume document keeps them, so an in-progress v1 save still resumes.
4. `summary.cuts` is the number of `trailCut` events in the log. The P32
   trail-shrink proxy is retired for that counter only. Closes stay the proxy.

## Not in this packet

- Reply lines for a local BYOK seat (the offer indices are not stored).
- A per-move clock inside a synchronous bot burst. `at` is the clock when
  the move was logged; a burst logged in one turn shares a timestamp if the
  clock does not advance. Online's per-apply pace stays a server property.
- Unifying local `v` (1-based move index) with online `v` (the version of
  one server write, shared by every move in that write).
- Removing `botSeat` from the resume save.
- Re-scoring the 2026-12-03 log. It is not in this repo. The definitions
  disagreed; the export now uses the one a replay of the file can check.
