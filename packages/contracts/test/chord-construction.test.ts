/**
 * `chord` normalizes and validates its two slots.
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation, SLOTS, chord } from '../src/index';
import type { Slot } from '../src/index';

const slot = (n: number): Slot => n as Slot;

describe('chord construction', () => {
  it('puts the lower slot first whichever order the ends are given', () => {
    expect(chord(1, 4)).toEqual({ a: 1, b: 4 });
    expect(chord(4, 1)).toEqual({ a: 1, b: 4 });
    expect(chord(0, 5)).toEqual({ a: 0, b: 5 });
    expect(chord(5, 0)).toEqual({ a: 0, b: 5 });
  });

  it('makes both orders of every pair structurally equal', () => {
    for (const x of SLOTS) {
      for (const y of SLOTS) {
        if (x === y) continue;
        expect(chord(x, y)).toEqual(chord(y, x));
        expect(chord(x, y).a).toBeLessThan(chord(x, y).b);
      }
    }
  });

  it('refuses a chord whose two ends are the same slot', () => {
    for (const s of SLOTS) expect(() => chord(s, s)).toThrow(ContractViolation);
    expect(() => chord(2, 2)).toThrow(/distinct/);
  });

  it('refuses either end outside the six slots', () => {
    const bad = [-1, 6, 7, 2.5, Number.NaN, Number.POSITIVE_INFINITY];
    for (const b of bad) {
      expect(() => chord(slot(0), slot(b))).toThrow(ContractViolation);
      expect(() => chord(slot(b), slot(0))).toThrow(ContractViolation);
    }
    expect(() => chord(slot(-1), slot(6))).toThrow(/six slots/);
  });

  it('accepts the first and last slot', () => {
    const last = SLOTS.length - 1;
    expect(chord(0, slot(last))).toEqual({ a: 0, b: last });
  });
});
