/**
 * docs/spec/advance-progress/advance-progress.edge-cases.feature — one test
 * per scenario (the reserve outline is one test per example row), plus the
 * D7 Lambda-context wiring the outline's leaf implies.
 *
 * @see docs/spec/advance-progress/advance-progress.md (D1–D7)
 */

import { describe, expect, it } from 'vitest';
import { endTurn, type GameState } from '@conquarrow/contracts';
import { createHttpHandler, type LambdaContextLike } from '../src/http-event';
import {
  ADVANCE_BUDGET_MS,
  clearProbes,
  chooserSince,
  connectAlice,
  envelopeOf,
  GAME,
  GROUP,
  BELOW_RESERVE,
  AT_RESERVE,
  ABOVE_RESERVE,
  PLENTY,
  linesOf,
  logPuts,
  loseNextStatePutToWinner,
  landNextStatePutThenFail,
  moveShape,
  opening,
  atSeat,
  playerAt,
  rules,
  seedTwoHeuristics,
  seedHeuristicOpening,
  statePuts,
  stayingStep,
  winnerEnvelope,
  withNoLegalStep,
} from './advance-progress.support';
import {
  ALICE,
  logRaw,
  storedActive,
  storedVersion,
  withRig,
} from './remote-agent-mcp.support';
import {
  activePlayerOf,
  expectStatus,
  fakeGoogle,
  gameStateKey,
  getGame,
  mapStore,
  sequentialBytes,
  stateOfBody,
} from './support';
import { bodyOf, movesAt, postWithId } from './online-reliability.support';

const httpEvent = (groupHash: string) => ({
  requestContext: { http: { method: 'GET' } },
  rawPath: `/games/${groupHash}/${GAME}`,
  headers: { authorization: `Bearer ${ALICE.bearer}` },
});

describe('advance-progress — edge: the reserve boundary', () => {
  it.each([
    { label: 'one ms below ADVANCE_BUDGET_MS', remaining: BELOW_RESERVE, called: false },
    { label: 'exactly ADVANCE_BUDGET_MS', remaining: AT_RESERVE, called: true },
    { label: 'one ms above ADVANCE_BUDGET_MS', remaining: ABOVE_RESERVE, called: true },
  ])(
    'Scenario Outline: remaining time around the reserve — $label',
    async ({ remaining, called }) => {
      await withRig(
        async (rig) => {
          const state = atSeat(opening(3), 1);
          seedTwoHeuristics(rig, state, 7);

          const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

          expectStatus(res, 200);
          expect(bodyOf(res)['version']).toBe(8);
          if (!called) {
            // Below: not called for that seat, its turn ends in this request.
            expect(rig.chooserPlayers).toEqual([]);
            expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
              [playerAt(state, 1), 'server', 'endTurn'],
            ]);
            expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
          } else {
            // At/above: called for that seat, its turn plays in this request.
            expect(rig.chooserPlayers[0]).toBe(playerAt(state, 1));
            expect(moveShape(logRaw(rig, GROUP(), GAME))[0]).toEqual([
              playerAt(state, 1),
              'server',
              'endTurn',
            ]);
            expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
          }
        },
        { remainingMs: () => remaining },
      );
    },
  );
});

describe('advance-progress — edge: the gate beside pass-only seats and mid-turn', () => {
  it('The gate trips part-way through a heuristic turn', async () => {
    let remaining = PLENTY;
    let stepping = true;
    let seatCalls = 0;
    const base = opening(3);
    await withRig(
      async (rig) => {
        const state = atSeat(base, 1);
        seedTwoHeuristics(rig, state, 7);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(8);
        // The choices made so far stay, a server end-turn follows, advance stops.
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'step'],
          [playerAt(state, 1), 'server', 'step'],
          [playerAt(state, 1), 'server', 'endTurn'],
        ]);
        expect(rig.chooserPlayers).toEqual([playerAt(state, 1), playerAt(state, 1)]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));

        stepping = false;
        remaining = PLENTY;
        const chooserAt = rig.chooserPlayers.length;
        const again = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);
        expectStatus(again, 200);
        expect(bodyOf(again)['version']).toBe(9);
        expect(chooserSince(rig, chooserAt)).toEqual([playerAt(state, 2)]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      },
      {
        remainingMs: () => remaining,
        heuristic: (heuristicState) => {
          if (!stepping) return endTurn();
          if (String(heuristicState.activePlayer) === playerAt(base, 1)) {
            seatCalls += 1;
            if (seatCalls >= 2) remaining = BELOW_RESERVE;
          }
          return stayingStep(heuristicState);
        },
      },
    );
  });

  it('A pass-only seat is passed before the gate is consulted', async () => {
    await withRig(
      async (rig) => {
        const state = withNoLegalStep(atSeat(opening(3), 1));
        seedTwoHeuristics(rig, state, 7);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(8);
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'endTurn'],
          [playerAt(state, 2), 'server', 'endTurn'],
        ]);
        expect(rig.chooserPlayers).toEqual([]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });

  it('No remaining-time leaf means no gate: the elapsed budget alone stops mid-turn', async () => {
    let now = 0;
    const tick = Math.ceil((ADVANCE_BUDGET_MS * 3) / 4);
    await withRig(
      async (rig) => {
        const state = atSeat(opening(3), 1);
        seedTwoHeuristics(rig, state, 7);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(8);
        // Two choices spent the budget; planted mid-turn, no fail-safe end-turn.
        expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
          [playerAt(state, 1), 'server', 'step'],
          [playerAt(state, 1), 'server', 'step'],
        ]);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 1));
      },
      {
        clock: () => now,
        heuristic: (heuristicState) => {
          now += tick;
          return stayingStep(heuristicState);
        },
      },
    );
  });
});

describe('advance-progress — edge: lost races and storage failures at a checkpoint', () => {
  it('A checkpoint that loses its conditional write serves the winner', async () => {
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
      expect(activePlayerOf(stateOfBody(bodyOf(res)))).toBe(playerAt(state, 0));
      // The losing request stops at the lost checkpoint: seat C is never played,
      // writes nothing further, and wakes nobody.
      expect(rig.chooserPlayers).toEqual([playerAt(state, 1)]);
      expect(statePuts(rig, GROUP())).toHaveLength(1);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
      expect(storedVersion(rig, GROUP(), GAME)).toBe(8);
    });
  });

  it('A browser move whose checkpoint loses its race answers stale (or duplicate), logged at most once', async () => {
    await withRig(async (rig) => {
      const state = opening(3);
      seedTwoHeuristics(rig, state, 4);
      // Another writer publishes v5 before this move's first checkpoint.
      const winner = rules.apply(rules.apply(state, endTurn()), endTurn());
      loseNextStatePutToWinner(rig, GROUP(), winnerEnvelope(5, winner));
      await connectAlice(rig);
      clearProbes(rig);

      const res = await postWithId(rig.api, GROUP(), GAME, ALICE.bearer, endTurn(), 4, 's-1');

      // Stale: the winner is not this submit (the duplicate branch is the core
      // kill-and-retry scenario and online-reliability's lost-race test).
      expectStatus(res, 412);
      expect(bodyOf(res)['duplicate']).not.toBe(true);
      expect(rig.chooserPlayers).toEqual([playerAt(state, 1)]);
      expect(statePuts(rig, GROUP())).toHaveLength(1);
      expect(linesOf(logRaw(rig, GROUP(), GAME))).toHaveLength(0);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
    });
  });

  it('A storage failure at a checkpoint fails the request but keeps earlier checkpoints', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedTwoHeuristics(rig, state, 7);
      landNextStatePutThenFail(rig, GROUP(), new Error('storage down'));
      await connectAlice(rig);
      clearProbes(rig);

      await expect(getGame(rig.api, GROUP(), GAME, ALICE.bearer)).rejects.toThrow(
        'storage down',
      );
      // The first checkpoint (seat B done) is still held at v8; no wake came.
      expect(storedVersion(rig, GROUP(), GAME)).toBe(8);
      expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
      expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
        [playerAt(state, 1), 'server', 'endTurn'],
      ]);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);

      const again = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);
      expectStatus(again, 200);
      expect(bodyOf(again)['version']).toBe(9);
      expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      expect(movesAt(logRaw(rig, GROUP(), GAME), 8)).toEqual([endTurn()]);
      expect(movesAt(logRaw(rig, GROUP(), GAME), 9)).toEqual([endTurn()]);
    });
  });
});

describe('advance-progress — edge: openings and turn limits use the same driver', () => {
  it("An opening whose first seat is heuristic checkpoints like a heal", async () => {
    await withRig(async (rig) => {
      const state = opening(3);
      seedHeuristicOpening(rig, state, 0);
      // The opening materialises first: no state body yet, only meta/invite stand.
      rig.data.delete(gameStateKey(GROUP(), GAME));
      await connectAlice(rig);
      clearProbes(rig);

      const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

      expectStatus(res, 200);
      expect(bodyOf(res)['version']).toBe(0);
      expect(activePlayerOf(stateOfBody(bodyOf(res)))).toBe(playerAt(state, 2));
      const puts = statePuts(rig, GROUP()).map((put) => envelopeOf(put.body));
      expect(puts.map((put) => put.version)).toEqual([0, 0]);
      expect(moveShape(logRaw(rig, GROUP(), GAME))).toEqual([
        [playerAt(state, 0), 'server', 'endTurn'],
        [playerAt(state, 1), 'server', 'endTurn'],
      ]);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(1);
    });
  });

  it('The forced end-turn at the per-turn move limit completes a turn and is checkpointed', async () => {
    await withRig(
      async (rig) => {
        // Fat stacks: one head is spent per step, so 200 heads a seat can
        // sustain the 64 choices the limit counts (an opening stack cannot).
        const opened = opening(3);
        const state: GameState = {
          ...opened,
          groups: new Map(
            [...opened.groups].map(
              ([arrow, group]) =>
                [arrow, String(group.owner) === playerAt(opened, 2) ? group : { ...group, heads: 200 }] as const,
            ),
          ),
        };
        seedHeuristicOpening(rig, state, 3);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(4);
        const lines = linesOf(logRaw(rig, GROUP(), GAME));
        const seatZero = lines.filter((line) => line['seat'] === playerAt(state, 0));
        // 64 heuristic choices, then the server's forced end-turn for seat 0.
        expect(seatZero).toHaveLength(65);
        expect(seatZero[64]).toMatchObject({ by: 'server', move: { kind: 'endTurn' } });
        expect(seatZero.slice(0, 64).every((line) => (line['move'] as { kind: string }).kind === 'step')).toBe(true);
        expect(rig.chooserPlayers.filter((player) => player === playerAt(state, 0))).toHaveLength(64);
        // That completed turn is checkpointed before seat 1 plays: two writes
        // at v4, the first holding seat 1 active.
        const puts = statePuts(rig, GROUP()).map((put) => envelopeOf(put.body));
        expect(puts.map((put) => put.version)).toEqual([4, 4]);
        expect(puts[0]?.active).toBe(playerAt(state, 1));
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
      },
      { heuristic: stayingStep },
    );
  });
});

describe('advance-progress — edge: completed turns checkpoint', () => {
  it('A heuristic seat that runs out of steps mid-turn checkpoints before the next seat plays', async () => {
    await withRig(
      async (rig) => {
        const state = atSeat(opening(3), 1);
        seedTwoHeuristics(rig, state, 7);

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        expect(bodyOf(res)['version']).toBe(8);
        const lines = linesOf(logRaw(rig, GROUP(), GAME));
        const seatB = lines.filter((line) => line['seat'] === playerAt(state, 1));
        const seatC = lines.filter((line) => line['seat'] === playerAt(state, 2));
        // Each heuristic seat steps, runs out of steps, and is ended by the
        // server's pass -- logged after its choices (M1 / D3).
        for (const segment of [seatB, seatC]) {
          expect(segment.length).toBeGreaterThan(1);
          expect(segment.slice(0, -1).every((line) => (line['move'] as { kind: string }).kind === 'step')).toBe(true);
          expect(segment[segment.length - 1]).toMatchObject({ by: 'server', move: { kind: 'endTurn' } });
        }
        // The heuristic was asked once per step and never for a pass.
        expect(rig.chooserPlayers).toEqual([
          ...seatB.slice(0, -1).map(() => playerAt(state, 1)),
          ...seatC.slice(0, -1).map(() => playerAt(state, 2)),
        ]);
        // Seat B's completed turn is checkpointed before seat C plays: the
        // first write at v8 already holds seat C active and only B's lines.
        const puts = statePuts(rig, GROUP()).map((put) => envelopeOf(put.body));
        expect(puts.map((put) => put.version)).toEqual([8, 8]);
        expect(puts.map((put) => put.active)).toEqual([playerAt(state, 2), playerAt(state, 0)]);
        const firstLog = linesOf(logPuts(rig, GROUP())[0]?.body);
        expect(firstLog.map((line) => line['seat'])).toEqual(seatB.map(() => playerAt(state, 1)));
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      },
      { heuristic: stayingStep },
    );
  });
});

describe('advance-progress — edge: D7 the Lambda context supplies the leaf per invocation', () => {
  it('createHttpHandler(event, context) gates on the context; absent a context there is no gate', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedTwoHeuristics(rig, state, 7);
      const asked: string[] = [];
      const handler = createHttpHandler({
        google: fakeGoogle(),
        s3: mapStore(rig.data),
        clock: rig.clock,
        randomBytes: sequentialBytes(),
        heuristic: (heuristicState) => {
          asked.push(String(heuristicState.activePlayer));
          return endTurn();
        },
      });
      const context: LambdaContextLike = {
        getRemainingTimeInMillis: () => BELOW_RESERVE,
      };

      const gated = await handler(httpEvent(GROUP()), context);

      expectStatus(gated, 200);
      expect(bodyOf(gated)['version']).toBe(8);
      expect(asked).toEqual([]);
      expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));

      const open = await handler(httpEvent(GROUP()));

      expectStatus(open, 200);
      expect(asked).toEqual([playerAt(state, 2)]);
      expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 0));
      expect(gameStateKey(GROUP(), GAME)).toContain('/state.json');
    });
  });
});

