/**
 * Fixtures for docs/spec/agent-offer-combat-owner.
 *
 * Generated tiling, seat A to move, seat D the other named seat. Exits are
 * asked of GeometryPort — the home tip's one own-territory exit and two
 * neutral exits — then patched. A setup miss throws `setup:`, never a rule error.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { ArrowId, GameState, Group, PlayerId, StepMove } from '@conquarrow/contracts';
import { endTurn } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import {
  COMBAT_PREVIEW_LEGEND,
  EXIT_OWNER_LEGEND,
  annotateMove,
  formatLegalMoves,
  offerText,
} from '../src/index';

export const geometry = makeTiling();
export const rules = makeRules(geometry);

/** Spec legend line. The skeleton must become this string. */
export const EXIT_OWNER_LEGEND_TEXT =
  'exit_owner=me|none|<seat>: who owns destination territory; onto_home means me';

/** Spec legend line. The skeleton must become this string. */
export const COMBAT_PREVIEW_LEGEND_TEXT =
  'combat=AvD a-X d-Y land=yes|no: combat preview; A=count attacking, D=defender heads, X/Y heads lost, land=yes iff attacker lands';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

export const readSpecMd = (): string => readFileSync(join(repoRoot, 'SPEC.md'), 'utf8');

export interface Seats {
  readonly state: GameState;
  readonly me: PlayerId;
  readonly rival: PlayerId;
}

/** 4-seat opening. Active seat is A; the fourth seat is D. */
export const fourSeatOpening = (): Seats => {
  const state = makeMatch({ dominationN: 5, R: 7, homeOffset: 5, playerCount: 4, spawnerSeed: 1 });
  const me = state.activePlayer;
  const rival = state.players[3];
  if (rival === undefined || String(me) !== 'A' || String(rival) !== 'D') {
    throw new Error('setup: expected seat A to move and seat D seated');
  }
  return { state, me, rival };
};

export interface HomeExits {
  readonly from: ArrowId;
  readonly mine: ArrowId;
  readonly neutrals: readonly [ArrowId, ArrowId];
}

/** The active stack's grain exits: one already mine, two unclaimed. */
export const homeExits = (state: GameState): HomeExits => {
  const from = [...state.groups.entries()].find(([, group]) => group.owner === state.activePlayer)?.[0];
  if (from === undefined) throw new Error('setup: the active seat has no stack');
  const outs = geometry.outArrows(geometry.target(from));
  const mine = outs.find((arrow) => state.territory.get(arrow) === state.activePlayer);
  const neutrals = outs.filter((arrow) => state.territory.get(arrow) === undefined);
  const first = neutrals[0];
  const second = neutrals[1];
  if (mine === undefined || first === undefined || second === undefined) {
    throw new Error('setup: home tip lacks one own-territory exit and two neutral exits');
  }
  return { from, mine, neutrals: [first, second] };
};

export const withHeads = (state: GameState, arrow: ArrowId, heads: number): GameState => {
  const group = state.groups.get(arrow);
  if (group === undefined) throw new Error('setup: no group to resize');
  const groups = new Map(state.groups);
  groups.set(arrow, { ...group, heads });
  return { ...state, groups };
};

export const placeGroup = (state: GameState, arrow: ArrowId, group: Group): GameState => {
  const groups = new Map(state.groups);
  groups.set(arrow, group);
  return { ...state, groups };
};

export const withOwner = (state: GameState, arrow: ArrowId, owner: PlayerId | undefined): GameState => {
  const territory = new Map(state.territory);
  if (owner === undefined) territory.delete(arrow);
  else territory.set(arrow, owner);
  return { ...state, territory };
};

export const withTrail = (state: GameState, player: PlayerId, arrow: ArrowId): GameState => {
  const trails = new Map<PlayerId, ReadonlySet<ArrowId>>();
  for (const [seat, arrows] of state.trails) trails.set(seat, arrows);
  const next = new Set(trails.get(player) ?? []);
  next.add(arrow);
  trails.set(player, next);
  return { ...state, trails };
};

/**
 * One offer that can show me, none, and D, plus a 1v1 land and a 2v3 wipe.
 * `mine` holds a 1-head D stack. `neutral` holds a 3-head D stack. `enemyLand`
 * is D territory and empty.
 */
export const showcase = (): Seats & HomeExits & { readonly neutral: ArrowId; readonly enemyLand: ArrowId } => {
  const seats = fourSeatOpening();
  const exits = homeExits(seats.state);
  const neutral = exits.neutrals[0];
  const enemyLand = exits.neutrals[1];
  let state = placeGroup(seats.state, exits.mine, { owner: seats.rival, heads: 1, spent: 0 });
  state = placeGroup(state, neutral, { owner: seats.rival, heads: 3, spent: 0 });
  state = withOwner(state, enemyLand, seats.rival);
  return { ...seats, state, ...exits, neutral, enemyLand };
};

export const stepAt = (state: GameState, from: ArrowId, exit: ArrowId, count: number): StepMove => {
  const move = rules.legalMoves(state).find(
    (candidate): candidate is StepMove =>
      candidate.kind === 'step' && candidate.from === from && candidate.exit === exit && candidate.count === count,
  );
  if (move === undefined) {
    throw new Error(`setup: ${String(from)} -> ${String(exit)} x${String(count)} is not legal`);
  }
  return move;
};

export const rowsOf = (state: GameState, me: PlayerId = state.activePlayer): readonly string[] =>
  formatLegalMoves(rules.legalMoves(state), geometry, rules, state, me)
    .split('\n')
    .filter((line) => line.length > 0);

export const rowOf = (state: GameState, from: ArrowId, exit: ArrowId, count: number): string => {
  const needle = `from=${String(from)} exit=${String(exit)} count=${String(count)} `;
  const row = rowsOf(state).find((line) => line.includes(needle));
  if (row === undefined) throw new Error(`setup: no rendered row ${needle.trim()}`);
  return row;
};

export const tagsOf = (row: string): readonly string[] => {
  const match = /\btags=(\S+)/.exec(row);
  const body = match?.[1];
  return body === undefined ? [] : body.split(',');
};

export const ownerTag = (row: string): string | undefined => tagsOf(row).find((tag) => tag.startsWith('exit_owner='));

export const expectedOwnerTag = (state: GameState, exit: ArrowId, me: PlayerId): string => {
  const owner = state.territory.get(exit);
  if (owner === undefined) return 'exit_owner=none';
  if (owner === me) return 'exit_owner=me';
  return `exit_owner=${String(owner)}`;
};

export interface BattleFacts {
  readonly aLost: number;
  readonly dLost: number;
  readonly landed: boolean;
  readonly clause: string;
}

/**
 * Fight-to-wipe remainder, the semantics of `resolveBattle`, built only from
 * `RulesPort.combatLosses`. The engine does not export `resolveBattle`.
 */
const fightToWipe = (attackerCount: number, defenderHeads: number): { readonly aRem: number; readonly dRem: number } => {
  let a = attackerCount;
  let d = defenderHeads;
  for (let guard = 0; a > 0 && d > 0; guard += 1) {
    const losses = rules.combatLosses(a, d);
    if (losses.attacker === 0 && losses.defender === 0) {
      throw new Error(`setup: battle round produced zero losses for A=${String(a)}, D=${String(d)}`);
    }
    a -= losses.attacker;
    d -= losses.defender;
    if (guard > 1000) throw new Error('setup: battle did not terminate');
  }
  return { aRem: a, dRem: d };
};

/** `combat=AvD a-X d-Y land=Z` from fight-to-wipe of `RulesPort.combatLosses`. */
export const battleFacts = (count: number, defender: number): BattleFacts => {
  const { aRem, dRem } = fightToWipe(count, defender);
  const landed = aRem > 0 && dRem === 0;
  const aLost = count - aRem;
  const dLost = defender - dRem;
  return {
    aLost,
    dLost,
    landed,
    clause: `combat=${String(count)}v${String(defender)} a-${String(aLost)} d-${String(dLost)} land=${landed ? 'yes' : 'no'}`,
  };
};

/** Heads lost and whether the attacker stands on the exit, read off `apply`. */
export const lossesFromApply = (
  state: GameState,
  move: StepMove,
): { readonly aLost: number; readonly dLost: number; readonly landed: boolean } => {
  const dest = state.groups.get(move.exit);
  if (dest === undefined || dest.owner === state.activePlayer) throw new Error('setup: step is not an attack');
  const after = rules.apply(state, move);
  const standing = after.groups.get(move.exit);
  const landed = standing !== undefined && standing.owner === state.activePlayer;
  const defenderLeft = standing !== undefined && standing.owner === dest.owner ? standing.heads : 0;
  const attackerLeft = landed ? standing.heads : 0;
  return { aLost: move.count - attackerLeft, dLost: dest.heads - defenderLeft, landed };
};

/** `combat=` sits after `trailLen=`, before `advances=` / `denies=` and before `tags=`. */
export const expectCombatPlacement = (row: string, clause: string): void => {
  const trail = row.indexOf(' trailLen=');
  const at = row.indexOf(clause);
  const tags = row.indexOf(' tags=');
  expect(trail, row).toBeGreaterThan(0);
  expect(at, row).toBeGreaterThan(trail);
  expect(tags, row).toBeGreaterThan(at);
  const advances = row.indexOf(' advances=');
  const denies = row.indexOf(' denies=');
  if (advances !== -1) expect(at, row).toBeLessThan(advances);
  if (denies !== -1) expect(at, row).toBeLessThan(denies);
  const tagTail = row.slice(tags);
  expect(tagTail, row).not.toContain('combat=');
  expect(tagTail.split(',')).toContain('combat');
};

export const expectOwner = (row: string, tag: string): void => {
  const owners = tagsOf(row).filter((item) => item.startsWith('exit_owner='));
  expect(owners, row).toEqual([tag]);
};

export const legendOf = (text: string): string => {
  const line = text.split('\n').find((row) => row.startsWith('LEGAL_MOVES '));
  if (line === undefined) throw new Error('setup: offer has no LEGAL_MOVES legend');
  return line;
};

export const expectLegendLines = (text: string): void => {
  const legend = legendOf(text);
  expect(EXIT_OWNER_LEGEND).toBe(EXIT_OWNER_LEGEND_TEXT);
  expect(COMBAT_PREVIEW_LEGEND).toBe(COMBAT_PREVIEW_LEGEND_TEXT);
  expect(legend).toContain(EXIT_OWNER_LEGEND_TEXT);
  expect(legend).toContain(COMBAT_PREVIEW_LEGEND_TEXT);
  expect(legend).toContain('onto_home');
  expect(legend).toContain('combat');
  expect(legend).toContain('tags=outcomes');
  expect(legend).toContain('advances=');
};

/** Clauses the spec and C11 require of `AGENT_TEACHING_NOTE`. */
export const expectTeaching = (note: string): void => {
  expect(note).toMatch(/lone head cannot attack/);
  expect(note).toMatch(/at least one head must (?:stay|remain) on `?from`?/);
  expect(note).toMatch(/may not empty/);
  expect(note).toContain('count=1');
  expect(note).toMatch(/no attacker cost/);
  expect(note).toContain('D=1');
  expect(note).toContain('combat=1v1 a-0 d-1 land=yes');
  expect(note).toMatch(/1-for-1/);
  expect(note).toMatch(/does not land/);
  expect(note).toMatch(/D≥2/);
  expect(note).toContain('combat=1v3 a-1 d-1 land=no');
  expect(note).toMatch(/another player's territory/);
  expect(note).toMatch(/my territory/);
  expect(note).toMatch(/my trail/);
  expect(note).toMatch(/territory-grade|territory grade/);
  expect(note).toMatch(/no life line/);
  expect(note).toMatch(/converts intact/);
  expect(note).toMatch(/stack grade/);
  expect(note).toMatch(/dormant/);
  expect(note).toContain('exit_owner=me');
  expect(note).toContain('exit_owner=none');
  expect(note).toContain('exit_owner=<seat>');
  expect(note).toContain('onto_home');
  expect(note).toContain('combat=');
  expect(note).toMatch(/\bcombat\b/);
  expect(note).toMatch(/facts?, not orders|they are not orders/);
  expect(note).toMatch(/SPEC\.md wins/);
  expect(note).toContain('§4');
  expect(note).toContain('§6.2');
  expect(note).toContain('§6.3');
  expect(note).not.toContain('not implemented');
};

export const endTurnRow = (state: GameState, me: PlayerId = state.activePlayer): string =>
  annotateMove(geometry, rules, state, me, endTurn());

export const renderedOffer = (state: GameState, me: PlayerId = state.activePlayer): string => offerText(state, me);
