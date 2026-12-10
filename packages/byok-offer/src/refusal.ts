/**
 * P118 — a refused batch names the entry, the reason, and what was applied.
 *
 * Pure. Reads `RulesPort` on the position it is handed and never writes.
 * The catch of `ContractViolation` is its only effect-like step and returns data.
 *
 * @see docs/spec/mcp-batch-refusal/mcp-batch-refusal.md
 */

import { ContractViolation } from '@conquarrow/contracts';
import type { ArrowId, GameState, Move, PlayerId, RulesPort, StepMove } from '@conquarrow/contracts';
import { resolveEntry, type ReplyEntry } from './parse';

/** Agent-typed ids echoed in a refusal, clipped. A presentation cap, not balance. */
export const REFUSAL_ID_CAP = 80;

/** Engine and explainer text in a refusal, one line, clipped. A presentation cap, not balance. */
export const REFUSAL_TEXT_CAP = 400;

export type RefusalCode = 'unknown_row' | 'end_turn_row' | 'rejected' | 'not_offered';

/** A step as echoed: ids are clipped strings, not a `StepMove` the explainer applied. */
export interface RefusalEcho {
  readonly from: string;
  readonly exit: string;
  readonly count: number;
}

export interface RefusalDetail {
  readonly entry: number;
  readonly of: number;
  readonly submitted: number | RefusalEcho;
  readonly step?: RefusalEcho;
  readonly code: RefusalCode;
  readonly reason: string;
  readonly hint?: string;
}

/** What the seat that sent the reply did with it. The formatter does not decide. */
export type RefusalOutcome =
  | { readonly kind: 'mcp' }
  | { readonly kind: 'byok'; readonly endTurnIgnored: boolean };

/** CR and LF become a space; a too-long string ends with `…` inside the cap. */
const clip = (value: string, cap: number): string => {
  const oneLine = value.replace(/[\r\n]/g, ' ');
  return oneLine.length <= cap ? oneLine : `${oneLine.slice(0, cap - 1)}…`;
};

const echoStep = (from: string, exit: string, count: number): RefusalEcho => ({
  from: clip(from, REFUSAL_ID_CAP),
  exit: clip(exit, REFUSAL_ID_CAP),
  count,
});

const lastStepRow = (offer: readonly Move[]): number => {
  let last = -1;
  for (const [index, move] of offer.entries()) {
    if (move.kind === 'step') last = index;
  }
  return last;
};

const rowHint = (k: number): string =>
  ` Rows keep the numbers of the offer you answered; entries 0-${String(k - 1)} did not renumber them.`;

/** Hint iff the submitted entry is an integer, `k ≥ 1`, and the code is not `end_turn_row`. */
const withHint = (detail: Omit<RefusalDetail, 'hint'>, integer: boolean): RefusalDetail => {
  if (!integer || detail.entry < 1) return detail;
  return { ...detail, hint: rowHint(detail.entry) };
};

const endTurnDetail = (rowN: number, k: number, of: number): RefusalDetail => ({
  entry: k,
  of,
  submitted: rowN,
  code: 'end_turn_row',
  reason: `row ${String(rowN)} is endTurn; send endTurn:true instead of a row`,
});

const unknownDetail = (offer: readonly Move[], rowN: number, k: number, of: number): RefusalDetail =>
  withHint(
    {
      entry: k,
      of,
      submitted: rowN,
      code: 'unknown_row',
      reason: `row ${String(rowN)} is not in the offer (rows 0-${String(lastStepRow(offer))})`,
    },
    true,
  );

interface StepRefusal {
  readonly rules: RulesPort;
  readonly position: GameState;
  readonly entry: ReplyEntry;
  readonly step: StepMove;
  readonly k: number;
  readonly of: number;
}

/**
 * A resolved step. `rejected` when `apply` throws `ContractViolation`; otherwise
 * `not_offered`. The caller does not ask about a step that is legal now.
 */
const refusedStep = ({ rules, position, entry, step, k, of }: StepRefusal): RefusalDetail => {
  const echoed = echoStep(String(step.from), String(step.exit), step.count);
  let code: RefusalCode = 'not_offered';
  let reason = 'not one of the legal steps at this point';
  try {
    rules.apply(position, step);
  } catch (error) {
    if (!(error instanceof ContractViolation)) throw error;
    code = 'rejected';
    reason = clip(error.message, REFUSAL_TEXT_CAP);
  }
  return withHint(
    {
      entry: k,
      of,
      submitted: typeof entry === 'number' ? entry : echoed,
      step: echoed,
      code,
      reason,
    },
    typeof entry === 'number',
  );
};

const stepObject = (entry: { readonly from: string; readonly exit: string; readonly count: number }): StepMove => ({
  kind: 'step',
  from: entry.from as ArrowId,
  exit: entry.exit as ArrowId,
  count: entry.count,
});

/**
 * The first entry that did not apply, as data.
 *
 * `offer` is the offer the reply answers (`legalMoves` of that position), not
 * the position at `entry`. `position` is the position when entry `k` is reached.
 */
export const explainRefusal = (
  rules: RulesPort,
  offer: readonly Move[],
  position: GameState,
  entry: ReplyEntry,
  k: number,
  of: number,
): RefusalDetail => {
  // Stryker disable next-line ConditionalExpression -- condition→true is output-invariant for step objects: `resolveEntry` returns the same `StepMove`; integer cases kill condition→false.
  if (typeof entry === 'number') {
    const resolved = resolveEntry(offer, entry);
    if (resolved === undefined) {
      return offer[entry]?.kind === 'endTurn' ? endTurnDetail(entry, k, of) : unknownDetail(offer, entry, k, of);
    }
    return refusedStep({ rules, position, entry, step: resolved, k, of });
  }
  return refusedStep({ rules, position, entry, step: stepObject(entry), k, of });
};

const whatOf = (detail: Pick<RefusalDetail, 'submitted' | 'step'>): string => {
  if (typeof detail.submitted === 'number') {
    if (detail.step === undefined) return `row ${String(detail.submitted)}`;
    return `row ${String(detail.submitted)}: from=${detail.step.from} exit=${detail.step.exit} count=${String(detail.step.count)}`;
  }
  return `step from=${detail.submitted.from} exit=${detail.submitted.exit} count=${String(detail.submitted.count)}`;
};

const byokApplied = (k: number, endTurnIgnored: boolean): string => {
  const applied =
    k === 1
      ? 'Entry 0 was applied; entry 1 and any after it were not.'
      : `Entries 0-${String(k - 1)} were applied; entry ${String(k)} and any after it were not.`;
  return endTurnIgnored ? `${applied} endTurn was not honoured.` : applied;
};

const outcomeText = (entry: number, outcome: RefusalOutcome): string => {
  if (outcome.kind === 'mcp') return 'Nothing was applied; state and version are unchanged.';
  if (entry < 1) return 'Nothing was applied.';
  return byokApplied(entry, outcome.endTurnIgnored);
};

/** One sentence. Wording is the spec's template; outcome is the seat's. */
export const formatRefusal = (detail: RefusalDetail, outcome: RefusalOutcome): string =>
  `entry ${String(detail.entry)} of ${String(detail.of)} (${whatOf(detail)}) is refused: ${detail.reason}.${detail.hint ?? ''} ${outcomeText(detail.entry, outcome)}`;

/**
 * The match-ended note. `ignored` is inclusive entry indices. An empty range
 * (`ignored[0] > ignored[1]`) is no note.
 */
export const formatMatchEnded = (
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
