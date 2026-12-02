# P111 handoff — event animations (#124)

> Keep this file current with every commit (a copy is in-repo at
> `docs/design/packets/P111-handoff.md`). Anyone (opencode) can continue from it.

## Goal

Issue #124 / draft `/workspace/conquarrow-notes/issues-draft/07-event-animations.md`.
Design approved by Gilad 2026-12-02 (all four defaults). Implement on branch
`p111-event-animations` (from `upstream/main` `c5278a7`). Push after every
commit: `git push upstream p111-event-animations` (pre-push runs `pnpm verify`;
never `--no-verify`). No PR, no merge, no deploy. PR text goes to
`/workspace/conquarrow-notes/pr-p111.md`, marked awaiting review.

**Status:** review passed; shipping in PR #147. Phone check remains on the backlog.

## Artifacts

- Packet: `docs/design/packets/P111-event-animations.md` (decisions + Gilad's answers).
- Spec: `docs/spec/event-pacing/` (md, core + edge features). Not a protocol
  delivery: no SCENARIOS.md (no HTTP/WS/MCP change).

## Module map (as built)

- `fx/timing.ts` — 1x beats (combat 560/720, closed 520, captured 560, lost 560,
  cut 600, converted 800, vanish 640, caption 1600), offsets captureFill 280 and
  sentry 60 (named), `MAJOR_SEQUENCE_MS` 900, tiers territoryHold 1 / caption 2.
- `fx/present.ts` — `territoryHold` (emitted before each `captureFill` when
  `PresentOptions.step` is given), `caption` kind, `tier1SettleMs`;
  `presentSteps` start = max(min(i*130, 520), previous start + its tier-1 settle).
- `fx/plan.ts` — `scaleMs`, `scaleOverlay`, `scaleOverlays`; re-exports `tier1SettleMs`.
- `fx/catchUp.ts` — `catchUpFor` (sum of spectated gaps > 8000), `effectiveSpeed`
  (max(speed, 2) while active), `NO_CATCH_UP`.
- `fx/caption.ts` — `seatNames` (dedupe `AI (B)`), `captionText`, `captionOverlays`.
- `fx/skip.ts` — `createSkipControl` (burst / toMyTurn, `settle`), `skipOffer`.
- `fx/playbackFx.ts` — `presentPlayback`, `playbackSpeedFor`, `seatLabelOf` (P105
  labels from App refs).
- `botPlayback.ts` — `skip` option. `conversionPlayback.ts` — `stepPlaybackGapMs`
  (scaled, settle-aware), `spectatedStepGapMs`, `spectatedConversion` takes geometry.
- `EventCaption.tsx`, `SkipButton.tsx`, `BoardFx.tsx` `TerritoryHold`, `styles.css`.
- `App.tsx` — call sites only: refs object, `effectiveSpeed`, `catchUpFor` at drain
  start, settle/reset in `finally`, `skip:` in both playbacks, the two components.

## Current step

- [x] Packet updated with Gilad's answers; status approved / in progress.
- [x] Spec `docs/spec/event-pacing/` written (17 core, 16 edge, 12 invariants).
- [x] Red tests `packages/web/test/event-pacing.*.test.ts` (commit `ae1edc9`,
      failed on missing modules).
- [x] Code + amended suites/specs (convert-spent, seat-vanish-fx, won-is-over,
      event-legibility) — commit `c8b8344`; `event-pacing.wiring.test.ts` added.
- [x] Gates: `pnpm verify` green; `test:mutation:changed`
      100% (223/223 detected; ignored 75).
- [x] Self-review: caption vs celebration (fixed), stale Skip after cancel (fixed).
- [x] Review kickback: caption sums only the named pair; camera specs point at
      event-pacing for scaling. Verifier and reviewer passed on `1b2249f`.
- [x] `pr-p111.md` (notes copy), STATUS.md, backlog, work-packets row.
- [ ] Manual phone check (backlog). CI does not render.

## Gate commands

```
export COREPACK_HOME=/home/box/.cache/corepack
pnpm verify
pnpm test:mutation:changed --tests event-pacing,convert-spent,event-legibility,botPlayback,won-is-over,seat-vanish
```

## Review rules (mandatory)

- Green verify plus 100% Stryker is not a review.
- Report the mutation score with and without ignored mutants.
- Zero suppressions, or operand-scoped ones that hold for ALL inputs.
- Visual parts: written manual phone check in the PR body.
- Docs say "awaiting review" until Gilad accepts.
