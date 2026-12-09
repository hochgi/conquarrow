/**
 * docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.core.feature
 * — one test per scenario. C12 spans the MCP door and lives with that door.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { describe, expect, it } from 'vitest';
import { AGENT_TEACHING_NOTE } from '../src/index';
import {
  battleFacts,
  expectCombatPlacement,
  expectLegendLines,
  expectOwner,
  expectTeaching,
  fourSeatOpening,
  homeExits,
  placeGroup,
  renderedOffer,
  rowOf,
  stepAt,
  tagsOf,
  withHeads,
  withOwner,
  withTrail,
} from './agent-offer-combat-owner.support';

describe('every legal step says who owns the destination arrow', () => {
  it('C1 my-territory destination is mine', () => {
    const { state } = fourSeatOpening();
    const { from, mine } = homeExits(state);
    const row = rowOf(state, from, mine, 1);
    expectOwner(row, 'exit_owner=me');
    expect(tagsOf(row)).toContain('onto_home');
    expect(tagsOf(row)).not.toContain('exit_owner=none');
    expect(tagsOf(row)).not.toContain('exit_owner=D');
  });

  it('C2 neutral destination is unclaimed', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const row = rowOf(state, from, neutrals[0], 1);
    expectOwner(row, 'exit_owner=none');
    expect(tagsOf(row)).not.toContain('onto_home');
    for (const seat of [me, rival, ...state.players]) {
      expect(tagsOf(row)).not.toContain(`exit_owner=${String(seat)}`);
    }
  });

  it('C3 enemy-territory destination names that seat', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const owned = withOwner(state, exit, rival);
    const row = rowOf(owned, from, exit, 1);
    expectOwner(row, 'exit_owner=D');
    expect(tagsOf(row)).not.toContain('onto_home');
    expect(tagsOf(row)).not.toContain('exit_owner=me');
    expect(me).toBe(state.activePlayer);
  });

  it('C4 destination owner is independent of what else sits there', () => {
    const { state, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const owned = withOwner(state, exit, rival);
    const occupied = placeGroup(owned, exit, { owner: rival, heads: 3, spent: 0 });
    const cut = withTrail(occupied, rival, exit);
    const plain = rowOf(occupied, from, exit, 1);
    const marked = rowOf(cut, from, exit, 1);
    expectOwner(plain, 'exit_owner=D');
    expect(tagsOf(plain)).toContain('combat');
    expect(tagsOf(marked)).toContain('cut');
    expectOwner(marked, 'exit_owner=D');
  });

  it('C5 enemy-occupied destination on my territory stays mine', () => {
    const { state, rival } = fourSeatOpening();
    const { from, mine } = homeExits(state);
    const occupied = placeGroup(state, mine, { owner: rival, heads: 1, spent: 0 });
    const row = rowOf(occupied, from, mine, 1);
    expectOwner(row, 'exit_owner=me');
    expect(tagsOf(row)).toContain('combat');
  });
});

describe('every combat row says what the fight-to-wipe costs', () => {
  it('C6 combat clause uses resolveBattle on a 2v3 attack', () => {
    const { state, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const fight = placeGroup(state, exit, { owner: rival, heads: 3, spent: 0 });
    const facts = battleFacts(2, 3);
    expect(facts.clause).toBe('combat=2v3 a-2 d-3 land=no');
    const row = rowOf(fight, from, exit, 2);
    expect(tagsOf(row)).toContain('combat');
    expect(row).toContain('combat=2v3 a-2 d-3 land=no');
    expectCombatPlacement(row, facts.clause);
    expect(facts.aLost).toBe(2);
    expect(facts.dLost).toBe(3);
    expect(facts.landed).toBe(false);
  });

  it('C7 count-1 attack against a single defender kills it at no attacker cost', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const fight = placeGroup(state, exit, { owner: rival, heads: 1, spent: 0 });
    const source = fight.groups.get(from);
    if (source === undefined || source.heads < 2) throw new Error('setup: no stay-behind head');
    const facts = battleFacts(1, 1);
    expect(facts.clause).toBe('combat=1v1 a-0 d-1 land=yes');
    const row = rowOf(fight, from, exit, 1);
    expect(row).toContain(facts.clause);
    expectCombatPlacement(row, facts.clause);
    expect(facts.aLost).toBe(0);
    expect(facts.dLost).toBe(1);
    expect(facts.landed).toBe(true);
    expect(me).toBe(fight.activePlayer);
  });

  it('C8 count-1 attack against a bigger defender trades one for one', () => {
    const { state, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const fight = placeGroup(state, exit, { owner: rival, heads: 3, spent: 0 });
    const source = fight.groups.get(from);
    if (source === undefined || source.heads < 2) throw new Error('setup: no stay-behind head');
    const facts = battleFacts(1, 3);
    expect(facts.clause).toBe('combat=1v3 a-1 d-1 land=no');
    const row = rowOf(fight, from, exit, 1);
    expect(row).toContain(facts.clause);
    expectCombatPlacement(row, facts.clause);
    expect(facts.aLost).toBe(1);
    expect(facts.dLost).toBe(1);
    expect(facts.landed).toBe(false);
  });

  it('C9 equals favour the attacker in a round where A = D', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const bigger = withHeads(state, from, 4);
    const fight = placeGroup(bigger, exit, { owner: rival, heads: 3, spent: 0 });
    const facts = battleFacts(3, 3);
    expect(facts.clause).toBe('combat=3v3 a-1 d-3 land=yes');
    const row = rowOf(fight, from, exit, 3);
    expect(row).toContain(facts.clause);
    expectCombatPlacement(row, facts.clause);
    expect(stepAt(fight, from, exit, 3).count).toBe(3);
    expect(me).toBe(fight.activePlayer);
  });

  it('C10 non-combat rows have no combat preview', () => {
    const { state } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const row = rowOf(state, from, exit, 1);
    expect(tagsOf(row)).not.toContain('combat');
    expect(row).not.toContain('combat=');
    expect(tagsOf(row).filter((tag) => tag.startsWith('exit_owner='))).toHaveLength(1);
  });
});

describe('one shared teaching note reaches MCP and BYOK, with legend', () => {
  it('C11 shared teaching covers combat, destination, entry, and conversion', () => {
    expectTeaching(AGENT_TEACHING_NOTE);
    const offer = renderedOffer(fourSeatOpening().state);
    expectLegendLines(offer);
  });
});
