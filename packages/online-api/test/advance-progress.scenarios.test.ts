/**
 * docs/spec/advance-progress/SCENARIOS.md — one `@hochgi/test-kit` test per
 * diagram path, every `alt` its own test (10 tests: diagram 4's kill and
 * resume are the two observable halves of its path).
 *
 * The component is `createOnlineApi` / `handleMcpHttp`; the probed leaf is
 * the object store (`storeMock` over `rig.data`) with the counted
 * `PostToConnection` (`notifier`) as WS. Assertions are the diagram's
 * messages: put order/method/key, the version each state body carries, log
 * lines exactly once, and the single wake/ping.
 *
 * @see docs/spec/advance-progress/SCENARIOS.md
 */

import { describe, expect, it } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import {
  ALICE,
  CAROL,
  accessToken,
  atSeat,
  inviteHandle,
  logRaw,
  postDoor,
  storedActive,
  storedVersion,
  toolJson,
  toolsCall,
  withRig,
} from './remote-agent-mcp.support';
import {
  A,
  BELOW_RESERVE,
  GAME,
  GROUP,
  GROUP_AB,
  clearProbes,
  connectAlice,
  envelopeOf,
  linesOf,
  logPuts,
  loseNextStatePutToWinner,
  moveShape,
  opening,
  playerAt,
  putCalls,
  replyLinesOf,
  rules,
  seedAgentSix,
  statePuts,
  winnerEnvelope,
} from './advance-progress.support';
import {
  gameLogKey,
  gameMetaKey,
  gameStateKey,
  expectStatus,
  getGame,
} from './support';
import { bodyOf, postWithId } from './online-reliability.support';
import { seedTwoHeuristics } from './advance-progress.support';

/**
 * The Store messages a diagram shows per checkpoint slice, in order:
 * `put:state` (state.json), `put:log` (log.jsonl), `put:meta` (the summary
 * stamp on meta.json that `persistPosition` writes after the log).
 */
const storeShape = (rig: Parameters<typeof statePuts>[0], groupHash: string) => {
  const stateKey = gameStateKey(groupHash, GAME);
  const logKey = gameLogKey(groupHash, GAME);
  const metaKey = gameMetaKey(groupHash, GAME);
  return putCalls(rig)
    .filter((put) => put.key === stateKey || put.key === logKey || put.key === metaKey)
    .map(
      (put) =>
        `${put.method}:${put.key === stateKey ? 'state' : put.key === logKey ? 'log' : 'meta'}`,
    );
};

const slice = ['put:state', 'put:log', 'put:meta'] as const;

const stateVersions = (rig: Parameters<typeof statePuts>[0], groupHash: string) =>
  statePuts(rig, groupHash).map((put) => envelopeOf(put.body).version);

const agentMove = (rig: Parameters<typeof postDoor>[0], args: Record<string, unknown>) =>
  postDoor(rig, toolsCall('move', { handle: inviteHandle(), ...args }), accessToken(rig, CAROL.sub));

describe('SCENARIOS.md 1 — a heal checkpoints each completed heuristic turn', () => {
  it('main path: put state v8 + log per turn, one wake, 200 {version 8}', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedTwoHeuristics(rig, state, 7);
      await connectAlice(rig);
      clearProbes(rig);

      const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

      expectStatus(res, 200);
      expect(bodyOf(res)['version']).toBe(8);
      // Store: put state v8, log, summary per turn, twice — same version throughout.
      expect(storeShape(rig, GROUP())).toEqual([...slice, ...slice]);
      expect(stateVersions(rig, GROUP())).toEqual([8, 8]);
      expect(statePuts(rig, GROUP()).map((put) => envelopeOf(put.body).active)).toEqual([
        playerAt(state, 2),
        playerAt(state, 0),
      ]);
      // The second log body is cumulative: seat B's line once, seat C's once.
      const secondLog = linesOf(logPuts(rig, GROUP())[1]?.body);
      expect(secondLog.map((line) => [line['v'], line['seat']])).toEqual([
        [8, playerAt(state, 1)],
        [8, playerAt(state, 2)],
      ]);
      const posts = rig.notifier.probe.on('post').calls;
      expect(posts).toHaveLength(1);
      expect(posts[0]?.args[1]).toMatchObject({ type: 'stateChanged', version: 8 });
    });
  });

  it('alt gate trips: heuristic not called, server endTurn logged, one wake, next read continues', async () => {
    await withRig(
      async (rig) => {
        const state = atSeat(opening(3), 1);
        seedTwoHeuristics(rig, state, 7);
        await connectAlice(rig);
        clearProbes(rig);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(8);
        expect(rig.chooserPlayers).toEqual([]);
        expect(stateVersions(rig, GROUP())).toEqual([8]);
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });

  it("else a checkpoint loses its conditional write: winner served, no wake from this request", async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedTwoHeuristics(rig, state, 7);
      const winner = rules.apply(rules.apply(state, endTurn()), endTurn());
      loseNextStatePutToWinner(rig, GROUP(), winnerEnvelope(8, winner));
      await connectAlice(rig);
      clearProbes(rig);

      const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

      expectStatus(res, 200);
      expect(bodyOf(res)['version']).toBe(8);
      expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      // Store shows the rejected put (the winning writer's get follows it);
      // the advance stops there — seat C is never played, no wake is sent.
      expect(statePuts(rig, GROUP())).toHaveLength(1);
      expect(rig.chooserPlayers).toEqual([playerAt(state, 1)]);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
    });
  });
});

describe('SCENARIOS.md 2 — a browser move checkpoints the turns after it', () => {
  it('main path: put state v5 (lastSubmit s) + log per turn, one wake, 200 {version 5}', async () => {
    await withRig(async (rig) => {
      const state = opening(3);
      seedTwoHeuristics(rig, state, 4);
      await connectAlice(rig);
      clearProbes(rig);

      const res = await postWithId(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4, 's-1');

      expectStatus(res, 200);
      expect(bodyOf(res)).toMatchObject({ version: 5, groupHash: GROUP(), gameNumber: GAME });
      expect(storeShape(rig, GROUP())).toEqual([...slice, ...slice]);
      expect(stateVersions(rig, GROUP())).toEqual([5, 5]);
      // lastSubmit s rides every checkpoint exactly as the final persist.
      for (const put of statePuts(rig, GROUP())) {
        const lastSubmit = envelopeOf(put.body).lastSubmit;
        expect(lastSubmit?.id).toBe('s-1');
        expect(lastSubmit?.version).toBe(5);
        expect(lastSubmit?.userHash).toBe(A());
      }
      expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
        [playerAt(state, 0), null, 'endTurn'],
        [playerAt(state, 1), 'server', 'endTurn'],
        [playerAt(state, 2), 'server', 'endTurn'],
      ]);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
    });
  });

  it('alt gate trips: heuristic not called, server endTurn for that seat, one wake, 200', async () => {
    await withRig(
      async (rig) => {
        const state = opening(3);
        seedTwoHeuristics(rig, state, 4);
        await connectAlice(rig);
        clearProbes(rig);

        const res = await postWithId(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4, 's-1');

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(5);
        expect(rig.chooserPlayers).toEqual([]);
        expect(stateVersions(rig, GROUP())).toEqual([5]);
        expect(envelopeOf(statePuts(rig, GROUP())[0]?.body ?? '').lastSubmit?.id).toBe('s-1');
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 0), null, 'endTurn'],
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });
});

describe('SCENARIOS.md 3 — an agent move checkpoints, and its reply line rides the first write', () => {
  it('main path: first checkpoint carries the reply line, second checkpoint follows it, one ping', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(6), 1);
      seedAgentSix(rig, state, 4);
      await connectAlice(rig);
      clearProbes(rig);

      const result = await agentMove(rig, { moves: [], endTurn: true });

      expect(toolJson(result)).toMatchObject({ applied: true, version: 5, stop: true });
      expect(storeShape(rig, GROUP_AB())).toEqual([...slice, ...slice]);
      expect(stateVersions(rig, GROUP_AB())).toEqual([5, 5]);
      // First write: agent line, seat-2 line, then the reply line.
      const firstLog = linesOf(logPuts(rig, GROUP_AB())[0]?.body);
      expect(firstLog.map((line) => ('agentReply' in line ? 'reply' : line['seat']))).toEqual([
        playerAt(state, 1),
        playerAt(state, 2),
        'reply',
      ]);
      // The reply appears exactly once; seat 3's later line lands after it.
      const all = linesOf(logRaw(rig, GROUP_AB(), GAME));
      expect(replyLinesOf(logRaw(rig, GROUP_AB(), GAME))).toHaveLength(1);
      expect(all.findIndex((line) => 'agentReply' in line)).toBeLessThan(
        all.findIndex((line) => line['seat'] === playerAt(state, 3)),
      );
      expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
      expect(rig.notifier.probe.on('post').calls[0]?.args[0]).toBe('conn-a');
    });
  });

  it('alt gate trips: heuristic not called, server endTurn, one ping, applied at v5', async () => {
    await withRig(
      async (rig) => {
        const state = atSeat(opening(6), 1);
        seedAgentSix(rig, state, 4);
        await connectAlice(rig);
        clearProbes(rig);

        const result = await agentMove(rig, { moves: [], endTurn: true });

        expect(toolJson(result)).toMatchObject({ applied: true, version: 5, stop: true });
        expect(rig.chooserPlayers).toEqual([]);
        expect(stateVersions(rig, GROUP_AB())).toEqual([5]);
        expect(moveShape(logRaw(rig, GROUP_AB(), GAME))).toEqual([
          [playerAt(state, 1), null, 'endTurn'],
          [playerAt(state, 2), 'server', 'endTurn'],
        ]);
        expect(replyLinesOf(logRaw(rig, GROUP_AB(), GAME))).toHaveLength(1);
        expect(storedActive(rig, GROUP_AB(), GAME)).toBe(playerAt(state, 3));
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });

  it('else a checkpoint loses its conditional write: the position-changed tool error, no ping', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(6), 1);
      seedAgentSix(rig, state, 4);
      const winner = rules.apply(rules.apply(state, endTurn()), endTurn());
      loseNextStatePutToWinner(rig, GROUP_AB(), winnerEnvelope(5, winner));
      await connectAlice(rig);
      clearProbes(rig);

      const result = await agentMove(rig, { moves: [], endTurn: true });

      expect(toolJson(result)).toMatchObject({
        error: 'the position changed; observe and try once',
        stop: false,
      });
      // The checkpoint after seat 2 lost before seat 3 was played; the reply
      // line never landed and no ping came from this request.
      expect(rig.chooserPlayers).toEqual([playerAt(state, 2)]);
      expect(statePuts(rig, GROUP_AB())).toHaveLength(1);
      expect(linesOf(logRaw(rig, GROUP_AB(), GAME))).toHaveLength(0);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
    });
  });
});

describe('SCENARIOS.md 4 — a kill after a checkpoint loses nothing finished', () => {
  it('kill: the checkpoint put lands at v8, then the invocation is lost with no answer and no wake', async () => {
    const base = opening(3);
    await withRig(
      async (rig) => {
        const state = atSeat(base, 1);
        seedTwoHeuristics(rig, state, 7);
        await connectAlice(rig);
        clearProbes(rig);

        await expect(getGame(rig.api, GROUP(), GAME, ALICE.bearer)).rejects.toThrow(
          'invocation lost',
        );

        // Store holds v8 with seat B's moves logged once, stamped v8.
        expect(storeShape(rig, GROUP())).toEqual([...slice]);
        expect(stateVersions(rig, GROUP())).toEqual([8]);
        expect(envelopeOf(statePuts(rig, GROUP())[0]?.body ?? '').active).toBe(
          playerAt(state, 2),
        );
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
      },
      {
        heuristic: (heuristicState) => {
          if (String(heuristicState.activePlayer) === playerAt(base, 2)) {
            throw new Error('invocation lost');
          }
          return endTurn();
        },
      },
    );
  });

  it('resume: the next read continues from v8 at seat C — seat B is not replayed', async () => {
    let killed = true;
    const base = opening(3);
    await withRig(
      async (rig) => {
        const state = atSeat(base, 1);
        seedTwoHeuristics(rig, state, 7);
        await connectAlice(rig);
        clearProbes(rig);

        await expect(getGame(rig.api, GROUP(), GAME, ALICE.bearer)).rejects.toThrow(
          'invocation lost',
        );
        expect(storedVersion(rig, GROUP(), GAME)).toBe(8);

        killed = false;
        clearProbes(rig);
        const chooserAt = rig.chooserPlayers.length;
        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(9);
        // Store: get v8, put state v9 + log, one wake.
        expect(storeShape(rig, GROUP())).toEqual([...slice]);
        expect(stateVersions(rig, GROUP())).toEqual([9]);
        expect(rig.chooserPlayers.slice(chooserAt)).toEqual([playerAt(state, 2)]);
        expect(linesOf(logRaw(rig, GROUP(), GAME)).map((line) => [line['v'], line['seat']])).toEqual([
          [8, playerAt(state, 1)],
          [9, playerAt(state, 2)],
        ]);
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
        expect(rig.notifier.probe.on('post').calls[0]?.args[1]).toMatchObject({
          type: 'stateChanged',
          version: 9,
        });
      },
      {
        heuristic: (heuristicState) => {
          if (killed && String(heuristicState.activePlayer) === playerAt(base, 2)) {
            throw new Error('invocation lost');
          }
          return endTurn();
        },
      },
    );
  });
});

