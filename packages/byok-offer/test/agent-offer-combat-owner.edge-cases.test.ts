/**
 * docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.edge-cases.feature
 * — one test per scenario. E14 is the BYOK door; E15 is the MCP door.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { describe, expect, it } from 'vitest';
import type { GameState, StepMove } from '@conquarrow/contracts';
import {
  battleFacts,
  expectCombatPlacement,
  expectOwner,
  fourSeatOpening,
  homeExits,
  lossesFromApply,
  placeGroup,
  readSpecMd,
  rowOf,
  rules,
  stepAt,
  tagsOf,
  withHeads,
  withOwner,
  withTrail,
} from './agent-offer-combat-owner.support';

describe('exit_owner reads territory, nothing else', () => {
  it('E1 enemy trail on my territory keeps exit_owner=me', () => {
    const { state, rival } = fourSeatOpening();
    const { from, mine } = homeExits(state);
    const trailed = withTrail(state, rival, mine);
    const row = rowOf(trailed, from, mine, 1);
    expect(row).toContain('exit_owner=me');
    expectOwner(row, 'exit_owner=me');
  });

  it('E2 my trail on enemy territory prints enemy owner', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const trailed = withTrail(withOwner(state, exit, rival), me, exit);
    const row = rowOf(trailed, from, exit, 1);
    expect(row).toContain('exit_owner=D');
    expectOwner(row, 'exit_owner=D');
  });

  it('E3 my stack on enemy territory prints enemy owner', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const stacked = placeGroup(withOwner(state, exit, rival), exit, { owner: me, heads: 2, spent: 0 });
    const row = rowOf(stacked, from, exit, 1);
    expect(row).toContain('exit_owner=D');
    expectOwner(row, 'exit_owner=D');
  });

  it('E4 enemy stack on my territory prints my owner', () => {
    const { state, rival } = fourSeatOpening();
    const { from, mine } = homeExits(state);
    const stacked = placeGroup(state, mine, { owner: rival, heads: 1, spent: 0 });
    stepAt(stacked, from, mine, 1);
    const facts = battleFacts(1, 1);
    const row = rowOf(stacked, from, mine, 1);
    expect(row).toContain('exit_owner=me');
    expectOwner(row, 'exit_owner=me');
    expect(tagsOf(row)).toContain('combat');
    expect(row).toContain(facts.clause);
    expectCombatPlacement(row, facts.clause);
  });

  it('E5 enemy trail on neutral destination prints none', () => {
    const { state, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const trailed = withTrail(state, rival, exit);
    const row = rowOf(trailed, from, exit, 1);
    expect(row).toContain('exit_owner=none');
    expectOwner(row, 'exit_owner=none');
    expect(tagsOf(row)).toContain('cut');
  });

  it('E6 my trail on neutral destination prints none', () => {
    const { state, me } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const trailed = withTrail(state, me, exit);
    const row = rowOf(trailed, from, exit, 1);
    expect(row).toContain('exit_owner=none');
    expectOwner(row, 'exit_owner=none');
  });

  it('E7 no tag is invented for trail ownership', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const contested = withTrail(withTrail(state, rival, exit), me, exit);
    const row = rowOf(contested, from, exit, 1);
    expectOwner(row, 'exit_owner=none');
    const trailTags = tagsOf(row).filter((tag) => tag === 'cut' || tag.startsWith('near_trail:'));
    expect(trailTags.length).toBeGreaterThan(0);
    for (const tag of trailTags) {
      expect(tag).not.toContain('exit_owner');
      expect(tag).not.toMatch(/territory/);
    }
    expect(tagsOf(row).some((tag) => tag.startsWith('trail_owner'))).toBe(false);
  });
});

describe('combat= prints exactly what apply would do', () => {
  const attack = (
    defender: number,
    count: number,
    fromHeads = 3,
  ): { readonly state: GameState; readonly move: StepMove; readonly row: string } => {
    const { state, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const sized = fromHeads === 3 ? state : withHeads(state, from, fromHeads);
    const fight = placeGroup(sized, exit, { owner: rival, heads: defender, spent: 0 });
    const move = stepAt(fight, from, exit, count);
    return { state: fight, move, row: rowOf(fight, from, exit, count) };
  };

  it('E8 attacker loses no heads', () => {
    const { row } = attack(1, 1);
    const facts = battleFacts(1, 1);
    expect(facts.aLost).toBe(0);
    expect(row).toContain('a-0');
    expect(row).toContain(facts.landed ? 'land=yes' : 'land=no');
    expect(facts.clause.endsWith('land=yes')).toBe(facts.landed);
    expectCombatPlacement(row, facts.clause);
  });

  it('E9 attacker loses some heads but lands', () => {
    const { row } = attack(3, 3, 4);
    const facts = battleFacts(3, 3);
    expect(facts.aLost).toBeGreaterThan(0);
    expect(facts.aLost).toBeLessThan(3);
    expect(facts.landed).toBe(true);
    expect(row).toContain(`a-${String(facts.aLost)}`);
    expect(row).toContain('land=yes');
    expectCombatPlacement(row, facts.clause);
  });

  it('E10 attacker loses all heads and does not land', () => {
    const { row } = attack(3, 1);
    const facts = battleFacts(1, 3);
    expect(facts.aLost).toBe(1);
    expect(facts.landed).toBe(false);
    expect(facts.dLost).toBeGreaterThan(0);
    expect(row).toContain('a-1');
    expect(row).toContain('land=no');
    expect(row).toContain(`d-${String(facts.dLost)}`);
    expectCombatPlacement(row, facts.clause);
  });

  it('E11 both sides are wiped but attacker does not land', () => {
    const { state, move, row } = attack(3, 2);
    const after = rules.apply(state, move);
    expect(after.groups.get(move.exit)).toBeUndefined();
    expect(row).toContain('combat=2v3 a-2 d-3 land=no');
    expect(row).not.toContain('land=yes');
    expectCombatPlacement(row, 'combat=2v3 a-2 d-3 land=no');
  });

  it('E12 defender is reduced but not killed', () => {
    const { row } = attack(3, 1);
    const facts = battleFacts(1, 3);
    expect(facts.dLost).toBeGreaterThan(0);
    expect(facts.dLost).toBeLessThan(3);
    expect(facts.landed).toBe(false);
    expect(row).toContain(`d-${String(facts.dLost)}`);
    expect(row).toContain('land=no');
    expect(row).toContain(`a-${String(facts.aLost)}`);
    expectCombatPlacement(row, facts.clause);
  });

  it('E13 combat preview matches actual apply event counts', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, mine, neutrals } = homeExits(state);
    const sized = withHeads(state, from, 4);
    let fight = placeGroup(sized, mine, { owner: rival, heads: 1, spent: 0 });
    fight = placeGroup(fight, neutrals[0], { owner: rival, heads: 3, spent: 0 });
    const attacks = rules.legalMoves(fight).filter((move): move is StepMove => {
      if (move.kind !== 'step') return false;
      const dest = fight.groups.get(move.exit);
      return dest !== undefined && dest.owner !== me;
    });
    expect(attacks.length).toBeGreaterThan(0);
    for (const move of attacks) {
      const dest = fight.groups.get(move.exit);
      if (dest === undefined) throw new Error('setup: attack has no defender');
      const facts = battleFacts(move.count, dest.heads);
      const applied = lossesFromApply(fight, move);
      expect(applied).toEqual({ aLost: facts.aLost, dLost: facts.dLost, landed: facts.landed });
      const row = rowOf(fight, move.from, move.exit, move.count);
      expect(row).toContain(facts.clause);
      expect(row).toContain(`count=${String(move.count)} `);
      expect(facts.clause.startsWith(`combat=${String(move.count)}v${String(dest.heads)} `)).toBe(true);
    }
  });
});

describe('shared teaching does not drift', () => {
  it('E16 no new game rule or §11 gap', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const fight = placeGroup(state, exit, { owner: rival, heads: 3, spent: 0 });
    const before = rules.legalMoves(fight);
    const row = rowOf(fight, from, exit, 2);
    expect(rules.legalMoves(fight)).toEqual(before);
    const facts = battleFacts(2, 3);
    expect(lossesFromApply(fight, stepAt(fight, from, exit, 2))).toEqual({
      aLost: facts.aLost,
      dLost: facts.dLost,
      landed: facts.landed,
    });
    expect(row).toContain(facts.clause);
    expectOwner(row, 'exit_owner=none');
    const spec = readSpecMd();
    expect(spec).not.toContain('exit_owner');
    expect(spec).not.toContain('combat=AvD');
    expect(spec).not.toContain('AGENT_TEACHING_NOTE');
    expect(me).toBe(fight.activePlayer);
  });
});
