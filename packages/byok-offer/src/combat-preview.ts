/**
 * Fight-to-wipe preview for agent-offer rows (P117).
 *
 * The round table stays `RulesPort.combatLosses`. This module only loops that
 * table the way `resolveBattle` does, then spells the printed clause. No clock,
 * no randomness, no I/O, no input mutation.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { ContractViolation } from '@conquarrow/contracts';
import type { ArrowId, CombatLosses, GameState, Group, PlayerId } from '@conquarrow/contracts';

/** One round of losses, injected so this package does not copy the table. */
export type CombatLossesFn = (attackerCount: number, defenderHeads: number) => CombatLosses;

/** Remaining heads after fight-to-wipe. Same shape as rules-core `resolveBattle`. */
export interface BattleRemainder {
  readonly aRem: number;
  readonly dRem: number;
}

const requirePositiveInt = (value: number, label: string): void => {
  if (!Number.isInteger(value) || value < 1) {
    throw new ContractViolation(`${label} must be a positive integer, got ${String(value)}`);
  }
};

/**
 * Fight-to-wipe over an injected round table.
 *
 * Matches `resolveBattle`: each side must be a positive integer, then repeat
 * `losses` until one side is gone. A stuck round (0, 0) or a non-terminating
 * loop refuses, rather than spinning or inventing a loss. Invalid counts throw
 * before the round table is asked.
 */
export const resolveBattleWith = (
  losses: CombatLossesFn,
  attackerCount: number,
  defenderHeads: number,
): BattleRemainder => {
  requirePositiveInt(attackerCount, 'attackerCount');
  requirePositiveInt(defenderHeads, 'defenderHeads');

  let a = attackerCount;
  let d = defenderHeads;
  let guard = 0;
  while (a > 0 && d > 0) {
    const round = losses(a, d);
    if (round.attacker === 0 && round.defender === 0) {
      throw new ContractViolation(
        `battle round produced zero losses for A=${String(a)}, D=${String(d)}`,
      );
    }
    a -= round.attacker;
    d -= round.defender;
    guard += 1;
    if (guard > 1000) throw new ContractViolation('battle did not terminate');
  }
  return { aRem: a, dRem: d };
};

/** `combat=AvD a-X d-Y land=yes|no` from fight-to-wipe of `losses`. */
export const combatPreviewClause = (
  losses: CombatLossesFn,
  count: number,
  defenderHeads: number,
): string => {
  const { aRem, dRem } = resolveBattleWith(losses, count, defenderHeads);
  const landed = aRem > 0 && dRem === 0;
  const aLost = count - aRem;
  const dLost = defenderHeads - dRem;
  return `combat=${String(count)}v${String(defenderHeads)} a-${String(aLost)} d-${String(dLost)} land=${landed ? 'yes' : 'no'}`;
};

/**
 * Leading-space combat preview, or `''` when destination holds no enemy group.
 *
 * Destination territory is not consulted: an enemy stack on my land is still combat.
 */
export const combatClause = (
  losses: CombatLossesFn,
  count: number,
  dest: Group | undefined,
  me: PlayerId,
): string => {
  if (dest === undefined || dest.owner === me) return '';
  return ` ${combatPreviewClause(losses, count, dest.heads)}`;
};

/** `exit_owner=me|none|<seat>` from `state.territory` only. */
export const exitOwnerTag = (state: GameState, me: PlayerId, exit: ArrowId): string => {
  const owner = state.territory.get(exit);
  if (owner === undefined) return 'exit_owner=none';
  if (owner === me) return 'exit_owner=me';
  return `exit_owner=${String(owner)}`;
};
