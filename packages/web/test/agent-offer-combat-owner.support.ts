/**
 * Shared fixtures for docs/spec/agent-offer-combat-owner diagram 4.
 * The diagram probes `ChatCompletionApi.post`, adapted as injected BYOK
 * `fetchImpl`, via `@hochgi/test-kit`. No external LLM network.
 *
 * @see docs/spec/agent-offer-combat-owner/SCENARIOS.md
 */

import type { ArrowId, GameState, Group, PlayerId } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { geometry } from './byok-batch-turn.support';

export interface Showcase {
  readonly state: GameState;
  readonly me: PlayerId;
  readonly rival: PlayerId;
}

const placeGroup = (state: GameState, arrow: ArrowId, group: Group): GameState => {
  const groups = new Map(state.groups);
  groups.set(arrow, group);
  return { ...state, groups };
};

const withOwner = (state: GameState, arrow: ArrowId, owner: PlayerId): GameState => {
  const territory = new Map(state.territory);
  territory.set(arrow, owner);
  return { ...state, territory };
};

/** Same opening the offer tests patch: A to move, a 1v1 on home, a 2v3 on neutral, D land empty. */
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
  return { state, me, rival };
};
