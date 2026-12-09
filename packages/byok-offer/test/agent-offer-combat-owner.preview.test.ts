/**
 * Pins for the injected-table branches in combat-preview.ts.
 *
 * A legal `RulesPort.combatLosses` table never returns (0, 0), never runs
 * 1000 rounds, and never previews an own stack. These tests are the only
 * callers of those branches.
 *
 * @see packages/byok-offer/src/combat-preview.ts
 */

import { describe, expect, it } from 'vitest';
import { ContractViolation, mintPlayerId } from '@conquarrow/contracts';
import type { CombatLosses, Group } from '@conquarrow/contracts';
import { combatClause, combatPreviewClause, resolveBattleWith, type CombatLossesFn } from '../src/combat-preview';

const stuck = (): CombatLosses => ({ attacker: 0, defender: 0 });
const attackerOnly = (): CombatLosses => ({ attacker: 1, defender: 0 });
const defenderOnly = (): CombatLosses => ({ attacker: 0, defender: 1 });

describe('resolveBattleWith refuses a stuck round', () => {
  it('a (0, 0) round throws the zero-loss refusal, naming the counts still standing', () => {
    const run = (): void => {
      resolveBattleWith(stuck, 2, 3);
    };
    expect(run).toThrow(ContractViolation);
    expect(run).toThrow('battle round produced zero losses for A=2, D=3');
  });

  it('a round that spends only the attacker does not throw and leaves the defender', () => {
    expect(resolveBattleWith(attackerOnly, 2, 3)).toEqual({ aRem: 0, dRem: 3 });
  });

  it('a round that spends only the defender does not throw and leaves the attacker', () => {
    expect(resolveBattleWith(defenderOnly, 2, 3)).toEqual({ aRem: 2, dRem: 0 });
  });
});

describe('resolveBattleWith stops a non-terminating loop at the guard', () => {
  it('1000 defender-only rounds return with the attacker still standing', () => {
    let calls = 0;
    const losses = (): CombatLosses => {
      calls += 1;
      return { attacker: 0, defender: 1 };
    };
    expect(resolveBattleWith(losses, 1, 1000)).toEqual({ aRem: 1, dRem: 0 });
    expect(calls).toBe(1000);
  });

  it('the 1001st defender-only round throws battle did not terminate', () => {
    const run = (): void => {
      resolveBattleWith(defenderOnly, 1, 1001);
    };
    expect(run).toThrow(ContractViolation);
    expect(run).toThrow('battle did not terminate');
  });
});

describe('combatPreviewClause land= is yes only when the defender remainder is 0', () => {
  it('a round that drives the defender below zero does not print land=yes', () => {
    // One round: attacker unchanged, defender 1 - 2 = -1, so the loop exits
    // with the attacker still standing and the defender not at 0.
    const overshoot = (): CombatLosses => ({ attacker: 0, defender: 2 });
    expect(combatPreviewClause(overshoot, 2, 1)).toBe('combat=2v1 a-0 d-2 land=no');
  });
});

describe('resolveBattleWith requires a positive integer on each side', () => {
  const bad: readonly { readonly label: string; readonly value: number | string }[] = [
    { label: '0', value: 0 },
    { label: '-1', value: -1 },
    { label: '1.5', value: 1.5 },
    { label: 'NaN', value: Number.NaN },
    { label: 'Infinity', value: Number.POSITIVE_INFINITY },
    { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
    { label: '"1"', value: '1' },
  ];

  const counted = (): { readonly losses: CombatLossesFn; readonly calls: () => number } => {
    let n = 0;
    return {
      losses: () => {
        n += 1;
        return { attacker: 0, defender: 1 };
      },
      calls: () => n,
    };
  };

  it.each(bad)('attackerCount $label is refused before the round table', ({ value }) => {
    const table = counted();
    const run = (): void => {
      resolveBattleWith(table.losses, value as number, 1);
    };
    expect(run).toThrow(ContractViolation);
    expect(run).toThrow(`attackerCount must be a positive integer, got ${String(value)}`);
    expect(table.calls()).toBe(0);
  });

  it.each(bad)('defenderHeads $label is refused before the round table', ({ value }) => {
    const table = counted();
    const run = (): void => {
      resolveBattleWith(table.losses, 1, value as number);
    };
    expect(run).toThrow(ContractViolation);
    expect(run).toThrow(`defenderHeads must be a positive integer, got ${String(value)}`);
    expect(table.calls()).toBe(0);
  });

  it('a positive integer 1 still fights', () => {
    const table = counted();
    expect(resolveBattleWith(table.losses, 1, 1)).toEqual({ aRem: 1, dRem: 0 });
    expect(table.calls()).toBe(1);
  });
});

describe('combatClause skips a destination stack that is already mine', () => {
  it('returns no clause and does not ask the round table', () => {
    const me = mintPlayerId('A');
    const dest: Group = { owner: me, heads: 1, spent: 0 };
    const losses = (): CombatLosses => {
      throw new Error('losses must not be asked when the destination stack is mine');
    };
    expect(combatClause(losses, 1, dest, me)).toBe('');
  });
});
