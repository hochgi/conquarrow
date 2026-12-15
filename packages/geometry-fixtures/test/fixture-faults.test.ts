/**
 * Construction faults, one by one: each single-edit board must report the fault it
 * has (worded as the validator words it) and must not report faults it does not have.
 * The loci checks in edge-cases.test.ts only look for a substring anywhere in the message.
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation } from '@conquarrow/contracts';
import { MINIMAL, makeFixture } from '../src/index';
import type { BoardDescription } from '../src/index';

const withRotations = (overrides: Readonly<Record<string, readonly string[]>>, omit?: string): BoardDescription => {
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

type FaultKind =
  | 'lists'
  | 'malformed arrow'
  | 'self-loop'
  | 'undeclared point'
  | 'not one of its endpoints'
  | 'duplicated ordered pair'
  | 'directed 2-cycle'
  | 'do not alternate';

interface Case {
  readonly name: string;
  readonly board: BoardDescription;
  /** Fragments that must appear. */
  readonly has: readonly string[];
  /** Fault kinds  that must not appear. */
  readonly lacks: readonly FaultKind[];
}

const CASES: readonly Case[] = [
  {
    name: 'a point with five arrows',
    board: withRotations({ '3': ['3>4', '1>3', '3>0', '2>3', '3>5'] }),
    has: ['point 3 lists 5 arrows (expected 6)'],
    lacks: ['malformed arrow', 'self-loop', 'undeclared point', 'not one of its endpoints', 'duplicated ordered pair', 'directed 2-cycle', 'do not alternate'],
  },
  {
    name: 'two out-arrows side by side',
    board: withRotations({ '3': ['3>4', '3>0', '1>3', '2>3', '3>5', '6>3'] }),
    has: ["point 3's in-arrows and out-arrows do not alternate around its six slots"],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'undeclared point', 'not one of its endpoints', 'duplicated ordered pair', 'directed 2-cycle'],
  },
  {
    name: 'an arrow into a point that does not exist',
    board: withRotations({ '0': ['0>8', '3>0', '0>4', '5>0', '0>2', '6>0'] }),
    has: ['arrow 0>8 names undeclared point 8 (origin or target is not a declared point)', 'point 8 is referenced but never declared'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'duplicated ordered pair', 'directed 2-cycle'],
  },
  {
    name: 'an arrow out of a point that does not exist',
    board: withRotations({ '0': ['0>1', '8>0', '0>4', '5>0', '0>2', '6>0'] }),
    has: ['arrow 8>0 names undeclared point 8 (origin or target is not a declared point)'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'directed 2-cycle'],
  },
  {
    name: 'an arrow listed at a point that is not its endpoint',
    board: withRotations({ '0': ['0>1', '1>2', '0>4', '5>0', '0>2', '6>0'] }),
    has: ['arrow 1>2 appears at point 0, which is not one of its endpoints'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'undeclared point', 'directed 2-cycle'],
  },
  {
    name: 'a point that is never declared',
    board: withRotations({}, '6'),
    has: ['arrow 6>0 names undeclared point 6', 'arrow 2>6 names undeclared point 6', 'point 6 is referenced but never declared'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'not one of its endpoints', 'duplicated ordered pair', 'directed 2-cycle'],
  },
  {
    name: 'a self-loop',
    board: withRotations({ '0': ['0>0', '3>0', '0>4', '5>0', '0>2', '6>0'] }),
    has: ['arrow 0>0 is a self-loop (origin and target are both 0)'],
    lacks: ['lists', 'malformed arrow', 'undeclared point', 'not one of its endpoints', 'duplicated ordered pair', 'directed 2-cycle'],
  },
  {
    name: 'a parallel arrow',
    board: withRotations({ '0': ['0>1', '3>0', '0>1', '5>0', '0>2', '6>0'] }),
    has: ['duplicated ordered pair 0->1 (parallel arrows, e.g. 0>1)'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'undeclared point', 'not one of its endpoints', 'directed 2-cycle'],
  },
  {
    name: 'a directed 2-cycle',
    board: withRotations({
      '0': ['0>1', '3>0', '0>4', '1>0', '0>2', '6>0'],
      '1': ['1>2', '0>1', '1>0', '4>1', '1>3', '6>1'],
    }),
    has: ['arrows 0>1 and 1>0 form a directed 2-cycle'],
    lacks: ['lists', 'malformed arrow', 'self-loop', 'undeclared point', 'not one of its endpoints', 'duplicated ordered pair'],
  },
  ...['>1', '0>', '0>1>2', '01', '>'].map(
    (spec): Case => ({
      name: `the malformed arrow name "${spec}"`,
      board: withRotations({ '0': [spec, '3>0', '0>4', '5>0', '0>2', '6>0'] }),
      has: [`point 0 names malformed arrow ${spec}`],
      lacks: ['lists', 'self-loop', 'undeclared point', 'not one of its endpoints', 'duplicated ordered pair', 'directed 2-cycle'],
    }),
  ),
];

describe('each construction fault is named, and only the faults the board has', () => {
  it.each(CASES)('$name', ({ board, has, lacks }) => {
    const message = messageOf(board);
    for (const fragment of has) expect(message).toContain(fragment);
    for (const kind of lacks) expect(message).not.toContain(kind);
  });

  it('reports every fault of a board with several, joined by semicolons', () => {
    const board = withRotations({
      '0': ['0>0', '3>0', '0>1', '5>0', '0>2', '6>0'],
      '3': ['3>4', '1>3', '3>0', '2>3', '3>5'],
    });
    const faults = messageOf(board).split('; ');
    expect(faults).toContain('arrow 0>0 is a self-loop (origin and target are both 0)');
    expect(faults).toContain('point 3 lists 5 arrows (expected 6)');
    expect(faults.length).toBeGreaterThan(2);
  });

  it('says a point with the wrong number of arrows once, not once per arrow', () => {
    const message = messageOf(withRotations({ '3': ['3>4', '1>3', '3>0', '2>3', '3>5'] }));
    expect(message.split('point 3 lists')).toHaveLength(2);
  });

  it('accepts the authored boards', () => {
    expect(() => makeFixture(MINIMAL)).not.toThrow();
  });
});
