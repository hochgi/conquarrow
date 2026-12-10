/**
 * Fixtures and the pinned sentence template for P118.
 *
 * The template is copied from the spec so a test does not call the skeleton
 * to learn what it should have said.
 *
 * @see docs/spec/mcp-batch-refusal/mcp-batch-refusal.md
 */

import { ContractViolation, endTurn, speed } from '@conquarrow/contracts';
import type { ArrowId, GameState, Move, PlayerId, RulesPort, StepMove } from '@conquarrow/contracts';
import { makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import type { ReplyEntry } from '../src/parse';
import type { RefusalDetail, RefusalEcho, RefusalOutcome } from '../src/refusal';

export const geometry = makeTiling();
export const rules: RulesPort = makeRules(geometry);

const OPENING = {
  dominationN: 5,
  R: 7,
  homeOffset: 5,
  playerCount: 3,
  spawnerSeed: 1,
} as const;

export const NEW_BATCH_RULE =
  'Batch rule: an integer is a row of this offer; rows start where stacks stand now, and earlier steps in the reply do not update them. To walk a stack on from where it landed, give the step itself: {"from":"<arrow>","exit":"<arrow>","count":n}. Every entry is checked when it is reached. The first one that is not legal stops the reply there: the answer names it, says why, and says what was applied.';

export const MCP_OUTCOME = 'Nothing was applied; state and version are unchanged.';
export const BYOK_EMPTY = 'Nothing was applied.';

export const opening = (): GameState => makeMatch(OPENING);

export const stepsOf = (state: GameState): StepMove[] =>
  rules.legalMoves(state).filter((move): move is StepMove => move.kind === 'step');

export const lastStepRow = (offer: readonly Move[]): number => {
  let last = -1;
  for (const [index, move] of offer.entries()) {
    if (move.kind === 'step') last = index;
  }
  return last;
};

export const endTurnRow = (offer: readonly Move[]): number => {
  const index = offer.findIndex((move) => move.kind === 'endTurn');
  if (index < 0) throw new Error('setup: the offer has no endTurn row');
  return index;
};

export const engineMessage = (state: GameState, move: Move): string => {
  try {
    rules.apply(state, move);
  } catch (error) {
    if (error instanceof ContractViolation) return error.message;
    throw new Error(`setup: apply threw ${error instanceof Error ? error.name : 'a non-error'}`);
  }
  throw new Error('setup: apply accepted a step the refusal must reject');
};

/** CR and LF each become a space, then a too-long string ends with `…` inside the cap. */
export const clipTo = (value: string, cap: number): string => {
  const oneLine = value.replace(/[\r\n]/g, ' ');
  return oneLine.length <= cap ? oneLine : `${oneLine.slice(0, cap - 1)}…`;
};

export const hintText = (k: number): string =>
  ` Rows keep the numbers of the offer you answered; entries 0-${String(k - 1)} did not renumber them.`;

export const byokApplied = (k: number, endTurnIgnored: boolean): string => {
  const applied =
    k === 1
      ? 'Entry 0 was applied; entry 1 and any after it were not.'
      : `Entries 0-${String(k - 1)} were applied; entry ${String(k)} and any after it were not.`;
  return endTurnIgnored ? `${applied} endTurn was not honoured.` : applied;
};

export const outcomeText = (entry: number, outcome: RefusalOutcome): string => {
  if (outcome.kind === 'mcp') return MCP_OUTCOME;
  if (entry < 1) return BYOK_EMPTY;
  return byokApplied(entry, outcome.endTurnIgnored);
};

const whatOf = (detail: Pick<RefusalDetail, 'submitted' | 'step'>): string => {
  if (typeof detail.submitted === 'number') {
    if (detail.step === undefined) return `row ${String(detail.submitted)}`;
    return `row ${String(detail.submitted)}: from=${detail.step.from} exit=${detail.step.exit} count=${String(detail.step.count)}`;
  }
  return `step from=${detail.submitted.from} exit=${detail.submitted.exit} count=${String(detail.submitted.count)}`;
};

/** The spec's one sentence, built here so the skeleton is not the oracle. */
export const expectedSentence = (detail: RefusalDetail, outcome: RefusalOutcome): string =>
  `entry ${String(detail.entry)} of ${String(detail.of)} (${whatOf(detail)}) is refused: ${detail.reason}.${detail.hint ?? ''} ${outcomeText(detail.entry, outcome)}`;

export const expectedNote = (
  entry: number,
  winner: PlayerId,
  ignored: readonly [number, number],
): string => {
  const [first, last] = ignored;
  if (first > last) return '';
  const tail =
    first === last
      ? `Entry ${String(first)} was ignored.`
      : `Entries ${String(first)}-${String(last)} were ignored.`;
  return `The match ended at entry ${String(entry)} (${String(winner)} won). ${tail}`;
};

export const echo = (move: StepMove): RefusalEcho => ({
  from: String(move.from),
  exit: String(move.exit),
  count: move.count,
});

export const asStep = (move: StepMove): ReplyEntry => echo(move);

/**
 * Two rows of one allowance-1 stack. The first leaves the group in place with
 * its allowance spent, so the second is the engine's spent sentence, not
 * "no group stands".
 */
export const stalePair = (
  state: GameState = opening(),
): {
  readonly state: GameState;
  readonly offer: readonly Move[];
  readonly first: number;
  readonly second: number;
  readonly step: StepMove;
  readonly reason: string;
} => {
  const me = state.activePlayer;
  const home = [...state.groups.entries()].find(([, group]) => group.owner === me)?.[0];
  if (home === undefined) throw new Error('setup: the seat has no stack');
  const group = state.groups.get(home);
  if (group === undefined) throw new Error('setup: the home group vanished');
  const groups = new Map(state.groups);
  groups.set(home, { ...group, heads: 1, spent: 0 });
  const sized = { ...state, groups };
  const offer = rules.legalMoves(sized);
  const rows = offer.flatMap((move, index) =>
    move.kind === 'step' && move.from === home && move.count === 1 ? [{ index, move }] : [],
  );
  const first = rows[0];
  const second = rows[1];
  if (first === undefined || second === undefined) throw new Error('setup: the stack has fewer than two count-1 rows');
  const after = rules.apply(sized, first.move);
  if (after.winner !== undefined) throw new Error('setup: the first row ended the match');
  const reason = engineMessage(after, second.move);
  if (!reason.includes(String(home))) throw new Error(`setup: the engine sentence does not name the arrow, got ${reason}`);
  return { state: sized, offer, first: first.index, second: second.index, step: second.move, reason };
};

/** A landed one-head group has spent its allowance. `apply` throws the spent sentence. */
export const spentLanding = (): { readonly state: GameState; readonly move: StepMove; readonly reason: string } => {
  const state = opening();
  const me = state.activePlayer;
  const home = [...state.groups.entries()].find(([, group]) => group.owner === me);
  if (home === undefined) throw new Error('setup: no home');
  const [from, group] = home;
  const exit = geometry.outArrows(geometry.target(from)).find((arrow) => !state.groups.has(arrow) && state.territory.get(arrow) !== me);
  if (exit === undefined) throw new Error('setup: no empty exit');
  const groups = new Map(state.groups);
  groups.set(from, { ...group, heads: 1, spent: 0 });
  const sized = { ...state, groups };
  const stepped = rules.apply(sized, { kind: 'step', from, exit, count: 1 });
  const onward = geometry.outArrows(geometry.target(exit))[0];
  if (onward === undefined) throw new Error('setup: the landing has no exit');
  const move: StepMove = { kind: 'step', from: exit, exit: onward, count: 1 };
  const reason = engineMessage(stepped, move);
  if (!reason.includes(`has spent 1 of its ${String(speed(1))}`)) {
    throw new Error(`setup: expected the spent sentence, got ${reason}`);
  }
  return { state: stepped, move, reason };
};

/** A one-head attack onto an enemy stack. `apply` refuses for stay-behind. */
export const loneAttack = (): { readonly state: GameState; readonly move: StepMove; readonly reason: string } => {
  const state = opening();
  const me = state.activePlayer;
  const home = [...state.groups.entries()].find(([, group]) => group.owner === me);
  if (home === undefined) throw new Error('setup: no home stack');
  const [from, group] = home;
  const exit = geometry.outArrows(geometry.target(from)).find((arrow) => !state.groups.has(arrow));
  if (exit === undefined) throw new Error('setup: no empty exit');
  const other = state.players.find((player) => player !== me);
  if (other === undefined) throw new Error('setup: no other seat');
  const groups = new Map(state.groups);
  groups.set(from, { ...group, heads: 1, spent: 0 });
  groups.set(exit, { owner: other, heads: 1, spent: 0 });
  const fight = { ...state, groups };
  const move: StepMove = { kind: 'step', from, exit, count: 1 };
  return { state: fight, move, reason: engineMessage(fight, move) };
};

export const foreignStep = (from: string, exit: string): StepMove => ({
  kind: 'step',
  from: from as ArrowId,
  exit: exit as ArrowId,
  count: 1,
});

/** A step `apply` accepts that `legalMoves` does not list. The defensive code. */
export const acceptingRules = (_state: GameState): RulesPort => ({
  ...rules,
  legalMoves: () => [endTurn()],
  apply: (at) => at,
  // The real port's other methods stay. `apply` accepting is the point.
  effectiveSpeed: (at, arrow) => rules.effectiveSpeed(at, arrow),
});
