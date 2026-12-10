# P119 — Replay viewer: watch a past game

> **Not a game-rule change, and no server change.** Web adapter (`packages/web`),
> docs and tests only. No `SPEC.md`, `contracts`, `rules-core`, `geometry-*`,
> `online-api`, match-log format, infra or AWS change. No new `SPEC.md` §11
> item. No new always-on or per-request cost beyond the existing export route
> that *Download log* already calls.

**Status:** implemented, awaiting review (branch `spec-replay-viewer`).
**Decisions (2026-12-10, Gilad):** all six decided as recommended, and the
`happy-dom` dev dependency approved ([below](#decisions-2026-12-10-gilad)).
As built, deviations and where change requests land:
[spec, As built](../../spec/replay-viewer/replay-viewer.md#as-built-2026-12-10).
**Depends on:** P10 (replay harness), P96 (export route), P107 (match log v2,
`logEventsOf`), P112 (library and archive rows), P113 (local export), P90
(local resume, the strict match-log parser).
**Supersedes:** the parked *Replay button* wish in
[P20](./P20-deferred-online-followons.md).
**Issue:** none filed.
**Spec:** [replay-viewer](../../spec/replay-viewer/replay-viewer.md),
[core](../../spec/replay-viewer/replay-viewer.core.feature),
[edge cases](../../spec/replay-viewer/replay-viewer.edge-cases.feature),
[SCENARIOS.md](../../spec/replay-viewer/SCENARIOS.md).

## Problem

A finished or archived online game opens to its final position and nothing
else (`online-replay.ts:101`, `online-pages.ts` `planWake`). A game can be
downloaded as a log (HUD *Download log*, `Hud.tsx:258`; lobby *Download saved
log*, `Lobby.tsx:131-132`; the MCP `export` tool) and nothing can play that log
back, although the engine has a pure `replay()` (`replay.ts:31`) and the logs
already carry everything a viewer needs. Reviewing agent and bot play means
reading JSON.

## Decisions

1. **One record from three sources.** `parseReplaySource` reads an online
   export (v1, v2), a local export (v2) and a raw match log (v1) into one
   `ReplayRecord`. Strict on `config` and the move list, lenient on labels.
2. **The prefix rule.** Play the longest valid prefix, and state where and why
   it stopped (a malformed entry, the viewer's limit, or a move `rules.apply`
   rejects). Never refuse a file only for a bad tail.
3. **Recompute, do not trust.** Frames come from `makeMatch(config)` and
   `rules.apply`; events from `logEventsOf`. The file's own `events`, `at`,
   `seat` and reply lines are ignored.
4. **Build once, in slices, keep every frame.** Measured 2 to 3 ms per move,
   about 3 MB for 895 frames. Seeking back is free; seeking forward past the buffer
   waits and says so; playback never outruns the buffer.
5. **Pure core, thin shell.** All logic in `replay-viewer/*.ts`; a plain-TS
   controller with injected timers; stateless React components; one bridge hook
   covered by one `happy-dom` test. No `Stryker disable`.
6. **No new server surface.** Online = one `GET …/export` per open (cached in
   memory for a finished game). The host stays quiet on a replay route. No
   endpoint, storage or deployment change.
7. **`App.tsx` gets no logic.** A new `Shell` switches on the route; entry
   points are one declarative list (`ENTRY_POINTS`) read by `entryOffers`.
8. **Flexible for change requests.** Every tunable is one typed
   `VIEWER_CONFIG`; behaviour is one pure state machine (`machine.ts`); the
   spec's As built section lists where each likely request lands.

## Decisions (2026-12-10, Gilad)

Gilad: "skimmed over it. sounds good. you can /spec-to-ship this!" All six
go with the recommendation. Details in the
[spec](../../spec/replay-viewer/replay-viewer.md#decisions-2026-12-10-gilad).

| # | Question | Decided |
|---|---|---|
| O1 | Where do the entry points live? | Lobby row *Watch* (won and lost rows, including Archived and Hidden), game-over HUD *Watch replay* (online and local), lobby *Open a log file…*, lobby *Review last match* |
| O2 | Can unfinished games be replayed? | Yes wherever a log can be opened (file, typed URL), labelled *in progress*, never followed live; no new button on live rows |
| O3 | URL shape for sharing? | `#/g/<group>/<game>/replay` and `…/replay/<move>`; `#/replay` for local, content never in the URL |
| O4 | Auto-play on open? | No: paused at move 0 or the shared move |
| O5 | Show agent reasoning (`why`, `plan`)? | Not in v1; a follow-up packet |
| O6 | Battle and closure animations? | Not in v1; board snaps, one caption line, a feed |

## Scope

**In:** `packages/web/src/replay-viewer/` (new); `Shell.tsx`; `online-hash.ts`
(route kinds); `online-pages.ts`, `online-host.ts` and `online-runtime.ts`
(`fetchExport` on the web adapter's type, a quiet replay route); `Lobby.tsx`, the library row and `Hud.tsx` (props);
`App.tsx` (spreads props, no logic); `main.tsx`; `styles.css`;
`packages/web/package.json` (`happy-dom`, dev only); tests under
`packages/web/test/`; this packet, `docs/design/02-work-packets.md`,
`docs/design/backlog.md`, P20's wish row.

**Out:** animations, agent reasoning, a cache header or snapshot endpoint,
clips, an `App.tsx` pointer-handler refactor, live following of a game in
progress, backfilling old logs.

## Verification

`pnpm verify`; `pnpm test:mutation:changed` with **no `Stryker disable`**. The
reviewer reads spec ↔ tests ↔ code, every `SCENARIOS.md` path (39) and every
suppression (expected: none). Report the Stryker score with and without ignored
mutants. Manual phone checks listed in the PR body (buffering on an 895-move
log, pinch and pan while playing, the feed on a narrow screen). A 6-seat log of
1000+ moves is generated in the test support and measured by `apply` counts,
not wall time. PR `🤖:`. No §11, ADR or SPEC edit. Docs say **awaiting review**
until Gilad accepts.
