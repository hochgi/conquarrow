/**
 * `rational` construction guards, `equals`, and the spend precondition.
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation, equals, rational, spendStep } from '../src/index';

describe('rational construction', () => {
  it('refuses a non-integer in either term, on its own', () => {
    expect(() => rational(1.5, 2)).toThrow(ContractViolation);
    expect(() => rational(1, 2.5)).toThrow(ContractViolation);
    expect(() => rational(Number.NaN, 2)).toThrow(/integers/);
    expect(() => rational(1, Number.POSITIVE_INFINITY)).toThrow(/integers/);
  });

  it('refuses a zero denominator, even over zero', () => {
    expect(() => rational(1, 0)).toThrow(/zero denominator/);
    expect(() => rational(0, 0)).toThrow(/zero denominator/);
  });

  it('refuses a negative term, on its own or both', () => {
    expect(() => rational(-1, 2)).toThrow(/never negative/);
    expect(() => rational(1, -2)).toThrow(/never negative/);
    expect(() => rational(-1, -2)).toThrow(/never negative/);
  });

  it('reduces to lowest terms and normalizes zero', () => {
    expect(rational(6, 4)).toEqual({ num: 3, den: 2 });
    expect(rational(0, 5)).toEqual({ num: 0, den: 1 });
    expect(rational(7, 7)).toEqual({ num: 1, den: 1 });
  });
});

describe('equals', () => {
  it('is true for the same value however it is written, false otherwise', () => {
    expect(equals(rational(1, 2), rational(2, 4))).toBe(true);
    expect(equals(rational(1, 2), rational(1, 3))).toBe(false);
    expect(equals(rational(1, 3), rational(1, 2))).toBe(false);
    expect(equals(rational(0, 1), rational(0, 7))).toBe(true);
  });
});

describe('spendStep', () => {
  it('names the spend, not a negative result, when the value is below one', () => {
    expect(() => spendStep(rational(1, 2))).toThrow(/cannot spend a whole unit/);
    expect(() => spendStep(rational(0, 1))).toThrow(/cannot spend a whole unit/);
  });

  it('keeps the overshoot when a whole unit is spent', () => {
    expect(spendStep(rational(3, 2))).toEqual({ num: 1, den: 2 });
    expect(spendStep(rational(1, 1))).toEqual({ num: 0, den: 1 });
  });
});
