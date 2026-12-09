/**
 * Door fixtures for docs/spec/agent-offer-combat-owner.
 *
 * The leaf is the probed object store. The handler keeps the offer rule.
 *
 * @see docs/spec/agent-offer-combat-owner/SCENARIOS.md
 */

import { expect } from 'vitest';
import type { ArrowId, GameState, Group, PlayerId } from '@conquarrow/contracts';
import { chairUserHash, type InviteSeat } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { AGENT_TEACHING_NOTE } from '@conquarrow/byok-offer';
import { gameLogKey, gameStateKey, inviteKey } from '../src/s3-keys';
import { carolHash, groupHashOfUserHashes } from './support';
import {
  CAROL,
  TOKEN,
  accessToken,
  agent,
  geometry,
  heuristicSeat,
  human,
  inviteHandle,
  offerBlock,
  postDoor,
  rules,
  seedStarted,
  toolJson,
  toolTexts,
  toolsCall,
  type RemoteRig,
} from './remote-agent-mcp.support';

export const EXIT_OWNER_LEGEND_TEXT =
  'exit_owner=me|none|<seat>: who owns destination territory; onto_home means me';

export const COMBAT_PREVIEW_LEGEND_TEXT =
  'combat=AvD a-X d-Y land=yes|no: combat preview; A=count attacking, D=defender heads, X/Y heads lost, land=yes iff attacker lands';

export const GAME = '000001';

export const carol = (): string => carolHash();

export const agentSeats = (): readonly InviteSeat[] => [
  agent(carol()),
  human(carol()),
  heuristicSeat(),
  heuristicSeat(),
];

export const groupOf = (seats: readonly InviteSeat[]): string =>
  groupHashOfUserHashes(
    seats.flatMap((seat) => (seat.kind === 'human' ? [chairUserHash(seat)].filter((hash): hash is string => hash !== undefined) : [])),
  );

export interface Showcase {
  readonly state: GameState;
  readonly me: PlayerId;
  readonly rival: PlayerId;
  readonly from: ArrowId;
  readonly mine: ArrowId;
  readonly neutral: ArrowId;
  readonly enemyLand: ArrowId;
}

const withOwner = (state: GameState, arrow: ArrowId, owner: PlayerId): GameState => {
  const territory = new Map(state.territory);
  territory.set(arrow, owner);
  return { ...state, territory };
};

const placeGroup = (state: GameState, arrow: ArrowId, group: Group): GameState => {
  const groups = new Map(state.groups);
  groups.set(arrow, group);
  return { ...state, groups };
};

/**
 * Seat A to move. Home exit holds a 1-head D stack. One neutral holds a 3-head
 * D stack. The other neutral is D territory and empty.
 */
export const showcase = (): Showcase => {
  const state0 = makeMatch({ dominationN: 5, R: 7, homeOffset: 5, playerCount: 4, spawnerSeed: 1 });
  const me = state0.activePlayer;
  const rival = state0.players[3];
  if (rival === undefined || String(me) !== 'A' || String(rival) !== 'D') {
    throw new Error('setup: expected seat A to move and seat D seated');
  }
  const from = [...state0.groups.entries()].find(([, group]) => group.owner === me)?.[0];
  if (from === undefined) throw new Error('setup: seat A has no stack');
  const outs = geometry.outArrows(geometry.target(from));
  const mine = outs.find((arrow) => state0.territory.get(arrow) === me);
  const neutrals = outs.filter((arrow) => state0.territory.get(arrow) === undefined);
  const neutral = neutrals[0];
  const enemyLand = neutrals[1];
  if (mine === undefined || neutral === undefined || enemyLand === undefined) {
    throw new Error('setup: home tip lacks one own-territory exit and two neutral exits');
  }
  let state = placeGroup(state0, mine, { owner: rival, heads: 1, spent: 0 });
  state = placeGroup(state, neutral, { owner: rival, heads: 3, spent: 0 });
  state = withOwner(state, enemyLand, rival);
  return { state, me, rival, from, mine, neutral, enemyLand };
};

export const seedShowcase = (rig: RemoteRig, state: GameState = showcase().state): readonly InviteSeat[] => {
  const seats = agentSeats();
  seedStarted(rig, {
    token: TOKEN,
    groupHash: groupOf(seats),
    gameNumber: GAME,
    seats,
    state,
    version: 1,
    members: [carol()],
  });
  return seats;
};

export const observe = (rig: RemoteRig) =>
  postDoor(rig, toolsCall('observe', { handle: inviteHandle() }), accessToken(rig, CAROL.sub));

export const move = (rig: RemoteRig, args: Record<string, unknown>) =>
  postDoor(rig, toolsCall('move', { handle: inviteHandle(), ...args }), accessToken(rig, CAROL.sub));

export const listTools = (rig: RemoteRig) =>
  postDoor(rig, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, accessToken(rig, CAROL.sub));

export const requireOffer = (result: Awaited<ReturnType<typeof observe>>): string => {
  const offer = offerBlock(result);
  if (offer === undefined) throw new Error(`setup: no offer block (${JSON.stringify(toolJson(result))})`);
  return offer;
};

/** JSON block, then the offer block — the diagram's visible reply. */
export const expectJsonThenOffer = (result: Awaited<ReturnType<typeof observe>>): string => {
  const texts = toolTexts(result);
  expect(texts[0], 'JSON block').toContain('"blocks"');
  const offer = requireOffer(result);
  expect(texts.indexOf(offer)).toBeGreaterThan(texts.findIndex((text) => text.includes('"blocks"')));
  return offer;
};

export const stepLines = (offer: string): readonly string[] =>
  offer.split('\n').filter((line) => /^\[\d+\] step /.test(line));

export const expectOfferFacts = (offer: string): void => {
  const steps = stepLines(offer);
  expect(steps.length).toBeGreaterThan(0);
  for (const line of steps) {
    expect(line).toMatch(/exit_owner=(me|none|[A-H])\b/);
    expect(line.match(/exit_owner=/g)?.length).toBe(1);
  }
  expect(offer).toContain('exit_owner=me');
  expect(offer).toContain('exit_owner=none');
  expect(offer).toContain('exit_owner=D');
  expect(offer).toContain('onto_home');
  expect(offer).toContain('combat=1v1 a-0 d-1 land=yes');
  expect(offer).toContain('combat=2v3 a-2 d-3 land=no');
  expect(offer).toContain(' tags=');
  const combatRows = steps.filter((line) => /\btags=[^\n]*\bcombat\b/.test(line));
  expect(combatRows.length).toBeGreaterThan(0);
  for (const line of combatRows) {
    expect(line).toMatch(/combat=\d+v\d+ a-\d+ d-\d+ land=(yes|no)/);
    expect(line.indexOf('combat=')).toBeGreaterThan(line.indexOf(' trailLen='));
    expect(line.indexOf('combat=')).toBeLessThan(line.indexOf(' tags='));
  }
  const quiet = steps.filter((line) => !/\btags=[^\n]*\bcombat\b/.test(line));
  expect(quiet.length).toBeGreaterThan(0);
  for (const line of quiet) expect(line).not.toContain('combat=');
  expect(offer).toContain(EXIT_OWNER_LEGEND_TEXT);
  expect(offer).toContain(COMBAT_PREVIEW_LEGEND_TEXT);
};

export const storeTrace = (rig: RemoteRig): readonly string[] =>
  rig.storeMock.probe.calls.map((call) => `${call.method} ${String(call.args[0])}`);

export const expectReadInviteStateLog = (rig: RemoteRig, seats: readonly InviteSeat[]): void => {
  const trace = storeTrace(rig);
  const invite = `get ${inviteKey(TOKEN)}`;
  const state = `get ${gameStateKey(groupOf(seats), GAME)}`;
  const log = `get ${gameLogKey(groupOf(seats), GAME)}`;
  expect(trace.indexOf(invite)).toBeGreaterThanOrEqual(0);
  expect(trace.indexOf(state)).toBeGreaterThan(trace.indexOf(invite));
  expect(trace.indexOf(log)).toBeGreaterThan(trace.indexOf(state));
};

/** Clauses C11 and the shared-note section require. */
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
  expect(note).toContain('D≥2');
  expect(note).toContain('combat=1v3 a-1 d-1 land=no');
  expect(note).toMatch(/another player's territory/);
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
  expect(note).toMatch(/facts?, not orders|they are not orders/);
  expect(note).toMatch(/SPEC\.md wins/);
  expect(note).toContain('§4');
  expect(note).toContain('§6.2');
  expect(note).toContain('§6.3');
  expect(note).toContain(AGENT_TEACHING_NOTE);
};

export { AGENT_TEACHING_NOTE, CAROL, TOKEN, rules };
