/**
 * One component test per SCENARIOS.md diagram-2 path, including every alt.
 * The component is playLlmBotTurn. The leaf is the injected chat completion.
 * A scripted fetch that is not probed is not a path here.
 *
 * @see docs/spec/mcp-batch-refusal/SCENARIOS.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ContractViolation, endTurn } from '@conquarrow/contracts';
import type { GameState, StepMove } from '@conquarrow/contracts';
import { BATCH_RULE, unusableReplyError, clearByokPlans } from '@conquarrow/byok-offer';
import { playLlmBotTurn } from '../src/byokBot';
import { chooseTurnGreedy } from '../src/botSearch';
import { clearTargetLocks } from '../src/targets';
import {
  geometry,
  lastStepBoard,
  offerSteps,
  openingThree,
  readyConfig,
  rules,
  winningStepBoard,
} from './byok-batch-turn.support';
import {
  answerCompletion,
  completionsOf,
  createByokScenarioRig,
  type ByokScenarioRig,
} from './agent-context-v2.scenarios.support';

const NEW_BATCH_RULE =
  'Batch rule: an integer is a row of this offer; rows start where stacks stand now, and earlier steps in the reply do not update them. To walk a stack on from where it landed, give the step itself: {"from":"<arrow>","exit":"<arrow>","count":n}. Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.';

let rig: ByokScenarioRig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  clearByokPlans();
  clearTargetLocks();
});

const open = (): ByokScenarioRig => {
  clearByokPlans();
  clearTargetLocks();
  rig = createByokScenarioRig();
  return rig;
};

const batch = (moves: readonly unknown[], endTurnFlag: boolean): string =>
  JSON.stringify({ moves, endTurn: endTurnFlag });

const lastStep = (state: GameState): number => {
  const offer = rules.legalMoves(state);
  let last = -1;
  for (const [index, move] of offer.entries()) if (move.kind === 'step') last = index;
  return last;
};

const byokSentence = (k: number, n: number, what: string, reason: string, outcome: string, rowHint = ''): string =>
  `entry ${String(k)} of ${String(n)} (${what}) is refused: ${reason}.${rowHint} ${outcome}`;

const applied = (k: number, honouredEnd = false): string => {
  const body =
    k === 1
      ? 'Entry 0 was applied; entry 1 and any after it were not.'
      : `Entries 0-${String(k - 1)} were applied; entry ${String(k)} and any after it were not.`;
  return honouredEnd ? `${body} endTurn was not honoured.` : body;
};

const note = (entry: number, winner: string, first: number, last: number): string => {
  const tail = first === last ? `Entry ${String(first)} was ignored.` : `Entries ${String(first)}-${String(last)} were ignored.`;
  return `The match ended at entry ${String(entry)} (${winner} won). ${tail}`;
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

const countOnes = (
  state: GameState,
): { readonly home: StepMove['from']; readonly rows: readonly { readonly index: number; readonly move: StepMove }[] } => {
  const offer = rules.legalMoves(state).filter((move): move is StepMove => move.kind === 'step');
  const home = offer[0]?.from;
  if (home === undefined) throw new Error('setup: no step');
  const rows = offer.flatMap((move, index) => (move.from === home && move.count === 1 ? [{ index, move }] : []));
  if (rows.length < 2) throw new Error('setup: the home stack has fewer than two count-1 exits');
  return { home, rows };
};

describe('SCENARIOS.md 2 — BYOK seat turn', () => {
  it('alt the text is not a usable batch: one completion, greedy-v1, no refusal detail', async () => {
    const live = open();
    const { state, me } = openingThree();
    const text = batch([{ from: 'a', exit: 'b', count: 0 }], true);
    answerCompletion(live, text);

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.moves).toEqual(chooseTurnGreedy(geometry, rules, state, me));
    expect(turn.llmFallbacks).toBe(1);
    expect(turn.lastError).toBe(unusableReplyError(text));
    expect(turn.lastError).not.toContain('is refused:');
  });

  it('alt an applied entry ends the match: stop, no second completion, the note is lastError', async () => {
    const live = open();
    const board = winningStepBoard();
    answerCompletion(live, batch([board.extraIndex, board.winIndex, 99, 100], false));
    const ended = note(1, String(board.me), 2, 3);

    const turn = await playLlmBotTurn(geometry, rules, board.state, board.me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.state.winner).toBe(board.me);
    expect(turn.moves.filter((move) => move.kind === 'step')).toHaveLength(2);
    expect(turn.lastError).toBe(ended);
    expect(completionsOf(live)[0]?.user).not.toContain('Your last reply:');
  });

  it('alt every entry applies: no Your last reply line', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([0], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.lastError).toBeUndefined();
    expect(turn.llmFallbacks).toBe(0);
    expect(completionsOf(live)[0]?.user).not.toContain('Your last reply:');
    expect(turn.moves[0]).toEqual(offerSteps(state)[0]);
    expect(turn.moves.at(-1)).toEqual(endTurn());
  });

  it('alt an entry is refused and the prefix is empty: greedy, no second completion, lastError is the sentence', async () => {
    const live = open();
    const { state, me } = openingThree();
    const last = lastStep(state);
    const sentence = byokSentence(0, 1, 'row 1000', `row 1000 is not in the offer (rows 0-${String(last)})`, 'Nothing was applied.');
    answerCompletion(live, batch([1000], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.moves).toEqual(chooseTurnGreedy(geometry, rules, state, me));
    expect(turn.llmFallbacks).toBe(1);
    expect(turn.lastError).toBe(sentence);
    expect(turn.lastError).not.toContain('illegal tail indices');
  });

  it('alt the prefix is nonempty and no legal step remains: force endTurn, no second completion, lastError is the sentence', async () => {
    const live = open();
    const { state, me, lumpIndex } = lastStepBoard();
    const lump = offerSteps(state)[lumpIndex];
    if (lump === undefined) throw new Error('setup: no last step');
    const bad = { from: String(lump.from), exit: String(lump.exit), count: lump.count + 99 };
    const at = rules.apply(state, lump);
    const reason = engineMessage(at, { ...lump, count: bad.count });
    const sentence = byokSentence(
      1,
      2,
      `step from=${bad.from} exit=${bad.exit} count=${String(bad.count)}`,
      reason,
      applied(1, true),
    );
    answerCompletion(live, batch([lumpIndex, bad], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.moves.filter((move) => move.kind === 'step')).toEqual([lump]);
    expect(turn.moves.at(-1)).toEqual(endTurn());
    expect(turn.state.activePlayer).not.toBe(me);
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.lastError).toBe(sentence);
  });

  it('alt the prefix is nonempty and a legal step remains: re-prompt, the head line names the refusal', async () => {
    const live = open();
    const { state, me } = openingThree();
    const { rows } = countOnes(state);
    const first = rows[0];
    const second = rows[1];
    if (first === undefined || second === undefined) throw new Error('setup: two count-1 rows');
    const afterFirst = rules.apply(state, first.move);
    const after = rules.apply(afterFirst, second.move);
    expect(offerSteps(after).length).toBeGreaterThan(0);
    const step = second.move;
    const bad = { from: String(step.from), exit: String(step.exit), count: step.count + 99 };
    const reason = engineMessage(after, { kind: 'step', from: step.from, exit: step.exit, count: bad.count });
    const sentence = byokSentence(
      2,
      3,
      `step from=${bad.from} exit=${bad.exit} count=${String(bad.count)}`,
      reason,
      applied(2, true),
    );
    answerCompletion(live, batch([first.index, second.index, bad], true));
    answerCompletion(live, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    const calls = completionsOf(live);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.method === 'POST')).toBe(true);
    expect(calls.every((call) => call.path === '/v1/chat/completions')).toBe(true);
    expect(calls[1]?.user.startsWith(`Your last reply: ${sentence}`) || calls[1]?.user.includes(`\nYour last reply: ${sentence}\n`)).toBe(true);
    expect(calls[1]?.user).toContain('Entries 0-1 were applied');
    expect(calls[1]?.user).toContain('endTurn was not honoured.');
    expect(turn.moves.filter((move) => move.kind === 'step').slice(0, 2)).toEqual([first.move, second.move]);
    expect(turn.lastError).toBe(sentence);
    expect(turn.llmFallbacks).toBe(0);
  });

  it('E9 a legal prefix and a refused tail ignores endTurn and the sentence says so', async () => {
    const live = open();
    const { state, me } = openingThree();
    const first = offerSteps(state)[0];
    if (first === undefined) throw new Error('setup: no step');
    const after = rules.apply(state, first);
    expect(offerSteps(after).length).toBeGreaterThan(0);
    const bad = { from: String(first.from), exit: String(first.exit), count: first.count + 99 };
    const reason = engineMessage(after, { ...first, count: bad.count });
    const sentence = byokSentence(1, 2, `step from=${bad.from} exit=${bad.exit} count=${String(bad.count)}`, reason, applied(1, true));
    answerCompletion(live, batch([0, bad], true));
    answerCompletion(live, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(completionsOf(live)).toHaveLength(2);
    expect(turn.moves[0]).toEqual(first);
    expect(turn.lastError).toBe(sentence);
    expect(turn.lastError?.endsWith('endTurn was not honoured.')).toBe(true);
    expect(completionsOf(live)[1]?.user).toContain(`Your last reply: ${sentence}`);
  });

  it('E1 BYOK names the last entry and says entries 0-2 were applied', async () => {
    const live = open();
    const opened = openingThree();
    // Opening speed is 2, so three count-1 steps leave no legal step and the
    // seat must not re-prompt. A larger stack leaves a step, which is the
    // re-prompt this assertion checks.
    const home = [...opened.state.groups.entries()].find(([, group]) => group.owner === opened.me);
    if (home === undefined) throw new Error('setup: no home stack');
    const groups = new Map(opened.state.groups);
    groups.set(home[0], { ...home[1], heads: 8, spent: 0 });
    const state = { ...opened.state, groups };
    const me = opened.me;
    const { rows } = countOnes(state);
    const a = rows[0];
    const b = rows[1];
    const c = rows[2];
    if (a === undefined || b === undefined || c === undefined) throw new Error('setup: need three count-1 exits');
    let at = rules.apply(state, a.move);
    at = rules.apply(at, b.move);
    at = rules.apply(at, c.move);
    expect(at.winner).toBeUndefined();
    expect(at.activePlayer).toBe(me);
    const rowHint = ' Rows keep the numbers of the offer you answered; entries 0-2 did not renumber them.';
    const sentence = byokSentence(
      3,
      4,
      'row 1000',
      `row 1000 is not in the offer (rows 0-${String(lastStep(state))})`,
      applied(3, false),
      rowHint,
    );
    answerCompletion(live, batch([a.index, b.index, c.index, 1000], false));
    answerCompletion(live, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(turn.lastError).toBe(sentence);
    expect(turn.moves.filter((move) => move.kind === 'step').slice(0, 3)).toEqual([a.move, b.move, c.move]);
    expect(completionsOf(live)[1]?.user).toContain('Entries 0-2 were applied');
  });

  it('E15 only the latest refusal is on the next prompt, and a clean reply asks no further line', async () => {
    const live = open();
    const opened = openingThree();
    const home = [...opened.state.groups.entries()].find(([, group]) => group.owner === opened.me);
    if (home === undefined) throw new Error('setup: no home stack');
    const groups = new Map(opened.state.groups);
    groups.set(home[0], { ...home[1], heads: 6, spent: 0 });
    const state = { ...opened.state, groups };
    const me = opened.me;
    const { rows } = countOnes(state);
    const first = rows[0];
    const second = rows[1];
    if (first === undefined || second === undefined) throw new Error('setup: two count-1 rows');
    let at = rules.apply(state, first.move);
    at = rules.apply(at, second.move);
    if (offerSteps(at).length === 0) throw new Error('setup: the first prefix left no step');
    const afterOne = rules.apply(at, offerSteps(at)[0] as StepMove);
    if (offerSteps(afterOne).length === 0) throw new Error('setup: the second prefix left no step');
    answerCompletion(live, batch([first.index, second.index, 1000], false));
    answerCompletion(live, batch([0, 1000], false));
    answerCompletion(live, batch([], true));

    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    const calls = completionsOf(live);
    expect(calls).toHaveLength(3);
    expect(calls[0]?.user).not.toContain('Your last reply:');
    expect(calls[1]?.user).toContain('Your last reply:');
    expect(calls[1]?.user).toContain('entry 2 of 3');
    expect(calls[1]?.user).not.toContain('entry 1 of 2');
    expect(calls[2]?.user).toContain('Your last reply:');
    expect(calls[2]?.user).toContain('entry 1 of 2');
    expect(calls[2]?.user).not.toContain('entry 2 of 3');
    expect(calls).toHaveLength(3);
  });

  it('E18 the user prompt carries the same neutral batch rule', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([0], true));

    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(BATCH_RULE).toBe(NEW_BATCH_RULE);
    expect(completionsOf(live)[0]?.user).toContain(NEW_BATCH_RULE);
    expect(completionsOf(live)[0]?.user).not.toContain('spoils the reply');
  });
});

describe('P118 mutation-pinned refusal prompting', () => {
  it('a refusal at k=1 says endTurn was not honoured iff endTurn was sent', async () => {
    const check = async (endTurnSent: boolean): Promise<string> => {
      const live = open();
      const { state, me } = openingThree();
      answerCompletion(live, batch([0, 1000], endTurnSent));
      answerCompletion(live, batch([], true));
      const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);
      return turn.lastError ?? '';
    };

    expect(await check(true)).toContain('endTurn was not honoured.');
    expect(await check(false)).not.toContain('endTurn was not honoured.');
  });

  it('a refusal at k=0 never says endTurn was not honoured, even when endTurn was sent', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([1000], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    expect(turn.lastError ?? '').not.toContain('endTurn was not honoured.');
    expect(completionsOf(live)).toHaveLength(1);
  });

  it('a clean re-prompt clears any carried refusal line', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([0], false));
    answerCompletion(live, batch([], true));

    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    const calls = completionsOf(live);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.user).not.toContain('Your last reply:');
    expect(calls[1]?.user).not.toContain('Your last reply:');
  });

  it('a match ended at the last entry has no match-ended note', async () => {
    const live = open();
    const board = winningStepBoard();
    answerCompletion(live, batch([board.winIndex], false));

    const turn = await playLlmBotTurn(geometry, rules, board.state, board.me, readyConfig(), live.fetchImpl);

    expect(turn.state.winner).toBe(board.me);
    expect(completionsOf(live)).toHaveLength(1);
    expect(turn.lastError).toBeUndefined();
  });

  it('a match ended in the middle has a match-ended note', async () => {
    const live = open();
    const board = winningStepBoard();
    answerCompletion(live, batch([board.winIndex, 99], false));

    const turn = await playLlmBotTurn(geometry, rules, board.state, board.me, readyConfig(), live.fetchImpl);

    expect(turn.state.winner).toBe(board.me);
    expect(turn.lastError).toBe(note(0, String(board.me), 1, 1));
  });

  it('a later clean reply clears Your last reply; returned lastError records an earlier refusal', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([0, 1000], true));
    answerCompletion(live, batch([], true));

    const turn = await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl);

    const calls = completionsOf(live);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.user).not.toContain('Your last reply:');
    expect(calls[1]?.user).toContain('Your last reply:');
    expect(calls[1]?.user).toContain('entry 1 of 2');
    // The prompt for completion 2 reflects completion 1; a completion-2 clean
    // reply clears `Your last reply`, not output `lastError` retroactively.
    expect(turn.lastError).toContain('entry 1 of 2');
    expect(turn.lastError).toContain('Entry 0 was applied; entry 1 and any after it were not.');
  });

  it('a caller-supplied refusal is shown on the first prompt and cleared on a later clean prompt', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([0], false));
    answerCompletion(live, batch([], true));
    const sentence = 'entry 1 of 2 (row 7) is refused: nope. Nothing was applied.';

    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl, { refusal: sentence });

    const calls = completionsOf(live);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.user).toContain(`Your last reply: ${sentence}`);
    expect(calls[1]?.user).not.toContain('Your last reply:');
    expect(calls[1]?.user).not.toContain(sentence);
  });

  it('a caller-supplied refusal is shown on the first prompt', async () => {
    const live = open();
    const { state, me } = openingThree();
    answerCompletion(live, batch([], true));
    const sentence = 'entry 1 of 2 (row 7) is refused: nope. Nothing was applied.';

    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), live.fetchImpl, { refusal: sentence });

    expect(completionsOf(live)[0]?.user).toContain(`Your last reply: ${sentence}`);
  });
});
