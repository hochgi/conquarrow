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
- Web: `archivedGames()` on pages port, Archived section after Finished, lazy "Show" like Hidden.
- No write, no wake.

## Status
- [x] packet, spec (md, 4 features, SCENARIOS), index row, backlog
- [x] red tests (server core/edge/scenarios; web core/edge/scenarios) — written red first, run red locally (not pushed red: pre-push verify)
- [x] green: contracts, online-api (library-archive.ts, listing, entry-env, http), web (parse, pages, shell-ui, Lobby, App), infra; `pnpm verify` green
- [ ] gates: verify, test:mutation:changed, test:mutation:online-api
- [ ] self-review, PR text
