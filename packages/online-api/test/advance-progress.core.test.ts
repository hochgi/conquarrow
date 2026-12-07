/**
 * docs/spec/advance-progress/advance-progress.core.feature — one test per scenario.
 *
 * The component is `createOnlineApi` / the MCP door over `withRig`; the probed
 * leaf is the object store. A completed heuristic turn must be durable at the
 * request's target version before the next seat plays, a kill after a
 * checkpoint must lose nothing finished, and the remaining-time gate must end
 * a turn it cannot afford to start.
 *
 * @see docs/spec/advance-progress/advance-progress.md (D1–D7)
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
  BELOW_RESERVE,
  GAME,
  GROUP,
  GROUP_AB,
  PLENTY,
  chooserSince,
  clearProbes,
  connectAlice,
  envelopeOf,
  linesOf,
  logPuts,
  moveShape,
  opening,
  playerAt,
  replyLinesOf,
  seedAgentSix,
  seedTwoHeuristics,
  statePuts,
} from './advance-progress.support';
import {
  activePlayerOf,
  expectStatus,
  getGame,
  postMove,
  stateOfBody,
} from './support';
import { bodyOf, movesAt, postWithId } from './online-reliability.support';

describe('advance-progress — core: a completed heuristic turn is durable before the next seat plays', () => {
  it('The heal checkpoints after each completed heuristic turn', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedTwoHeuristics(rig, state, 7);
      await connectAlice(rig);
      clearProbes(rig);

      const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

      expectStatus(res, 200);
      expect(bodyOf(res)['version']).toBe(8);
      expect(activePlayerOf(stateOfBody(bodyOf(res)))).toBe(playerAt(state, 0));
      // One write at v8 per completed heuristic turn, each carrying v8.
      const puts = statePuts(rig, GROUP()).map((put) => envelopeOf(put.body));
      expect(puts.map((put) => put.version)).toEqual([8, 8]);
      expect(puts.map((put) => put.active)).toEqual([playerAt(state, 2), playerAt(state, 0)]);
      // Each server move logged once, stamped v8.
      const lines = linesOf(logRaw(rig, GROUP(), GAME));
      expect(lines.map((line) => [line['v'], line['seat'], line['by']])).toEqual([
        [8, playerAt(state, 1), 'server'],
        [8, playerAt(state, 2), 'server'],
      ]);
      // Humans woken once, after the last write.
      const posts = rig.notifier.probe.on('post').calls;
      expect(posts).toHaveLength(1);
      expect(posts[0]?.args[1]).toEqual({
        type: 'stateChanged',
        version: 8,
        groupHash: GROUP(),
        gameNumber: GAME,
      });
    });
  });

  it('A browser move checkpoints the heuristic turns after it', async () => {
    await withRig(async (rig) => {
      const state = opening(3);
      seedTwoHeuristics(rig, state, 4);
      await connectAlice(rig);
      clearProbes(rig);

      const res = await postMove(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4);

      expectStatus(res, 200);
      expect(bodyOf(res)['version']).toBe(5);
      const puts = statePuts(rig, GROUP()).map((put) => envelopeOf(put.body));
      expect(puts.map((put) => put.version)).toEqual([5, 5]);
      expect(puts.map((put) => put.active)).toEqual([playerAt(state, 2), playerAt(state, 0)]);
      // The human move and every server move logged once, stamped v5.
      expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
        [playerAt(state, 0), null, 'endTurn'],
        [playerAt(state, 1), 'server', 'endTurn'],
        [playerAt(state, 2), 'server', 'endTurn'],
      ]);
      expect(linesOf(logRaw(rig, GROUP(), GAME)).every((line) => line['v'] === 5)).toBe(true);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
    });
  });

  it("An agent move checkpoints and writes its reply line once, on the first write", async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(6), 1);
      seedAgentSix(rig, state, 4);
      await connectAlice(rig);
      clearProbes(rig);

      const result = await postDoor(
        rig,
        toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
        accessToken(rig, CAROL.sub),
      );

      const text = toolJson(result);
      expect(text?.['applied']).toBe(true);
      expect(text?.['version']).toBe(5);
      expect(text?.['stop']).toBe(true);
      const puts = statePuts(rig, GROUP_AB()).map((put) => envelopeOf(put.body));
      expect(puts.map((put) => put.version)).toEqual([5, 5]);
      // The reply line rides the first write: the first log put already holds it.
      const firstLog = linesOf(logPuts(rig, GROUP_AB())[0]?.body);
      expect(firstLog.filter((line) => 'agentReply' in line)).toHaveLength(1);
      expect(replyLinesOf(logRaw(rig, GROUP_AB(), GAME))).toHaveLength(1);
      expect(replyLinesOf(logRaw(rig, GROUP_AB(), GAME))[0]?.['v']).toBe(5);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
      expect(rig.notifier.probe.on('post').calls[0]?.args[0]).toBe('conn-a');
    });
  });
});

describe('advance-progress — core: a lost invocation loses nothing finished', () => {
  it('A kill after a checkpoint resumes from the checkpoint, without replaying it', async () => {
    let killed = true;
    const base = opening(3);
    await withRig(
      async (rig) => {
        const state = atSeat(base, 1);
        seedTwoHeuristics(rig, state, 7);
        await connectAlice(rig);
        clearProbes(rig);

        // Seat B completes (and checkpoints); seat C's choice is the kill.
        await expect(getGame(rig.api, GROUP(), GAME, ALICE.bearer)).rejects.toThrow(
          'invocation lost',
        );
        expect(storedVersion(rig, GROUP(), GAME)).toBe(8);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(rig.notifier.probe.on('post').calls).toHaveLength(0);

        killed = false;
        clearProbes(rig);
        const chooserAt = rig.chooserPlayers.length;
        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(9);
        expect(activePlayerOf(stateOfBody(bodyOf(res)))).toBe(playerAt(state, 0));
        // Seat A's moves are in the log exactly once, from the failed request;
        // the resume plays only seat C — nothing is applied twice.
        expect(linesOf(logRaw(rig, GROUP(), GAME)).filter((line) => line['v'] === 8)).toHaveLength(1);
        expect(movesAt(logRaw(rig, GROUP(), GAME), 9)).toEqual([endTurn()]);
        expect(chooserSince(rig, chooserAt)).toEqual([playerAt(state, 2)]);
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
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

  it('A checkpointed submit retried by its owner is a duplicate', async () => {
    let killed = true;
    const base = opening(3);
    await withRig(
      async (rig) => {
        seedTwoHeuristics(rig, base, 4);

        await expect(
          postWithId(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4, 's-1'),
        ).rejects.toThrow('invocation lost');
        // The human move and seat B's turn were checkpointed at v5 with s-1.
        expect(storedVersion(rig, GROUP(), GAME)).toBe(5);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(base, 2));
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(base, 0), null, 'endTurn'],
          [playerAt(base, 1), 'server', 'endTurn'],
        ]);

        killed = false;
        const res = await postWithId(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4, 's-1');

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(5);
        expect(bodyOf(res)['duplicate']).toBe(true);
        const humanLines = linesOf(logRaw(rig, GROUP(), GAME)).filter(
          (line) => line['seat'] === playerAt(base, 0),
        );
        expect(humanLines).toHaveLength(1);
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

describe('advance-progress — core: the gate ends a turn it cannot afford to start', () => {
  it("Below the reserve the seat's turn ends and the next read continues past it", async () => {
    let remaining = BELOW_RESERVE;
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
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(linesOf(logRaw(rig, GROUP(), GAME))[0]?.['v']).toBe(8);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
        expect(rig.notifier.probe.on('post').calls).toHaveLength(1);

        remaining = PLENTY;
        clearProbes(rig);
        const chooserAt = rig.chooserPlayers.length;
        const again = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(again, 200);
        expect(bodyOf(again)['version']).toBe(9);
        expect(chooserSince(rig, chooserAt)).toEqual([playerAt(state, 2)]);
        expect(movesAt(logRaw(rig, GROUP(), GAME), 8)).toEqual([endTurn()]);
        expect(movesAt(logRaw(rig, GROUP(), GAME), 9)).toEqual([endTurn()]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      },
      { remainingMs: () => remaining },
    );
  });
});
