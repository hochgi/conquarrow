---
name: spec-to-ship
description: >-
  Orchestrator overview of the 5-phase delivery pipeline for conquarrow:
  spec-author → test-author → coder → verifier → reviewer → PR. No human
  gate between phases. A protocol delivery's diagram paths are probed
  component tests. Escalate only for unexpected cost, a big behavioral
  shift, or a SPEC.md game-rule gap.
---

# Spec-to-Ship (multi-agent pipeline)

The delivery workflow for every non-trivial change in conquarrow. It exists
because plausible-looking-but-wrong code is the dominant failure mode in
agent-driven development. The loop kills it by forcing the design conversation
before tests, tests before code, and a coherence check after.

There is **no human gate** between phases. The orchestrator runs them. The
human is reached only for a **substantial unexpected cost**, a **big behavioral
shift** versus SPEC.md / ADR 0002 / a shipped packet, or a **SPEC.md game-rule
gap**. Online/infra BSSN: decide, write it down, continue.

## The particular failure mode this repo has

Most repos risk an agent writing *bad* code. This one risks an agent writing
**good code implementing a rule nobody chose.**

`SPEC.md` is unusually complete — every structural mechanic was argued to a
conclusion, and many of those conclusions are counter-intuitive: forward-only
evaporation, unanchored trails claiming nothing, closure requiring departure
*and* landing, an accumulator that carries a remainder but resets on capture.
Each has a plausible alternative that an agent will reach for naturally, and each
alternative produces a game that compiles, passes hand-written tests, and is
quietly the wrong game.

So the **phases** are not ceremony. A wrong *game* rule is still expensive if it
lands in tests. **Do not invent a game rule.** If SPEC.md §11 is silent, escalate.
Online packets live in ADR 0002; reason those yourself.

## The five phases

```
  PHASE 1 — SPEC             spec-author (main thread, variant xhigh)
    packet → Gherkin .feature + mermaid + EARS
    a protocol also → SCENARIOS.md (one sequenceDiagram per flow)
    skill: write-spec
  PHASE 2 — RED              test-author (grok-4.7 high / sonnet)
    feature() from @conquarrow/spec-bind — one Vitest it per scenario
    property tests, skeletons — red
    each diagram: describe titled with the ## heading, one it per branch
    a test-kit component test at the Goldilocks seam. A scripted fetch is not that test.
  PHASE 3 — GREEN            coder (grok-4.7 high / sonnet)
    implement behind the ports, keep the core pure
    the component keeps the rule; do not widen the probed leaf
    do not add an escape to make a gate green
  PHASE 4 — VERIFY           verifier (read-only, openrouter/free / haiku)
    pnpm verify, plus pnpm test:mutation:changed on EVERY change
    (scoped to the changed lines; nothing to mutate = fail)
    exit codes and printed survivors only. Does not read escapes.
    survivors → test-author. No judgment. No CRAP gate.
    skill: verify-changes
  PHASE 5 — REVIEW           reviewer (read-only, grok-4.7 xhigh / opus)
    spec↔tests↔code, purity, boundaries
    every diagram has a describe, every branch an it
    any escape that exists to make a gate green — judgment, not a list
  SHIP — orchestrator
    PR on hochgi/conquarrow → CI green → squash-merge
```

Do not collapse phases. Do not wait for a thumbs-up between them.

**Nobody grades their own homework.** The coder's goal is green. Phases 4 and 5
cannot edit files. Phase 4 makes no judgment and does not read escapes.
Phase 5 judges them, so it runs last. A justification is an invariant that
holds for every input. "So the gate passes" is not one. Re-run the gate after
every phase. A subagent's "green" is a hypothesis.

The live command is `.opencode/command/spec-to-ship.md`. Pins are in
`OPENCODE.md` and `.claude/agents/`. Spec and review are the strong tier.
Test-author and coder are the middle tier. The verifier is
`openrouter/openrouter/free` on OpenCode and `haiku` on Claude. Never a `#`
suffix.

## Context is handed off through artifacts, not chat

Each phase's output — the spec files, the red suite, the diff, the review — is
the durable interface to the next phase. Write for an agent that does not share
your context window. A phase that resolved an ambiguity must write the
resolution into `SPEC.md` (game) or the packet spec / ADR (online), not just
into its report.

## Where phase 1 differs from a normal spec phase

`SPEC.md` already says what to build. Phase 1 **translates** decided prose into
executable scenarios and **interrogates** §11. Precision questions you can
answer from the packet, ADR, or BSSN: answer them and record the answer. Do not
ask the human those.

## Escalate (only)

- Substantial unexpected cost (new always-on AWS, paid Google beyond GIS, …).
- Big behavioral shift versus SPEC.md, ADR 0002, or a shipped packet.
- SPEC.md game-rule gap — add to §11 and ask; do not pick a default.

## Ship loop

1. Push the feature branch to `hochgi/conquarrow` only. Never push `shalevhoch`.
   Never push `main`.
2. Open the PR with `gh`; body starts with `🤖: `.
3. Squash-merge with `gh pr merge --squash` when CI is green, unless an
   escalate item appeared. A local squash pushed to `main` is not a merge.
   If `gh` is not authenticated, stop and ask. Do not land the change another
   way. OpenCode auth is in `OPENCODE.md`.

## When NOT to run the full pipeline

Typo fixes, doc-only changes, mechanical refactors with no observable delta,
dependency bumps, and **tooling/harness packets** skip the pipeline — ship
with a one-line scope note. Everything that touches the rules
engine, or an online adapter's observable behaviour, runs the pipeline.

**Committed tests are the pipeline.** Phase 2 binds each Gherkin scenario with
`feature()` from `@conquarrow/spec-bind` and writes Vitest against ports. A
protocol delivery also writes one `describe` per diagram, titled with the `##`
heading, and one `@hochgi/test-kit` `it` per branch, including every `alt`,
`opt`, and `par`. Probe the leaf.
The component keeps the rule. Assert order, method, path, and the visible
outcome. A scripted fetch that calls the same functions is not that test.
Never in `contracts`, `rules-core`, or `geometry-*`. Web may use it only at an
injected I/O boundary, as the session-expired HTTP door does
(`docs/spec/session-expired/SCENARIOS.md`,
`packages/web/test/session-expired.scenarios.test.ts`). Synchronous leaves
(GIS `prompt`, the session store) stay real or counted fakes. See
`component-testing`.

## References

- Command: `.opencode/command/spec-to-ship.md` (the Claude file points here)
- Agents: `.opencode/agent/{spec-author,test-author,coder,verifier,reviewer}.md`
  (Claude's `.claude/agents/` are the model pins and follow these files)
- Phase skills: `write-spec`, `write-failing-tests`, `code-to-green`,
  `verify-changes`, `review-changes`
- Support skills: `rules-invariants`, `engineering-principles`, `mutation-testing`, `component-testing`
- Design source of truth: `SPEC.md` (game); `docs/adr/0002-cheap-async-online.md` (online)
- Packet index: `docs/design/02-work-packets.md`
