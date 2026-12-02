# P111 handoff — event animations (#124), design only

> Keep this file current with every commit (a copy is in-repo at
> `docs/design/packets/P111-handoff.md`). Anyone (opencode) can continue from it.

## Goal

Issue #124 / draft `/workspace/conquarrow-notes/issues-draft/07-event-animations.md`:
conversions, battles, encirclements and cuts play faster than a human can follow
now that every seat replays (P94). Write a **design proposal only**. Gilad must
OK or tweak it before any implementation. Branch `p111-event-animations` from
`upstream/main` `c5278a7` (P110, merged as #146). Push after every commit:
`git push upstream p111-event-animations`. No PR, no merge, no deploy.

## Scope, in order

1. **This commit — design.** Packet
   `docs/design/packets/P111-event-animations.md` (copy at
   `/workspace/conquarrow-notes/p111-design.md`). Inventory of current fx
   timings from code, proposed timing and sequencing, highlights, speed
   control, own vs spectated vs catch-up, tests, and at most four open
   questions with defaults.
2. **After Gilad OKs — implement** (not started). Pure `fx/plan.ts` (or
   equivalent), captions helper, territory hold, scale FX by the existing
   `playbackSpeed`, in-replay Skip, catch-up policy. Then red tests, code,
   review, gates. Phone check is mandatory (web has no DOM tests).
3. Docs say "awaiting review" until he accepts. Then
   `/workspace/conquarrow-notes/pr-p111.md`, STATUS, backlog.

## Decisions (draft, pending Gilad)

See the packet. Short form:

- D1. Keep the metaphors and causal offsets. Lengthen tier-1 beats (combat
  560/720, loop 520, fill 560, cut 600, convert 800, vanish 640). Spectated
  gap = max(ordinary 400, that step's tier-1 settle). Conversion gap scales
  with speed. Routine durations unchanged.
- D2. Board still renders `after`. A previous-colour hold covers claimed
  cells until the fill reaches them.
- D3. Keep today's anchors and combat `−N`. One HUD caption on major events
  (Q3, default yes).
- D4. Keep the Settings slider (`0.5`–`3`, `conquarrow:prefs`). It also
  scales FX. Add Skip on the board during replay.
- D5. Own human turns: 1× FX, input ungated, slider does not apply. Spectated
  (local heuristic/BYOK, online others): serial, scaled, Skip on. Catch-up:
  auto 2× if the burst to your seat would exceed 8 s; Skip to my turn always
  available.
- D6. Resolver stays the only source of events. Pin the move-333 cut case in
  `event-legibility.*`.

Never hardcode balance values; these numbers are presentation constants.

## Current step

- [x] Fetch `upstream/main`, branch `p111-event-animations` from `c5278a7`.
- [x] Read `packages/web/src/fx/*`, `game-events.ts`, the P107 resolver, the
      P48 slider / `groupTiming` / `conversionPlayback`, P49 replay drain.
- [x] Write the design packet + this handoff (notes + in-repo). Index row and
      backlog pointer.
- [ ] Gilad reviews the four open questions (and any duration tweaks).
- [ ] Only then: spec (Gherkin + EARS; no SCENARIOS.md — not a protocol
      packet), red tests, implementation, gates, phone check, pr-p111.md.

**Status:** design awaiting Gilad's review.

## Gate commands (for the implementation phase; design-only still runs verify on push)

```
export COREPACK_HOME=/home/box/.cache/corepack
pnpm verify                      # typecheck + lint + tests (pre-push hook runs it too)
pnpm test:mutation:changed       # 100% on changed lines, or justified operand-scoped suppressions
# pnpm test:mutation:online-api  # only if online-api source changes (it should not)
```

Pre-push hook re-runs verify (~7 min). Never `--no-verify`.

## Review rules (mandatory, once there is code)

- Green verify plus 100% Stryker is not a review.
- Report the mutation score with and without ignored mutants.
- Zero suppressions, or justified operand-scoped ones that hold for ALL inputs.
- Visual parts: written manual phone check in the PR body, not a DOM test.
- Docs say "awaiting review" until Gilad accepts.
