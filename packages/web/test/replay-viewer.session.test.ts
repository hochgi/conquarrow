/**
 * P119 D5, D9, D11 — sources (S2.1–S2.8, E45), entry points (S5.1–S5.7, E42),
 * the route session (E47, E49, S7.2) and the hash.
 */

import { describe, expect, it } from 'vitest';
import type { GameNumber, GroupHash } from '@conquarrow/contracts';
import { makeLayout, makeMatch } from '@conquarrow/geometry-tiling';
import type { MatchLog } from '../src/matchLog';
import { formatReplayHash, isReplayRoute, parsePagesHash, REPLAY_LOCAL_HASH, type PagesHash } from '../src/online-hash';
import { VIEWER_CONFIG, type EntryPointId } from '../src/replay-viewer/config';
import {
  createHandoff,
  ENTRY_POINTS,
  entryOffers,
  watch,
  type EntryContext,
  type ReplayTarget,
} from '../src/replay-viewer/entry';
import { createReplaySession, LOBBY_HASH, type ReplayRoute, type ViewerServices } from '../src/replay-viewer/session';
import {
  createExportCache,
  fileSource,
  firstFile,
  lastMatchSource,
  liveSource,
  onlineSource,
  type ExportFetch,
  type PickedFile,
} from '../src/replay-viewer/sources';
import type { ViewerView } from '../src/replay-viewer/view-model';
import {
  config3,
  fakeTimers,
  fixtureLog,
  generated,
  geometry,
  matchLogDoc,
  localDoc,
  onlineDoc,
  rules,
  settle,
  text,
  withLimits,
} from './replay-viewer.support';

const G = 'grp' as GroupHash;
const N = '4' as GameNumber;
const moves = generated(config3, 30);
const finished = text(onlineDoc({ moves, winner: 'A' }));
const unfinished = text(onlineDoc({ moves, winner: null }));
const rawLog = text(matchLogDoc({ config: config3, moves }));

const fetcher = (answers: ExportFetch[]) => {
  const calls: string[] = [];
  return {
    calls,
    fetchExport: (g: GroupHash, n: GameNumber): Promise<ExportFetch> => {
      calls.push(`${g}/${n}`);
      return Promise.resolve(answers.shift() ?? { ok: false, reason: 'failed' });
    },
  };
};

const picked = (body: string | Error, size = body instanceof Error ? 0 : new TextEncoder().encode(body).length) => {
  let reads = 0;
  const file: PickedFile = {
    size,
    text: () => {
      reads += 1;
      return body instanceof Error ? Promise.reject(body) : Promise.resolve(body);
    },
  };
  return { file, reads: () => reads };
};

describe('online (S1.1–S1.3, E45)', () => {
  it('a finished export is held for the tab; the second load sends nothing', async () => {
    const f = fetcher([{ ok: true, text: finished }]);
    const cache = createExportCache();
    const a = await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, N).load();
    const b = await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, N).load();
    expect(a.ok && b.ok).toBe(true);
    expect(b).toEqual(a);
    expect(f.calls).toEqual(['grp/4']);
    expect(cache.get('grp/4')).toBe(finished);
  });

  it('an unfinished, unparsable or failed export is never held', async () => {
    for (const answer of [
      { ok: true, text: unfinished },
      { ok: true, text: '{}' },
      { ok: false, reason: 'failed' },
    ] as ExportFetch[]) {
      const f = fetcher([answer, answer]);
      const cache = createExportCache();
      await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, N).load();
      await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, N).load();
      expect(f.calls).toHaveLength(2);
      expect(cache.get('grp/4')).toBeUndefined();
    }
  });

  it.each(['unauthorized', 'forbidden', 'not-found', 'failed'] as const)('a %s answer is that error', async (reason) => {
    const f = fetcher([{ ok: false, reason }]);
    const r = await onlineSource({ fetchExport: f.fetchExport, cache: createExportCache() }, VIEWER_CONFIG, G, N).load();
    expect(r).toEqual({ ok: false, error: { code: reason } });
  });

  it('the cache key is group and game', async () => {
    const f = fetcher([{ ok: true, text: finished }, { ok: true, text: finished }]);
    const cache = createExportCache();
    await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, N).load();
    await onlineSource({ fetchExport: f.fetchExport, cache }, VIEWER_CONFIG, G, '5').load();
    expect(f.calls).toEqual(['grp/4', 'grp/5']);
  });
});

describe('file (S2.1–S2.4)', () => {
  it('S2.1 over the limit is refused before it is read', async () => {
    const p = picked(rawLog, 101);
    expect(await fileSource(p.file, withLimits({ maxBytes: 100 })).load()).toEqual({
      ok: false,
      error: { code: 'too-large', limit: 100 },
    });
    expect(p.reads()).toBe(0);
    const at = picked(rawLog);
    const exact = new TextEncoder().encode(rawLog).length;
    expect((await fileSource(at.file, withLimits({ maxBytes: exact })).load()).ok).toBe(true);
    expect(at.reads()).toBe(1);
  });

  it('S2.2 a failed read is read-failed', async () => {
    expect(await fileSource(picked(new Error('gone'), 10).file, VIEWER_CONFIG).load()).toEqual({
      ok: false,
      error: { code: 'read-failed' },
    });
  });

  it('S2.3, S2.4 the text parses to a record or to its error', async () => {
    const ok = await fileSource(picked(rawLog).file, VIEWER_CONFIG).load();
    expect(ok.ok && ok.record.moves).toEqual(moves);
    expect(await fileSource(picked('{').file, VIEWER_CONFIG).load()).toEqual({ ok: false, error: { code: 'not-json' } });
  });

  it('firstFile', () => {
    const f = picked('x').file;
    expect(firstFile(null)).toBeUndefined();
    expect(firstFile({ length: 0, item: () => f })).toBeUndefined();
    expect(firstFile({ length: 1, item: () => f })).toBe(f);
    expect(firstFile({ length: 1, item: () => null })).toBeUndefined();
  });
});

describe('last match (S2.5–S2.7) and live (S2.8)', () => {
  it('S2.5 an empty slot is no-last-match; a throwing read is read-failed', async () => {
    expect(await lastMatchSource({ read: () => undefined }, VIEWER_CONFIG).load()).toEqual({
      ok: false,
      error: { code: 'no-last-match' },
    });
    expect(
      await lastMatchSource({ read: () => { throw new Error('denied'); } }, VIEWER_CONFIG).load(),
    ).toEqual({ ok: false, error: { code: 'read-failed' } });
  });

  it('S2.6, S2.7 the stored text parses; the port has no write', async () => {
    expect(await lastMatchSource({ read: () => 'nope' }, VIEWER_CONFIG).load()).toEqual({
      ok: false,
      error: { code: 'not-json' },
    });
    const r = await lastMatchSource({ read: () => rawLog }, VIEWER_CONFIG).load();
    expect(r.ok && r.record.moves.length).toBe(30);
  });

  it('S2.8 live: the log just played, no parse and no network', async () => {
    const log = fixtureLog();
    const r = await liveSource(log, VIEWER_CONFIG).load();
    expect(r.ok && r.record.moves.length).toBe(log.moves.length);
    expect(liveSource(log, VIEWER_CONFIG).kind).toBe('live');
  });
});

describe('entry points (S5.1–S5.4, D9)', () => {
  const log = { moves: [] } as unknown as MatchLog;
  const ids = (surface: 'lobby' | 'lobby-row' | 'hud', ctx: EntryContext, entryPoints?: readonly EntryPointId[]) =>
    entryOffers(surface, ctx, entryPoints === undefined ? VIEWER_CONFIG : { ...VIEWER_CONFIG, entryPoints }).map((o) => [
      o.label,
      o.target,
    ]);

  it.each(['won', 'lost'] as const)('S5.1 a %s row offers Watch for its game', (status) => {
    expect(ids('lobby-row', { row: { status, groupHash: G, gameNumber: N } })).toEqual([
      ['Watch', { kind: 'online', groupHash: G, gameNumber: N }],
    ]);
  });

  it.each(['open', 'invited', 'active'])('S5.2 a %s row offers nothing', (status) => {
    expect(ids('lobby-row', { row: { status: status as never, groupHash: G, gameNumber: N } })).toEqual([]);
    expect(ids('lobby-row', {})).toEqual([]);
  });

  it('S5.3 a board with a winner offers Watch replay: online on a game route, else live', () => {
    expect(ids('hud', { board: { winner: 'A', log, online: { groupHash: G, gameNumber: N } } })).toEqual([
      ['Watch replay', { kind: 'online', groupHash: G, gameNumber: N }],
    ]);
    expect(ids('hud', { board: { winner: 'A', log } })).toEqual([['Watch replay', { kind: 'live', log }]]);
  });

  it('S5.4 a board with no winner offers nothing', () => {
    expect(ids('hud', { board: { winner: undefined, log } })).toEqual([]);
    expect(ids('hud', {})).toEqual([]);
  });

  it('the lobby offers the picker always and the last match only when one is saved', () => {
    expect(ids('lobby', { hasLastMatch: true })).toEqual([
      ['Open a log file…', { kind: 'picker' }],
      ['Review last match', { kind: 'last-match' }],
    ]);
    expect(ids('lobby', { hasLastMatch: false })).toEqual([['Open a log file…', { kind: 'picker' }]]);
    expect(ids('lobby', {})).toEqual([['Open a log file…', { kind: 'picker' }]]);
  });

  it('removing an id from config.entryPoints hides that entry point only', () => {
    expect(ids('lobby', { hasLastMatch: true }, ['last-match'])).toEqual([['Review last match', { kind: 'last-match' }]]);
    expect(ids('lobby-row', { row: { status: 'won', groupHash: G, gameNumber: N } }, ['open-file'])).toEqual([]);
    expect(ids('hud', { board: { winner: 'A', log } }, [])).toEqual([]);
  });

  it('a new entry point is one list entry', () => {
    const extra = [...ENTRY_POINTS, { id: 'open-file' as const, surface: 'hud' as const, label: 'X', offer: () => ({ kind: 'picker' as const }) }];
    expect(entryOffers('hud', {}, VIEWER_CONFIG, extra).map((o) => o.label)).toEqual(['X']);
    expect(ENTRY_POINTS.map((p) => p.id)).toEqual(['lobby-row', 'hud-game-over', 'open-file', 'last-match']);
  });

  it('watch: online targets get an address, local ones a handoff', () => {
    const hashes: string[] = [];
    const handoff = createHandoff();
    const go = watch({ hash: { get: () => '', set: (h) => hashes.push(h) }, handoff });
    go({ kind: 'online', groupHash: G, gameNumber: N });
    expect(hashes).toEqual(['#/g/grp/4/replay']);
    expect(handoff.current()).toBeUndefined();
    go({ kind: 'last-match' });
    expect(hashes).toEqual(['#/g/grp/4/replay', REPLAY_LOCAL_HASH]);
    expect(handoff.current()).toEqual({ kind: 'last-match' });
    expect(handoff.current()).toEqual({ kind: 'last-match' });
  });
});

describe('routes (S5.5, S5.6, S5.7, E42, E47)', () => {
  it.each<[string, PagesHash]>([
    ['#/g/grp/4/replay', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/45', { kind: 'replay', groupHash: G, gameNumber: N, at: 45 }],
    ['#/g/grp/4/replay/0', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/99999999', { kind: 'replay', groupHash: G, gameNumber: N, at: 99999999 }],
    ['#/g/grp/4/replay/-3', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/abc', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/4.5', { kind: 'replay', groupHash: G, gameNumber: N, at: 0 }],
    ['#/g/grp/4/replay/45/extra', { kind: 'lobby' }],
    ['#/g/grp/4/replays', { kind: 'lobby' }],
    ['#/x#/g/grp/4/replay', { kind: 'lobby' }],
    ['#/replay', { kind: 'replay-local' }],
    ['#/replay/', { kind: 'lobby' }],
    ['#/g/grp/4', { kind: 'game', groupHash: G, gameNumber: N }],
  ])('%s', (hash, route) => {
    expect(parsePagesHash(hash)).toEqual(route);
  });

  it('formatReplayHash names a frame only past 0, and round-trips', () => {
    expect(formatReplayHash(G, N)).toBe('#/g/grp/4/replay');
    expect(formatReplayHash(G, N, 0)).toBe('#/g/grp/4/replay');
    expect(formatReplayHash(G, N, 1)).toBe('#/g/grp/4/replay/1');
    expect(parsePagesHash(formatReplayHash(G, N, 12))).toEqual({ kind: 'replay', groupHash: G, gameNumber: N, at: 12 });
  });

  it('isReplayRoute', () => {
    expect(isReplayRoute({ kind: 'replay', groupHash: G, gameNumber: N, at: 0 })).toBe(true);
    expect(isReplayRoute({ kind: 'replay-local' })).toBe(true);
    expect(isReplayRoute({ kind: 'lobby' })).toBe(false);
    expect(isReplayRoute({ kind: 'game', groupHash: G, gameNumber: N })).toBe(false);
  });
});

const servicesOf = (over: Partial<ViewerServices> = {}) => {
  const timers = fakeTimers();
  const hashes: string[] = [];
  const f = fetcher([{ ok: true, text: finished }, { ok: true, text: finished }]);
  let size = { width: 400, height: 300 };
  const services: ViewerServices = {
    config: VIEWER_CONFIG,
    geometry,
    layout: makeLayout(),
    rules,
    makeMatch,
    fetchExport: f.fetchExport,
    cache: createExportCache(),
    lastMatch: { read: () => undefined },
    handoff: createHandoff(),
    hash: { get: () => '', set: (h) => hashes.push(h) },
    schedule: timers.ports.schedule,
    cancel: timers.ports.cancel,
    now: timers.ports.now,
    promptSignIn: timers.ports.promptSignIn,
    size: () => size,
    ...over,
  };
  return {
    services,
    timers,
    hashes,
    fetches: f.calls,
    setSize: (next: { width: number; height: number }) => {
      size = next;
    },
  };
};

const LOCAL: ReplayRoute = { kind: 'replay-local' };
const ONLINE: ReplayRoute = { kind: 'replay', groupHash: G, gameNumber: N, at: 3 };

const readyOf = (view: ViewerView) => {
  if (view.screen !== 'ready') throw new Error(`not ready: ${view.screen}`);
  return view;
};

describe('the route session (E47, E49, S7.2)', () => {
  it('E47 #/replay with nothing handed over shows the picker, with the last match when one is saved', () => {
    const none = createReplaySession(LOCAL, servicesOf().services);
    expect(none.getSnapshot()).toEqual({ kind: 'picker', hasLastMatch: false });
    const saved = createReplaySession(LOCAL, servicesOf({ lastMatch: { read: () => rawLog } }).services);
    expect(saved.getSnapshot()).toEqual({ kind: 'picker', hasLastMatch: true });
    const broken = createReplaySession(LOCAL, servicesOf({ lastMatch: { read: () => { throw new Error('x'); } } }).services);
    expect(broken.getSnapshot()).toEqual({ kind: 'picker', hasLastMatch: false });
  });

  it('opening the picker target from a picker keeps the picker and sends nothing', () => {
    const s = servicesOf();
    const session = createReplaySession(LOCAL, s.services);
    let notified = 0;
    session.subscribe(() => {
      notified += 1;
    });
    session.openTarget({ kind: 'picker' });
    expect(session.getSnapshot()).toEqual({ kind: 'picker', hasLastMatch: false });
    expect(notified).toBe(0);
    expect(s.fetches).toEqual([]);
  });

  it('a picker handoff shows the picker too', () => {
    const handoff = createHandoff();
    handoff.put({ kind: 'picker' });
    expect(createReplaySession(LOCAL, servicesOf({ handoff }).services).getSnapshot().kind).toBe('picker');
  });

  it('an online route opens its game at the frame it names, sized to the board', async () => {
    const s = servicesOf();
    const session = createReplaySession(ONLINE, s.services);
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    s.timers.drainSlices();
    expect(s.fetches).toEqual(['grp/4']);
    expect(view.controller.model().cursor.cursor).toBe(3);
    expect(view.controller.model().camera.viewport).toMatchObject({ width: 400, height: 300 });
    expect(readyOf(view.controller.getSnapshot()).title).toBe('Friday game');
  });

  // The label comes first so %s titles the case: a %j title would carry the whole log,
  // and Stryker's per-test name filter cannot take a 38 KB title (it made every mutant
  // reached by this case a RuntimeError instead of killed or survived).
  it.each<[string, ReplayTarget]>([
    ['last-match', { kind: 'last-match' }],
    ['live', { kind: 'live', log: fixtureLog() }],
    ['online', { kind: 'online', groupHash: G, gameNumber: N }],
  ])('a handed-over %s target opens', async (_label, target) => {
    const handoff = createHandoff();
    handoff.put(target);
    const s = servicesOf({ handoff, lastMatch: { read: () => rawLog } });
    const session = createReplaySession(LOCAL, s.services);
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    expect(view.controller.model().phase).toBe('ready');
    expect(view.controller.model().cursor.cursor).toBe(0);
  });

  it('E49, S7.2 opening another log disposes the first before the second, and notifies', async () => {
    const s = servicesOf();
    const session = createReplaySession(LOCAL, s.services);
    let notes = 0;
    const off = session.subscribe(() => {
      notes += 1;
    });
    session.openFile(picked(rawLog).file);
    const first = session.getSnapshot();
    if (first.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    s.timers.drainSlices();
    first.controller.dispatch({ type: 'act', action: { type: 'play' } });
    expect(s.timers.pending()).toHaveLength(1);
    session.openFile(picked(rawLog).file);
    const second = session.getSnapshot();
    if (second.kind !== 'viewer') throw new Error('no viewer');
    expect(second.controller).not.toBe(first.controller);
    expect(first.controller.model().phase).toBe('disposed');
    expect(s.timers.cancelled).toHaveLength(1);
    await settle();
    s.timers.drainSlices();
    expect(s.timers.run()).toBe(false);
    expect(second.controller.model().cursor.cursor).toBe(0);
    expect(notes).toBe(2);
    off();
    session.openTarget({ kind: 'picker' });
    session.openTarget({ kind: 'last-match' });
    expect(notes).toBe(2);
  });

  it('signedIn: only a flip from signed out to signed in retries', async () => {
    const answers: ExportFetch[] = [
      { ok: false, reason: 'unauthorized' },
      { ok: false, reason: 'unauthorized' },
      { ok: true, text: finished },
    ];
    const f = fetcher(answers);
    const s = servicesOf({ fetchExport: f.fetchExport });
    const session = createReplaySession(ONLINE, s.services);
    await settle();
    session.signedIn(true);
    await settle();
    expect(f.calls).toHaveLength(1);
    session.signedIn(false);
    session.signedIn(false);
    await settle();
    expect(f.calls).toHaveLength(1);
    session.signedIn(true);
    await settle();
    expect(f.calls).toHaveLength(2);
    session.signedIn(true);
    await settle();
    expect(f.calls).toHaveLength(2);
    const picker = createReplaySession(LOCAL, s.services);
    picker.signedIn(false);
    picker.signedIn(true);
    expect(picker.getSnapshot().kind).toBe('picker');
  });

  it('resize resizes the board; on the picker it does nothing', async () => {
    const s = servicesOf();
    const session = createReplaySession(ONLINE, s.services);
    await settle();
    s.setSize({ width: 800, height: 500 });
    session.resize();
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    expect(view.controller.model().camera.viewport).toMatchObject({ width: 800, height: 500 });
    const picker = createReplaySession(LOCAL, s.services);
    picker.resize();
    expect(picker.getSnapshot()).toEqual({ kind: 'picker', hasLastMatch: false });
  });

  it('leave goes to the lobby; so does the viewer\'s Back', async () => {
    const s = servicesOf();
    const session = createReplaySession(ONLINE, s.services);
    session.leave();
    expect(s.hashes).toEqual([LOBBY_HASH]);
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    view.controller.dispatch({ type: 'leave' });
    expect(s.hashes).toEqual([LOBBY_HASH, LOBBY_HASH]);
  });

  it('E48 dispose disposes the controller, drops listeners and opens nothing after', async () => {
    const s = servicesOf();
    const session = createReplaySession(ONLINE, s.services);
    let notes = 0;
    session.subscribe(() => {
      notes += 1;
    });
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    session.dispose();
    expect(view.controller.model().phase).toBe('disposed');
    session.openFile(picked(rawLog).file);
    expect(session.getSnapshot()).toBe(view);
    expect(notes).toBe(0);
    await settle();
    expect(s.timers.pending()).toEqual([]);
    createReplaySession(LOCAL, s.services).dispose();
  });
});

describe('core scenarios end to end over the session', () => {
  it('C3 a local match just won: Watch replay goes to #/replay, sends nothing, opens paused at move 0', async () => {
    const log = fixtureLog();
    const s = servicesOf();
    const handoff = createHandoff();
    const hashes: string[] = [];
    watch({ hash: { get: () => '', set: (h) => hashes.push(h) }, handoff })({ kind: 'live', log });
    expect(hashes).toEqual([REPLAY_LOCAL_HASH]);
    const session = createReplaySession(LOCAL, { ...s.services, handoff });
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    s.timers.drainSlices();
    expect(s.fetches).toEqual([]);
    const ready = readyOf(view.controller.getSnapshot());
    expect(ready.moveLine).toBe(`Move 0 of ${String(log.moves.length)}`);
    expect(ready.controls.playing).toBe(false);
  });

  it('C2 an online game just won: Watch replay goes to its replay hash, sends one export GET, opens paused at move 0', async () => {
    const s = servicesOf();
    const hashes: string[] = [];
    const [offer] = entryOffers('hud', { board: { winner: 'C', log: fixtureLog(), online: { groupHash: G, gameNumber: N } } }, VIEWER_CONFIG);
    if (offer === undefined) throw new Error('no offer');
    watch({ hash: { get: () => '', set: (h) => hashes.push(h) }, handoff: createHandoff() })(offer.target);
    expect(hashes).toEqual([formatReplayHash(G, N)]);
    const route = parsePagesHash(hashes[0] ?? '');
    if (route.kind !== 'replay') throw new Error(`not a replay route: ${route.kind}`);
    const session = createReplaySession(route, s.services);
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    s.timers.drainSlices();
    expect(s.fetches).toEqual(['grp/4']);
    const ready = readyOf(view.controller.getSnapshot());
    expect(ready.moveLine).toBe('Move 0 of 30');
    expect(ready.controls.playing).toBe(false);
  });

  it('C5 a local export file opens at move 0 with the seat labels from its seats', async () => {
    const s = servicesOf();
    const session = createReplaySession(LOCAL, s.services);
    session.openFile(picked(text(localDoc({ moves }))).file);
    const view = session.getSnapshot();
    if (view.kind !== 'viewer') throw new Error('no viewer');
    await settle();
    s.timers.drainSlices();
    const ready = readyOf(view.controller.getSnapshot());
    expect(ready.moveLine).toBe('Move 0 of 30');
    expect(ready.seats).toEqual([
      { letter: 'A', label: 'Player A' },
      { letter: 'B', label: 'AI (B)', badge: 'AI (BYOK)', model: 'gpt-x' },
      { letter: 'C', label: 'AI (C)', badge: 'AI' },
    ]);
  });
});
