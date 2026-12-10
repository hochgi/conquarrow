/**
 * One component test per SCENARIOS.md diagram-1 path, including every alt.
 * The MCP door is the component. ObjectStore is the probed leaf.
 *
 * @see docs/spec/mcp-batch-refusal/SCENARIOS.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { ArrowId, GameState, Group, InviteSeat, Move, PlayerId, StepMove } from '@conquarrow/contracts';
import { chairUserHash, ContractViolation } from '@conquarrow/contracts';
import { BATCH_RULE } from '@conquarrow/byok-offer';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { parseLogLine } from '../src/game-log';
import { gameLogKey, gameStateKey } from '../src/s3-keys';
import { aliceHash, carolHash, groupHashOfUserHashes } from './support';
import {
  CAROL,
  TOKEN,
  accessToken,
  agent,
  atSeat,
  createRemoteRig,
  failNextPut,
  geometry,
  heuristicSeat,
  human,
  inviteHandle,
  jsonOf,
  offerBlock,
  opening,
  postDoor,
  requireStepAt,
  rules,
  seedStarted,
  storedVersion,
  toolContent,
  toolJson,
  toolTexts,
  toolsCall,
  type RemoteRig,
} from './remote-agent-mcp.support';

const C = (): string => carolHash();
const A = (): string => aliceHash();
const GAME = '000001';

const NEW_BATCH_RULE =
  'Batch rule: an integer is a row of this offer; rows start where stacks stand now, and earlier steps in the reply do not update them. To walk a stack on from where it landed, give the step itself: {"from":"<arrow>","exit":"<arrow>","count":n}. Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.';

const TWO = { dominationN: 5, R: 7, homeOffset: 5, playerCount: 2, spawnerSeed: 1 } as const;

let rig: RemoteRig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const open = (): RemoteRig => {
  rig = createRemoteRig();
  return rig;
};

const groupOf = (seats: readonly InviteSeat[]): string =>
  groupHashOfUserHashes(
    seats.flatMap((seat) => (seat.kind === 'human' ? [chairUserHash(seat)].filter((hash): hash is string => hash !== undefined) : [])),
  );

const seed = (live: RemoteRig, seats: readonly InviteSeat[], state: GameState): string => {
  const group = groupOf(seats);
  seedStarted(live, {
    token: TOKEN,
    groupHash: group,
    gameNumber: GAME,
    seats,
    state,
    version: 1,
    members: [C(), A()],
  });
  live.storeMock.probe.clearCalls();
  live.notifier.probe.clearCalls();
  return group;
};

const agentToken = (live: RemoteRig): string => accessToken(live, CAROL.sub);

const callMove = (live: RemoteRig, args: Record<string, unknown>) =>
  postDoor(live, toolsCall('move', { handle: inviteHandle(), ...args }), agentToken(live));

const lastStepRow = (state: GameState): number => {
  const offer = rules.legalMoves(state);
  let last = -1;
  for (const [index, row] of offer.entries()) {
    if (row.kind === 'step') last = index;
  }
  return last;
};

const mcpSentence = (k: number, n: number, what: string, reason: string, hint = ''): string =>
  `entry ${String(k)} of ${String(n)} (${what}) is refused: ${reason}.${hint} Nothing was applied; state and version are unchanged.`;

const hint = (k: number): string =>
  ` Rows keep the numbers of the offer you answered; entries 0-${String(k - 1)} did not renumber them.`;

const note = (entry: number, winner: string, first: number, last: number): string => {
  const tail = first === last ? `Entry ${String(first)} was ignored.` : `Entries ${String(first)}-${String(last)} were ignored.`;
  return `The match ended at entry ${String(entry)} (${winner} won). ${tail}`;
};

const unchanged = (live: RemoteRig, group: string, before: string): void => {
  live.storeMock.probe.on('put').expect.neverCalled();
  live.storeMock.probe.on('delete').expect.neverCalled();
  expect(live.data.get(gameStateKey(group, GAME))).toBe(before);
  expect(live.data.get(gameLogKey(group, GAME))).toBeUndefined();
  live.notifier.probe.on('post').expect.neverCalled();
};

const refusedShape = (
  result: Awaited<ReturnType<typeof callMove>>,
  sentence: string,
  detail: Record<string, unknown>,
): void => {
  expect(toolContent(result)?.isError).toBe(true);
  expect(toolJson(result)).toMatchObject({ error: sentence, stop: false, refused: { ...detail, applied: 0 } });
  expect(toolJson(result)).not.toHaveProperty('matchEnded');
  expect(toolJson(result)).not.toHaveProperty('blocks');
  expect(offerBlock(result)).toBeUndefined();
};

const borders = (id: ArrowId, state: GameState): boolean => {
  for (const vertex of state.spawners.keys()) {
    for (const border of geometry.borderArrows(vertex)) if (border === id) return true;
  }
  return false;
};

/**
 * The proven capture: seat 0's home wipes the other seat's last head, and one
 * other step from that home does not. Labels are swapped so the mover is B,
 * which is the agent seat in the background.
 */
const captureBoard = (): {
  readonly state: GameState;
  readonly me: PlayerId;
  readonly other: PlayerId;
  readonly winIndex: number;
  readonly extraIndex: number;
  readonly winning: StepMove;
} => {
  const openingState = makeMatch(TWO);
  const mover = openingState.players[0];
  const victimOwner = openingState.players[1];
  if (mover === undefined || victimOwner === undefined) throw new Error('setup: two seats');
  const home = [...openingState.groups.entries()].find(([, group]) => group.owner === mover)?.[0];
  if (home === undefined) throw new Error('setup: no home stack');
  const victim = geometry.outArrows(geometry.target(home))[0];
  if (victim === undefined) throw new Error('setup: no exit');
  const bare = [...geometry.window(geometry.origin(home), 6).arrows].find(
    (id) =>
      id !== home &&
      id !== victim &&
      !openingState.groups.has(id) &&
      openingState.territory.get(id) === undefined &&
      !borders(id, openingState),
  );
  if (bare === undefined) throw new Error('setup: no bare arrow');
  const territory = new Map<ArrowId, PlayerId>();
  for (const [id, owner] of openingState.territory) if (owner === mover) territory.set(id, owner);
  territory.set(bare, victimOwner);
  const groups = new Map<ArrowId, Group>();
  for (const [id, group] of openingState.groups) if (group.owner === mover) groups.set(id, group);
  groups.set(victim, { owner: victimOwner, heads: 1, spent: 0 });
  const built: GameState = { ...openingState, groups, territory, activePlayer: mover };
  const [a, b] = built.players;
  if (a === undefined || b === undefined) throw new Error('setup: players');
  const swapped = (id: PlayerId): PlayerId => (id === a ? b : a);
  const state: GameState = {
    ...built,
    players: built.players.map(swapped),
    activePlayer: swapped(built.activePlayer),
    groups: new Map([...built.groups].map(([id, group]) => [id, { ...group, owner: swapped(group.owner) }])),
    territory: new Map([...built.territory].map(([id, owner]) => [id, swapped(owner)])),
  };
  const me = state.activePlayer;
  const other = state.players.find((player) => player !== me);
  if (other === undefined) throw new Error('setup: no other seat');
  if (String(me) !== 'B') throw new Error(`setup: mover is ${String(me)}, wanted B`);
  const offer = rules.legalMoves(state);
  const winIndex = offer.findIndex(
    (move) => move.kind === 'step' && move.from === home && move.exit === victim && move.count === 1,
  );
  const winning = offer[winIndex];
  if (winning === undefined || winning.kind !== 'step') throw new Error('setup: winning step not offered');
  const extraIndex = offer.findIndex(
    (move) => move.kind === 'step' && move.from === home && move.exit !== victim && move.count === 1,
  );
  if (extraIndex < 0) throw new Error('setup: no non-winning step');
  const extra = offer[extraIndex];
  if (extra === undefined || extra.kind !== 'step') throw new Error('setup: extra is not a step');
  const afterExtra = rules.apply(state, extra);
  if (afterExtra.winner !== undefined) throw new Error('setup: the prefix step ended the match');
  const still = rules.legalMoves(afterExtra).some(
    (move) => move.kind === 'step' && move.from === winning.from && move.exit === winning.exit && move.count === winning.count,
  );
  if (!still) throw new Error('setup: the winning step is not legal after the prefix');
  if (rules.apply(afterExtra, winning).winner !== me) throw new Error('setup: the second step did not crown the mover');
  return { state, me, other, winIndex, extraIndex, winning };
};

const engineMessage = (state: GameState, move: StepMove): string => {
  try {
    rules.apply(state, move);
  } catch (error) {
    if (error instanceof ContractViolation) return error.message;
    throw error;
  }
  throw new Error('setup: apply accepted the refused step');
};

describe('SCENARIOS.md 1 — MCP move', () => {
  it('alt not this seat\'s turn: stop, and no entry is looked at', async () => {
    const live = open();
    const state = atSeat(opening(3), 0);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';

    const result = await callMove(live, { moves: [99], endTurn: false });

    expect(toolJson(result)).toMatchObject({ stop: true, reason: 'not-your-turn' });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolContent(result)?.isError).toBe(false);
    unchanged(live, group, before);
  });

  it('alt the game is over: stop game-over with the summary, and no refusal', async () => {
    const live = open();
    const base = atSeat(opening(3), 1);
    const winner = base.players[0];
    if (winner === undefined) throw new Error('setup: no winner seat');
    const state = { ...base, winner };
    const seats = [human(C()), agent(C()), heuristicSeat()];
    seed(live, seats, state);

    const result = await callMove(live, { moves: [99], endTurn: true });

    expect(toolJson(result)).toMatchObject({ stop: true, reason: 'game-over' });
    expect(toolJson(result)?.['summary']).toMatchObject({ winner: String(winner) });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolContent(result)?.isError).toBe(false);
    live.storeMock.probe.on('put').expect.neverCalled();
  });

  it('alt the reply is not usable: the error is unchanged and nothing is written', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';

    const result = await callMove(live, { moves: [{ from: 'a', exit: 'b', count: 0 }], endTurn: false });

    expect(toolJson(result)).toMatchObject({ error: 'reply is not usable', stop: false });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolContent(result)?.isError).toBe(true);
    unchanged(live, group, before);
  });

  it('alt empty moves and endTurn false: the current offer, version unchanged, no refusal', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);

    const result = await callMove(live, { moves: [], endTurn: false });

    expect(toolJson(result)).toMatchObject({ stop: false });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolJson(result)).not.toHaveProperty('error');
    expect(offerBlock(result)).toBeDefined();
    expect(storedVersion(live, group, GAME)).toBe(1);
    live.storeMock.probe.on('put').expect.neverCalled();
  });

  it('alt an entry is refused: unknown row, applied 0, no write, no offer', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';
    const last = lastStepRow(state);
    const sentence = mcpSentence(0, 1, 'row 99', `row 99 is not in the offer (rows 0-${String(last)})`);

    const result = await callMove(live, { moves: [99], endTurn: false });

    refusedShape(result, sentence, {
      entry: 0,
      of: 1,
      submitted: 99,
      code: 'unknown_row',
      reason: `row 99 is not in the offer (rows 0-${String(last)})`,
    });
    expect(toolJson(result)?.['refused']).not.toHaveProperty('step');
    expect(toolJson(result)?.['refused']).not.toHaveProperty('hint');
    unchanged(live, group, before);
  });

  it('C2 a stale row is rejected with the engine reason and the hint, and still writes nothing', async () => {
    const live = open();
    const start = atSeat(opening(3), 1);
    const me = start.activePlayer;
    const home = [...start.groups.entries()].find(([, group]) => group.owner === me)?.[0];
    if (home === undefined) throw new Error('setup: no stack');
    const group = start.groups.get(home);
    if (group === undefined) throw new Error('setup: no group');
    const groups = new Map(start.groups);
    groups.set(home, { ...group, heads: 1, spent: 0 });
    const state = { ...start, groups };
    const offer = rules.legalMoves(state);
    const rows = offer.flatMap((move, index) =>
      move.kind === 'step' && move.from === home && move.count === 1 ? [{ index, move }] : [],
    );
    const first = rows[0];
    const second = rows[1];
    if (first === undefined || second === undefined) throw new Error('setup: need two rows of the stack');
    const at = rules.apply(state, first.move);
    const reason = engineMessage(at, second.move);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const groupHash = seed(live, seats, state);
    const before = live.data.get(gameStateKey(groupHash, GAME)) ?? '';
    const shown = `row ${String(second.index)}: from=${String(second.move.from)} exit=${String(second.move.exit)} count=1`;
    const sentence = mcpSentence(1, 2, shown, reason, hint(1));

    const result = await callMove(live, { moves: [first.index, second.index], endTurn: false });

    refusedShape(result, sentence, {
      entry: 1,
      of: 2,
      submitted: second.index,
      code: 'rejected',
      reason,
      hint: hint(1),
      step: { from: String(second.move.from), exit: String(second.move.exit), count: 1 },
    });
    unchanged(live, groupHash, before);
  });

  it('C4 the endTurn row is end_turn_row', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    const row = rules.legalMoves(state).findIndex((move) => move.kind === 'endTurn');
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';
    const reason = `row ${String(row)} is endTurn; send endTurn:true instead of a row`;
    const sentence = mcpSentence(0, 1, `row ${String(row)}`, reason);

    const result = await callMove(live, { moves: [row], endTurn: false });

    refusedShape(result, sentence, { entry: 0, of: 1, submitted: row, code: 'end_turn_row', reason });
    expect(toolJson(result)?.['refused']).not.toHaveProperty('hint');
    unchanged(live, group, before);
  });

  it('C6 a lone-head attack is rejected with the stay-behind sentence', async () => {
    const live = open();
    const start = atSeat(opening(3), 1);
    const me = start.activePlayer;
    const home = [...start.groups.entries()].find(([, group]) => group.owner === me);
    if (home === undefined) throw new Error('setup: no home');
    const [from, group] = home;
    const exit = geometry.outArrows(geometry.target(from)).find((arrow) => !start.groups.has(arrow));
    const other = start.players.find((player) => player !== me);
    if (exit === undefined || other === undefined) throw new Error('setup: no fight');
    const groups = new Map(start.groups);
    groups.set(from, { ...group, heads: 1, spent: 0 });
    groups.set(exit, { owner: other, heads: 1, spent: 0 });
    const state = { ...start, groups };
    const attack: StepMove = { kind: 'step', from, exit, count: 1 };
    const reason = engineMessage(state, attack);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const groupHash = seed(live, seats, state);
    const before = live.data.get(gameStateKey(groupHash, GAME)) ?? '';
    const submitted = { from: String(from), exit: String(exit), count: 1 };
    const sentence = mcpSentence(0, 1, `step from=${String(from)} exit=${String(exit)} count=1`, reason);

    const result = await callMove(live, { moves: [submitted], endTurn: false });

    refusedShape(result, sentence, { entry: 0, of: 1, submitted, code: 'rejected', reason });
    expect(toolJson(result)?.['refused']).not.toHaveProperty('hint');
    unchanged(live, groupHash, before);
  });

  it('C9 exact k=2 construction: entries 0 and 1 apply in simulation; refused entry 2 voids all', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    requireStepAt(state, 1);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';
    const last = lastStepRow(state);
    const reason = `row 99 is not in the offer (rows 0-${String(last)})`;
    const sentence = mcpSentence(2, 3, 'row 99', reason, hint(2));

    const result = await callMove(live, { moves: [0, 1, 99], endTurn: false });

    refusedShape(result, sentence, {
      entry: 2,
      of: 3,
      submitted: 99,
      code: 'unknown_row',
      reason,
      hint: hint(2),
    });
    unchanged(live, group, before);
    expect(storedVersion(live, group, GAME)).toBe(1);
  });

  it('C9 / E8 / E10b a refused reply with a legal prefix and endTurn writes nothing and does not end the turn', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    const first = rules.legalMoves(state)[0];
    if (first === undefined || first.kind !== 'step') throw new Error('setup: row 0 is not a step');
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';
    const last = lastStepRow(state);
    const reason = `row 99 is not in the offer (rows 0-${String(last)})`;
    const sentence = mcpSentence(1, 2, 'row 99', reason, hint(1));

    const result = await callMove(live, { moves: [0, 99], endTurn: true });

    refusedShape(result, sentence, {
      entry: 1,
      of: 2,
      submitted: 99,
      code: 'unknown_row',
      reason,
      hint: hint(1),
    });
    expect(sentence.endsWith('Nothing was applied; state and version are unchanged.')).toBe(true);
    unchanged(live, group, before);
    expect(storedVersion(live, group, GAME)).toBe(1);
  });

  it('else an entry ends the match: later entries are ignored, one conditional put, the note is not an error', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    const group = seed(live, seats, board.state);
    const ended = note(1, String(board.me), 2, 3);

    const result = await callMove(live, { moves: [board.extraIndex, board.winIndex, 99, 100], endTurn: false });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({
      applied: true,
      stop: true,
      version: 2,
      matchEnded: { entry: 1, winner: String(board.me), ignored: [2, 3] },
    });
    expect(toolJson(result)?.['summary']).toMatchObject({ winner: String(board.me) });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolTexts(result)).toContain(ended);
    const puts = live.storeMock.probe.on('put').calls.map((call) => ({
      method: call.method,
      path: call.args[0],
      ifMatch: call.args[2]?.ifMatch,
    }));
    const stateAt = puts.findIndex((put) => put.path === gameStateKey(group, GAME));
    const logAt = puts.findIndex((put) => put.path === gameLogKey(group, GAME));
    expect(puts[stateAt]).toMatchObject({ method: 'put' });
    expect(typeof puts[stateAt]?.ifMatch).toBe('string');
    expect(logAt).toBeGreaterThan(stateAt);
    expect(storedVersion(live, group, GAME)).toBe(2);
  });

  it('C15a match at k=1 preserves the first two entries and ignores exactly the rest', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    const group = seed(live, seats, board.state);
    const offer = rules.legalMoves(board.state);
    const first = offer[board.extraIndex];
    const winning = offer[board.winIndex];
    if (first?.kind !== 'step' || winning?.kind !== 'step') throw new Error('setup: no steps');

    const result = await callMove(live, {
      moves: [board.extraIndex, board.winIndex, 99, 100],
      endTurn: false,
    });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({
      applied: true,
      stop: true,
      matchEnded: { entry: 1, winner: String(board.me), ignored: [2, 3] },
    });
    expect(toolTexts(result)).toContain(note(1, String(board.me), 2, 3));
    const log = live.data.get(gameLogKey(group, GAME)) ?? '';
    const replies = log
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { readonly agentReply?: { readonly resolved?: readonly Move[] } })
      .flatMap((record) => (record.agentReply === undefined ? [] : [record.agentReply]));
    expect(replies).toHaveLength(1);
    expect(replies[0]?.resolved).toEqual([first, winning]);
  });

  it('C16 the match ends at the first entry and the later entries are ignored', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    seed(live, seats, board.state);
    const ended = note(0, String(board.me), 1, 2);

    const result = await callMove(live, { moves: [board.winIndex, 99, 100], endTurn: false });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({
      applied: true,
      stop: true,
      matchEnded: { entry: 0, winner: String(board.me), ignored: [1, 2] },
    });
    expect(toolTexts(result)).toContain(ended);
    expect(toolJson(result)).not.toHaveProperty('refused');
  });

  it('C17 the match ends at the last entry: no note and no ignored field', async () => {
    const live = open();
    const board = captureBoard();
    const attacker = board.state.groups.get(board.winning.from);
    if (attacker === undefined) throw new Error('setup: no attacker');
    const groups = new Map(board.state.groups);
    groups.set(board.winning.from, { ...attacker, heads: 4, spent: 0 });
    const state = { ...board.state, groups };
    const offer = rules.legalMoves(state);
    const extras = offer.filter(
      (move): move is StepMove =>
        move.kind === 'step' && move.from === board.winning.from && move.exit !== board.winning.exit && move.count === 1,
    );
    const first = extras[0];
    const second = extras[1] ?? extras[0];
    if (first === undefined || second === undefined) throw new Error('setup: need a non-winning step');
    const mid = rules.apply(state, first);
    const afterSecond = rules.apply(mid, second);
    if (mid.winner !== undefined || afterSecond.winner !== undefined) throw new Error('setup: a prefix step ended the match');
    const winning = { ...board.winning, count: 1 };
    if (rules.apply(afterSecond, winning).winner !== board.me) throw new Error('setup: the third step did not win');
    const seats = [agent(C()), human(A())];
    seed(live, seats, state);
    const moves = [
      { from: String(first.from), exit: String(first.exit), count: first.count },
      { from: String(second.from), exit: String(second.exit), count: second.count },
      { from: String(winning.from), exit: String(winning.exit), count: winning.count },
    ];

    const result = await callMove(live, { moves, endTurn: false });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({ applied: true, stop: true });
    expect(toolJson(result)).not.toHaveProperty('matchEnded');
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolTexts(result).some((text) => text.includes('The match ended at entry'))).toBe(false);
    expect(toolTexts(result)).toHaveLength(1);
  });

  it('E7 later entries that would have been refused are ignored, not refused', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    seed(live, seats, board.state);

    const result = await callMove(live, {
      moves: [board.extraIndex, board.winIndex, -1, { from: 'nope', exit: 'nope', count: 1 }],
      endTurn: false,
    });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolJson(result)).toMatchObject({ matchEnded: { entry: 1, ignored: [2, 3] } });
    expect(toolTexts(result)).toContain(note(1, String(board.me), 2, 3));
  });

  it('E7b exactly one trailing entry uses the singular', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    seed(live, seats, board.state);

    const result = await callMove(live, { moves: [board.winIndex, 99], endTurn: false });

    expect(toolTexts(result).some((text) => text.endsWith('Entry 1 was ignored.'))).toBe(true);
    expect(toolJson(result)).toMatchObject({ matchEnded: { ignored: [1, 1] } });
  });

  it('E7d a refusal before the match ends is still a refusal and entry 2 is not tried', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    const group = seed(live, seats, board.state);
    const before = live.data.get(gameStateKey(group, GAME)) ?? '';

    const result = await callMove(live, { moves: [board.extraIndex, 99, board.winIndex], endTurn: false });

    expect(toolContent(result)?.isError).toBe(true);
    expect(toolJson(result)?.['refused']).toMatchObject({ entry: 1, applied: 0 });
    expect(toolJson(result)).not.toHaveProperty('matchEnded');
    unchanged(live, group, before);
  });

  it('E7e endTurn in a reply whose entry ends the match logs no extra endTurn', async () => {
    const live = open();
    const board = captureBoard();
    const seats = [agent(C()), human(A())];
    const group = seed(live, seats, board.state);

    const result = await callMove(live, { moves: [board.extraIndex, board.winIndex, 99], endTurn: true });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolTexts(result)).toContain(note(1, String(board.me), 2, 2));
    const log = live.data.get(gameLogKey(group, GAME)) ?? '';
    const loggedEndTurn = log.split('\n').some((line) => parseLogLine(line)?.move.kind === 'endTurn');
    expect(loggedEndTurn).toBe(false);
  });

  it('C15 a step by an already-lost mover crowns the other seat; later entries are ignored', async () => {
    const live = open();
    const board = captureBoard();
    const territory = new Map(board.state.territory);
    for (const [arrow, owner] of [...territory]) if (owner === board.me) territory.delete(arrow);
    const state = { ...board.state, territory };
    const offer = rules.legalMoves(state);
    const crowning = offer.find((move) => move.kind === 'step' && rules.apply(state, move).winner === board.other);
    if (crowning === undefined || crowning.kind !== 'step') throw new Error('setup: no step crowns the other seat');
    const index = offer.indexOf(crowning);
    const seats = [agent(C()), human(A())];
    seed(live, seats, state);

    const result = await callMove(live, { moves: [index, 99, 100], endTurn: false });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({
      applied: true,
      stop: true,
      matchEnded: { entry: 0, winner: String(board.other), ignored: [1, 2] },
    });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolTexts(result)).toContain(note(0, String(board.other), 1, 2));
  });

  it('else every entry applies: applied, the offer, no refused field', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    seed(live, seats, state);

    const result = await callMove(live, { moves: [0], endTurn: false });

    expect(toolContent(result)?.isError).toBe(false);
    expect(toolJson(result)).toMatchObject({ applied: true, stop: false, version: 2 });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(offerBlock(result)).toBeDefined();
    const puts = live.storeMock.probe.on('put').calls.map((call) => call.args[0]);
    expect(puts).toContain(gameStateKey(groupOf(seats), GAME));
  });

  it('E10 a lost conditional write is the position-changed error and carries no refusal', async () => {
    const live = open();
    const state = atSeat(opening(3), 1);
    requireStepAt(state, 0);
    const seats = [human(C()), agent(C()), heuristicSeat()];
    const group = seed(live, seats, state);
    failNextPut(live, gameStateKey(group, GAME));

    const result = await callMove(live, { moves: [0], endTurn: true });

    expect(toolJson(result)).toMatchObject({
      error: 'the position changed; observe and try once',
      stop: false,
    });
    expect(toolJson(result)).not.toHaveProperty('refused');
    expect(toolContent(result)?.isError).toBe(true);
    expect(storedVersion(live, group, GAME)).toBe(1);
  });

  it('E18 the move tool description carries the neutral batch rule and not the spoiled wording', async () => {
    const live = open();
    const result = await postDoor(live, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, agentToken(live));
    const tools = (
      jsonOf(result) as { result?: { tools?: { name: string; description: string }[] } }
    ).result?.tools;
    const description = tools?.find((tool) => tool.name === 'move')?.description ?? '';

    expect(BATCH_RULE).toBe(NEW_BATCH_RULE);
    expect(description).toContain(NEW_BATCH_RULE);
    expect(description).not.toContain('spoils the reply');
  });
});
