/**
 * Construction faults, one by one. Each board's message is the exact fault list
 * the validator throws, in order, joined by `'; '`. A substring check stays green
 * when a fault is duplicated or when a second sentence still contains the fragment.
 *
 * @see docs/spec/fixtures/fixtures.edge-cases.feature
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation } from '@conquarrow/contracts';
import { MINIMAL, makeFixture } from '../src/index';
import type { BoardDescription } from '../src/index';

const withRotations = (
  overrides: Readonly<Record<string, readonly string[]>>,
  omit?: string,
): BoardDescription => {
  const rotations: Record<string, readonly string[]> = {};
  for (const [label, arrows] of Object.entries(MINIMAL.rotations)) {
    if (label !== omit) rotations[label] = arrows;
  }
  for (const [label, arrows] of Object.entries(overrides)) rotations[label] = arrows;
  return { name: 'faulty', rotations };
};

const messageOf = (board: BoardDescription): string => {
  try {
    makeFixture(board);
  } catch (error) {
    expect(error).toBeInstanceOf(ContractViolation);
    return (error as Error).message;
  }
  throw new Error('expected construction to throw');
};

const lists = (label: string, count: number): string =>
  `point ${label} lists ${String(count)} arrows (expected 6)`;

const alternation = (label: string): string =>
  `point ${label}'s in-arrows and out-arrows do not alternate around its six slots`;

const dangling = (spec: string): string =>
  `arrow ${spec} is referenced but not declared at both endpoints (dangling identifier)`;

const selfLoop = (spec: string, point: string): string =>
  `arrow ${spec} is a self-loop (origin and target are both ${point})`;

const notEndpoint = (spec: string, point: string): string =>
  `arrow ${spec} appears at point ${point}, which is not one of its endpoints`;

const undeclared = (spec: string, point: string): string =>
  `arrow ${spec} names undeclared point ${point} (origin or target is not a declared point)`;

const neverDeclared = (point: string): string => `point ${point} is referenced but never declared`;

const parallel = (from: string, to: string): string =>
  `duplicated ordered pair ${from}->${to} (parallel arrows, e.g. ${from}>${to})`;

const cycle = (from: string, to: string): string =>
  `arrows ${from}>${to} and ${to}>${from} form a directed 2-cycle`;

const liesOn = (label: string, count: number): string =>
  `point ${label} lies on ${String(count)} minimal cycles/triangles (expected 6)`;

const borders = (spec: string, count: number): string =>
  `arrow ${spec} borders ${String(count)} minimal cycles/triangles (expected 2); a cycle cannot carry exactly one derived vertex when incidence does not close`;

interface Case {
  readonly name: string;
  readonly board: BoardDescription;
  readonly faults: readonly string[];
}

const CASES: readonly Case[] = [
  {
    name: 'a point with five arrows',
    board: withRotations({ '3': ['3>4', '1>3', '3>0', '2>3', '3>5'] }),
    faults: [lists('3', 5), dangling('6>3')],
  },
  {
    // Adjacent outs, but not six slots — alternation is not reported. A check
    // that no longer skips a short rotation would add that fault.
    name: 'five arrows with two outs side by side',
    board: withRotations({ '3': ['3>4', '3>0', '1>3', '2>3', '3>5'] }),
    faults: [lists('3', 5), dangling('6>3')],
  },
  {
    name: 'two out-arrows side by side',
    board: withRotations({ '3': ['3>4', '3>0', '1>3', '2>3', '3>5', '6>3'] }),
    faults: [alternation('3')],
  },
  {
    // 1>2 is not an endpoint of 0, and it sits in an out slot. Classifying it
    // as an out-arrow would make the six slots alternate, and the fault would vanish.
    name: 'a non-endpoint arrow sitting in an out slot',
    board: withRotations({ '0': ['1>2', '3>0', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [notEndpoint('1>2', '0'), parallel('1', '2'), alternation('0'), dangling('0>1')],
  },
  {
    // Same arrow in an in slot. Classifying it as an in-arrow would alternate.
    name: 'a non-endpoint arrow sitting in an in slot',
    board: withRotations({ '0': ['0>1', '1>2', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [notEndpoint('1>2', '0'), parallel('1', '2'), alternation('0'), dangling('3>0')],
  },
  {
    // A self-loop is neither in nor out. In an out slot, calling it an out-arrow alternates.
    name: 'a self-loop sitting in an out slot',
    board: withRotations({ '0': ['0>0', '3>0', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [selfLoop('0>0', '0'), alternation('0'), dangling('0>1')],
  },
  {
    // In an in slot, calling the self-loop an in-arrow alternates.
    name: 'a self-loop sitting in an in slot',
    board: withRotations({ '0': ['0>1', '0>0', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [selfLoop('0>0', '0'), alternation('0'), dangling('3>0')],
  },
  {
    // Listed only at a point that is not the loop. The dangling check must not
    // also name it — a self-loop is skipped before that sentence.
    name: 'a self-loop listed only at another point',
    board: withRotations({ '1': ['0>0', '0>1', '1>5', '4>1', '1>3', '6>1'] }),
    faults: [selfLoop('0>0', '0'), notEndpoint('0>0', '1'), alternation('1'), dangling('1>2')],
  },
  {
    name: 'an arrow into a point that does not exist',
    board: withRotations({ '0': ['0>8', '3>0', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [undeclared('0>8', '8'), dangling('0>1'), neverDeclared('8')],
  },
  {
    name: 'an arrow out of a point that does not exist',
    board: withRotations({ '0': ['0>1', '8>0', '0>4', '5>0', '0>2', '6>0'] }),
    faults: [undeclared('8>0', '8'), dangling('3>0'), neverDeclared('8')],
  },
  {
    name: 'a point that is never declared',
    board: withRotations({}, '6'),
    faults: [
      undeclared('6>0', '6'),
      undeclared('6>1', '6'),
      undeclared('2>6', '6'),
      undeclared('6>3', '6'),
      undeclared('4>6', '6'),
      undeclared('5>6', '6'),
      neverDeclared('6'),
    ],
  },
  {
    name: 'a parallel arrow',
    board: withRotations({ '0': ['0>1', '3>0', '0>1', '5>0', '0>2', '6>0'] }),
    faults: [parallel('0', '1'), dangling('0>4')],
  },
  {
    name: 'a directed 2-cycle',
    board: withRotations({
      '0': ['0>1', '3>0', '0>4', '1>0', '0>2', '6>0'],
      '1': ['1>2', '0>1', '1>0', '4>1', '1>3', '6>1'],
    }),
    faults: [cycle('0', '1'), dangling('1>5'), dangling('5>0')],
  },
  {
    // Single-character labels make slice(sep - 2) equal slice(sep + 2) on `a->b`.
    // Two-character labels make the reverse-pair parse wrong, so the cycle sentence
    // changes or disappears. Reporting the cycle from both sides would add a second sentence.
    name: 'a directed 2-cycle between two-character labels',
    board: {
      name: 'faulty',
      rotations: {
        aa: ['aa>bb', 'bb>aa', 'aa>bb', 'bb>aa', 'aa>bb', 'bb>aa'],
        bb: ['bb>aa', 'aa>bb', 'bb>aa', 'aa>bb', 'bb>aa', 'aa>bb'],
      },
    },
    faults: [parallel('aa', 'bb'), parallel('bb', 'aa'), cycle('aa', 'bb')],
  },
  ...['>1', '0>', '0>1>2', '01', '>'].map(
    (spec): Case => ({
      name: `the malformed arrow name "${spec}"`,
      board: withRotations({ '0': [spec, '3>0', '0>4', '5>0', '0>2', '6>0'] }),
      faults: [`point 0 names malformed arrow ${spec}`, alternation('0'), dangling('0>1')],
    }),
  ),
  {
    name: 'several faults at once',
    board: withRotations({
      '0': ['0>0', '3>0', '0>1', '5>0', '0>2', '6>0'],
      '3': ['3>4', '1>3', '3>0', '2>3', '3>5'],
    }),
    faults: [lists('3', 5), selfLoop('0>0', '0'), alternation('0'), dangling('0>4'), dangling('6>3')],
  },
  {
    // 3-in/3-out and alternating, so only the derived-lattice faults fire.
    // The point sentences do not name the arrow; dropping the arrow sentence
    // must fail even though a point sentence still says "cycles".
    name: 'an arrow on other than two minimal cycles',
    board: {
      name: 'bad-cycle-vertex',
      rotations: {
        '0': ['0>6', '1>0', '0>7', '3>0', '0>5', '4>0'],
        '1': ['1>2', '3>1', '1>0', '5>1', '1>6', '7>1'],
        '2': ['2>3', '1>2', '2>5', '4>2', '2>7', '6>2'],
        '3': ['3>0', '2>3', '3>1', '5>3', '3>4', '7>3'],
        '4': ['4>5', '3>4', '4>2', '6>4', '4>0', '7>4'],
        '5': ['5>6', '0>5', '5>3', '2>5', '5>1', '4>5'],
        '6': ['6>7', '0>6', '6>4', '1>6', '6>2', '5>6'],
        '7': ['7>4', '0>7', '7>1', '2>7', '7>3', '6>7'],
      },
    },
    faults: [
      liesOn('3', 5),
      liesOn('6', 4),
      borders('0>6', 1),
      borders('0>7', 3),
      borders('1>2', 3),
      borders('3>1', 1),
      borders('1>6', 1),
      borders('7>1', 3),
      borders('6>2', 1),
      borders('7>3', 1),
      borders('6>7', 1),
    ],
  },
];

describe('each construction fault is named, and only the faults the board has', () => {
  it.each(CASES)('$name', ({ board, faults }) => {
    expect(messageOf(board)).toBe(faults.join('; '));
  });

  it('accepts the authored boards', () => {
    expect(() => makeFixture(MINIMAL)).not.toThrow();
  });
});
