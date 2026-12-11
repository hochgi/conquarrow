/**
 * P119 D8 — what the screen says. The copy table verbatim (invariant 20),
 * labels (E22, E23, E27), the feed (C14, E26), end lines (C15, E15, E17, E21),
 * notices (E10–E16, E18), the loading line (E30), disabled controls (E16) and
 * no agent reasoning (E25, invariant 19).
 */

import { describe, expect, it } from 'vitest';
import type { Move, PlayerId } from '@conquarrow/contracts';
import { makeMatch as openTimelineMatch } from '@conquarrow/geometry-tiling';
import { createViewport } from '../src/viewport';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { eventPhrase, feedRows, moveText, playedMoves, turnAt } from '../src/replay-viewer/feed';
import { seatNamesOf, seatViewsOf } from '../src/replay-viewer/labels';
import { initialModel, type ViewerModel } from '../src/replay-viewer/machine';
import { recordFromMatchLog, type ReplayRecord, type ReplaySeat } from '../src/replay-viewer/source';
import type { LoadError } from '../src/replay-viewer/sources';
import { extendTimeline, openTimeline, type Timeline } from '../src/replay-viewer/timeline';
import {
  COPY,
  endLineOf,
  errorActions,
  errorText,
  formatLimit,
  noticesOf,
  viewOf,
  type ReadyView,
} from '../src/replay-viewer/view-model';
import { A, B, C } from './event-pacing.support';
import { config3, FIXTURES, fixtureLog, generated, geometry, rules } from './replay-viewer.support';

const moves = generated(config3, 60);
const players = [A, B, C] as readonly PlayerId[];

const record = (list: readonly Move[] = moves, over: Partial<ReplayRecord> = {}): ReplayRecord => ({
  format: 'match-log',
  config: config3,
  moves: list,
  seats: [],
  declared: {},
  ...over,
});

const built = (r: ReplayRecord, count = Number.MAX_SAFE_INTEGER): Timeline => {
  const opened = openTimeline(r, { rules, makeMatch: openTimelineMatch }, VIEWER_CONFIG);
  if (!opened.ok) throw new Error(opened.reason);
  return extendTimeline(opened.timeline, { rules, makeMatch: openTimelineMatch }, VIEWER_CONFIG, count);
};

const modelOf = (timeline: Timeline, cursor: number, over: Partial<ViewerModel> = {}): ViewerModel => ({
  ...initialModel(0, createViewport(400, 400), VIEWER_CONFIG).model,
  phase: 'ready',
  timeline,
  cursor: { cursor, playing: false, pace: VIEWER_CONFIG.defaultPace, follow: true },
  ...over,
});

const ready = (timeline: Timeline, cursor: number, over: Partial<ViewerModel> = {}): ReadyView => {
  const view = viewOf(modelOf(timeline, cursor, over), { geometry, rules, config: VIEWER_CONFIG, source: 'file' });
  if (view.screen !== 'ready') throw new Error('not ready');
  return view;
};

describe('the copy table, verbatim (invariant 20)', () => {
  it.each<[LoadError, string]>([
    [{ code: 'not-json' }, "This isn't a Conquarrow log: it isn't valid JSON, or the file was cut off. Download it again."],
    [{ code: 'too-large', limit: 8 * 1024 * 1024 }, 'This file is larger than the viewer opens (8 MB).'],
    [{ code: 'not-a-log' }, 'This is JSON, but not a Conquarrow game log.'],
    [{ code: 'unsupported-version', version: '3', accepted: '1 or 2' }, 'This log is format version 3. This build opens 1 or 2.'],
    [{ code: 'bad-config', reason: 'config is missing' }, "The log's match setup can't be opened: config is missing."],
    [{ code: 'bad-moves' }, 'The log has no list of moves.'],
    [{ code: 'unfinished' }, 'This game has no winner yet, and this build opens finished games only.'],
    [{ code: 'unauthorized' }, 'Sign in to watch this game.'],
    [{ code: 'forbidden' }, 'You are not a player in this game.'],
    [{ code: 'not-found' }, 'This game no longer exists.'],
    [{ code: 'failed' }, 'Could not load the game. Try again.'],
    [{ code: 'read-failed' }, 'Could not read that file. Choose it again.'],
    [{ code: 'no-last-match' }, 'There is no last match saved on this device.'],
  ])('%j', (error, text) => {
    expect(errorText(error)).toBe(text);
  });

  it('notice and line templates', () => {
    expect(COPY.badEntry(120, 'not a step or endTurn move')).toBe(
      'Played up to move 120. Entry 121 of the file is not a move (not a step or endTurn move), so the rest was not read.',
    );
    expect(COPY.limit(20000)).toBe("Showing the first 20000 moves. This log has more than the viewer's limit.");
    expect(COPY.stop(120, 'x is held by C')).toBe(
      'Played up to move 120. Move 121 is not legal in this position (x is held by C). The log may have been recorded under older rules.',
    );
    expect(COPY.diverged('winner: recorded B, replay C')).toBe(
      'This log replays to a different ending than it recorded (winner: recorded B, replay C). It may have been recorded under older rules, so positions may differ from what was played.',
    );
    expect(COPY.unfinished).toBe('End of log. The game was still in progress.');
    expect(COPY.endOfLog).toBe('End of log.');
    expect(COPY.wins('Player C')).toBe('Player C wins.');
    expect(COPY.empty).toBe('No moves yet. This game has not started.');
    expect(COPY.loading(200, 900)).toBe('Loading position… 200 of 900');
    expect(COPY.turn(12, 'AI (B)')).toBe('Turn 12 · AI (B)');
    expect(COPY.move(345, 895)).toBe('Move 345 of 895');
    expect(COPY.opening).toBe('Loading the game…');
    expect(COPY.finalPosition).toBe('Final position');
  });

  it('formatLimit rounds to a tenth of a MB', () => {
    expect(formatLimit(8 * 1024 * 1024)).toBe('8 MB');
    expect(formatLimit(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatLimit(1024 * 1024 + 1)).toBe('1 MB');
    expect(formatLimit(100 * 1024)).toBe('0.1 MB');
  });
});

describe('E1, E43: error actions', () => {
  it.each<[LoadError, 'online' | 'file' | 'last-match' | 'live', readonly string[]]>([
    [{ code: 'unauthorized' }, 'online', ['signIn', 'lobby']],
    [{ code: 'failed' }, 'online', ['retry', 'lobby']],
    [{ code: 'forbidden' }, 'online', ['lobby']],
    [{ code: 'not-found' }, 'online', ['lobby']],
    [{ code: 'not-a-log' }, 'online', ['lobby']],
    [{ code: 'not-json' }, 'file', ['chooseFile', 'lobby']],
    [{ code: 'not-json' }, 'last-match', ['chooseFile', 'lobby']],
    [{ code: 'bad-config', reason: 'x' }, 'live', ['lobby']],
    [{ code: 'forbidden' }, 'file', ['lobby']],
    [{ code: 'not-found' }, 'file', ['lobby']],
  ])('%j from %s', (error, source, actions) => {
    expect(errorActions(error, source)).toEqual(actions);
  });

  it('the view of an error and of loading', () => {
    const base = initialModel(0, createViewport(10, 10), VIEWER_CONFIG).model;
    const statics = { geometry, rules, config: VIEWER_CONFIG, source: 'file' as const };
    expect(viewOf(base, statics)).toEqual({ screen: 'loading', text: COPY.opening });
    expect(viewOf({ ...base, phase: 'error', error: { code: 'not-json' } }, statics)).toEqual({
      screen: 'error',
      text: COPY.notJson,
      actions: ['chooseFile', 'lobby'],
    });
    expect(viewOf({ ...base, phase: 'error' }, statics)).toEqual({ screen: 'loading', text: COPY.opening });
    expect(viewOf({ ...base, phase: 'ready' }, statics)).toEqual({ screen: 'loading', text: COPY.opening });
  });
});

describe('labels (E22, E23, E27)', () => {
  const seats = (list: readonly ReplaySeat[]): ReplayRecord => record(moves, { seats: list });
  it.each<[readonly ReplaySeat[], readonly string[]]>([
    [[], ['Player A', 'Player B', 'Player C']],
    [[{ player: 'A', kind: 'human', name: 'Gilad' }, { player: 'B', kind: 'human' }], ['Gilad', 'Player B', 'Player C']],
    [[{ player: 'A' }], ['Player A', 'Player B', 'Player C']],
    [[{ player: 'A', kind: 'human', name: 'you' }], ['Player A', 'Player B', 'Player C']],
    [[{ player: 'C', kind: 'agent', owner: 'Ada' }], ['Player A', 'Player B', "Ada's agent"]],
    [[{ player: 'C', kind: 'agent' }], ['Player A', 'Player B', 'Agent']],
    [[{ player: 'B', kind: 'heuristic' }], ['Player A', 'AI', 'Player C']],
    [[{ player: 'B', kind: 'byok', model: 'gpt-x' }], ['Player A', 'AI', 'Player C']],
    [[{ player: 'B', kind: 'heuristic' }, { player: 'C', kind: 'heuristic' }], ['Player A', 'AI (B)', 'AI (C)']],
  ])('%j', (list, labels) => {
    const names = seatNamesOf(seats(list), players);
    expect(players.map(names)).toEqual(labels);
    expect(seatViewsOf(seats(list), players).map((s) => s.label)).toEqual(labels);
  });

  it('E27 badges and the BYOK model', () => {
    const views = seatViewsOf(
      seats([
        { player: 'A', kind: 'human' },
        { player: 'B', kind: 'byok', model: 'gpt-x' },
        { player: 'C', kind: 'agent', model: 'ignored' },
      ]),
      players,
    );
    expect(views).toStrictEqual([
      { letter: 'A', label: 'Player A' },
      { letter: 'B', label: 'AI', badge: 'AI (BYOK)', model: 'gpt-x' },
      { letter: 'C', label: 'Agent', badge: 'Agent' },
    ]);
    expect(seatViewsOf(seats([{ player: 'A', kind: 'heuristic' }]), players)[0]).toStrictEqual({
      letter: 'A',
      label: 'AI',
      badge: 'AI',
    });
    expect(seatViewsOf(seats([{ player: 'B', kind: 'byok' }]), players)[1]).toStrictEqual({
      letter: 'B',
      label: 'AI',
      badge: 'AI (BYOK)',
    });
  });

  it('E27 every seat kind replays alike: labels never change frames', () => {
    const plain = built(record(moves.slice(0, 20)));
    const labelled = built(record(moves.slice(0, 20), { seats: [{ player: 'B', kind: 'agent' }] }));
    expect(labelled.frames.map((f) => f.events)).toEqual(plain.frames.map((f) => f.events));
  });
});

describe('the feed (C14, E24, E26)', () => {
  const timeline = built(record());
  const names = seatNamesOf(timeline.record, players);
  it('one row per turn in a window around the current one; the current row lists its moves', () => {
    const turn = 4;
    const start = timeline.turnStarts[turn - 1] as number;
    const shown = start + 1;
    const rows = feedRows(timeline, shown, names, 2);
    expect(rows.map((r) => r.turn)).toEqual([2, 3, 4, 5, 6]);
    expect(rows.map((r) => r.seekTo)).toEqual(timeline.turnStarts.slice(1, 6));
    const current = rows.find((r) => r.current);
    expect(current?.turn).toBe(turn);
    expect(rows.filter((r) => r.current)).toHaveLength(1);
    const end = timeline.turnStarts[turn] as number;
    expect(current?.moves.map((m) => m.frame)).toEqual(Array.from({ length: end - start }, (_, i) => start + i + 1));
    expect(current?.moves.filter((m) => m.current).map((m) => m.frame)).toEqual([shown]);
    expect(rows.filter((r) => !r.current).every((r) => r.moves.length === 0)).toBe(true);
    const steps = moves.slice(start, end).filter((m) => m.kind === 'step').length;
    const mover = names(timeline.frames[start]?.state.activePlayer ?? A);
    expect(current?.text.startsWith(`Turn ${String(turn)} · ${mover} · ${String(steps)} step${steps === 1 ? '' : 's'}`)).toBe(true);
  });

  it('the window clamps at the first and last turns', () => {
    expect(feedRows(timeline, 0, names, 3).map((r) => r.turn)).toEqual([1, 2, 3, 4]);
    const last = timeline.turnStarts.length;
    expect(feedRows(timeline, timeline.length, names, 1).map((r) => r.turn)).toEqual([last - 1, last]);
    expect(feedRows(timeline, 0, names, 0).map((r) => r.turn)).toEqual([1]);
  });

  it('rows stop at the first turn whose start is not built', () => {
    const partial = built(record(), timeline.turnStarts[2] ?? 0);
    expect(feedRows(partial, 0, names, 5).map((r) => r.turn)).toEqual([1, 2, 3]);
  });

  it('a single step reads "1 step"', () => {
    const one = built(record([moves[0] as Move]));
    expect(feedRows(one, 1, names, 1)[0]?.text).toBe(`Turn 1 · ${names(A)} · 1 step`);
    expect(feedRows(built(record([{ kind: 'endTurn' }])), 0, names, 1)[0]?.text).toBe(`Turn 1 · ${names(A)} · 0 steps`);
  });

  it('move lines name the frame, the move and its events', () => {
    const step = moves.findIndex((m) => m.kind === 'step');
    const end = moves.findIndex((m) => m.kind === 'endTurn');
    const m = moves[step] as Extract<Move, { kind: 'step' }>;
    expect(moveText({ frame: step + 1, move: m, events: [] }, names)).toBe(`Move ${String(step + 1)} · step ${String(m.count)}`);
    expect(moveText({ frame: end + 1, move: { kind: 'endTurn' }, events: [] }, names)).toBe(`Move ${String(end + 1)} · end turn`);
    const out = { kind: 'seatVanished', player: C, arrows: [] } as const;
    expect(moveText({ frame: 9, move: { kind: 'endTurn' }, events: [out, out] }, names)).toBe(`Move 9 · end turn · ${names(C)} is out`);
  });

  it('playedMoves pairs each built frame with its move and events, and stops at the buffer', () => {
    const played = playedMoves(timeline, 2, 5);
    expect(played.map((p) => p.frame)).toEqual([3, 4, 5]);
    expect(played.map((p) => p.move)).toEqual(moves.slice(2, 5));
    expect(played.map((p) => p.events)).toEqual(timeline.frames.slice(3, 6).map((f) => f.events));
    const partial = built(record(), 4);
    expect(playedMoves(partial, 2, 9).map((p) => p.frame)).toEqual([3, 4]);
  });

  it('a row and the current move list carry the events of their moves (real fixture)', () => {
    const log = fixtureLog(FIXTURES[4]);
    const r = recordFromMatchLog(log, VIEWER_CONFIG);
    if (!r.ok) throw new Error('parse');
    const t = built(r.record);
    const k = t.frames.findIndex((f) => f.events.some((e) => e.kind === 'combat'));
    const ns = seatNamesOf(t.record, t.frames[0]?.state.players ?? []);
    const row = feedRows(t, k, ns, 0)[0];
    expect(row?.text).toContain('attacked');
    expect(row?.moves.find((mv) => mv.frame === k)?.text).toContain('attacked');
  });

  it('turnAt clamps a label past the last turn start', () => {
    const t = built(record([{ kind: 'endTurn' }]));
    expect(t.turnOf).toEqual([1, 2]);
    expect(turnAt(t, 1)).toBe(1);
    expect(turnAt(t, 5)).toBe(1);
  });

  it('event phrases', () => {
    const n = (p: PlayerId): string => `<${String(p)}>`;
    expect(eventPhrase({ kind: 'enclosureClosed', player: A, closingArrow: undefined, boundary: [], claimed: ['a', 'b'] as never }, n)).toBe('closed a loop (+2)');
    expect(eventPhrase({ kind: 'trailCut', victim: B, attacker: A, cutArrow: undefined, arrows: [] }, n)).toBe("cut <B>'s trail");
    expect(eventPhrase({ kind: 'combat', arrow: 'x' as never, attacker: A, defender: C, attackerSent: 1, defenderBefore: 1, attackerLost: 1, defenderLost: 1, holder: undefined }, n)).toBe('attacked <C>');
    expect(eventPhrase({ kind: 'unitsConverted', arrow: 'x' as never, from: B, to: A, heads: 3 }, n)).toBe('took 3 heads from <B>');
    expect(eventPhrase({ kind: 'seatVanished', player: C, arrows: [] }, n)).toBe('<C> is out');
    expect(eventPhrase({ kind: 'matchWon', player: A }, n)).toBe('<A> won');
    expect(eventPhrase({ kind: 'turnPassed', from: A, to: B }, n)).toBeUndefined();
  });

  it('E26 an elimination is captioned and named in its turn row (a real fixture)', () => {
    const log = fixtureLog(FIXTURES[4]);
    const r = recordFromMatchLog(log, VIEWER_CONFIG);
    if (!r.ok) throw new Error('parse');
    const t = built(r.record);
    const k = t.frames.findIndex((f) => f.events.some((e) => e.kind === 'seatVanished'));
    expect(k).toBeGreaterThan(0);
    const out = t.frames[k]?.events.find((e) => e.kind === 'seatVanished');
    const ns = seatNamesOf(t.record, t.frames[0]?.state.players ?? []);
    if (out?.kind !== 'seatVanished') throw new Error('no vanish');
    const name = ns(out.player);
    const view = ready(t, k);
    expect(view.caption).toBe(`${name} is out`);
    expect(view.feed.find((row) => row.current)?.text).toContain(`${name} is out`);
  });
});

describe('the ready view (C1, C8, C15, E15–E17, E21, E30)', () => {
  it('C1 the opening: turn 1, the seat to move, move 0, no caption, no end', () => {
    const t = built(record(moves, { seats: [{ player: 'A', kind: 'human', name: 'Gilad' }] }));
    const v = ready(t, 0);
    expect(v.turnLine).toBe('Turn 1 · Gilad');
    expect(v.moveLine).toBe('Move 0 of 60');
    expect(v.caption).toBeUndefined();
    expect(v.endLine).toBeUndefined();
    expect(v.notices).toEqual([]);
    expect(v.title).toBe('Local match');
    expect(v.progress).toEqual({ buffered: 60, total: 60 });
    expect(v.controls).toMatchObject({ disabled: false, playing: false, canBack: false, canForward: true, follow: true, scrub: { value: 0, max: 60 }, turn: { value: 1, max: t.turnStarts.length } });
    expect(v.controls.paces.map((p) => [p.label, p.selected])).toEqual([
      ['0.5×', false],
      ['1×', true],
      ['2×', false],
      ['4×', false],
      ['8×', false],
      ['Turns', false],
    ]);
    expect(v.board.state).toBe(t.frames[0]?.state);
    expect(v.board.victory).toEqual({ kind: 'playing' });
    expect(v.board.arrows.length).toBeGreaterThan(0);
    expect(v.board.vertices.size).toBeGreaterThan(0);
  });

  it('the turn line names the seat to move in the shown frame (invariant 13)', () => {
    const t = built(record());
    for (const k of [1, 7, 23, 59]) {
      const names = seatNamesOf(t.record, players);
      expect(ready(t, k).turnLine).toBe(`Turn ${String(t.turnOf[k])} · ${names(t.frames[k]?.state.activePlayer ?? A)}`);
    }
    expect(ready(t, 60).controls).toMatchObject({ canBack: true, canForward: false });
  });

  it('titles: the game name, else online or local', () => {
    const t = built(record([]));
    expect(ready({ ...t, record: { ...t.record, name: 'Friday' } }, 0).title).toBe('Friday');
    expect(ready({ ...t, record: { ...t.record, format: 'online-export' } }, 0).title).toBe('Online game');
  });

  it('C15 at the end of a won game: Final position and the winner', () => {
    const log = fixtureLog();
    const r = recordFromMatchLog(log, VIEWER_CONFIG);
    if (!r.ok) throw new Error('parse');
    const t = built(r.record);
    const names = seatNamesOf(t.record, t.frames[0]?.state.players ?? []);
    const v = ready(t, t.length);
    expect(v.turnLine).toBe('Final position');
    expect(v.endLine).toBe(`${names(log.winner as PlayerId)} wins.`);
    expect(v.board.victory.kind).toBe('over');
    expect(ready(t, t.length - 1).endLine).toBeUndefined();
  });

  it('E17 an unfinished log ends "still in progress"; E21 a terminal board with no winner ends plainly', () => {
    const t = built(record(moves.slice(0, 20)));
    expect(ready(t, 20).endLine).toBe(COPY.unfinished);
    expect(ready(t, 20).turnLine.startsWith('Turn ')).toBe(true);
    const stuck = { ...rules, legalMoves: () => [] };
    expect(endLineOf(t, 20, (p) => String(p), stuck)).toBe(COPY.endOfLog);
    expect(endLineOf(t, 19, (p) => String(p), stuck)).toBeUndefined();
    const stopped: Timeline = { ...t, stop: { index: 20, reason: 'r' } };
    expect(endLineOf(stopped, 20, (p) => String(p), rules)).toBe(COPY.endOfLog);
  });

  it('E16 an empty log: the empty notice, no end line, every transport control disabled', () => {
    const v = ready(built(record([])), 0);
    expect(v.notices).toEqual([COPY.empty]);
    expect(v.endLine).toBeUndefined();
    expect(v.controls.disabled).toBe(true);
  });

  it('E10, E12, E13, E14 notices name the fault or the stop; the end of such a log is plain', () => {
    const faulted = built(record(moves.slice(0, 20), { fault: { kind: 'bad-entry', index: 20, reason: 'r' } }));
    expect(noticesOf(faulted)).toEqual([COPY.badEntry(20, 'r')]);
    expect(ready(faulted, 20).endLine).toBe(COPY.endOfLog);
    expect(noticesOf(built(record(moves.slice(0, 5), { fault: { kind: 'limit', index: 5 } })))).toEqual([COPY.limit(5)]);
    const emptyFault = built(record([], { fault: { kind: 'bad-entry', index: 0, reason: 'r' } }));
    expect(noticesOf(emptyFault)).toEqual([COPY.badEntry(0, 'r')]);
    const bad = built(record([{ kind: 'step', from: 'tiling:a:0,0,0', exit: 'tiling:a:1,0,0', count: 99 } as Move, ...moves]));
    expect(bad.length).toBe(0);
    const notices = noticesOf(bad);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.startsWith('Played up to move 0. Move 1 is not legal in this position (')).toBe(true);
    expect(ready(bad, 0).controls.disabled).toBe(true);
  });

  it('E18 the diverged notice', () => {
    const t = built(record(moves.slice(0, 10), { declared: { winner: 'B' } }));
    expect(noticesOf(t)).toEqual([COPY.diverged('winner: recorded B, replay none')]);
  });

  it('E30 the loading line while the cursor is past the buffer', () => {
    const t = built(record(), 10);
    const v = ready(t, 50);
    expect(v.loadingLine).toBe('Loading position… 10 of 60');
    expect(v.moveLine).toBe('Move 10 of 60');
    expect(v.controls.scrub.value).toBe(50);
    expect(v.endLine).toBeUndefined();
    expect(ready(t, 10).loadingLine).toBeUndefined();
  });

  it('E25, invariant 19: nothing a seat wrote is in the view', () => {
    const text = JSON.stringify({ ...ready(built(record()), 30), board: undefined });
    expect(text).not.toMatch(/why|plan/i);
  });
});
