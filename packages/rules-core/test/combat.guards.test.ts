/**
 * Combat input guards: a battle needs positive whole heads on both sides, and says
 * which side was wrong. (The table itself is in combat.core / combat.invariants.)
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation } from '@conquarrow/contracts';
import { combatLosses, resolveBattle } from '../src/combat';

const NOT_POSITIVE_INTS = [0, -1, -3, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY];

describe('combatLosses input guards', () => {
  it('refuses an attacker count that is not a positive integer, naming it', () => {
    for (const bad of NOT_POSITIVE_INTS) {
      expect(() => combatLosses(bad, 3)).toThrow(ContractViolation);
      expect(() => combatLosses(bad, 3)).toThrow(/attackerCount must be a positive integer/);
    }
  });

  it('refuses a defender count that is not a positive integer, naming it', () => {
    for (const bad of NOT_POSITIVE_INTS) {
      expect(() => combatLosses(3, bad)).toThrow(ContractViolation);
      expect(() => combatLosses(3, bad)).toThrow(/defenderHeads must be a positive integer/);
    }
  });

  it('accepts one head on each side', () => {
    expect(() => combatLosses(1, 1)).not.toThrow();
  });

  it('never loses more than either side has, nor nothing at all', () => {
    for (let A = 1; A <= 12; A += 1) {
      for (let D = 1; D <= 12; D += 1) {
        const { attacker, defender } = combatLosses(A, D);
        expect(attacker).toBeGreaterThanOrEqual(0);
        expect(defender).toBeGreaterThanOrEqual(0);
        expect(attacker).toBeLessThanOrEqual(A);
        expect(defender).toBeLessThanOrEqual(D);
        expect(attacker + defender).toBeGreaterThan(0);
      }
    }
  });
});

describe('resolveBattle input guards', () => {
  it('refuses a side that is not a positive integer, naming it', () => {
    for (const bad of NOT_POSITIVE_INTS) {
      expect(() => resolveBattle(bad, 3)).toThrow(/attackerCount must be a positive integer/);
      expect(() => resolveBattle(3, bad)).toThrow(/defenderHeads must be a positive integer/);
    }
  });

  it('wipes exactly one side or both, and what is left is never negative', () => {
    for (let A = 1; A <= 12; A += 1) {
      for (let D = 1; D <= 12; D += 1) {
        const { aRem, dRem } = resolveBattle(A, D);
        expect(aRem).toBeGreaterThanOrEqual(0);
        expect(dRem).toBeGreaterThanOrEqual(0);
        expect(aRem === 0 || dRem === 0).toBe(true);
        expect(aRem).toBeLessThanOrEqual(A);
        expect(dRem).toBeLessThanOrEqual(D);
      }
    }
  });
});
