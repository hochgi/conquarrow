/**
 * P114 invariants 1–12 (docs/spec/heuristic-deny-close/heuristic-deny-close.md).
 *
 * Web has no fast-check. The ranges the spec names are exhaustive here: every
 * map-insertion reversal and rotation of G7, every h in 2…16, and a fixed set
 * of other-seat group placements (added, removed, resized).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameState } from '@conquarrow/contracts';
import { offerText } from '@conquarrow/byok-offer';
import { buildUserPrompt } from '../src/byokBot';
import {
  closeRelief,
  closeReliefTags,
  closeThreat,
  denyCloseCredit,
  pendingCloses,
} from '../src/botDenyClose';
import { chooseTurnBeam } from '../src/botSearch';
import { raceAgainst } from '../src/botTempo';
import { collectFindings } from '../src/findings';
import { chooseMove } from '../src/opponent';
import {
  BOARD_IDS,
  arrow,
  denyBoard,
  g1SecondTip,
  geometry,
  moveText,
  planText,
  played,
  reverseMaps,
  rules,
  seatOf,
  specCredit,
  specPendingCloses,
  specRelief,
  specThreat,
  stepOf,
  sweepBoard,
  sweepRow,
  withDenyConfig,
  type BoardId,
} from './heuristic-deny-close.support';

const here = dirname(fileURLToPath(import.meta.url));

const tagsOf = (row: string): readonly string[] => {
  const match = /\btags=(\S+)/.exec(row);
  return match?.[1] === undefined ? [] : match[1].split(',');
};

const legalBlock = (text: string): string => {
  const start = text.indexOf('LEGAL_MOVES grouped by from');
  if (start < 0) throw new Error('setup: no LEGAL_MOVES legend');
  const rest = text.slice(start);
  const end = rest.indexOf('\n\n');
  return end < 0 ? rest : rest.slice(0, end);
};

const PRE_MOVE: Partial<Record<BoardId, string>> = {
  G1: '-2,4,0→-1,4,2×1',
  G2: '-2,10,0→-1,10,2×1',
  G3: '-2,4,0→-1,4,2×1',
  G4: '-2,4,0→-1,4,2×1',
  G5: '-2,5,0→-1,5,0×1',
  G6: '-2,5,0→-1,5,0×1',
  G7: '-2,-2,0→-1,-2,1×2',
  G8: '4,-4,0→5,-4,2×1',
  G11: '-2,4,0→-1,4,2×1',
  B1: '-2,4,0→-1,4,2×1',
};

describe('I1 weight 0 is the pre-P114 seat', () => {
  it('I1 credit is 0 and no deny_close finding is emitted', () => {
    withDenyConfig({ weight: 0 }, () => {
      for (const id of BOARD_IDS) {
        const state = denyBoard(id);
        for (const move of rules.legalMoves(state)) {
          if (move.kind !== 'step') continue;
          expect(denyCloseCredit(geometry, state, rules.apply(state, move), state.activePlayer), id).toBe(0);
        }
        expect(collectFindings(geometry, rules, state, state.activePlayer).some((f) => f.kind === 'deny_close'), id).toBe(false);
      }
    });
  });

  it('I1 chooseMove and chooseTurnBeam match main 8dd3b96 on this spec’s boards', () => {
    // P85 and P110 boards are the existing pin suites, re-run with weight 0 if
    // they move (phase 3 step 9). Re-running every beam here would duplicate them.
    withDenyConfig({ weight: 0 }, () => {
      for (const [id, expected] of Object.entries(PRE_MOVE) as [BoardId, string][]) {
        const state = denyBoard(id);
        expect(moveText(chooseMove(geometry, rules, state, state.activePlayer)), id).toBe(expected);
      }
      const g1 = denyBoard('G1');
      expect(planText(chooseTurnBeam(geometry, rules, g1, g1.activePlayer))).toBe(
        '-2,4,0→-1,4,0×1, -2,4,0→-1,4,1×1, -1,4,1→-2,5,0×2, endTurn',
      );
      const b1 = denyBoard('B1');
      expect(planText(chooseTurnBeam(geometry, rules, b1, b1.activePlayer))).toBe(
        '-2,4,0→-1,4,2×2, -1,4,2→-1,3,0×2, endTurn',
      );
      const g11 = denyBoard('G11');
      expect(planText(chooseTurnBeam(geometry, rules, g11, g11.activePlayer))).toBe(
        '-2,4,0→-1,4,2×2, -1,4,2→-1,3,0×2, endTurn',
      );
    });
  }, 60_000);
});

describe('I2 deny credit is never negative', () => {
  it('I2 every legal step on every fixture board credits ≥ 0', () => {
    for (const id of BOARD_IDS) {
      const state = denyBoard(id);
      for (const move of rules.legalMoves(state)) {
        if (move.kind !== 'step') continue;
        expect(denyCloseCredit(geometry, state, rules.apply(state, move), state.activePlayer), id).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('I3 credit of a state against itself is 0', () => {
  it('I3 relief is empty and credit is 0 when after is origin', () => {
    for (const id of BOARD_IDS) {
      const state = denyBoard(id);
      expect(closeRelief(geometry, state, state, state.activePlayer), id).toEqual([]);
      expect(denyCloseCredit(geometry, state, state, state.activePlayer), id).toBe(0);
    }
  });
});

describe('I4 a seat with no live tip is no threat', () => {
  it('I4 no trail, an empty trail, and a trail with no group are threat 0', () => {
    const bare = denyBoard('G9');
    const emptied = denyBoard('G1');
    const emptyTrail: GameState = { ...emptied, trails: new Map([[seatOf(emptied, 0), new Set()]]) };
    const ungrouped = denyBoard('G1');
    const noGroup: GameState = {
      ...ungrouped,
      groups: new Map([...ungrouped.groups].filter(([, group]) => group.owner !== seatOf(ungrouped, 0))),
    };
    expect(closeThreat(geometry, bare, seatOf(bare, 0))).toBe(0);
    expect(closeThreat(geometry, emptyTrail, seatOf(emptyTrail, 0))).toBe(0);
    expect(closeThreat(geometry, noGroup, seatOf(noGroup, 0))).toBe(0);
  });

  it('I4 an absent trail after a denial is still no tip, so the follow-up holds', () => {
    const origin = denyBoard('G1');
    const attacked = played(origin, stepOf('-2,4,0', '-1,4,0', 1));
    const enemy = seatOf(origin, 0);
    const noTrail: GameState = {
      ...attacked,
      trails: new Map([...attacked.trails].filter(([player]) => player !== enemy)),
    };
    const row = closeRelief(geometry, origin, noTrail, origin.activePlayer)[0];
    expect(row?.followUp).toBe(true);
    expect(closeThreat(geometry, noTrail, enemy)).toBe(0);
  });

  it('I4 a non-empty trail with no group is no tip, so the follow-up holds without a race', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const noGroup: GameState = {
      ...origin,
      groups: new Map([...origin.groups].filter(([, group]) => group.owner !== enemy)),
    };
    expect(noGroup.trails.get(enemy)?.size).toBeGreaterThan(0);
    expect(raceAgainst(geometry, noGroup, origin.activePlayer, enemy)).toBeUndefined();
    expect(closeRelief(geometry, origin, noGroup, origin.activePlayer)[0]).toEqual({
      enemy,
      before: 750,
      after: 0,
      delta: 750,
      followUp: true,
    });
  });

  it('I4 a zero-head group on the trail is not a pending close', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const groups = new Map(origin.groups);
    groups.set(arrow('-1,5,2'), { owner: enemy, heads: 0, spent: 0 });
    const tips = pendingCloses(geometry, { ...origin, groups }, enemy).map((row) => String(row.tip));
    expect(tips).toEqual([String(arrow('-1,4,0'))]);
  });

  it('I4 only a group of the enemy standing on its own trail is a tip', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const groups = new Map(origin.groups);
    groups.set(arrow('-3,0,0'), { owner: enemy, heads: 8, spent: 0 });
    groups.set(arrow('-1,6,2'), { owner: origin.activePlayer, heads: 3, spent: 0 });
    const tips = pendingCloses(geometry, { ...origin, groups }, enemy).map((row) => String(row.tip));
    expect(tips).toEqual([String(arrow('-1,4,0'))]);
  });

  it('I4 a trail arrow the enemy already owns is not in the claimed set', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const territory = new Map(origin.territory);
    territory.set(arrow('-1,7,2'), enemy);
    const state: GameState = { ...origin, territory };
    const threat = closeThreat(geometry, state, enemy);
    expect(threat).toBe(specThreat(state, enemy));
    expect(threat).toBeLessThan(750);
  });
});

describe('I5 other seats’ groups do not change an enemy threat', () => {
  it('I5 adding, removing and resizing B’s groups leaves T(A) unchanged', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const me = origin.activePlayer;
    const base = specThreat(origin, enemy);
    const extras = ['-3,0,0', '-4,1,2', '0,0,1', '8,-2,0'];
    const heads = [1, 2, 5, 8, 16];
    const place = (at: string, n: number): GameState => {
      const groups = new Map(origin.groups);
      groups.set(arrow(at), { owner: me, heads: n, spent: 0 });
      return { ...origin, groups };
    };
    expect(closeThreat(geometry, { ...origin, groups: new Map([...origin.groups].filter(([, g]) => g.owner !== me)) }, enemy)).toBe(base);
    for (const at of extras) {
      for (const n of heads) {
        expect(closeThreat(geometry, place(at, n), enemy), `${at}×${String(n)}`).toBe(base);
      }
    }
    const resized = new Map(origin.groups);
    const mine = [...resized].find(([, group]) => group.owner === me);
    if (mine === undefined) throw new Error('setup: B has no group');
    resized.set(mine[0], { ...mine[1], heads: mine[1].heads + 7 });
    expect(closeThreat(geometry, { ...origin, groups: resized }, enemy)).toBe(base);
  });
});

describe('I6 a tip beyond its allowance is not a pending close', () => {
  it('I6 G5’s tip is absent from pendingCloses', () => {
    const state = denyBoard('G5');
    expect(pendingCloses(geometry, state, seatOf(state, 0))).toEqual([]);
    expect(closeThreat(geometry, state, seatOf(state, 0))).toBe(0);
  });
});

describe('I7 a deny_close finding is exactly a denial, rewarded with the credit', () => {
  it('I7 on G1, G3, G6 and G11 the finding matches closeRelief and denyCloseCredit', () => {
    for (const id of ['G1', 'G3', 'G6', 'G11'] as const) {
      const state = denyBoard(id);
      const found = collectFindings(geometry, rules, state, state.activePlayer);
      for (const move of rules.legalMoves(state)) {
        if (move.kind !== 'step') continue;
        const after = rules.apply(state, move);
        const rows = closeRelief(geometry, state, after, state.activePlayer);
        const denial = rows.some((row) => row.delta > 0 && row.followUp);
        const hit = found.find((f) => f.kind === 'deny_close' && f.move.from === move.from && f.move.exit === move.exit && f.move.count === move.count);
        expect(hit !== undefined, id).toBe(denial);
        if (hit !== undefined) {
          expect(hit.reward, id).toBe(denyCloseCredit(geometry, state, after, state.activePlayer));
          expect(hit.cost, id).toBe(1);
        }
      }
    }
  });
});

describe('I8 the follow-up factor is only 1 or delayOnly', () => {
  it('I8 credit equals weight × Σ w·Δ·f with f in {1, delayOnly}', () => {
    const state = denyBoard('G6');
    for (const [from, exit, count] of [
      ['-2,5,0', '-1,5,0', 1],
      ['-2,5,0', '-1,5,2', 1],
    ] as const) {
      const after = played(state, stepOf(from, exit, count));
      const rows = closeRelief(geometry, state, after, state.activePlayer);
      for (const row of rows) expect([true, false]).toContain(row.followUp);
      expect(denyCloseCredit(geometry, state, after, state.activePlayer)).toBe(
        specCredit(state, after, state.activePlayer),
      );
    }
  });
});

describe('I9 map insertion order does not change a score', () => {
  it('I9 reversed and rotated G7 maps are Object.is on the attack on C', () => {
    const origin = denyBoard('G7');
    const step = stepOf('-2,-2,0', '-1,-2,0', 1);
    const copies = [origin, reverseMaps(origin), rotateMaps(origin)];
    const credits = copies.map((state) => denyCloseCredit(geometry, state, played(state, step), state.activePlayer));
    const first = credits[0];
    for (const got of credits) expect(Object.is(got, first)).toBe(true);
    const threats = copies.map((state) => closeThreat(geometry, state, seatOf(state, 2)));
    for (const got of threats) expect(Object.is(got, threats[0])).toBe(true);
    // The Terms oracle agrees with itself across the same shuffles (setup).
    const oracle = copies.map((state) => specCredit(state, played(state, step), state.activePlayer));
    for (const got of oracle) expect(Object.is(got, oracle[0])).toBe(true);
    expect(specPendingCloses(copies[1] ?? origin, seatOf(origin, 2)).map((row) => row.loot)).toEqual(
      specPendingCloses(origin, seatOf(origin, 2)).map((row) => row.loot),
    );
  });

  it('I9 pending closes stay in arrow-id order when groups were inserted reversed', () => {
    const origin = denyBoard('G1');
    const enemy = seatOf(origin, 0);
    const groups = new Map([
      [arrow('-1,5,2'), { owner: enemy, heads: 8, spent: 0 as const }],
      ...[...origin.groups].toReversed(),
    ]);
    expect(pendingCloses(geometry, { ...origin, groups }, enemy).map((row) => String(row.tip))).toEqual([
      String(arrow('-1,4,0')),
      String(arrow('-1,5,2')),
    ]);
  });

  it('I9 pending closes stay in strict arrow-id order', () => {
    // V8's toSorted still orders distinct ids when the comparator is not strict. Arrow-id order is.
    const origin = g1SecondTip();
    const enemy = seatOf(origin, 0);
    const original = Array.prototype.toSorted;
    const strict: typeof Array.prototype.toSorted = function (this: readonly unknown[], compare) {
      if (compare !== undefined) {
        const items: readonly unknown[] = Array.from(this);
        for (const item of items) {
          if (compare(item, item) !== 0) throw new Error('arrow-id order must report an id equal to itself');
        }
        for (let i = 0; i < items.length; i += 1) {
          for (let j = i + 1; j < items.length; j += 1) {
            const forward: unknown = compare(items[i], items[j]);
            const back: unknown = compare(items[j], items[i]);
            if (typeof forward !== 'number' || typeof back !== 'number') {
              throw new Error('arrow-id order must return a number');
            }
            if (Math.sign(forward) !== -Math.sign(back)) {
              throw new Error('arrow-id order must be antisymmetric');
            }
          }
        }
      }
      return original.call(this, compare) as unknown[];
    };
    Array.prototype.toSorted = strict;
    try {
      expect(pendingCloses(geometry, origin, enemy).map((row) => String(row.tip))).toEqual([
        String(arrow('-1,4,0')),
        String(arrow('-1,5,2')),
      ]);
    } finally {
      Array.prototype.toSorted = original;
    }
  });
});

describe('I10 one state renders the same row tags on both doors', () => {
  it('I10 offerText and buildUserPrompt agree, and a tag matches closeRelief', () => {
    const state = denyBoard('G6');
    const me = state.activePlayer;
    const moves = rules.legalMoves(state);
    const door = legalBlock(offerText(state, me));
    const seat = legalBlock(buildUserPrompt(geometry, state, me, moves, false, rules));
    expect(seat).toBe(door);
    for (const move of moves) {
      if (move.kind !== 'step') continue;
      const after = rules.apply(state, move);
      const reliefs = closeRelief(geometry, state, after, me);
      const want = closeReliefTags(reliefs);
      const row = door.split('\n').find((line) => line.includes(`from=${String(move.from)}`) && line.includes(`exit=${String(move.exit)}`) && line.includes(` count=${String(move.count)} `));
      expect(row, moveText(move)).toBeDefined();
      if (row === undefined) return;
      const tags = tagsOf(row);
      expect(tags.slice(tags.length - want.length)).toEqual([...want]);
      for (const relief of reliefs) {
        const tag = `${relief.followUp ? 'denies_close' : 'delays_close'}:${String(relief.enemy)}`;
        expect(tags).toContain(tag);
      }
    }
  });
});

describe('I11 the reading does not special-case a power of two', () => {
  it('I11 relief on the sweep is the general reading, and the module does not name a power of two', () => {
    const src = readFileSync(join(here, '../src/botDenyClose.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/power of two|isPowerOfTwo|attackOdds/);
    for (let h = 2; h <= 16; h += 1) {
      const row = sweepRow(h);
      const state = sweepBoard(h);
      const after = played(state, stepOf(row.attacker, row.tip, 1));
      const delta = closeRelief(geometry, state, after, state.activePlayer).find((entry) => entry.enemy === seatOf(state, 0))?.delta ?? 0;
      const relieved = h === 2 || h === 4 || h === 8 || h === 16;
      expect(delta > 0, `h=${String(h)}`).toBe(relieved);
      expect(delta > 0, `h=${String(h)}`).toBe(specRelief(state, after, state.activePlayer).some((entry) => entry.delta > 0));
    }
  });
});

/**
 * Stryker's instrumenter writes `cover.apply(null, arguments)` and `stryCov_*`
 * helpers into the file this scan reads. Drop only that scaffolding so
 * `\.apply` still rejects a real call, not the harness.
 */
const withoutStrykerScaffold = (src: string): string =>
  src
    .replace(/\bcover\s*\.\s*apply\s*\([^)]*\)/g, '')
    .replace(/\bstryCov\w*\s*(?:\.\s*apply\s*\([^)]*\))?/g, '')
    .split('\n')
    .filter((line) => !/\bstryCov\w*\b|\bcover\s*\.\s*apply\b/.test(line))
    .join('\n');

describe('I12 the deny readings do not apply a move', () => {
  it('I12 botDenyClose does not reference RulesPort, apply, or legalMoves', () => {
    const src = withoutStrykerScaffold(srcOfDeny());
    expect(src).not.toMatch(/RulesPort/);
    expect(src).not.toMatch(/\.apply\b/);
    expect(src).not.toMatch(/legalMoves/);
    expect(src).not.toMatch(/@conquarrow\/rules-core/);
  });
});

const srcOfDeny = (): string => readFileSync(join(here, '../src/botDenyClose.ts'), 'utf8');

const rotateMaps = (state: GameState): GameState => {
  const spin = <K, V>(entries: readonly (readonly [K, V])[]): Map<K, V> =>
    new Map([...entries.slice(1), ...entries.slice(0, 1)]);
  return {
    ...state,
    groups: spin([...state.groups]),
    territory: spin([...state.territory]),
    trails: new Map(
      [...spin([...state.trails])].map(([player, marks]) => {
        const arrows = [...marks];
        return [player, new Set([...arrows.slice(1), ...arrows.slice(0, 1)])] as const;
      }),
    ),
    spawners: spin([...state.spawners]),
  };
};


