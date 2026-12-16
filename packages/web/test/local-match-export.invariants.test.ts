/**
 * EARS invariants for docs/spec/local-match-export/local-match-export.md.
 * One it() per E1–E12. Table-driven where the invariant is a property.
 */

import { describe, expect, it } from 'vitest';
import { endTurn, type GameState, type LogEvent } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { logEventsOf } from '@conquarrow/rules-core';
import { BOT_RIVALRY } from '../src/botRivalry';
import {
  eventsOfBatch,
  exportLocalMatch,
  inGameDownloadText,
  trailCutsOf,
} from '../src/localExport';
import {
  appendMoves,
  appendMovesWithSummary,
  createMatchLog,
  foldMatchSummary,
  serializeMatchLog,
} from '../src/matchLog';
import { parseResumeLog, replayResumeLog } from '../src/resume';
import {
  A,
  ARROW_0,
  ARROW_1,
  B,
  gameState,
  oneStep,
  summaryOf,
} from './match-summary-telemetry.support';
import {
  C,
  STAMP,
  STAMP_BUILD,
  STARTED_AT,
  THREE,
  changedPaths,
  downloadHandler,
  eventsOfMoves,
  expectNoForbidden,
  functionSource,
  geometry,
  humanSeats,
  jsonField,
  legalPrefix,
  mutateLeaderPull,
  openLog,
  readSrc,
  requireExport,
  rules,
  tilingDeps,
  trailCutCount,
} from './local-match-export.support';

const seats3 = humanSeats([A, B, C]);

const cut = (victim: string): LogEvent => ({
  kind: 'trailCut',
  victim,
  attacker: 'A',
  arrowCount: 1,
});

describe('local-match-export invariants', () => {
  it('E1 When a local export succeeds, the document shall have format conquarrow-local-export and formatVersion 2, and no property named botSeat, humanSeat, apiKey, groupHash or withheldReplies', () => {
    const logs = [
      openLog({ config: THREE, seats: seats3, botSeat: B, vsBot: true, botMode: 'heuristic' }),
      openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'byok', model: 'grok-4.7' },
        ],
        moves: legalPrefix(THREE, 1),
        byokStats: { llmHits: 1, llmFallbacks: 0, lastError: undefined },
        botSeat: B,
      }),
      openLog({
        config: THREE,
        seats: seats3,
        moves: legalPrefix(THREE, 2),
        summary: { steps: 2, endTurns: 0, closes: 0, cuts: 33, firstCloseAt: undefined },
      }),
    ];
    for (const log of logs) {
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.format).toBe('conquarrow-local-export');
      expect(exported.document.formatVersion).toBe(2);
      expectNoForbidden(exported.document);
    }
  });

  it('E2 When a line is written, its v shall be its 1-based index, its seat shall be the active player before that move, and its events shall equal logEventsOf for that step', () => {
    const moves = [legalPrefix(THREE, 1)[0], endTurn()].filter((move) => move !== undefined);
    const opening = makeMatch(THREE);
    const batch = eventsOfBatch(geometry, rules, opening, moves);
    const expected = eventsOfMoves(THREE, moves);
    expect(batch).toEqual(expected);
    const log = openLog({ config: THREE, seats: seats3, moves });
    const exported = requireExport(exportLocalMatch(log, tilingDeps()));
    let before = opening;
    for (const [index, line] of exported.document.log.entries()) {
      const move = moves[index];
      if (move === undefined) throw new Error('setup: missing move');
      const after = rules.apply(before, move);
      expect(line.v).toBe(index + 1);
      expect(line.seat).toBe(String(before.activePlayer));
      if (String(before.activePlayer) !== String(after.activePlayer)) {
        expect(line.seat).not.toBe(String(after.activePlayer));
      }
      expect(line.events).toEqual(logEventsOf(geometry, { before, after, move }));
      before = after;
    }
  });

  it('E3 When the line\'s seat kind is heuristic, the line shall have by "server"; otherwise by shall be absent', () => {
    const tables = [
      [
        { player: A, kind: 'human' as const },
        { player: B, kind: 'heuristic' as const },
        { player: C, kind: 'byok' as const, model: 'grok-4.7' },
      ],
      [
        { player: A, kind: 'agent' as const },
        { player: B, kind: 'human' as const },
        { player: C, kind: 'heuristic' as const },
      ],
    ];
    for (const seats of tables) {
      const log = openLog({ config: THREE, seats, moves: legalPrefix(THREE, 1) });
      const kindOf = new Map(seats.map((seat) => [String(seat.player), seat.kind]));
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      for (const line of exported.document.log) {
        const kind = kindOf.get(line.seat);
        if (kind === 'heuristic') expect(line.by).toBe('server');
        else expect(line).not.toHaveProperty('by');
      }
    }
  });

  it('E4 When a match is created, a later export shall report the build and heuristic stored then, not a later BOT_RIVALRY or the exporting process\'s stamp', () => {
    const rivalry = { leaderPull: 2, shareForce: 1, attackOdds: true };
    const log = createMatchLog({
      config: THREE,
      vsBot: true,
      botMode: 'heuristic',
      seats: [
        { player: A, kind: 'human' },
        { player: B, kind: 'heuristic' },
      ],
      humanSeat: A,
      botSeat: B,
      startedAt: STARTED_AT,
      build: STAMP_BUILD,
      heuristic: { impl: 'beam-v1', rivalry },
    });
    rivalry.leaderPull = 8;
    expect(log.build).toBe(STAMP_BUILD);
    expect(log.heuristic).toEqual(STAMP);
    mutateLeaderPull(0, () => {
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.build).toBe(STAMP_BUILD);
      expect(exported.document.heuristic).toEqual(STAMP);
      expect(exported.document.heuristic?.rivalry.leaderPull).not.toBe(BOT_RIVALRY.leaderPull);
    });
  });

  it('E5 The export\'s summary.cuts shall equal the number of trailCut events in log', () => {
    const moves = legalPrefix(THREE, 3);
    const replayCuts = eventsOfMoves(THREE, moves).reduce((sum, list) => sum + trailCutCount(list), 0);
    const log = openLog({
      config: THREE,
      seats: seats3,
      moves,
      summary: { steps: 3, endTurns: 1, closes: 1, cuts: 33, firstCloseAt: 0 },
    });
    const exported = requireExport(exportLocalMatch(log, tilingDeps()));
    const inFile = exported.document.log.reduce((sum, line) => sum + trailCutCount(line.events), 0);
    expect(exported.document.summary.cuts).toBe(inFile);
    expect(exported.document.summary.cuts).toBe(replayCuts);
    expect(exported.document.summary.cuts).not.toBe(33);
    expect(trailCutsOf([cut('B'), { kind: 'turnPassed', from: 'A', to: 'B' }, cut('C')])).toBe(2);
    expect(trailCutsOf([])).toBe(0);
  });

  it('E6 When loggedAt has no non-empty string for a move, that line shall omit at', () => {
    const moves = legalPrefix(THREE, 2);
    const blanks: readonly (readonly (string | undefined)[] | undefined)[] = [
      undefined,
      ['', '   '],
      ['2026-12-03T12:00:00.000Z'],
    ];
    for (const loggedAt of blanks) {
      const log = openLog({
        config: THREE,
        seats: seats3,
        moves,
        ...(loggedAt === undefined ? {} : { loggedAt }),
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      for (const [index, line] of exported.document.log.entries()) {
        const stamp = loggedAt?.[index];
        if (stamp === undefined || stamp.trim() === '') expect(line).not.toHaveProperty('at');
        else expect(line.at).toBe(stamp);
      }
    }
  });

  it('E7 When replay of the logged moves throws, the download shall not be a formatVersion 2 document', () => {
    const log = openLog({ config: THREE, seats: seats3, moves: [endTurn()] });
    const refusing = (): GameState => {
      throw new Error('move refused');
    };
    const result = exportLocalMatch(log, tilingDeps(refusing));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result).not.toHaveProperty('document');
    const download = inGameDownloadText(log, tilingDeps(refusing));
    expect(jsonField(download.text, 'formatVersion')).not.toBe(2);
    expect(download.text).not.toContain('conquarrow-local-export');
  });

  it('E8 A resume save whose version is 1 shall still parse, and a save whose version is not 1 shall still be rejected. A dirty build, heuristic or loggedAt shall not be the reason a save fails to parse', () => {
    const clean = openLog({ config: THREE, seats: seats3, moves: [endTurn()], stamp: false, botSeat: B });
    const parsed = parseResumeLog(serializeMatchLog(clean));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(replayResumeLog(parsed.log).ok).toBe(true);

    const base = JSON.parse(serializeMatchLog(clean)) as Record<string, unknown>;
    for (const version of [2, 0, '1', undefined]) {
      const body = { ...base, version };
      expect(parseResumeLog(JSON.stringify(body)).ok, `version ${String(version)}`).toBe(false);
    }
    const dirtyBuilds = [12, '', '   ', null, true];
    const dirtyHeuristics = [
      'fast',
      { impl: 'beam-v1' },
      { impl: 'nope', rivalry: { leaderPull: 1, shareForce: 1, attackOdds: true } },
      { impl: 'beam-v1', rivalry: { leaderPull: '2', shareForce: 1, attackOdds: false } },
    ];
    const dirtyTimes = ['nope', 4, { 0: '2026-12-03T12:00:00.000Z' }];
    for (const build of dirtyBuilds) {
      for (const heuristic of dirtyHeuristics) {
        for (const loggedAt of dirtyTimes) {
          const result = parseResumeLog(JSON.stringify({ ...base, build, heuristic, loggedAt }));
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(result.log).not.toHaveProperty('build');
          expect(result.log).not.toHaveProperty('heuristic');
          expect(result.log).not.toHaveProperty('loggedAt');
        }
      }
    }
  });

  it('E9 When the logged batch is empty, the system shall not change the summary or the move list, and shall not read the clock', () => {
    const summary = summaryOf({ steps: 4, endTurns: 2, closes: 1, cuts: 1, firstCloseAt: 3 });
    const boards = [
      { before: gameState(), after: gameState({ territory: [[ARROW_0, A]] }) },
      {
        before: gameState({ trails: [[B, [ARROW_0, ARROW_1]]] }),
        after: gameState({ trails: [[B, [ARROW_1]]] }),
      },
    ];
    for (const { before, after } of boards) {
      expect(foldMatchSummary(summary, [], before, after, 8, { trailCuts: 9 })).toEqual(summary);
      let reads = 0;
      const clock = (): number => {
        reads += 1;
        return 1;
      };
      const log = openLog({ config: THREE, seats: seats3, moves: [oneStep()], summary, stamp: false });
      expect(appendMoves(log, [], clock).moves).toEqual(log.moves);
      const next = appendMovesWithSummary(log, [], before, after, clock, 9);
      expect(next.moves).toEqual(log.moves);
      expect(next.summary).toEqual(summary);
      expect(reads).toBe(0);
    }
  });

  it('E10 exportLocalMatch, foldMatchSummary, eventsOfBatch, trailCutsOf, heuristicStamp and buildStampFrom shall not call Date.now or Math.random', () => {
    const sources: readonly (readonly [string, string])[] = [
      ['localExport.ts', 'exportLocalMatch'],
      ['localExport.ts', 'eventsOfBatch'],
      ['localExport.ts', 'trailCutsOf'],
      ['localExport.ts', 'heuristicStamp'],
      ['buildStamp.ts', 'buildStampFrom'],
      ['matchLog.ts', 'foldMatchSummary'],
    ];
    for (const [file, name] of sources) {
      const body = functionSource(readSrc(file), name);
      expect(body, name).not.toMatch(/Date\.now/);
      expect(body, name).not.toMatch(/Math\.random/);
    }
  });

  it('E11 The online Download log shall save the server body and shall not call exportLocalMatch', () => {
    const handler = downloadHandler(readSrc('App.tsx'));
    const onlineAt = handler.indexOf('exportGame');
    expect(onlineAt).toBeGreaterThan(-1);
    const online = handler.slice(onlineAt);
    expect(online).toContain('exportGame');
    expect(online).toContain('downloadJsonText');
    expect(online).not.toContain('exportLocalMatch');
    expect(handler.slice(0, onlineAt)).toContain('downloadMatchLog');
  });

  it('E12 The rules engine shall be unchanged: no edit to packages/rules-core or packages/contracts', () => {
    // Source only: adding or editing a package's own tests leaves the engine unchanged.
    const touched = changedPaths().filter(
      (path) =>
        (path.startsWith('packages/rules-core/src/') || path.startsWith('packages/contracts/src/')),
    );
    expect(touched).toEqual([]);
  });
});
