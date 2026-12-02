# P112 handoff — auto-archive finished games (#126)

> Keep current with every commit (copy in-repo: `docs/design/packets/P112-handoff.md`).
> Anyone (opencode) can continue from here.

## Goal
Issue #126 / packet `docs/design/packets/P112-library-archive.md`, spec
`docs/spec/library-archive/`. Branch `p112-game-archive` from `upstream/main`
`ce6e3ae`. Push after every commit: `git push upstream p112-game-archive`
(pre-push runs `pnpm verify`; never `--no-verify`). `export COREPACK_HOME=/home/box/.cache/corepack`.
No PR, no merge, no deploy. PR text -> `/workspace/conquarrow-notes/pr-p112.md` (awaiting review).

## Gilad's decisions
- Lobby always shows the last 10 finished games + every game with activity in past 30 days; both configurable (not hardcoded).
- Older FINISHED games -> Archived list, browsable, opens for replay.
- Leave mid-game: won't-do (async, like chess by mail). Documented in packet + backlog.
- Rename open invite: skipped, stays on backlog. Star a match: future idea, on backlog.

## Design (see spec D1-D5)
- `ArchivePolicy {keepRecent, archiveDays}`, `DEFAULT_ARCHIVE_POLICY` {10,30}; env `LIBRARY_KEEP_RECENT`, `LIBRARY_ARCHIVE_DAYS`; deps `archive?`.
- archived = finished, non-hidden, rank >= keepRecent (rank among caller's non-hidden finished rows in listing order) AND (undated OR age > days).
- `LibraryList`/`LibraryCounts` gain `archived`; `games` + `counts.finished` exclude archived; `?section=archived` pages.
- Web: `archivedGames()` on pages port, Archived section after Finished, lazy "Show" like Hidden. A user delete reloads archived if it had been loaded.
- No write, no wake.

## Status
- [x] packet, spec (md, 4 features, SCENARIOS), index row, backlog
- [x] red tests (server core/edge/scenarios; web core/edge/scenarios) — written red first, run red locally (not pushed red: pre-push verify)
- [x] green: contracts, online-api (`library-archive.ts`, listing, entry-env, http), web (parse, pages, shell-ui, Lobby, App), infra
- [x] gates: `pnpm verify` green (pre-push). `test:mutation:changed` 100% (213/213, 40 config-ignored; 84.2% if those count as misses). Full-literal extra run at `b97bf98` 96.80% (7 string-literal survivors; title now pinned). `test:mutation:online-api` 80.75% (3133/3880; 60.6% with 1290 ignored); `library-archive.ts` 100% (39/39). No new suppressions.
- [x] self-review: delete now reloads archived (D5); section title pinned; P96 D10 points at P112. A delete *wake* still only drops the one row (listed as a default).
- [x] PR text at `/workspace/conquarrow-notes/pr-p112.md`, awaiting review.

## Commits (on `p112-game-archive`)
- `669e1af` spec and packet
- `4bfebd2` handoff
- `179dcb3` red tests (not pushed red)
- `382430c` green implementation
- `b97bf98` kill mutation survivors (pushed; `upstream` was at `382430c` until this)
- `c39fe52` delete reloads archived; pin title; D10 pointer
- `0b4c591` tests for the delete-reload branches
- (next) handoff + PR text in-repo pointer
