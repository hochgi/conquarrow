/**
 * Rig helpers for advance-progress (issue #159).
 *
 * One rig per test (`withRig`): the component is `createOnlineApi` /
 * `handleMcpHttp`, the probed leaf is the `ObjectStore` (`storeMock`, backed
 * by `rig.data`) and the probed `PostToConnection` (`notifier`). The heuristic
 * and `remainingMs` are synchronous deps — the rig records every heuristic
 * call in `chooserPlayers`, and `remainingMs` is the rig option forwarded to
 * both doors. Seeding writes `rig.data` directly, so probe calls seen by an
 * assertion are exactly the When's writes.
 *
 * @see docs/spec/advance-progress/SCENARIOS.md
 * @see docs/spec/advance-progress/advance-progress.md
 */

import { expect } from 'vitest';
import type { GameState, Move } from '@conquarrow/contracts';
import { endTurn } from '@conquarrow/contracts';
import type { ObjectPutOptions } from '../src/api-types';
import { PreconditionFailed } from '../src/api-types';
import { ADVANCE_BUDGET_MS } from '../src/game-advance';
import { parsePersistedEnvelope, type LastSubmit } from '../src/game-snapshot';
import { gameLogKey, gameStateKey } from '../src/s3-keys';
import {
  ALICE,
  BOB,
  CAROL,
  TOKEN,
  agent,
  atSeat,
  heuristicSeat,
  human,
  opening,
  rules,
  seedStarted,
  withNoLegalStep,
  type RemoteRig,
} from './remote-agent-mcp.support';
import { groupHashOfUserHashes, persistEnvelope, userHashOf } from './support';

export { ALICE, BOB, CAROL, atSeat, opening, rules, withNoLegalStep };
export { ADVANCE_BUDGET_MS };

export const GAME = '000001';
export const A = (): string => userHashOf(ALICE.sub);
export const B = (): string => userHashOf(BOB.sub);
export const C = (): string => userHashOf(CAROL.sub);

/** Bound humans are Alice only — the group of the three-seat seeds below. */
export const GROUP = (): string => groupHashOfUserHashes([A()]);
/** Bound humans Alice + Bob — the group of the six-seat agent seeds. */
export const GROUP_AB = (): string => groupHashOfUserHashes([A(), B()]);

/** One ms below the reserve: the gate refuses a heuristic choice. */
export const BELOW_RESERVE = ADVANCE_BUDGET_MS - 1;
/** Exactly the reserve: the choice is allowed (invariant 10). */
export const AT_RESERVE = ADVANCE_BUDGET_MS;
/** One ms above the reserve: the choice is allowed. */
export const ABOVE_RESERVE = ADVANCE_BUDGET_MS + 1;
/** Comfortably above the reserve. */
export const PLENTY = 60_000;

export const playerAt = (state: GameState, index: number): string => {
  const player = state.players[index];
  if (player === undefined) throw new Error(`setup: no player at ${String(index)}`);
  return String(player);
};

/**
 * `[human Alice, heuristic, heuristic]` with `state` active — the heal /
 * browser-move shape: two heuristic turns stand before the human seat.
 */
export const seedTwoHeuristics = (
  rig: RemoteRig,
  state: GameState,
  version: number,
  log = '',
): void => {
  seedStarted(rig, {
    token: TOKEN,
    groupHash: GROUP(),
    gameNumber: GAME,
    seats: [human(A()), heuristicSeat(), heuristicSeat()],
    state,
    version,
    members: [A(), C()],
    log,
  });
};

/** `[human Alice, agent Carol, heuristic]` with the agent's seat to play. */
export const seedAgentThree = (rig: RemoteRig, state: GameState, version: number, log = ''): void => {
  seedStarted(rig, {
    token: TOKEN,
    groupHash: GROUP(),
    gameNumber: GAME,
    seats: [human(A()), agent(C()), heuristicSeat()],
    state,
    version,
    members: [A(), C()],
    log,
  });
};

/**
 * `[heuristic, heuristic, human Alice]` — the opening shape: two heuristic
 * turns stand before the human seat from the first materialisation.
 */
export const seedHeuristicOpening = (
  rig: RemoteRig,
  state: GameState,
  version: number,
  log = '',
): void => {
  seedStarted(rig, {
    token: TOKEN,
    groupHash: GROUP(),
    gameNumber: GAME,
    seats: [heuristicSeat(), heuristicSeat(), human(A())],
    state,
    version,
    members: [A(), C()],
    log,
  });
};

/**
 * Six seats `[human A, agent C, heuristic, heuristic, human B, heuristic]`
 * with the agent (seat 1) active — the MCP shape with two heuristic turns
 * after the agent, so a checkpoint after each is observable.
 */
export const seedAgentSix = (rig: RemoteRig, state: GameState, version: number, log = ''): void => {
  seedStarted(rig, {
    token: TOKEN,
    groupHash: GROUP_AB(),
    gameNumber: GAME,
    seats: [
      human(A()),
      agent(C()),
      heuristicSeat(),
      heuristicSeat(),
      human(B()),
      heuristicSeat(),
    ],
    state,
    version,
    members: [A(), B(), C()],
    log,
  });
};

/** A stored `state.json` body, as the handlers read it back. */
export const envelopeOf = (body: string): { version: number; active: string; lastSubmit?: LastSubmit } => {
  const parsed = parsePersistedEnvelope(body);
  if (parsed === undefined) throw new Error('setup: unparseable state.json body');
  return {
    version: parsed.version,
    active: String(parsed.game.activePlayer),
    ...(parsed.lastSubmit === undefined ? {} : { lastSubmit: parsed.lastSubmit }),
  };
};

export interface PutCall {
  readonly method: string;
  readonly key: string;
  readonly body: string;
  readonly options: ObjectPutOptions | undefined;
}

/** Every probed store put, in call order — the diagram's Store messages. */
export const putCalls = (rig: RemoteRig): readonly PutCall[] =>
  rig.storeMock.probe.on('put').calls.map((call) => ({
    method: call.method,
    key: call.args[0],
    body: call.args[1],
    options: call.args[2],
  }));

/** The `state.json` puts to one game, in call order. */
export const statePuts = (rig: RemoteRig, groupHash: string): readonly PutCall[] =>
  putCalls(rig).filter((put) => put.key === gameStateKey(groupHash, GAME));

/** The `log.jsonl` puts to one game, in call order (each body is cumulative). */
export const logPuts = (rig: RemoteRig, groupHash: string): readonly PutCall[] =>
  putCalls(rig).filter((put) => put.key === gameLogKey(groupHash, GAME));

/** Forget everything the probes recorded (setup writes, connections). */
export const clearProbes = (rig: RemoteRig): void => {
  rig.storeMock.probe.clearCalls();
  rig.notifier.probe.clearCalls();
};

export const connectAlice = async (rig: RemoteRig, connectionId = 'conn-a'): Promise<void> => {
  expect((await rig.ws.connect({ connectionId, accessToken: ALICE.bearer })).statusCode).toBe(200);
};

/** The heuristic calls made since `from` in `chooserPlayers`. */
export const chooserSince = (rig: RemoteRig, from: number): readonly string[] =>
  rig.chooserPlayers.slice(from);

export type LogLine = Record<string, unknown>;

export const linesOf = (raw: string | undefined): readonly LogLine[] =>
  (raw ?? '')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as LogLine);

/** `[seat, by, moveKind]` per move line — the log's observable order. */
export const moveShape = (raw: string | undefined): readonly (readonly unknown[])[] =>
  linesOf(raw)
    .filter((line) => 'move' in line)
    .map((line) => [line['seat'], line['by'] ?? null, (line['move'] as Move).kind]);

export const replyLinesOf = (raw: string | undefined): readonly LogLine[] =>
  linesOf(raw).filter((line) => 'agentReply' in line);

/** A body that parses and has a `groups` entry for `seat` — a legal step that keeps the turn. */
const keepsTurn = (state: GameState, move: Move): boolean => {
  const after = rules.apply(state, move);
  return after.winner === undefined && String(after.activePlayer) === String(state.activePlayer);
};

/** A step that keeps the active seat, else the pass. Deterministic in offer order. */
export const stayingStep = (state: GameState): Move => {
  const step = rules
    .legalMoves(state)
    .find((move) => move.kind === 'step' && keepsTurn(state, move));
  return step ?? endTurn();
};

/**
 * The staying step whose successor offers the most staying steps (ties in
 * offer order) — a walk that can sustain many choices in one turn, for the
 * per-turn-limit scenario.
 */
export const greedyStayingStep = (state: GameState): Move => {
  let best: Move | undefined;
  let bestScore = -1;
  for (const move of rules.legalMoves(state)) {
    if (move.kind !== 'step' || !keepsTurn(state, move)) continue;
    const after = rules.apply(state, move);
    const score = rules
      .legalMoves(after)
      .filter((next) => next.kind === 'step' && keepsTurn(after, next)).length;
    if (score > bestScore) {
      best = move;
      bestScore = score;
    }
  }
  return best ?? endTurn();
};

/** The rig backing's conditional put — what the always rule forwards to. */
export const backingPut = (
  rig: RemoteRig,
  key: string,
  body: string,
  options?: ObjectPutOptions,
): Promise<void> => {
  const current = rig.data.get(key);
  if (options?.ifNoneMatch === '*' && current !== undefined) {
    return Promise.reject(new PreconditionFailed());
  }
  if (options?.ifMatch !== undefined && current !== options.ifMatch) {
    return Promise.reject(new PreconditionFailed());
  }
  rig.data.set(key, body);
  return Promise.resolve();
};

/**
 * The next `state.json` put loses a race to a winner who published
 * `winnerBody`: the backing takes the winner's body and the put rejects
 * `PreconditionFailed`, exactly as the conditional write would.
 */
export const loseNextStatePutToWinner = (
  rig: RemoteRig,
  groupHash: string,
  winnerBody: string,
): void => {
  const key = gameStateKey(groupHash, GAME);
  rig.storeMock.probe
    .on('put')
    .filter((call) => call.args[0] === key, `key === '${key}'`)
    .once()
    .answerWith(() => {
      rig.data.set(key, winnerBody);
      return Promise.reject(new PreconditionFailed());
    });
};

/**
 * The next `state.json` put lands, and the one after it fails with `error`
 * (a non-race storage failure at the second checkpoint).
 */
export const landNextStatePutThenFail = (
  rig: RemoteRig,
  groupHash: string,
  error: Error,
): void => {
  const key = gameStateKey(groupHash, GAME);
  rig.storeMock.probe
    .on('put')
    .filter((call) => call.args[0] === key, `key === '${key}'`)
    .once()
    .answerWith((call) =>
      backingPut(rig, call.args[0], call.args[1], call.args[2]),
    );
  rig.storeMock.probe
    .on('put')
    .filter((call) => call.args[0] === key, `key === '${key}'`)
    .once()
    .reject(error);
};

/** A `state.json` envelope body for another writer's published version. */
export const winnerEnvelope = (version: number, state: GameState): string =>
  persistEnvelope(version, state);

export { gameLogKey, gameStateKey };
