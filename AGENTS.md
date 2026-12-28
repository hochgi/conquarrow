# conquarrow — shared conventions

Tool-agnostic conventions for this repo. Every developer and every AI coding tool
(Claude Code, Cursor, OpenCode, Codex, …) follows these regardless of IDE. Tool-specific
notes live in each tool's own file (`CLAUDE.md`, `CURSOR.md`, `OPENCODE.md`, …) and import this
one as the shared base.

## What this repo is

A turn-based territorial conquest game played on an arrow tiling — Volfied's
carve-and-enclose loop rebuilt as a deterministic skirmish game. Players advance
**heads** along arrows, leaving **trails**; closing a shape claims everything
inside it, including enemy units and spawner shares.

- **Design source of truth: [`SPEC.md`](./SPEC.md)** at the repo root. It is
  complete for MVP — every structural mechanic is decided. §11 lists the
  remaining tuning constants and the one geometry measurement.
- Architecture decisions: `docs/adr/`.
- Work packets (the unit of delivery): `docs/design/02-work-packets.md`.

## The blinker that matters most: the core is pure

The rules engine is a pure function.

```
apply(state, move) -> state
```

**No `Date.now()`, no `Math.random()`, no I/O, no input mutation — anywhere in
the core.** Not in a helper, not "just for a tiebreak", not behind a flag.

This is not a testing convenience, it is a **product property**. SPEC.md has zero
randomness by design: combat is a deterministic 1:1 exchange (§6.2), spawner timing is
deterministic irregularity (§7), and the whole appeal of the multi-prong bonus and
the accumulator rhythm is that an attentive player can compute them. Determinism
is also what makes replays exact, what lets an AI search, and what makes a
desync impossible in netplay.

Accidental nondeterminism is the single easiest thing for an agent to introduce
here — iteration order over a `Set`, a timestamp in a tiebreak, a shuffled spawn
order. Treat any of it as a defect, not a style issue.

## Never invent a rule

**If a behaviour is not in SPEC.md, it is an open question, not a default.**

SPEC.md §11 is the live list of known gaps. When you hit an undecided behaviour:
add it to §11 and surface it to the human. Do not pick something reasonable and
move on — a plausible invented rule is far more expensive to find later than an
explicit gap, because it looks like it was designed.

This applies to every phase, including the coder. "The test needed it" is a
reason to ask, not a licence to decide.

## SPEC.md states the current design, once

SPEC.md says what the game is **now**. It is not a record of how it got there.

- **No history in the text.** No strikethroughs, no "resolved", "withdrawn",
  "superseded" or "was …" notes, no old wording kept beside the new. When a
  decision changes a rule, rewrite the prose to state the new rule and delete
  the old.
- **History lives in git.** Anyone who needs an earlier version reads the log.
- **Reasoning lives in an ADR** (`docs/adr/`) or in the packet that made the
  change, and only when the *why* is not obvious and would be lost. SPEC.md
  may link it.
- **§11 lists only what is open.** When an item is settled, state the rule in
  the section that owns it and delete the item.
- **Each rule is stated in one place.** Other sections point to it rather than
  restating it. When a decision invalidates prose anywhere, fix it everywhere:
  two sections disagreeing is worse than either one being wrong.
- New gaps still go to §11 (above).

SPEC.md still carries older strikethroughs and notes until
[P86](docs/design/packets/P86-spec-conflict-resolution.md) removes them.
Treat them as stale, and add none.

## Layout — hexagonal, dependencies pointing inward

- **`packages/contracts`** — ports (interfaces) and domain DTOs. The core depends
  on *only* this.
  - `GeometryPort` — the arrow graph: 3-in/3-out adjacency, arrow direction,
    the point lattice, the spawner-vertex lattice, the chord test, and
    `window(centre, radius)` — **the board is unbounded** (SPEC §11 item 4), so
    bounded enumeration is the only kind there is.
  - `RulesPort` — legal moves, `apply`, closure and fill resolution.
  - `EconomyPort` — spawner accrual, carry, reset-on-capture.
- **`packages/rules-core`** — the pure engine behind those ports.
- **`packages/geometry-*`** — pluggable tiling implementations.
- **Adapters at the edges** — renderer, input, AI, persistence, netcode. Never
  referenced from the core. Online handlers live in `packages/online-api/` and
  depend inward on contracts + rules-core.

**Why geometry is pluggable and not just a constant table:** every rule
downstream must be testable against small hand-authored fixture boards with known
adjacency, where a failure is readable, *as well as* against the generated tiling
— same port, two implementations, one set of tests. Any impl that satisfies
`GeometryPort`'s conformance suite is interchangeable.

The port was introduced because SPEC §11 items 1, 5 and 16 were unmeasured
properties of the real tiling. **All three are now resolved** (§2: alternating,
girth 3, one spawner vertex per minimal cycle) and P03 *generates* a board rather
than extracting one. The port stays regardless — readable fixtures earn it on
their own.

## BSSN and the ratchet

**BSSN — Best Simple System for Now**
([Dan North](https://dannorth.net/blog/best-simple-system-for-now/)). *Best*:
no cut corners — the solution you would defend in review. *Simple*: as simple as
possible, and no simpler. *For now*: build what today's packet needs (YAGNI).
BSSN governs every engineering call. Game rules are never BSSN — they come from
SPEC.md or go to §11.

**The ratchet: existing code is context, not precedent.** Every slice you touch
leaves better than you found it.

- Write new code to the layering above, whatever its neighbours do. Fix an
  obvious boundary leak in the slice you are touching when its right home is
  clear.
- Keep cleanup proportional: same slice, no repo-wide redesign. When the right
  home is unclear, make the smallest safe improvement and name what still
  looks wrong.
- Reuse an existing port, adapter, handler or leaf before creating a file. Add
  code only when it lowers net complexity.
- Keep interfaces narrow and deep — few public methods, real behaviour behind
  each. A port is the expensive case: every method on `GeometryPort`,
  `RulesPort` or `EconomyPort` costs every implementation plus a conformance
  case. Grow one with a new named contract; pass-through, renamed, pre-filled
  and boolean-mode-flag variants of an existing method stay out.
- One-caller in-process logic is a private function or pure helper. A real
  external boundary is a thin injected leaf — working in `online-api`, `mcp`
  or `web`, read `.claude/rules/adapter-leaf-dependencies.md`.
- Add an abstraction when it pays today: it removes logic from an entry point,
  isolates I/O, has a second caller now, or makes a test possible now.

Skills that run this: `hotspot-expansion-review` before extending a large
function, `refactor-to-hexagonal` for deliberate layer cleanup, `regression-dog`
to list the behavioural delta afterwards.

## Commands

TypeScript (strict) + Vitest + pnpm workspaces. Landed in P01.

```bash
pnpm verify                      # typecheck && lint && test — before saying you are done
pnpm crap                        # coverage + CRAP report (advisory, not a gate)
pnpm test:mutation:changed       # Stryker on the lines this branch changed, any package — the gate, every change
pnpm test:mutation               # Stryker on all of rules-core (baseline; hours)
pnpm test:mutation:incremental   # same, incremental (baseline only)
pnpm test:mutation:online-api    # Stryker on online-api/src (its own suite only; ~4 min)
```

Also `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:watch`.

**Reproduce known state with commands, not hand-edits.** When a file's target
state exists at a git ref, `git restore --source=<ref> -- <path>`. Reach for
`git mv`, `git revert`, codemods and `pnpm add` over retyping their output.
Hand-edit only what has no canonical source.

Complexity budget is **warn** on `contracts` / `rules-core` / `geometry-*`
(cyclomatic ≤ 12, depth ≤ 4, 80 lines, 5 params). `pnpm verify` still passes.
Boy-scout functions you touch; we will flip to error as hotspots shrink.
CRAP is a hint for under-tested complexity — coverage can hide a god function,
so the eventual gate is raw complexity, not CRAP.

`tsconfig.base.json` is deliberately strict beyond `"strict": true` —
`noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` in particular. Both
are irritating and both are the right trade in a rules engine where an
off-by-one in an adjacency lookup is a silent wrong answer rather than a crash.

**`eslint.config.js` carries the purity guard**: `Date`, `Math.random`,
`performance.now`, `fetch`, `process` and `crypto` are banned inside
`packages/contracts` and `packages/rules-core`. Adapters are exempt — the impure
world is supposed to live there.

That guard catches the loud violations only. It does **not** catch the realistic
ones: iteration over an unordered collection feeding an ordered decision, or a
`sort` whose ties break on identity. Both pass every unit test and surface only
as replay drift, which is why P10 lands early.

## Testing posture

Three layers, each catching a different class of defect:

1. **Component tests, one per Gherkin scenario**, bound with `feature()` from
   `@conquarrow/spec-bind` (one Vitest test, not a step runner), written against
   the *ports* so any implementation satisfies them. This is the default and the bulk.
2. **Property tests for the invariants SPEC.md already states.** The design
   conversation produced an unusual number of hard, checkable invariants — graph
   balance, girth, strong connectivity, head conservation, even-odd fill
   correctness, accumulator conservation under carry. See the
   `rules-invariants` skill; these are cheap to write and catch whole categories
   of rule bug at once.
3. **Replay fixtures.** A match is an initial state plus an ordered list of moves.
   Because the core is pure, a replay reproduces the final state exactly. A
   golden replay covers an enormous rules surface per line of test code, and any
   accidental nondeterminism shows up immediately as a replay mismatch.

Those three layers are **committed Vitest**, written against ports. They are the
spec-to-ship contract.

A fourth layer, also committed, probes the **I/O edges**: `@hochgi/test-kit` (core `createRig`),
`@hochgi/test-kit-s3` (`createProbedS3Adapter` — a real `S3Client` over an
in-memory backing) and `@hochgi/test-kit-mock` (`createProbedMock<T>`). Public
npm, MIT. Use them **only at I/O edges** — `packages/online-api` today, as
devDependencies only; `packages/web` only if it grows an
injected I/O boundary. **Never** in `packages/contracts`, `packages/rules-core`
or `packages/geometry-*`: the core has no I/O to probe, and ESLint plus the P68
invariants test enforce it. Kit tests are ordinary committed Vitest with the
usual suffixes (`*.core|edge-cases|invariants|replay.test.ts`, rig factory in
`*.support.ts`); the `*.kit.test.ts` suffix is retired. See the
`component-testing` skill.

Stryker runs on **every** change: `pnpm test:mutation:changed` mutates only
the changed lines in any package and runs only the tests that reach them. It
fails on a survivor, a no-coverage mutant, or nothing to mutate. The
whole-package configs (`pnpm test:mutation` for `rules-core`,
`pnpm test:mutation:online-api` for `online-api`) are baselines
(`break: null`). See the `mutation-testing` skill.

## The spec→ship workflow

Take one work packet all the way to a merged PR through **five phases**. Do not
stop for a human thumbs-up between them. The live pipeline is the OpenCode
command [`.opencode/command/spec-to-ship.md`](.opencode/command/spec-to-ship.md).
Pins are in `OPENCODE.md` and `.claude/agents/`. Spec and review are the strong
tier (`xhigh` / opus). Test-author and coder are the middle tier (`high` /
sonnet). The verifier is the cheap tier (`openrouter/openrouter/free` / haiku)
and does not review code or escapes. Never a `#` suffix. SuperGrok via
`/connect`. Do not put an `XAI_API_KEY` in the repo.

1. **spec-author** (main thread, strong tier) drives `write-spec`. A protocol
   delivery (HTTP, WebSocket, MCP, OAuth, or any request/response between
   processes) also gets `docs/spec/<feature>/SCENARIOS.md` — one
   `sequenceDiagram` per flow, participants the doors and leaf seams. An
   `alt`, `opt`, or `par` is another path. Escape `;` as `#59;`.
2. **test-author** (middle tier) drives `write-failing-tests`. Gherkin is bound
   with `@conquarrow/spec-bind`. Each diagram is a `describe` titled with its
   `##` heading, and one `it` per branch, probed at the Goldilocks seam. A
   scripted fetch is not that test.
3. **coder** (middle tier) drives `code-to-green`. The component keeps the rule.
4. **verifier** (read-only, cheap tier) re-runs `pnpm verify` and the mutation
   command the patch's files require. Exit codes only. It does not judge
   survivors or read escapes.
5. **reviewer** (read-only, strong tier) drives `review-changes`, including
   whether an escape that exists to make a gate green is justified. Then the
   orchestrator opens the PR and squash-merges to `hochgi/conquarrow` once CI
   is green. The same PR updates [`docs/design/backlog.md`](docs/design/backlog.md).

Re-run the gate after every phase. A subagent's "green" is a hypothesis.
Halt only for a SPEC.md game-rule gap, a substantial unexpected cost, or a big
behavioural shift. Online/infra BSSN: decide, write it down, continue.
Do not collapse phases. Do not invent a game rule. Never push `shalevhoch`.
Never push `main`. The only landing is `gh pr merge --squash` after CI is green.
A local squash pushed to `main` is not a merge. If `gh` is not authenticated,
stop and ask. Do not land the change another way.

**How this differs from cycle-processing:** there, phase 1's input was a
high-level spec living outside the repo. Here **SPEC.md is already that document**
and it is unusually complete. Phase 1's input is therefore a *work packet* — a
scoped slice of SPEC.md — and the spec-author's job is narrower and sharper:
turn decided prose into executable scenarios, and interrogate the packet for the
gaps SPEC §11 admits to. Fewer product questions, more precision questions.

## Vocabulary — use these words exactly

The spec's terms are load-bearing; synonyms cause real confusion because several
of these are near-misses for each other.

| Term | Means |
|---|---|
| **arrow** | one tile; a node in the movement graph |
| **grain** | the direction an arrow points; movement always follows it |
| **point** | a movement junction, 3 arrows in and 3 out; where crossings and combat resolve |
| **vertex** | a pinwheel centre bordered by 3 arrows; where specials live; *never occupied* |
| **head** | one unit; also one life |
| **stack** | merged heads on one arrow; stack size **is** lives |
| **sentry** | heads a player *chose* to leave on a trail; discretionary — any one is a firebreak against a cut; its size matters only for contact combat (§6.1, P12) |
| **trail** | the path a head leaves; a **set** of arrows — no order, no memory, not a tree |
| **anchor** | what holds a trail live. **Territory grade**: the stretch leaves a point a clean territory feeder feeds; its heads resist conversion and may step onto enemy land. **Stack grade**: live and drivable, and still claims when driven home (§7), but protects nobody from conversion |
| **cut** | an enemy crossing your trail |
| **evaporation** | the destruction a cut causes, running **both** ways from the cut point |
| **front** | one advancing edge of an evaporation; destroys trail, **never heads**; halts **per arrow** (the first arrow holding the victim's heads), never per point |
| **firebreak** | an arrow holding the victim's heads — the front halts there and the stack survives untouched (§6.1, P12) |
| **region** | trail between two firebreaks, or a firebreak and territory; what one cut destroys |
| **crossover** | a point one trail runs through more than once; a join followed by a split, **all ins feeding all outs**. Costs an anchor either side |
| **crossing** | traversing a point another trail passes through |
| **chord test** | the interleave-or-coincide rule that decides whether a traversal is a crossing; a point presents `i × o` chords |
| **closure** | departing your territory and landing back on it; claims the enclosed region |
| **land bridge** | a closure that encloses nothing, so the path itself becomes thin territory |
| **pincer** | a forked trail whose two arms both land, taking the ground between |
| **territory** | closed ground; free, trail-less, safe movement |
| **spawner** | the only special in MVP; sits on a vertex |
| **force** | a spawner's rate *f*, a fraction ≤ 1/3 |
| **share** | one of the 3 arrows bordering a spawner |
| **accumulator** | per-arrow production counter; carries remainder, resets on capture |

Reserved but **not** MVP: *island* (setup-only concept, Appendix A), *forge*,
*armory*, *gate*, *anvil*.
