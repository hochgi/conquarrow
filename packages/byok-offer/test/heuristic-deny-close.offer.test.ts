/**
 * docs/spec/heuristic-deny-close/SCENARIOS.md 3 — the builder reads relief
 * once per offered row. Boards are the overview's literals. No import from
 * packages/web/test. closeRelief is synchronous, so it is not probed.
 */
import { describe, expect, it } from 'vitest';
import { mintArrowId, step } from '@conquarrow/contracts';
import type { ArrowId, GameState, Group, PlayerId, StepMove } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import { annotateMove } from '../src/prompt';
import { closeRelief, closeReliefTags } from '../../web/src/botDenyClose';

const geometry = makeTiling();
const rules = makeRules(geometry);

const arrow = (id: string): ArrowId => mintArrowId(`tiling:a:${id}`);

const T4 = ['-1,7,2', '-1,6,2', '-1,5,2', '-1,4,0'] as const;
const T4b = ['-1,8,2', '-1,7,2', '-1,6,2', '-1,5,2'] as const;

type Seat = 0 | 1;

const board = (
  trails: readonly { readonly owner: Seat; readonly arrows: readonly string[] }[],
  groups: readonly { readonly owner: Seat; readonly heads: number; readonly at: string }[],
): GameState => {
  const opening = makeMatch({ playerCount: 2, R: 7, homeOffset: 5, dominationN: 5, spawnerSeed: 1 });
  const player = (index: Seat): PlayerId => {
    const id = opening.players[index];
    if (id === undefined) throw new Error(`setup: no seat ${String(index)}`);
    return id;
  };
  const placed = new Map<ArrowId, Group>();
  for (const group of groups) {
    placed.set(arrow(group.at), { owner: player(group.owner), heads: group.heads, spent: 0 });
  }
  const trailMap = new Map<PlayerId, ReadonlySet<ArrowId>>();
  for (const trail of trails) trailMap.set(player(trail.owner), new Set(trail.arrows.map(arrow)));
  return { ...opening, activePlayer: player(1), groups: placed, trails: trailMap };
};

const g1 = (): GameState =>
  board([{ owner: 0, arrows: T4 }], [
    { owner: 0, heads: 4, at: '-1,4,0' },
    { owner: 1, heads: 2, at: '-2,4,0' },
    { owner: 1, heads: 1, at: '-1,4,1' },
  ]);

const g6 = (): GameState =>
  board([{ owner: 0, arrows: T4b }], [
    { owner: 0, heads: 8, at: '-1,5,2' },
    { owner: 1, heads: 2, at: '-2,5,0' },
    { owner: 1, heads: 1, at: '-1,10,2' },
  ]);

const g9 = (): GameState =>
  board([], [
    { owner: 0, heads: 3, at: '-1,4,0' },
    { owner: 1, heads: 2, at: '-2,4,0' },
  ]);

const g11 = (): GameState =>
  board([{ owner: 0, arrows: T4 }], [
    { owner: 0, heads: 4, at: '-1,4,0' },
    { owner: 1, heads: 2, at: '-2,4,0' },
  ]);

const attack = (from: string, exit: string, count = 1): StepMove => step(arrow(from), arrow(exit), count);

const afterOf = (state: GameState, move: StepMove): GameState => rules.apply(state, move);

const tagsOf = (row: string): readonly string[] => {
  const match = /\btags=(\S+)/.exec(row);
  return match?.[1] === undefined ? [] : match[1].split(',');
};

const unread = (state: GameState): GameState =>
  new Proxy(state, {
    get() {
      throw new Error('after was read');
    },
  });

describe('SCENARIOS.md 3 — the builder reads relief once per offered row', () => {
  it('SCENARIOS.md 3 no threat — G9 relief is empty and after is never read', () => {
    const state = g9();
    const move = attack('-2,4,0', '-1,4,0');
    expect(rules.legalMoves(state).some((offered) => offered.kind === 'step' && offered.exit === move.exit)).toBe(true);
    expect(closeRelief(geometry, state, unread(state), state.activePlayer)).toEqual([]);
    const row = annotateMove(geometry, rules, state, state.activePlayer, move);
    expect(row).not.toMatch(/denies_close:|delays_close:/);
    expect(closeReliefTags([])).toEqual([]);
  });

  it('SCENARIOS.md 3 threat — G1 denies, G11 delays, and the tags follow course tags', () => {
    const check = (state: GameState, move: StepMove, tag: string): void => {
      const after = afterOf(state, move);
      const reliefs = closeRelief(geometry, state, after, state.activePlayer);
      expect(closeReliefTags(reliefs)).toEqual([tag]);
      const tags = tagsOf(annotateMove(geometry, rules, state, state.activePlayer, move));
      expect(tags.slice(tags.length - 1)).toEqual([tag]);
    };
    check(g1(), attack('-2,4,0', '-1,4,0'), 'denies_close:A');
    check(g11(), attack('-2,4,0', '-1,4,0'), 'delays_close:A');
    const six = g6();
    check(six, attack('-2,5,0', '-1,5,2'), 'denies_close:A');
    check(six, attack('-2,5,0', '-1,5,0'), 'delays_close:A');
  });
});
