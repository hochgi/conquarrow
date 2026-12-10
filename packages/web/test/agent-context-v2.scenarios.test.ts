/**
 * docs/spec/agent-context-v2/SCENARIOS.md 6b — the BYOK seat keeps only a
 * nonempty prefix. The component is `playLlmBotTurn`. The leaf is the injected
 * chat completion. A scripted fetch that is not probed is not a path here.
 *
 * @see docs/spec/agent-context-v2/agent-context-v2.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import type { GameState, Move, StepMove } from '@conquarrow/contracts';
import {
  movesForLlm,
  snapshotForPrompt,
  unusableReplyError,
  clearByokPlans,
} from '@conquarrow/byok-offer';
import { playLlmBotTurn } from '../src/byokBot';
import { chooseTurnGreedy } from '../src/botSearch';
import * as botSearch from '../src/botSearch';
import { clearTargetLocks } from '../src/targets';
import {
  geometry,
  lastStepBoard,
  offerSteps,
  openingThree,
  readyConfig,
  rules,
} from './byok-batch-turn.support';
import {
  answerCompletion,
  completionsOf,
  createByokScenarioRig,
  type ByokScenarioRig,
  type CompletionMessage,
} from './agent-context-v2.scenarios.support';

let rig: ByokScenarioRig;

beforeEach(() => {
  clearByokPlans();
  clearTargetLocks();
  rig = createByokScenarioRig();
});

afterEach(async () => {
  await rig.close();
  vi.restoreAllMocks();
  clearByokPlans();
  clearTargetLocks();
});

const batch = (moves: readonly unknown[], endTurnFlag: boolean): string =>
  JSON.stringify({ moves, endTurn: endTurnFlag });

const stepObject = (move: StepMove): { from: string; exit: string; count: number } => ({
  from: String(move.from),
  exit: String(move.exit),
  count: move.count,
});

/** A step object the position cannot allow: same arrows, count past any stack. */
const overAllowance = (move: StepMove): { from: string; exit: string; count: number } => ({
  ...stepObject(move),
  count: move.count + 99,
});

const sameStep = (move: Move, step: StepMove): boolean =>
  move.kind === 'step' && move.from === step.from && move.exit === step.exit && move.count === step.count;

/**
 * A row, then a step that is legal only after that row lands. The index is the
 * model's offer index (steps only), not `legalMoves` (which also lists endTurn).
 */
const chainOf = (
  state: GameState,
): { readonly index: number; readonly first: StepMove; readonly second: StepMove } => {
  const offer = movesForLlm(rules.legalMoves(state));
  for (const [index, first] of offer.entries()) {
    if (first.kind !== 'step') continue;
    const after = rules.apply(state, first);
    if (after.activePlayer !== state.activePlayer) continue;
    const second = rules.legalMoves(after).find(
      (move): move is StepMove => move.kind === 'step' && move.from === first.exit,
    );
    if (second === undefined) continue;
    if (rules.legalMoves(state).some((move) => sameStep(move, second))) continue;
    return { index, first, second };
  }
  throw new Error('setup: no stack can step twice from where it landed');
};

const expectChat = (calls: readonly CompletionMessage[], count: number): void => {
  expect(calls).toHaveLength(count);
  expect(calls.map((call) => ({ method: call.method, path: call.path.endsWith('/chat/completions') }))).toEqual(
    Array.from({ length: count }, () => ({ method: 'POST', path: true })),
  );
};

describe('SCENARIOS.md 6b — the BYOK seat keeps only a nonempty prefix', () => {
  it('6b alt the text is not a usable batch: one completion, greedy-v1, no step from that reply', async () => {
    const { state, me } = openingThree();
    const first = offerSteps(state)[0];
    expect(first, 'setup: an opening step').toBeDefined();
    if (first === undefined) return;
    const text = batch([{ ...stepObject(first), count: 0 }], true);
    const beam = vi.spyOn(botSearch, 'chooseTurnBeam');
    answerCompletion(rig, text);
    answerCompletion(rig, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), rig.fetchImpl);

    expectChat(completionsOf(rig), 1);
    expect(turn.moves).toEqual(chooseTurnGreedy(geometry, rules, state, me));
    expect(turn.llmFallbacks).toBe(1);
    expect(turn.llmHits).toBe(0);
    expect(turn.lastError).toBe(unusableReplyError(text));
    expect(beam).not.toHaveBeenCalled();
  });

  it('6b alt usable and no entry applies: one completion, greedy-v1, lastError names the entries', async () => {
    const { state, me } = openingThree();
    const beam = vi.spyOn(botSearch, 'chooseTurnBeam');
    answerCompletion(rig, batch([1000], true));
    answerCompletion(rig, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), rig.fetchImpl);

    expectChat(completionsOf(rig), 1);
    expect(turn.moves).toEqual(chooseTurnGreedy(geometry, rules, state, me));
    expect(turn.llmFallbacks).toBe(1);
    expect(turn.llmHits).toBe(0);
    let last = -1;
    for (const [index, move] of rules.legalMoves(state).entries()) if (move.kind === 'step') last = index;
    const reason = `row 1000 is not in the offer (rows 0-${String(last)})`;
    expect(turn.lastError).toBe(
      `entry 0 of 1 (row 1000) is refused: ${reason}. Nothing was applied.`,
    );
    expect(beam).not.toHaveBeenCalled();
  });

  it('6b alt a legal prefix then a failing entry, a step remains: keep the prefix and ask again', async () => {
    const { state, me } = openingThree();
    const { index, first } = chainOf(state);
    const after = rules.apply(state, first);
    expect(offerSteps(after).length, 'setup: a legal step remains').toBeGreaterThan(0);
    const bad = overAllowance(first);
    let reason = '';
    try {
      rules.apply(after, { kind: 'step', from: first.from, exit: first.exit, count: bad.count });
    } catch (error) {
      reason = error instanceof Error ? error.message : '';
    }
    const sentence = `entry 1 of 2 (step from=${bad.from} exit=${bad.exit} count=${String(bad.count)}) is refused: ${reason}. Entry 0 was applied; entry 1 and any after it were not. endTurn was not honoured.`;
    answerCompletion(rig, batch([index, bad], true));
    answerCompletion(rig, batch([], true));
    answerCompletion(rig, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), rig.fetchImpl);

    const calls = completionsOf(rig);
    expectChat(calls, 2);
    expect(turn.moves[0]).toEqual(first);
    expect(turn.moves.filter((move) => move.kind === 'step')).toEqual([first]);
    expect(turn.moves.at(-1)).toEqual(endTurn());
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.llmHits).toBe(1);
    expect(turn.lastError).toBe(sentence);
    expect(calls[1]?.user).toContain(`Your last reply: ${sentence}`);
    expect(calls[1]?.user).toContain(
      JSON.stringify(snapshotForPrompt(geometry, after, me, movesForLlm(rules.legalMoves(after)))),
    );
    expect(calls[0]?.user).toContain(
      JSON.stringify(snapshotForPrompt(geometry, state, me, movesForLlm(rules.legalMoves(state)))),
    );
  });

  it('6b alt no legal step remains: keep the prefix, force endTurn, no second completion', async () => {
    const { state, me, lumpIndex } = lastStepBoard();
    const lump = offerSteps(state)[lumpIndex];
    expect(lump, 'setup: the last legal step').toBeDefined();
    if (lump === undefined) return;
    const bad = overAllowance(lump);
    const afterLump = rules.apply(state, lump);
    let reason = '';
    try {
      rules.apply(afterLump, { kind: 'step', from: lump.from, exit: lump.exit, count: bad.count });
    } catch (error) {
      reason = error instanceof Error ? error.message : '';
    }
    answerCompletion(rig, batch([lumpIndex, bad], true));
    answerCompletion(rig, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), rig.fetchImpl);

    expectChat(completionsOf(rig), 1);
    expect(turn.moves.filter((move) => move.kind === 'step')).toEqual([lump]);
    expect(turn.moves.at(-1)).toEqual(endTurn());
    expect(turn.state.activePlayer).not.toBe(me);
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.llmHits).toBe(1);
    expect(turn.lastError).toBe(
      `entry 1 of 2 (step from=${bad.from} exit=${bad.exit} count=${String(bad.count)}) is refused: ${reason}. Entry 0 was applied; entry 1 and any after it were not. endTurn was not honoured.`,
    );
  });

  it('6b else every entry is legal now: both steps in order, the second checked after the first', async () => {
    const { state, me } = openingThree();
    const { index, first, second } = chainOf(state);
    expect(rules.legalMoves(state).some((move) => sameStep(move, second)), 'setup: second is not legal yet').toBe(
      false,
    );
    expect(
      rules.legalMoves(rules.apply(state, first)).some((move) => sameStep(move, second)),
      'setup: second is legal after the first',
    ).toBe(true);
    answerCompletion(rig, batch([index, stepObject(second)], true));
    answerCompletion(rig, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), rig.fetchImpl);

    expectChat(completionsOf(rig), 1);
    expect(turn.moves.slice(0, 2)).toEqual([first, second]);
    expect(turn.lastError).toBeUndefined();
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.llmHits).toBe(1);
  });
});
