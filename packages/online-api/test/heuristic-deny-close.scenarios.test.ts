/**
 * docs/spec/heuristic-deny-close/SCENARIOS.md 1 — the door's offer tags the
 * rows that take away a close. The leaf is the object store, probed the same
 * way as agent-context-v2.scenarios.test.ts. Board G6 is seeded from the
 * overview's literals.
 */
import { describe, expect, it } from 'vitest';
import { chairUserHash, mintArrowId } from '@conquarrow/contracts';
import type { ArrowId, GameState, Group, PlayerId } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { gameLogKey, gameStateKey } from '../src/s3-keys';
import { carolHash, groupHashOfUserHashes } from './support';
import {
  CAROL,
  TOKEN,
  accessToken,
  agent,
  human,
  inviteHandle,
  offerBlock,
  postDoor,
  seedStarted,
  toolsCall,
  withRig,
  type RemoteRig,
} from './remote-agent-mcp.support';

const GAME = '000001';
const D12 =
  ' denies_close:<seat>: that seat could close next turn and cannot after this step, and you can reach its trail before it closes later; delays_close:<seat>: it cannot close next turn after this step, but you cannot reach its trail before it closes later.';

const arrow = (id: string): ArrowId => mintArrowId(`tiling:a:${id}`);

/** G6: two seats, B to move, from the Fixtures table. */
const g6 = (): GameState => {
  const opening = makeMatch({ playerCount: 2, R: 7, homeOffset: 5, dominationN: 5, spawnerSeed: 1 });
  const player = (index: number): PlayerId => {
    const id = opening.players[index];
    if (id === undefined) throw new Error(`setup: no seat ${String(index)}`);
    return id;
  };
  const groups = new Map<ArrowId, Group>([
    [arrow('-1,5,2'), { owner: player(0), heads: 8, spent: 0 }],
    [arrow('-2,5,0'), { owner: player(1), heads: 2, spent: 0 }],
    [arrow('-1,10,2'), { owner: player(1), heads: 1, spent: 0 }],
  ]);
  return {
    ...opening,
    activePlayer: player(1),
    groups,
    trails: new Map([[player(0), new Set(['-1,8,2', '-1,7,2', '-1,6,2', '-1,5,2'].map(arrow))]]),
  };
};

const groupOf = (): string => groupHashOfUserHashes([chairUserHash(human(carolHash()))].filter((h): h is string => h !== undefined));

const seed = (rig: RemoteRig, state: GameState): void => {
  seedStarted(rig, {
    token: TOKEN,
    groupHash: groupOf(),
    gameNumber: GAME,
    seats: [human(carolHash()), agent(carolHash())],
    state,
    version: 1,
    members: [carolHash()],
  });
};

const observe = (rig: RemoteRig) =>
  postDoor(rig, toolsCall('observe', { handle: inviteHandle() }), accessToken(rig, CAROL.sub));

const rowOf = (offer: string, from: string, exit: string, count: number): string => {
  const row = offer.split('\n').find((line) =>
    line.includes(`from=tiling:a:${from}`) &&
    line.includes(`exit=tiling:a:${exit}`) &&
    new RegExp(`count=${String(count)}( |$)`).test(line),
  );
  if (row === undefined) throw new Error(`setup: no row ${from} → ${exit} ×${String(count)}`);
  return row;
};

const gets = (rig: RemoteRig): readonly string[] =>
  rig.storeMock.probe.on('get').calls.map((call) => call.args[0]);

describe("SCENARIOS.md 1 — the door's offer tags the rows that take away a close", () => {
  it('SCENARIOS.md 1 denial — the attack row tags denies_close:A', async () => {
    await withRig(async (rig) => {
      seed(rig, g6());
      rig.storeMock.probe.clearCalls();
      const offer = offerBlock(await observe(rig)) ?? '';
      const keys = gets(rig);
      const stateKey = gameStateKey(groupOf(), GAME);
      const logKey = gameLogKey(groupOf(), GAME);
      expect(keys.indexOf(stateKey)).toBeGreaterThanOrEqual(0);
      expect(keys.indexOf(logKey)).toBeGreaterThan(keys.indexOf(stateKey));
      const row = rowOf(offer, '-2,5,0', '-1,5,2', 1);
      expect(row).toContain('denies_close:A');
    });
  });

  it('SCENARIOS.md 1 delay — the cut rows tag delays_close:A', async () => {
    await withRig(async (rig) => {
      seed(rig, g6());
      const offer = offerBlock(await observe(rig)) ?? '';
      for (const count of [1, 2]) {
        const row = rowOf(offer, '-2,5,0', '-1,5,0', count);
        // The offer's `cut` tag means the exit lies on an enemy trail. These
        // crossings exit onto `-1,5,0`, which is not on A's trail, so the row
        // is tagged `near_trail:A` today — not `cut`. The P114 tag is
        // `delays_close:A` (Fixtures table G6; the diagram also says `cut`).
        expect(row).toContain('delays_close:A');
      }
    });
  });

  it('SCENARIOS.md 1 none — every other row has neither denies_close nor delays_close', async () => {
    await withRig(async (rig) => {
      seed(rig, g6());
      const offer = offerBlock(await observe(rig)) ?? '';
      const tagged = new Set([
        rowOf(offer, '-2,5,0', '-1,5,2', 1),
        rowOf(offer, '-2,5,0', '-1,5,0', 1),
        rowOf(offer, '-2,5,0', '-1,5,0', 2),
      ]);
      const others = offer.split('\n').filter((line) => line.startsWith('[') && !tagged.has(line));
      expect(others.length).toBeGreaterThan(0);
      for (const line of others) {
        expect(line).not.toContain('denies_close:');
        expect(line).not.toContain('delays_close:');
      }
    });
  });

  it('SCENARIOS.md 1 legend — the D12 sentence is held once', async () => {
    await withRig(async (rig) => {
      seed(rig, g6());
      const offer = offerBlock(await observe(rig)) ?? '';
      expect(offer.split(D12).length - 1).toBe(1);
    });
  });
});
