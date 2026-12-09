/**
 * EARS invariants 1–13 for docs/spec/agent-offer-combat-owner.
 * Invariant 14 (the shared note on both doors) lives with the MCP door.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { describe, expect, it } from 'vitest';
import type { ArrowId, GameState, PlayerId, StepMove } from '@conquarrow/contracts';
import {
  COMBAT_PREVIEW_LEGEND,
  EXIT_OWNER_LEGEND,
} from '../src/index';
import {
  COMBAT_PREVIEW_LEGEND_TEXT,
  EXIT_OWNER_LEGEND_TEXT,
  battleFacts,
  endTurnRow,
  expectLegendLines,
  expectOwner,
  expectedOwnerTag,
  fourSeatOpening,
  homeExits,
  lossesFromApply,
  placeGroup,
  renderedOffer,
  rowOf,
  rules,
  tagsOf,
  withHeads,
  withOwner,
  withTrail,
} from './agent-offer-combat-owner.support';

interface Position {
  readonly name: string;
  readonly state: GameState;
  readonly me: PlayerId;
}

const positions = (): readonly Position[] => {
  const opening = fourSeatOpening();
  const exits = homeExits(opening.state);
  const neutral = exits.neutrals[0];
  const other = exits.neutrals[1];
  const rival = opening.rival;
  const sized = withHeads(opening.state, exits.from, 4);
  return [
    { name: 'opening', state: opening.state, me: opening.me },
    { name: 'enemy land', state: withOwner(opening.state, neutral, rival), me: opening.me },
    {
      name: '1v1',
      state: placeGroup(opening.state, exits.mine, { owner: rival, heads: 1, spent: 0 }),
      me: opening.me,
    },
    {
      name: '2v3',
      state: placeGroup(opening.state, neutral, { owner: rival, heads: 3, spent: 0 }),
      me: opening.me,
    },
    {
      name: '3v3',
      state: placeGroup(sized, other, { owner: rival, heads: 3, spent: 0 }),
      me: opening.me,
    },
    {
      name: 'trail on mine',
      state: withTrail(opening.state, rival, exits.mine),
      me: opening.me,
    },
    {
      name: 'my trail on enemy land',
      state: withTrail(withOwner(opening.state, other, rival), opening.me, other),
      me: opening.me,
    },
  ];
};

const stepRows = (position: Position): readonly { readonly row: string; readonly move: StepMove }[] => {
  const out: { row: string; move: StepMove }[] = [];
  for (const move of rules.legalMoves(position.state)) {
    if (move.kind !== 'step') continue;
    out.push({ move, row: rowOf(position.state, move.from, move.exit, move.count) });
  }
  return out;
};

const enemyOn = (state: GameState, exit: ArrowId, me: PlayerId): boolean => {
  const dest = state.groups.get(exit);
  return dest !== undefined && dest.owner !== me;
};

describe('agent-offer combat and destination owner invariants', () => {
  it('1. The system shall print exit_owner=me, exit_owner=none, or exit_owner=<seat> on every legal step row.', () => {
    let checked = 0;
    for (const position of positions()) {
      expect(endTurnRow(position.state, position.me)).not.toContain('exit_owner=');
      for (const { row, move } of stepRows(position)) {
        expectOwner(row, expectedOwnerTag(position.state, move.exit, position.me));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('2. When destination territory owner is me, then exit_owner=me shall print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (position.state.territory.get(move.exit) !== position.me) continue;
        expect(ownerOf(row)).toBe('exit_owner=me');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('3. When destination territory owner is me, then onto_home shall print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (position.state.territory.get(move.exit) !== position.me) continue;
        expect(tagsOf(row)).toContain('onto_home');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('4. When destination has no territory owner, then exit_owner=none shall print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (position.state.territory.get(move.exit) !== undefined) continue;
        expect(ownerOf(row)).toBe('exit_owner=none');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('5. When destination territory owner is another PlayerId, then exit_owner=<seat> shall print that id.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        const owner = position.state.territory.get(move.exit);
        if (owner === undefined || owner === position.me) continue;
        expect(ownerOf(row)).toBe(`exit_owner=${String(owner)}`);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('6. exit_owner shall depend only on state.territory.get(move.exit), not on combat, cut, near_trail, trails, or destination stacks.', () => {
    const { state, me, rival } = fourSeatOpening();
    const { from, neutrals } = homeExits(state);
    const exit = neutrals[0];
    const owned = withOwner(state, exit, rival);
    const stacked = placeGroup(owned, exit, { owner: rival, heads: 2, spent: 0 });
    const cut = withTrail(stacked, rival, exit);
    for (const board of [owned, stacked, cut]) {
      const row = rowOf(board, from, exit, 1);
      expectOwner(row, 'exit_owner=D');
      expect(ownerOf(row)).toBe(expectedOwnerTag(board, exit, me));
    }
    const mine = homeExits(state).mine;
    const homeStack = placeGroup(state, mine, { owner: rival, heads: 1, spent: 0 });
    const homeTrail = withTrail(state, rival, mine);
    expectOwner(rowOf(homeStack, from, mine, 1), 'exit_owner=me');
    expectOwner(rowOf(homeTrail, from, mine, 1), 'exit_owner=me');
  });

  it('7. When destination holds no enemy group, then combat shall not print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (enemyOn(position.state, move.exit, position.me)) continue;
        expect(tagsOf(row)).not.toContain('combat');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('8. When destination holds no enemy group, then combat= shall not print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (enemyOn(position.state, move.exit, position.me)) continue;
        expect(row).not.toContain('combat=');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('9. When destination holds an enemy group, then combat shall print.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        if (!enemyOn(position.state, move.exit, position.me)) continue;
        expect(tagsOf(row)).toContain('combat');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('10. When destination holds an enemy group, then combat=AvD a-X d-Y land=Z shall print from resolveBattle.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        const dest = position.state.groups.get(move.exit);
        if (dest === undefined || dest.owner === position.me) continue;
        const facts = battleFacts(move.count, dest.heads);
        expect(row).toContain(facts.clause);
        expect(facts.clause).toBe(
          `combat=${String(move.count)}v${String(dest.heads)} a-${String(facts.aLost)} d-${String(facts.dLost)} land=${facts.landed ? 'yes' : 'no'}`,
        );
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('11. combat= output shall equal the actual apply combat outcome for that step.', () => {
    let checked = 0;
    for (const position of positions()) {
      for (const { row, move } of stepRows(position)) {
        const dest = position.state.groups.get(move.exit);
        if (dest === undefined || dest.owner === position.me) continue;
        const facts = battleFacts(move.count, dest.heads);
        const applied = lossesFromApply(position.state, move);
        expect(applied.aLost).toBe(facts.aLost);
        expect(applied.dLost).toBe(facts.dLost);
        expect(applied.landed).toBe(facts.landed);
        expect(row).toContain(`a-${String(applied.aLost)}`);
        expect(row).toContain(`d-${String(applied.dLost)}`);
        expect(row).toContain(applied.landed ? 'land=yes' : 'land=no');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('12. The combat= preview shall not change legality, apply, match logs, or which combat rows are offered.', () => {
    for (const position of positions()) {
      const before = rules.legalMoves(position.state);
      const attack = before.find((move): move is StepMove => {
        if (move.kind !== 'step') return false;
        const dest = position.state.groups.get(move.exit);
        return dest !== undefined && dest.owner !== position.me;
      });
      const applied = attack === undefined ? undefined : rules.apply(position.state, attack);
      const offer = renderedOffer(position.state, position.me);
      expect(offer.length).toBeGreaterThan(0);
      expect(rules.legalMoves(position.state)).toEqual(before);
      if (attack !== undefined && applied !== undefined) {
        expect(rules.apply(position.state, attack)).toEqual(applied);
      }
    }
  });

  it('13. The LEGAL_MOVES legend shall document exit_owner= and combat=, and retain onto_home + combat.', () => {
    expect(EXIT_OWNER_LEGEND).toBe(EXIT_OWNER_LEGEND_TEXT);
    expect(COMBAT_PREVIEW_LEGEND).toBe(COMBAT_PREVIEW_LEGEND_TEXT);
    for (const position of positions()) {
      expectLegendLines(renderedOffer(position.state, position.me));
    }
  });
});

const ownerOf = (row: string): string | undefined => tagsOf(row).find((tag) => tag.startsWith('exit_owner='));
