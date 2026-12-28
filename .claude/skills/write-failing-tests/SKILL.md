---
name: write-failing-tests
description: Turn a conquarrow spec into a red suite — feature() from @conquarrow/spec-bind binds one Vitest test per Gherkin scenario, one describe per SCENARIOS.md diagram and one it per branch, property tests per EARS invariant, replay fixtures for turn flow, plus compiling skeletons. Use as phase 2 of spec-to-ship.
---

# write-failing-tests — approved spec → red suite

You are the **test-author** phase. You run after phase 1 wrote the spec. Your
output is a suite that fails for the *right* reasons and a set of skeletons
thin enough that nobody mistakes them for an implementation.

## What you produce

1. **One `describe` per `SCENARIOS.md` diagram, one `it` per branch.** The
   `describe` title is the `##` heading, verbatim. One `it` for the path with
   no branch, and one per `alt`, `opt`, and `par`, titled after that branch.
   Two branches in one `it` is not covered. This is not optional when the file
   exists, and a protocol packet without the file goes back to phase 1. Probe
   the leaf.
   The component keeps the rule. Assert the messages the diagram shows: order,
   method, path, and the visible outcome. Program every `send` before the When,
   or the mock parks. One rig per test, closed in `afterEach`. Write the leaf
   interfaces and no implementation. Do not probe the SDK, and do not probe a
   service that owns the rule. A scripted fetch that calls the same functions
   is not this test — Gherkin does not cover a diagram path. Synchronous leaves
   (GIS `prompt`, the session store) stay real or counted fakes; the kit
   rejects sync methods. The example is
   `packages/web/test/session-expired.scenarios.test.ts`: component
   `createOnlineHost`, leaf `PagesApi.send`. That file is the probe seam.
    Its `describe` titles predate this rule; a file you write or edit uses the
    `##` heading. Follow `component-testing`.
2. **One Vitest test per Gherkin scenario**, bound with `feature()` from
   `@conquarrow/spec-bind` (`packages/spec-bind/feature.ts`, not under `src`,
   so the mutation gate does not mutate the binder). The call is
   `scenario('<Rule> › <Scenario>', body)`.
   A missing, unknown, or double-bound title throws `UnboundFeature` and prints
   a stub. An Examples row is its own `it`; the body receives the row. Write
   the body only. Do not use cucumber-js or a step runner: Stryker re-runs
   only the Vitest test that covered the mutant, so a `Then` step in its own
   test never re-runs. `Background` is not a test; each body sets it up. A
   feature this phase does not edit stays as it is. When you edit an unbound
   scenario file, bind that file before you finish. Add
   `@conquarrow/spec-bind` as a devDependency of the package whose tests bind.
   Written against the ports in `packages/contracts` — never against a concrete
   geometry, renderer, or store, except at an
   I/O edge where the adapter *is* the component under test (`component-testing`).
   A second implementation of the port must be able to satisfy the same test.
   **Runner is Vitest.** At an I/O edge (`packages/online-api`) a component test
   may probe the seam with `@hochgi/test-kit*` — follow `component-testing` for
   the boundary choice, rig lifecycle and failure injection. **Never** in
   `contracts`, `rules-core` or `geometry-*`; a core test that "needs a probe"
   means the design leaked I/O into the core.
3. **A property test per EARS invariant**, where it is expressible as one. Most
   of this spec's invariants are. See `rules-invariants` for the catalogue.
4. **A replay fixture** whenever the packet touches turn flow — initial state
   plus an ordered move list, asserted to reproduce an exact final state.
5. **Minimal skeletons** so the suite compiles: signatures and types only, no
   logic, strict, no `any`. A skeleton that accidentally implements something is
   a phase-3 bug planted in phase 2.

## Fixture boards

Test against small hand-authored boards with known adjacency, not the real
tiling, which is **unbounded** (SPEC §11 item 4) and so cannot be enumerated,
printed or diffed whole:

- `minimal` — the 7-point board (`K₇`); the conformance witness and anything about a single point's neighbourhood
- `spacious` — the 8-point board, undirected diameter 2; the smallest conformant board that can express "not adjacent" or "outside the window"

Readable failures, instant runs, and they keep passing unchanged when generated
geometry lands behind the same port.

## Red for the right reason

Run the suite and **read the failures**. Each new test must fail because the
behaviour is missing — not because:

- it does not compile,
- a fixture is malformed,
- an assertion is comparing the wrong shape,
- or the port signature is wrong.

A test that is red for a setup reason will go green in phase 3 without the
behaviour ever being implemented. Verify each one individually; do not eyeball a
wall of red and call it done.

## Assert on behaviour, not on shape

`Then` steps came from the spec as observable behaviour — keep them that way.
Assert "player A holds the three arrows bordering vertex v" rather than
"`state.territory.byArrow` has these keys." Internal shape is phase 3's business
and will change under refactor; a test coupled to it will be weakened rather
than fixed.

## When you must stop

If a scenario cannot be tested without knowing a behaviour the spec does not
state, **do not pick one.** Report it as a blocking gap and hand back to phase 1.
Inventing it here is worse than inventing it in phase 3, because the invented
rule now arrives wearing the authority of a test.

## Gate

Stop when the suite is red. Report: bound scenario titles, `diagram → branch →
it title` for each diagram, invariants encoded as properties, replay fixtures
added, and confirmation that each failure was individually checked.
