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

**Status:** approved design, implementation in progress.

## Artifacts

- Packet: `docs/design/packets/P111-event-animations.md` (decisions + Gilad's answers).
- Spec: `docs/spec/event-pacing/` (md, core + edge features). Not a protocol
  delivery: no SCENARIOS.md (no HTTP/WS/MCP change).

## Plan (module map)

- `fx/timing.ts` — new 1x beats (combat 560/720, closed 520, captured 560,
  lost 560, cut 600, converted 800, vanish 640, captureFill offset 280,
  sentry offset 60 named, caption 1600), `MAJOR_SEQUENCE_MS` 900, tiers for
  `territoryHold` (1) and `caption` (2).
- `fx/present.ts` — `territoryHold` overlay (needs the step: before look,
  after groups), batch step offsets wait for earlier tier-1 settle.
- `fx/plan.ts` (new, pure) — `scaleOverlays`, `tier1SettleMs`,
  `effectiveSpeed`, `catchUpFor` (threshold 8000, speed 2), `NO_CATCH_UP`.
- `fx/caption.ts` (new, pure) — `captionText`, `captionOverlays`, label dedupe.
- `fx/skip.ts` (new, pure) — `createSkipControl`, `skipOffer`.
- `fx/playbackFx.ts` (new) — `presentPlayback(steps, options, refs, before)`
  glue App calls from `pushFx`; `captionLabel` via `labelForSeat`.
- `botPlayback.ts` — `applyMovesSequentially` takes `skip`.
- `conversionPlayback.ts` — gap scales; spectated gap = max(base, tier-1 settle).
- `EventCaption.tsx`, `SkipButton.tsx` (no hooks; SSR-tested), `BoardFx.tsx`
  `TerritoryHold`, `styles.css`.
- `App.tsx` — call sites only (refs object, effective speed, catch-up on
  drain start, skip settle in finally blocks, render the two components).

## Current step

- [x] Packet updated with Gilad's answers; status approved / in progress.
- [x] Spec `docs/spec/event-pacing/` written (16 core, 16 edge, 12 invariants).
- [ ] Red tests `packages/web/test/event-pacing.*.test.ts` (+ support).
- [ ] Code (modules above), existing suites updated where P111 amends them
      (convert-spent 700 → 800 and scaled gap; event-legibility budgets).
- [ ] Gates: `pnpm verify`, `pnpm test:mutation:changed` (report with and
      without ignored mutants; suppressions only as invariants).
- [ ] Self-review, pr-p111.md, STATUS.md, backlog.

## Gate commands

```
export COREPACK_HOME=/home/box/.cache/corepack
pnpm verify
pnpm test:mutation:changed --tests event-pacing,convert-spent,event-legibility,botPlayback
```

## Review rules (mandatory)

- Green verify plus 100% Stryker is not a review.
- Report the mutation score with and without ignored mutants.
- Zero suppressions, or operand-scoped ones that hold for ALL inputs.
- Visual parts: written manual phone check in the PR body.
- Docs say "awaiting review" until Gilad accepts.
