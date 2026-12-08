/**
 * Phase-4 mutation kills for advance-progress (issue #159): tests aimed at
 * the survivors `pnpm test:mutation:changed` reported, each pinning the
 * behaviour its mutant would change. Direct `advance` /
 * `advanceAndPersistPosition` pins sit beside door-level ones where the
 * door's own invariants would mask the mutant (noted per test).
 *
 * @see docs/spec/advance-progress/advance-progress.md
 */

import { env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { endTurn, type InviteSeat } from '@conquarrow/contracts';
import { advance } from '../src/game-advance';
import { persistEnvelope as srcPersistEnvelope } from '../src/game-snapshot';
import { handler as mcpLambdaHandler } from '../src/mcp-lambda';
import {
  ALICE,
  CAROL,
  TOKEN,
  accessToken,
  agent,
  atSeat,
  heuristicSeat,
  human,
  inviteHandle,
  logRaw,
  opening,
  postDoor,
  seedStarted,
  storedActive,
  storedVersion,
  toolContent,
  toolJson,
  toolsCall,
  withRig,
} from './remote-agent-mcp.support';
import {
  GAME,
  GROUP,
  GROUP_AB,
  A,
  B,
  C,
  BELOW_RESERVE,
  atSeat as atSeatOf,
  clearProbes,
  connectAlice,
  envelopeOf,
  playerAt,
  seedAgentThree,
  seedHeuristicOpening,
  statePuts,
  stayingStep,
} from './advance-progress.support';
import {
  authorWinningWrapState,
  expectStatus,
  gameLogKey,
  gameStateKey,
  getGame,
  openingMatch,
} from './support';
import { seatOneLost } from './online-reliability.support';

describe('advance — checkpoint firing (game-advance mutants)', () => {
  it('A pass-only seat completes no checkpoint; the heuristic seat after it does', async () => {
    const base = seatOneLost();
    // Seat B (index 1) is lost — no step — and active; A and C are heuristic.
    const seatOne = base.players[1];
    if (seatOne === undefined) throw new Error('setup: no seat 1');
    const state = { ...base, activePlayer: seatOne };
    const asked: string[] = [];
    const seen: { loggedSeats: readonly (string | undefined)[] }[] = [];

    const advanced = await advance(
      state,
      [{ kind: 'human' }, { kind: 'heuristic' }, { kind: 'heuristic' }],
      (heuristicState) => {
        asked.push(String(heuristicState.activePlayer));
        return endTurn();
      },
      () => 0,
      {
        checkpoint: (progress) => {
          seen.push({ loggedSeats: progress.logged.map((entry) => entry.seat) });
          return Promise.resolve();
        },
      },
    );

    // B was passed by the server without a heuristic call and without a
    // checkpoint (D3: pass-only seats checkpoint nothing); C's completed
    // turn checkpointed once, carrying both moves.
    expect(asked).toEqual([playerAt(base, 2)]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.loggedSeats).toEqual([playerAt(base, 1), playerAt(base, 2)]);
    expect(String(advanced.game.activePlayer)).toBe(playerAt(base, 0));
    expect(advanced.logged).toHaveLength(2);
  });

  it('A heuristic seat that runs out of steps checkpoints when the server pass changes the seat', async () => {
    const state = openingMatch(3);
    const seats: readonly InviteSeat[] = [
      { kind: 'heuristic' },
      { kind: 'human' },
      { kind: 'heuristic' },
    ];
    const asked: string[] = [];
    const seen: { loggedSeats: readonly (string | undefined)[]; kinds: readonly string[]; active: string }[] = [];

    const advanced = await advance(
      state,
      seats,
      (heuristicState) => {
        asked.push(String(heuristicState.activePlayer));
        return stayingStep(heuristicState);
      },
      () => 0,
      {
        checkpoint: (progress) => {
          seen.push({
            loggedSeats: progress.logged.map((entry) => entry.seat),
            kinds: progress.logged.map((entry) => entry.move.kind),
            active: String(progress.game.activePlayer),
          });
          return Promise.resolve();
        },
      },
    );

    // The seat made its choices, ran out of steps, and the server's pass
    // ended its turn: exactly one checkpoint, fired at the seat change and
    // carrying the choices plus that pass (choices > 0, heuristic seat).
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((player) => player === playerAt(state, 0))).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.active).toBe(playerAt(state, 1));
    expect(seen[0]?.loggedSeats).toEqual(advanced.logged.map((entry) => entry.seat));
    expect(seen[0]?.kinds[seen[0].kinds.length - 1]).toBe('endTurn');
    expect(seen[0]?.kinds.slice(0, -1).every((kind) => kind === 'step')).toBe(true);
    expect(seen[0]?.kinds.length).toBe(asked.length + 1);
    expect(String(advanced.game.activePlayer)).toBe(playerAt(state, 1));
  });

  it('A checkpoint fires only when a heuristic turn completes, not after its steps', async () => {
    const state = openingMatch(3);
    const seats: readonly InviteSeat[] = [
      { kind: 'heuristic' },
      { kind: 'human' },
      { kind: 'heuristic' },
    ];
    let calls = 0;
    const checkpointSizes: number[] = [];

    const advanced = await advance(
      state,
      seats,
      (heuristicState) => {
        calls += 1;
        return calls === 1 ? stayingStep(heuristicState) : endTurn();
      },
      () => 0,
      {
        checkpoint: (progress) => {
          checkpointSizes.push(progress.logged.length);
          return Promise.resolve();
        },
      },
    );

    expect(checkpointSizes).toEqual([2]);
    expect(advanced.logged.map((entry) => entry.move.kind)).toEqual(['step', 'endTurn']);
    expect(String(advanced.game.activePlayer)).toBe(playerAt(state, 1));
  });

  it('Without options an advance that completes a turn resolves normally', async () => {
    const state = openingMatch(3);
    const seats: readonly InviteSeat[] = [
      { kind: 'heuristic' },
      { kind: 'human' },
      { kind: 'heuristic' },
    ];

    const advanced = await advance(state, seats, () => endTurn(), () => 0);

    expect(advanced.logged).toHaveLength(1);
    expect(String(advanced.game.activePlayer)).toBe(playerAt(state, 1));
  });

  it('An active seat beyond the seats list stops the advance instead of throwing', async () => {
    const state = atSeatOf(opening(3), 2);
    const asked: string[] = [];

    const advanced = await advance(
      state,
      [{ kind: 'heuristic' }, { kind: 'heuristic' }],
      (heuristicState) => {
        asked.push(String(heuristicState.activePlayer));
        return endTurn();
      },
      () => 0,
    );

    expect(advanced.logged).toHaveLength(0);
    expect(asked).toEqual([]);
    expect(String(advanced.game.activePlayer)).toBe(playerAt(state, 2));
  });
});

describe('advanceAndPersistPosition — materialisation (game-handlers mutants)', () => {
  it('A human-first opening materialises at v0 with no advance moves', async () => {
    await withRig(async (rig) => {
      seedStarted(rig, {
        token: TOKEN,
        groupHash: GROUP_AB(),
        gameNumber: GAME,
        seats: [human(A()), human(B()), heuristicSeat()],
        state: opening(3),
        version: 0,
        members: [A(), B(), C()],
        log: '',
      });
      rig.data.delete(gameStateKey(GROUP_AB(), GAME));

      const res = await getGame(rig.api, GROUP_AB(), GAME, ALICE.bearer);

      expectStatus(res, 200);
      expect(storedVersion(rig, GROUP_AB(), GAME)).toBe(0);
      expect(statePuts(rig, GROUP_AB())).toHaveLength(1);
      expect(envelopeOf(statePuts(rig, GROUP_AB())[0]?.body ?? '').version).toBe(0);
    });
  });
});

describe('mcp-door — persistFinishedMove failures and finish answers (mutants)', () => {
  it('A non-race persist failure at the checkpoint rejects with the storage error itself', async () => {
    await withRig(async (rig) => {
      seedAgentThree(rig, atSeat(opening(3), 1), 4);
      const failure = new Error('storage down at checkpoint');
      const stateKey = gameStateKey(GROUP(), GAME);
      rig.storeMock.probe
        .on('put')
        .filter((call) => call.args[0] === stateKey, `key === '${stateKey}'`)
        .once()
        .reject(failure);
      await connectAlice(rig);
      clearProbes(rig);

      let reason: unknown;
      try {
        await postDoor(
          rig,
          toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
          accessToken(rig, CAROL.sub),
        );
      } catch (error: unknown) {
        reason = error;
      }

      // Not the position-changed tool error (that is the race alone), and not
      // a wrapped error: the persist error itself propagates (D5).
      expect(reason).toBe(failure);
      expect(rig.notifier.probe.on('post').calls).toHaveLength(0);
      expect(logRaw(rig, GROUP(), GAME)).toBe('');
    });
  });

  it('A finishing move that wins answers applied/version/stop with the game summary', async () => {
    await withRig(async (rig) => {
      const fixture = authorWinningWrapState();
      seedAgentThree(rig, fixture.state, 4);

      const result = await postDoor(
        rig,
        toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
        accessToken(rig, CAROL.sub),
      );

      const content = toolContent(result);
      const text = toolJson(result);
      expect(content?.isError).toBe(false);
      expect(text?.['applied']).toBe(true);
      expect(text?.['version']).toBe(5);
      expect(text?.['stop']).toBe(true);
      expect(Object.keys(text ?? {}).sort()).toEqual(['applied', 'stop', 'summary', 'version']);
      const summary = text?.['summary'] as Record<string, unknown> | undefined;
      expect(summary?.['winner']).toBe(fixture.winner);
      expect(storedActive(rig, GROUP(), GAME)).toBe(String(fixture.state.players[0]));
    });
  });

  it('A finishing move without a winner answers exactly applied/version/stop', async () => {
    await withRig(async (rig) => {
      seedAgentThree(rig, atSeat(opening(3), 1), 4);

      const result = await postDoor(
        rig,
        toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
        accessToken(rig, CAROL.sub),
      );

      const content = toolContent(result);
      const text = toolJson(result);
      expect(content?.isError).toBe(false);
      expect(text).toEqual({ applied: true, version: 5, stop: true });
    });
  });

  it('A finishing move without a winner never reads the log for a summary', async () => {
    await withRig(async (rig) => {
      seedAgentThree(rig, atSeat(opening(3), 1), 4);
      // The read summaryFor would perform if it ran: the first log-key get
      // (the persist's own read of the existing log) lands; the next one --
      // the summary's, which a winner-forced branch would make -- fails.
      const logKey = gameLogKey(GROUP(), GAME);
      rig.storeMock.probe
        .on('get')
        .filter((call) => call.args[0] === logKey, `key === '${logKey}'`)
        .once()
        .answerWith((call) => Promise.resolve(rig.data.get(call.args[0])));
      rig.storeMock.probe
        .on('get')
        .filter((call) => call.args[0] === logKey, `key === '${logKey}'`)
        .once()
        .reject(new Error('log read failed'));

      const result = await postDoor(
        rig,
        toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
        accessToken(rig, CAROL.sub),
      );

      const content = toolContent(result);
      const text = toolJson(result);
      expect(content?.isError).toBe(false);
      expect(text).toEqual({ applied: true, version: 5, stop: true });
    });
  });
});

describe('mcp-lambda — the composed handler reads an absent context (mutant)', () => {
  it('handler(event) and handler(event, context) both answer the metadata route', async () => {
    const saved = env['MCP_JWT_SECRET'];
    env['MCP_JWT_SECRET'] = 'advance-progress-jwt';
    const event = {
      requestContext: { http: { method: 'GET' } },
      rawPath: '/.well-known/oauth-protected-resource/conquarrow',
      headers: {},
    };

    try {
      const plain = await mcpLambdaHandler(event);
      expect(plain.statusCode).toBe(200);
      expect(plain.body).toContain('"resource":"https://mcp.games.hochgi.com/conquarrow"');

      const withContext = await mcpLambdaHandler(event, {
        getRemainingTimeInMillis: () => 1,
      });
      expect(withContext.statusCode).toBe(200);
      expect(withContext.body).toContain('"resource":"https://mcp.games.hochgi.com/conquarrow"');
    } finally {
      if (saved === undefined) delete env['MCP_JWT_SECRET'];
      else env['MCP_JWT_SECRET'] = saved;
    }
  });
});

describe('remainingMs forwarding at the remaining call sites (EqualityOperator mutants)', () => {
  it('An opening read below the reserve gates its first heuristic seat (ensureOpening spread)', async () => {
    await withRig(
      async (rig) => {
        const state = opening(3);
        seedHeuristicOpening(rig, state, 0);
        rig.data.delete(gameStateKey(GROUP(), GAME));

        const res = await getGame(rig.api, GROUP(), GAME, ALICE.bearer);

        expectStatus(res, 200);
        // Gate at the opening (v0, seat 0 ended) and again at the heal (v1,
        // seat 1 ended): the heuristic is never called.
        expect(rig.chooserPlayers).toEqual([]);
        expect(bodyVersion(res)).toBe(1);
        expect(storedVersion(rig, GROUP(), GAME)).toBe(1);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 2));
        expect(statePuts(rig, GROUP()).map((put) => envelopeOf(put.body).version)).toEqual([0, 1]);
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });

  it('An MCP heal below the reserve gates through onlineDeps on observe', async () => {
    await withRig(
      async (rig) => {
        const state = opening(3);
        seedStarted(rig, {
          token: TOKEN,
          groupHash: GROUP(),
          gameNumber: GAME,
          seats: [heuristicSeat(), agent(C()), human(A())],
          state,
          version: 7,
          members: [A(), C()],
          log: '',
        });

        const result = await postDoor(
          rig,
          toolsCall('observe', { handle: inviteHandle() }),
          accessToken(rig, CAROL.sub),
        );

        expect(toolJson(result)?.['stop']).toBe(false);
        expect(rig.chooserPlayers).toEqual([]);
        expect(storedVersion(rig, GROUP(), GAME)).toBe(8);
        expect(storedActive(rig, GROUP(), GAME)).toBe(playerAt(state, 1));
        expect(logRaw(rig, GROUP(), GAME)).toContain('"v":8');
      },
      { remainingMs: () => BELOW_RESERVE },
    );
  });

  it('A finishing agent move carries the turn lastSubmit on its checkpoint', async () => {
    await withRig(async (rig) => {
      const state = atSeat(opening(3), 1);
      seedAgentThree(rig, state, 4);
      const seeded = { id: 's-9', userHash: A(), version: 3 };
      rig.data.set(gameStateKey(GROUP(), GAME), srcPersistEnvelope(4, state, seeded));

      const result = await postDoor(
        rig,
        toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
        accessToken(rig, CAROL.sub),
      );

      expect(toolJson(result)).toMatchObject({ applied: true, version: 5, stop: true });
      const puts = statePuts(rig, GROUP());
      expect(puts.length).toBeGreaterThan(0);
      for (const put of puts) {
        expect(envelopeOf(put.body).lastSubmit).toEqual(seeded);
      }
    });
  });

  it('A heuristic throw inside a finishing move propagates as itself, not a persist wrapper', async () => {
    const boom = new Error('heuristic blew up');
    const base = opening(3);
    await withRig(
      async (rig) => {
        seedAgentThree(rig, atSeat(base, 1), 4);

        let reason: unknown;
        try {
          await postDoor(
            rig,
            toolsCall('move', { handle: inviteHandle(), moves: [], endTurn: true }),
            accessToken(rig, CAROL.sub),
          );
        } catch (error: unknown) {
          reason = error;
        }

        expect(reason).toBe(boom);
      },
      {
        heuristic: (heuristicState) => {
          if (String(heuristicState.activePlayer) === playerAt(base, 2)) throw boom;
          return endTurn();
        },
      },
    );
  });
});

const bodyVersion = (res: { body: string }): number =>
  (JSON.parse(res.body) as { version: number }).version;
