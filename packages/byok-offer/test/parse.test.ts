/**
 * BYOK reply parser (P92 / P109 D8): fences, whole-string JSON, salvage by brace walk,
 * all-or-nothing entries, and the metadata-only error line.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

import { describe, expect, it } from 'vitest';
import { endTurn, mintArrowId, step } from '@conquarrow/contracts';
import type { Move } from '@conquarrow/contracts';
import {
  asUsableBatch,
  parseMoveBatch,
  parseMoveBatchResult,
  parseReply,
  replyEntries,
  resolveEntry,
  unusableReplyError,
} from '../src/index';

const FENCE = '`'.repeat(3);

const batch = (moves: unknown, endTurnFlag: unknown = false, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ moves, endTurn: endTurnFlag, ...extra });

describe('replyEntries', () => {
  it('is undefined unless given an array', () => {
    for (const bad of [undefined, null, 3, 'x', {}, { length: 1 }]) {
      expect(replyEntries(bad)).toBeUndefined();
    }
  });

  it('takes an empty list, integer rows and complete step objects, in order', () => {
    expect(replyEntries([])).toEqual([]);
    expect(replyEntries([0, 3, -1])).toEqual([0, 3, -1]);
    expect(replyEntries([2, { from: 'a', exit: 'b', count: 1 }])).toEqual([
      2,
      { from: 'a', exit: 'b', count: 1 },
    ]);
  });

  it('refuses the whole list when any entry is unusable', () => {
    const unusable: unknown[] = [
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1',
      null,
      undefined,
      true,
      [1],
      {},
      { from: 'a', exit: 'b' },
      { from: 'a', exit: 'b', count: 0 },
      { from: 'a', exit: 'b', count: -2 },
      { from: 'a', exit: 'b', count: 1.5 },
      { from: 'a', exit: 'b', count: '1' },
      { from: 'a', exit: 7, count: 1 },
      { from: 7, exit: 'b', count: 1 },
      { exit: 'b', count: 1 },
      { from: 'a', count: 1 },
    ];
    for (const bad of unusable) {
      expect(replyEntries([0, bad])).toBeUndefined();
      expect(replyEntries([bad, 0])).toBeUndefined();
    }
  });

  it('keeps only the three fields of a step object', () => {
    expect(replyEntries([{ from: 'a', exit: 'b', count: 2, note: 'x' }])).toEqual([
      { from: 'a', exit: 'b', count: 2 },
    ]);
  });
});

describe('asUsableBatch', () => {
  it('needs an object with a boolean endTurn and usable moves', () => {
    expect(asUsableBatch({ moves: [1], endTurn: true })).toEqual({ entries: [1], endTurn: true });
    expect(asUsableBatch({ moves: [], endTurn: false })).toEqual({ entries: [], endTurn: false });
  });

  it('refuses everything else', () => {
    for (const bad of [
      undefined,
      null,
      5,
      'x',
      [],
      [{ moves: [], endTurn: true }],
      { moves: [] },
      { moves: [], endTurn: 'true' },
      { moves: [], endTurn: 1 },
      { endTurn: true },
      { moves: 'none', endTurn: true },
      { moves: [1.5], endTurn: true },
    ]) {
      expect(asUsableBatch(bad)).toBeUndefined();
    }
  });
});

describe('resolveEntry', () => {
  const offer: readonly Move[] = [
    step(mintArrowId('a'), mintArrowId('b'), 1),
    endTurn(),
    step(mintArrowId('c'), mintArrowId('d'), 2),
  ];

  it('reads an integer as that row when it is a step', () => {
    expect(resolveEntry(offer, 0)).toBe(offer[0]);
    expect(resolveEntry(offer, 2)).toBe(offer[2]);
  });

  it('has no step for an end-turn row, a row past the end, or a negative row', () => {
    expect(resolveEntry(offer, 1)).toBeUndefined();
    expect(resolveEntry(offer, 3)).toBeUndefined();
    expect(resolveEntry(offer, -1)).toBeUndefined();
    expect(resolveEntry([], 0)).toBeUndefined();
  });

  it('takes a step object as itself, whatever the offer holds', () => {
    expect(resolveEntry([], { from: 'x', exit: 'y', count: 3 })).toEqual({
      kind: 'step',
      from: 'x',
      exit: 'y',
      count: 3,
    });
  });
});

describe('parseMoveBatchResult — whole-string JSON', () => {
  it('parses a bare object, not salvaged, with its why and plan', () => {
    const parsed = parseMoveBatchResult(batch([1, 2], true, { why: 'grab the centre', plan: 'hold' }));
    expect(parsed).toEqual({
      batch: { entries: [1, 2], endTurn: true },
      salvaged: false,
      plan: 'hold',
      why: 'grab the centre',
    });
  });

  it('leaves why out when it is missing or not a string, and passes any plan through', () => {
    const none = parseMoveBatchResult(batch([1]));
    expect(none).toEqual({ batch: { entries: [1], endTurn: false }, salvaged: false, plan: undefined });
    expect('why' in (none ?? {})).toBe(false);
    const odd = parseMoveBatchResult(batch([1], false, { why: 4, plan: { step: 1 } }));
    expect('why' in (odd ?? {})).toBe(false);
    expect(odd?.plan).toEqual({ step: 1 });
  });

  it('ignores surrounding whitespace', () => {
    expect(parseMoveBatch('  \n' + batch([4]) + '\n  ')).toEqual({ entries: [4], endTurn: false });
  });

  it('is undefined for text with no usable object', () => {
    for (const text of ['', 'no moves here', '[]', 'null', '{"moves":[1]}', '{"endTurn":true}', '{']) {
      expect(parseMoveBatchResult(text)).toBeUndefined();
      expect(parseMoveBatch(text)).toBeUndefined();
    }
  });
});

describe('parseMoveBatchResult — markdown fences', () => {
  const body = batch([5], true);

  it('unwraps a json fence, any case, with or without the language tag', () => {
    for (const open of [FENCE + 'json', FENCE + 'JSON', FENCE, '  ' + FENCE + 'json  ']) {
      const parsed = parseMoveBatchResult(open + '\n' + body + '\n' + FENCE);
      expect(parsed?.batch).toEqual({ entries: [5], endTurn: true });
      expect(parsed?.salvaged).toBe(false);
    }
  });

  it('copes with Windows line endings and a padded closing fence', () => {
    const parsed = parseMoveBatchResult(FENCE + 'json\r\n' + body + '\r\n' + FENCE + '  \r\n');
    expect(parsed?.salvaged).toBe(false);
    expect(parsed?.batch.entries).toEqual([5]);
  });

  it('does not unwrap other languages or an unclosed fence, but still salvages the object', () => {
    for (const text of [FENCE + 'yaml\n' + body + '\n' + FENCE, FENCE + 'json\n' + body]) {
      const parsed = parseMoveBatchResult(text);
      expect(parsed?.salvaged).toBe(true);
      expect(parsed?.batch).toEqual({ entries: [5], endTurn: true });
    }
  });

  it('leaves a one-line reply alone', () => {
    expect(parseMoveBatchResult(FENCE + 'json ' + body + FENCE)?.salvaged).toBe(true);
  });
});

describe('parseMoveBatchResult — fence edge cases', () => {
  const body = batch([5], true);

  it('unwraps a fence whose closing line is indented, or whose body is padded with blank lines', () => {
    expect(parseMoveBatchResult(FENCE + 'json\n' + body + '\n   ' + FENCE)?.salvaged).toBe(false);
    expect(parseMoveBatchResult(FENCE + 'json\n\n\n' + body + '\n\n' + FENCE)?.salvaged).toBe(false);
  });

  it('does not take a fence that is not at the start of its line', () => {
    const parsed = parseMoveBatchResult('note ' + FENCE + '\n' + body + '\n' + FENCE);
    expect(parsed?.salvaged).toBe(true);
    expect(parsed?.batch).toEqual({ entries: [5], endTurn: true });
    const tagged = parseMoveBatchResult('note ' + FENCE + 'json\n' + body + '\n' + FENCE);
    expect(tagged?.salvaged).toBe(true);
  });

  it('counts the unwrapped length, so a bare or empty fence has no content', () => {
    expect(unusableReplyError(FENCE)).toBe('unusable model reply (chars=3, objects=0)');
    expect(unusableReplyError(FENCE + 'json\n' + FENCE)).toBe('unusable model reply (chars=0, objects=0)');
    expect(unusableReplyError(FENCE + '\n' + FENCE)).toBe('unusable model reply (chars=0, objects=0)');
    expect(unusableReplyError(FENCE + 'json\n\n  abc  \n\n' + FENCE)).toBe(
      'unusable model reply (chars=3, objects=0)',
    );
  });
});

describe('parseMoveBatchResult — salvage', () => {
  it('finds a batch inside prose and marks it salvaged', () => {
    const parsed = parseMoveBatchResult(`I think this is best: ${batch([3], true, { why: 'x' })} Hope that helps!`);
    expect(parsed).toEqual({
      batch: { entries: [3], endTurn: true },
      salvaged: true,
      plan: undefined,
      why: 'x',
    });
  });

  it('takes the last usable object, skipping unusable ones after it', () => {
    const text = `${batch([1])} then ${batch([2], true)} and finally {"note":"not a batch"} and {"moves":[9]}`;
    expect(parseMoveBatch(text)).toEqual({ entries: [2], endTurn: true });
  });

  it('finds a batch that has objects nested in it, preferring the outer one', () => {
    const text = `prose {"plan":{"a":1},"moves":[7],"endTurn":false,"why":"nested"} end`;
    const parsed = parseMoveBatchResult(text);
    expect(parsed?.batch).toEqual({ entries: [7], endTurn: false });
    expect(parsed?.plan).toEqual({ a: 1 });
    expect(parsed?.why).toBe('nested');
  });

  it('finds a batch whose step objects are nested', () => {
    const text = `ok: {"moves":[{"from":"a","exit":"b","count":2}],"endTurn":true}`;
    expect(parseMoveBatch(text)).toEqual({
      entries: [{ from: 'a', exit: 'b', count: 2 }],
      endTurn: true,
    });
  });

  it('is not fooled by braces inside strings, or by escaped quotes', () => {
    const tricky = batch([1], true, { why: 'use } and { and \\" carefully }' });
    const parsed = parseMoveBatchResult(`before ${tricky} after`);
    expect(parsed?.batch).toEqual({ entries: [1], endTurn: true });
    expect(parsed?.why).toBe('use } and { and \\" carefully }');
  });

  it('follows string boundaries from the very first character, even an empty key', () => {
    const text = 'note {"":"{","moves":[1],"endTurn":true}';
    expect(parseMoveBatchResult(text)?.batch).toEqual({ entries: [1], endTurn: true });
  });

  it('leaves why out of a salvaged batch that has none', () => {
    const parsed = parseMoveBatchResult('so: ' + batch([1]));
    expect(parsed?.salvaged).toBe(true);
    expect('why' in (parsed ?? {})).toBe(false);
    const withWhy = parseMoveBatchResult('so: ' + batch([1], false, { why: 'because' }));
    expect(withWhy?.why).toBe('because');
  });

  it('ignores a stray closing brace before the object', () => {
    expect(parseMoveBatch(`} oops ${batch([6])}`)).toEqual({ entries: [6], endTurn: false });
  });

  it('is undefined when the objects found are not batches', () => {
    expect(parseMoveBatch('{"a":1} {"b":{"c":2}}')).toBeUndefined();
  });
});

describe('parseReply', () => {
  it('maps a batch to a reply, with why and plan only when present', () => {
    expect(parseReply(batch([1], true, { why: 'w', plan: 'p' }))).toEqual({
      moves: [1],
      endTurn: true,
      why: 'w',
      plan: 'p',
    });
  });

  it('omits why and plan when absent, and drops a plan that is not a string', () => {
    const bare = parseReply(batch([1]));
    expect(bare).toEqual({ moves: [1], endTurn: false });
    expect(Object.keys(bare ?? {}).toSorted()).toEqual(['endTurn', 'moves']);
    const odd = parseReply(batch([1], false, { plan: 12, why: 'only why' }));
    expect(odd).toEqual({ moves: [1], endTurn: false, why: 'only why' });
  });

  it('also reads a fenced or salvaged reply', () => {
    expect(parseReply(FENCE + 'json\n' + batch([2]) + '\n' + FENCE)?.moves).toEqual([2]);
    expect(parseReply(`here: ${batch([3])}`)?.moves).toEqual([3]);
  });

  it('is undefined for an unusable reply', () => {
    expect(parseReply('I cannot play this')).toBeUndefined();
  });
});

describe('unusableReplyError', () => {
  it('reports only the size and the number of objects, never the content', () => {
    const secret = 'sk-very-secret-reasoning';
    const text = `{"thought":"${secret}"} {"x":{"y":1}}`;
    const message = unusableReplyError(text);
    expect(message).toBe('unusable model reply (chars=' + String(text.length) + ', objects=3)');
    expect(message).not.toContain(secret);
  });

  it('measures the reply after unwrapping a fence', () => {
    const inner = '{"a":1}';
    expect(unusableReplyError(FENCE + 'json\n' + inner + '\n' + FENCE)).toBe(
      'unusable model reply (chars=7, objects=1)',
    );
    expect(unusableReplyError('')).toBe('unusable model reply (chars=0, objects=0)');
  });
});


