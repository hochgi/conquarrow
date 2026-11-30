/**
 * Reply parser (P92). One parser. Does not apply a move.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

import type { ArrowId, Move, StepMove } from '@conquarrow/contracts';

/** P109 D8: a step given by its arrows, to walk a stack on from where it landed. */
export interface StepEntry {
  readonly from: string;
  readonly exit: string;
  readonly count: number;
}

/** P109 D8: a reply entry — a row of the answered offer, or a step object. */
export type ReplyEntry = number | StepEntry;

/** A parsed reply. Entries are offer rows or step objects, not moves the parser applied. */
export interface ParsedReply {
  readonly moves: readonly ReplyEntry[];
  readonly endTurn: boolean;
  readonly why?: string;
  readonly plan?: string;
}

export interface ParsedMoveBatch {
  readonly entries: readonly ReplyEntry[];
  readonly endTurn: boolean;
}

const stripMarkdownFence = (text: string): string => {
  const trimmed = text.trim();
  const lines = trimmed.split(/\r?\n/);
  if (lines.length < 2) return trimmed;
  const first = lines[0]?.trim() ?? '';
  const last = lines[lines.length - 1]?.trim() ?? '';
  if (!/^```(?:json)?$/i.test(first) || last !== '```') return trimmed;
  return lines.slice(1, -1).join('\n').trim();
};

const recordOf = (value: unknown): Record<string, unknown> | undefined => {
  // Every caller reads `rec?.`. A returned null and a rejected null are the same result.
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
};

// Number.isInteger already rejects every non-number. The assertion only narrows;
// a runtime typeof here is an equivalent mutant.
const positiveInteger = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1;

const stepEntryOf = (value: unknown): StepEntry | undefined => {
  const rec = recordOf(value);
  const from = rec?.['from'];
  const exit = rec?.['exit'];
  const count = rec?.['count'];
  if (typeof from !== 'string' || typeof exit !== 'string') return undefined;
  if (!positiveInteger(count)) return undefined;
  return { from, exit, count };
};

const entryOf = (value: unknown): ReplyEntry | undefined =>
  typeof value === 'number' ? (Number.isInteger(value) ? value : undefined) : stepEntryOf(value);

/** Every entry usable, or the whole list is not. */
export const replyEntries = (moves: unknown): ReplyEntry[] | undefined => {
  if (!Array.isArray(moves)) return undefined;
  const entries: ReplyEntry[] = [];
  for (const value of moves) {
    const entry = entryOf(value);
    if (entry === undefined) return undefined;
    entries.push(entry);
  }
  return entries;
};

/**
 * P109 D8 / E7: the step an entry stands for — an integer is that row of the
 * answered offer (step rows only), a step object is itself. Legality is the
 * caller's check against the position when the entry is reached.
 */
export const resolveEntry = (offer: readonly Move[], entry: ReplyEntry): StepMove | undefined => {
  if (typeof entry !== 'number') {
    return { kind: 'step', from: entry.from as ArrowId, exit: entry.exit as ArrowId, count: entry.count };
  }
  const row = offer[entry];
  return row?.kind === 'step' ? row : undefined;
};

export const asUsableBatch = (value: unknown): ParsedMoveBatch | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const rec = value as Record<string, unknown>;
  if (typeof rec['endTurn'] !== 'boolean') return undefined;
  const entries = replyEntries(rec['moves']);
  if (entries === undefined) return undefined;
  return { entries, endTurn: rec['endTurn'] };
};

const tryJsonParse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Brace-depth walk; `{` inside strings/escapes is not a start. Nested objects included. */
const collectJsonObjectSlices = (text: string): string[] => {
  const slices: string[] = [];
  const starts: number[] = [];
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      starts.push(i);
      continue;
    }
    if (ch === '}') {
      const start = starts.pop();
      if (start === undefined) continue;
      slices.push(text.slice(start, i + 1));
    }
  }
  return slices;
};

export interface ParsedBatchResult {
  readonly batch: ParsedMoveBatch;
  readonly salvaged: boolean;
  readonly plan: unknown;
  readonly why?: string;
}

const planKeyOf = (value: unknown): unknown => recordOf(value)?.['plan'];

const whyOf = (value: unknown): string | undefined => {
  const why = recordOf(value)?.['why'];
  return typeof why === 'string' ? why : undefined;
};

const lastUsableFromSlices = (stripped: string): ParsedBatchResult | undefined => {
  const slices = collectJsonObjectSlices(stripped);
  for (let i = slices.length - 1; i >= 0; i -= 1) {
    const slice = slices[i];
    if (slice === undefined) continue;
    const value = tryJsonParse(slice);
    const batch = asUsableBatch(value);
    if (batch !== undefined) {
      const why = whyOf(value);
      return { batch, salvaged: true, plan: planKeyOf(value), ...(why === undefined ? {} : { why }) };
    }
  }
  return undefined;
};

/**
 * Live turn parse: usable batch JSON only. Whole-string first; else last usable
 * object from a brace walk. No digit harvest, no extract retry.
 */
export const parseMoveBatchResult = (text: string): ParsedBatchResult | undefined => {
  const stripped = stripMarkdownFence(text);
  const wholeValue = tryJsonParse(stripped);
  const whole = asUsableBatch(wholeValue);
  if (whole !== undefined) {
    const why = whyOf(wholeValue);
    return { batch: whole, salvaged: false, plan: planKeyOf(wholeValue), ...(why === undefined ? {} : { why }) };
  }
  return lastUsableFromSlices(stripped);
};

export const parseMoveBatch = (text: string): ParsedMoveBatch | undefined =>
  parseMoveBatchResult(text)?.batch;

/** Metadata only — never quote model content or reasoning_content. */
export const unusableReplyError = (text: string): string => {
  const stripped = stripMarkdownFence(text);
  return `unusable model reply (chars=${String(stripped.length)}, objects=${String(collectJsonObjectSlices(stripped).length)})`;
};
/** Parse a model reply, including a fenced or trailing JSON object. Does not apply it. */
export const parseReply = (text: string): ParsedReply | undefined => {
  const parsed = parseMoveBatchResult(text);
  if (parsed === undefined) return undefined;
  const plan = typeof parsed.plan === 'string' ? parsed.plan : undefined;
  return {
    moves: parsed.batch.entries,
    endTurn: parsed.batch.endTurn,
    ...(parsed.why === undefined ? {} : { why: parsed.why }),
    ...(plan === undefined ? {} : { plan }),
  };
};
