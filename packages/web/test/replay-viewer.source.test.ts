/**
 * P119 D1–D3: parseReplaySource and recordFromMatchLog.
 * Scenarios C4–C7, E1–E12, E22 (lenient labels), E24, E25; invariants 4, 14, 17, 18.
 */

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_CONFIG } from '@conquarrow/contracts';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import {
  checkConfig,
  oneLine,
  parseReplaySource,
  recordFromMatchLog,
  type ParseResult,
  type ReplayRecord,
} from '../src/replay-viewer/source';
import {
  config3,
  fixtureLog,
  generated,
  hostileTexts,
  prng,
  localDoc,
  matchLogDoc,
  onlineDoc,
  text,
  withLimits,
} from './replay-viewer.support';

const ok = (result: ParseResult): ReplayRecord => {
  if (!result.ok) throw new Error(`expected a record, got ${JSON.stringify(result.error)}`);
  return result.record;
};
const err = (result: ParseResult): unknown => (result.ok ? 'record' : result.error);
const parse = (doc: unknown) => parseReplaySource(text(doc), VIEWER_CONFIG);
const moves = generated(config3, 40);

describe('oneLine', () => {
  it('keeps a short line, joins lines, and cuts with an ellipsis at the limit', () => {
    expect(oneLine('abc', 3)).toBe('abc');
    expect(oneLine('a\n  b\r\nc', 20)).toBe('a b c');
    expect(oneLine('  padded  ', 20)).toBe('padded');
    expect(oneLine('abcdef', 4)).toBe('abc…');
    expect(oneLine('abcde', 5)).toBe('abcde');
  });
});

describe('E1–E5: text that is not a usable log', () => {
  it('E1 a file cut off mid-string is not-json, and nothing throws', () => {
    expect(err(parseReplaySource('{"version": 1, "moves": ["ab', VIEWER_CONFIG))).toEqual({ code: 'not-json' });
  });

  it('E2 empty and whitespace-only text are not-json', () => {
    expect(err(parseReplaySource('', VIEWER_CONFIG))).toEqual({ code: 'not-json' });
    expect(err(parseReplaySource('  \n\t', VIEWER_CONFIG))).toEqual({ code: 'not-json' });
  });

  it('E3 one byte over the limit is too-large, before JSON.parse runs', () => {
    const spy = vi.spyOn(JSON, 'parse');
    const limit = 10;
    expect(err(parseReplaySource('{"a":12345}', withLimits({ maxBytes: limit })))).toEqual({
      code: 'too-large',
      limit,
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    // Exactly at the limit is read; bytes, not characters, are counted.
    expect(err(parseReplaySource('{"a":1234}', withLimits({ maxBytes: limit })))).toEqual({ code: 'not-a-log' });
    expect(err(parseReplaySource('"ééééé"', withLimits({ maxBytes: 11 })))).toEqual({ code: 'too-large', limit: 11 });
    expect(err(parseReplaySource('"éééé"', withLimits({ maxBytes: 10 })))).toEqual({ code: 'not-a-log' });
  });

  it.each(['[]', '42', 'null', '"a string"', '{"hello":"world"}', 'true'])('E4 %s is not-a-log', (body) => {
    expect(err(parseReplaySource(body, VIEWER_CONFIG))).toEqual({ code: 'not-a-log' });
  });

  it('E5 an unknown format string, or a format that is not a string, is not-a-log', () => {
    expect(err(parse(onlineDoc({ format: 'conquarrow-something-else' })))).toEqual({ code: 'not-a-log' });
    expect(err(parse(onlineDoc({ format: 7 })))).toEqual({ code: 'not-a-log' });
  });
});

describe('E6: versions', () => {
  it('online formatVersion 1 is a record and reads seat kind bot as heuristic', () => {
    const r = ok(parse(onlineDoc({ formatVersion: 1, seats: [{ seat: 1, player: 'B', kind: 'bot', name: 'AI' }] })));
    expect(r.format).toBe('online-export');
    expect(r.seats).toStrictEqual([{ player: 'B', kind: 'heuristic', name: 'AI' }]);
  });

  it('online formatVersion 2 and local formatVersion 2 are records; raw version 1 is a record', () => {
    expect(ok(parse(onlineDoc())).format).toBe('online-export');
    expect(ok(parse(localDoc())).format).toBe('local-export');
    expect(ok(parse(matchLogDoc())).format).toBe('match-log');
  });

  it.each([
    [onlineDoc({ formatVersion: 3 }), '3', '1 or 2'],
    [onlineDoc({ formatVersion: '2' }), '2', '1 or 2'],
    [onlineDoc({ formatVersion: undefined }), 'none', '1 or 2'],
    [onlineDoc({ formatVersion: { major: 3 } }), '{"major":3}', '1 or 2'],
    [localDoc({ formatVersion: 1 }), '1', '2'],
    [localDoc({ formatVersion: undefined }), 'none', '2'],
    [matchLogDoc({ version: 2 }), '2', '1'],
    [matchLogDoc({ version: '1' }), '1', '1'],
  ])('unsupported version %#', (doc, version, accepted) => {
    expect(err(parse(doc))).toEqual({ code: 'unsupported-version', version, accepted });
  });

  it('a raw document with no version is not-a-log, even with moves', () => {
    expect(err(parse(matchLogDoc({ version: undefined, moves: [] })))).toEqual({ code: 'not-a-log' });
  });
});

describe('E7, E8: the config', () => {
  const limits = VIEWER_CONFIG.configLimits;
  it.each([
    [undefined, 'config is missing'],
    ['not an object', 'config is missing'],
    [{ ...config3, R: undefined }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [{ ...config3, R: '7' }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [{ ...config3, R: limits.maxR + 1 }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [{ ...config3, R: 0 }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [{ ...config3, R: null }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [{ ...config3, R: 6.5 }, `R must be a whole number from 1 to ${String(limits.maxR)}`],
    [
      { ...config3, homeOffset: limits.maxHomeOffset + 1 },
      `homeOffset must be a whole number from 0 to ${String(limits.maxHomeOffset)}`,
    ],
    [{ ...config3, homeOffset: -1 }, `homeOffset must be a whole number from 0 to ${String(limits.maxHomeOffset)}`],
    [
      { ...config3, playerCount: 1.5 },
      `playerCount must be a whole number from ${String(limits.minPlayers)} to ${String(limits.maxPlayers)}`,
    ],
    [
      { ...config3, playerCount: limits.minPlayers - 1 },
      `playerCount must be a whole number from ${String(limits.minPlayers)} to ${String(limits.maxPlayers)}`,
    ],
    [
      { ...config3, playerCount: limits.maxPlayers + 1 },
      `playerCount must be a whole number from ${String(limits.minPlayers)} to ${String(limits.maxPlayers)}`,
    ],
    [{ ...config3, dominationN: -1 }, 'dominationN must be a whole number, 0 or more'],
    [{ ...config3, dominationN: 1.5 }, 'dominationN must be a whole number, 0 or more'],
    [{ ...config3, spawnerSeed: 'x' }, 'spawnerSeed must be a whole number'],
    [{ ...config3, spawnerSeed: 2 ** 60 }, 'spawnerSeed must be a whole number'],
  ])('checkConfig %#', (raw, reason) => {
    expect(checkConfig(raw, VIEWER_CONFIG)).toEqual({ ok: false, reason });
    expect(err(parse(matchLogDoc({ config: raw })))).toEqual({ code: 'bad-config', reason });
  });

  it('accepts every bound exactly and copies only the five fields', () => {
    const edge = {
      dominationN: 0,
      R: limits.maxR,
      homeOffset: limits.maxHomeOffset,
      playerCount: limits.maxPlayers,
      spawnerSeed: -3,
      extra: 'dropped',
    };
    const { extra: _extra, ...kept } = edge;
    expect(checkConfig(edge, VIEWER_CONFIG)).toEqual({ ok: true, config: kept });
    const low = { ...DEFAULT_MATCH_CONFIG, R: 1, homeOffset: 0, playerCount: limits.minPlayers };
    expect(checkConfig(low, VIEWER_CONFIG)).toEqual({ ok: true, config: low });
  });

  it('the config bound is derived from DEFAULT_MATCH_CONFIG, not restated', () => {
    expect(limits.maxR % DEFAULT_MATCH_CONFIG.R).toBe(0);
    expect(limits.maxHomeOffset / DEFAULT_MATCH_CONFIG.homeOffset).toBe(limits.maxR / DEFAULT_MATCH_CONFIG.R);
  });
});

describe('E9–E12: the move list (prefix rule)', () => {
  it('E9 moves absent, a string or an object is bad-moves', () => {
    expect(err(parse(matchLogDoc({ moves: undefined })))).toEqual({ code: 'bad-moves' });
    expect(err(parse(matchLogDoc({ moves: 'abc' })))).toEqual({ code: 'bad-moves' });
    expect(err(parse(onlineDoc({ moves: { 0: {} } })))).toEqual({ code: 'bad-moves' });
  });

  it('E10 an entry that is not a move ends the list there, and later entries are not read', () => {
    const list: unknown[] = [...moves.slice(0, 30)];
    list[12] = { kind: 'jump' };
    const r = ok(parse(matchLogDoc({ moves: list })));
    expect(r.moves).toEqual(moves.slice(0, 12));
    expect(r.fault).toEqual({ kind: 'bad-entry', index: 12, reason: 'not a step or endTurn move' });
  });

  it('E11 a server line with no move key ({"foo":1}) is a bad entry', () => {
    const list: unknown[] = [...moves.slice(0, 20)];
    list[4] = { foo: 1 };
    const r = ok(parse(onlineDoc({ moves: list })));
    expect(r.moves).toHaveLength(4);
    expect(r.fault).toEqual({ kind: 'bad-entry', index: 4, reason: 'not a step or endTurn move' });
    expect(ok(parse(onlineDoc({ moves: [7] }))).fault).toEqual({
      kind: 'bad-entry',
      index: 0,
      reason: 'move is not an object',
    });
  });

  it('a bad-entry reason is clipped to reasonChars', () => {
    const r = ok(parseReplaySource(text(matchLogDoc({ moves: [{ kind: 'jump' }] })), withLimits({ reasonChars: 6 })));
    expect(r.fault).toEqual({ kind: 'bad-entry', index: 0, reason: 'not a…' });
  });

  it('E12 a list over maxMoves is cut there with a limit fault; at the limit it is whole', () => {
    const cfg = withLimits({ maxMoves: 10 });
    const over = ok(parseReplaySource(text(matchLogDoc({ moves: moves.slice(0, 17) })), cfg));
    expect(over.moves).toEqual(moves.slice(0, 10));
    expect(over.fault).toEqual({ kind: 'limit', index: 10 });
    const at = ok(parseReplaySource(text(matchLogDoc({ moves: moves.slice(0, 10) })), cfg));
    expect(at.moves).toHaveLength(10);
    expect(at.fault).toBeUndefined();
  });

  it('a bad entry before the limit wins over the limit', () => {
    const list: unknown[] = [...moves.slice(0, 17)];
    list[3] = null;
    const r = ok(parseReplaySource(text(matchLogDoc({ moves: list })), withLimits({ maxMoves: 10 })));
    expect(r.fault).toEqual({ kind: 'bad-entry', index: 3, reason: 'move is not an object' });
  });

  it('invariant 14: any list cut at a random entry keeps exactly the prefix before it', () => {
    const r = prng(3);
    for (let run = 0; run < 25; run += 1) {
      const i = r.int(0, moves.length - 1);
      const list: unknown[] = [...moves];
      list[i] = { kind: 'step' };
      const rec = ok(parse(matchLogDoc({ moves: list })));
      expect(rec.moves).toEqual(moves.slice(0, i));
      expect(rec.fault?.index).toBe(i);
    }
  });
});

describe('labels are lenient (E22, invariant 18)', () => {
  it('missing or odd seats, names and dates never make an error', () => {
    expect(ok(parse(onlineDoc({ seats: undefined, name: 3 }))).seats).toEqual([]);
    expect(ok(parse(onlineDoc({ seats: 'x', name: 3 }))).seats).toEqual([]);
    const r = ok(
      parse(
        onlineDoc({
          seats: [
            null,
            { player: 'A', kind: 'wizard', name: 9 },
            { player: 7, kind: 'human' },
            { player: 'C', kind: 'agent', owner: 'Ada', model: 4 },
            { player: 'B', kind: 'byok', name: 'AI', model: 'gpt-x', owner: 5 },
          ],
        }),
      ),
    );
    expect(r.seats).toStrictEqual([
      { player: 'A' },
      { player: 'C', kind: 'agent', owner: 'Ada' },
      { player: 'B', kind: 'byok', name: 'AI', model: 'gpt-x' },
    ]);
    expect(ok(parse(onlineDoc({ name: '  Friday  ' }))).name).toBe('Friday');
    expect(ok(parse(onlineDoc({ name: '   ' }))).name).toBeUndefined();
  });
});

describe('declared ends (E18, E19 inputs)', () => {
  it('an export without winner records "no winner"; a raw log without one is unknown', () => {
    expect(ok(parse(onlineDoc({ activePlayer: 'B', turns: 4 }))).declared).toStrictEqual({
      winner: null,
      activePlayer: 'B',
      turns: 4,
    });
    expect(ok(parse(localDoc({ winner: 'C', activePlayer: 'C', turns: 9 }))).declared).toStrictEqual({
      winner: 'C',
      activePlayer: 'C',
      turns: 9,
    });
    expect(ok(parse(matchLogDoc())).declared).toStrictEqual({});
    expect(ok(parse(matchLogDoc({ winner: 'B' }))).declared).toStrictEqual({ winner: 'B' });
  });

  it('odd recorded ends are dropped, not errors', () => {
    expect(ok(parse(onlineDoc({ winner: 4, activePlayer: 2, turns: '3' }))).declared).toStrictEqual({ winner: null });
    expect(ok(parse(onlineDoc({ turns: -1 }))).declared).toStrictEqual({ winner: null, activePlayer: 'A' });
    expect(ok(parse(onlineDoc({ turns: 2.5 }))).declared).toStrictEqual({ winner: null, activePlayer: 'A' });
  });

  it('O2 switch: with allowUnfinished false a game with no winner is refused', () => {
    const strict = { ...VIEWER_CONFIG, allowUnfinished: false };
    expect(err(parseReplaySource(text(onlineDoc()), strict))).toEqual({ code: 'unfinished' });
    expect(err(parseReplaySource(text(matchLogDoc()), strict))).toEqual({ code: 'unfinished' });
    expect(ok(parseReplaySource(text(onlineDoc({ winner: 'C' })), strict)).declared.winner).toBe('C');
  });
});

describe('E24, E25: recorded events, seats, times and replies are ignored', () => {
  it('the record is the same whatever the log lines say', () => {
    const plain = ok(parse(onlineDoc({ moves: moves.slice(0, 5) })));
    const noisy = ok(
      parse(
        onlineDoc({
          moves: moves.slice(0, 5),
          log: [
            { v: 1, at: 'yesterday', seat: 'Z', move: moves[0], events: [{ kind: 'matchWon', player: 'Z' }] },
            { agentReply: { why: 'SECRET-WHY', plan: 'SECRET-PLAN' } },
          ],
        }),
      ),
    );
    expect(noisy).toEqual(plain);
    expect(JSON.stringify(noisy)).not.toContain('SECRET');
  });
});

describe('C4–C7, invariant 4: three sources, one record', () => {
  it('the same config and moves give the same record fields from every format', () => {
    const list = moves.slice(0, 25);
    const a = ok(parse(onlineDoc({ moves: list })));
    const b = ok(parse(localDoc({ moves: list })));
    const c = ok(parse(matchLogDoc({ moves: list })));
    expect(a.config).toEqual(config3);
    expect(b.config).toEqual(a.config);
    expect(c.config).toEqual(a.config);
    expect(b.moves).toEqual(a.moves);
    expect(c.moves).toEqual(a.moves);
  });

  it('C6 a real fixture parses to a record with every move', () => {
    const log = fixtureLog();
    const r = ok(parseReplaySource(JSON.stringify(log), VIEWER_CONFIG));
    expect(r.moves).toHaveLength(log.moves.length);
    expect(r.declared).toEqual({ winner: log.winner });
    expect(r.seats.map((s) => s.kind)).toEqual(log.seats.map((s) => s.kind));
  });

  it('S2.8 recordFromMatchLog is the same record as parsing that log, with no JSON round trip', () => {
    const log = fixtureLog();
    const spy = vi.spyOn(JSON, 'parse');
    const direct = ok(recordFromMatchLog(log, VIEWER_CONFIG));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(direct).toEqual(ok(parseReplaySource(JSON.stringify(log), VIEWER_CONFIG)));
  });

  it('recordFromMatchLog keeps an unknown winner unknown and honours allowUnfinished', () => {
    const log = { ...fixtureLog(), winner: undefined };
    expect(ok(recordFromMatchLog(log, VIEWER_CONFIG)).declared).toEqual({});
    expect(err(recordFromMatchLog(log, { ...VIEWER_CONFIG, allowUnfinished: false }))).toEqual({ code: 'unfinished' });
  });

  it('invariant 17: no input text makes parseReplaySource throw', () => {
    for (const body of hostileTexts(400)) {
      expect(typeof parseReplaySource(body, VIEWER_CONFIG).ok).toBe('boolean');
    }
  });
});
