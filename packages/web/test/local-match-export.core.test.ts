/**
 * docs/spec/local-match-export/local-match-export.core.feature
 * One it() per Gherkin scenario. Pure exporter — no DOM, no test-kit.
 */

import { describe, expect, it } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { logEventsOf } from '@conquarrow/rules-core';
import { exportLocalMatch } from '../src/localExport';
import { createMatchLog, type HeuristicStamp } from '../src/matchLog';
import {
  A,
  B,
  C,
  EXPORT_AT,
  STAMP,
  STAMP_BUILD,
  STARTED_AT,
  THREE,
  eventsOfMoves,
  expectNoForbidden,
  exportClock,
  geometry,
  legalPrefix,
  openLog,
  quietStep,
  requireExport,
  rules,
  stepsAndPasses,
  tilingDeps,
  trailCutCount,
} from './local-match-export.support';

const humanAndTwoAi = [
  { player: A, kind: 'human' as const },
  { player: B, kind: 'heuristic' as const },
  { player: C, kind: 'heuristic' as const },
];

describe('A local game downloads as match log v2', () => {
  describe('The file is a local v2 export', () => {
    it('Download is formatVersion 2 and has no single bot seat', () => {
      const played = stepsAndPasses(THREE);
      const logged = [played[0], played[1], played[2]].filter((move) => move !== undefined);
      expect(logged.filter((move) => move.kind === 'step'), 'setup: A and B each logged a step').toHaveLength(2);
      const log = openLog({
        config: THREE,
        seats: humanAndTwoAi,
        moves: logged,
        vsBot: true,
        botMode: 'mixed',
        botSeat: B,
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.format).toBe('conquarrow-local-export');
      expect(exported.document.formatVersion).toBe(2);
      expectNoForbidden(exported.document);
      expect(exported.document.seats).toEqual([
        { seat: 0, player: 'A', kind: 'human', name: 'Player A' },
        { seat: 1, player: 'B', kind: 'heuristic', name: 'AI' },
        { seat: 2, player: 'C', kind: 'heuristic', name: 'AI' },
      ]);
      expect(exported.document.vsBot).toBe(log.vsBot);
      expect(exported.document.botMode).toBe(log.botMode);
    });

    it('One applied move is one line', () => {
      const opening = makeMatch(THREE);
      expect(String(opening.activePlayer), 'setup: seat A moves first').toBe('A');
      const move = rules.legalMoves(opening).find((candidate) => candidate.kind === 'step');
      if (move === undefined) throw new Error('setup: opening has no step');
      const after = rules.apply(opening, move);
      const expected = logEventsOf(geometry, { before: opening, after, move });
      const at = '2026-12-03T12:00:00.000Z';
      const log = openLog({
        config: THREE,
        seats: humanAndTwoAi,
        moves: [move],
        loggedAt: [at],
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.log).toHaveLength(1);
      expect(exported.document.log[0]).toEqual({
        v: 1,
        at,
        seat: 'A',
        move,
        events: expected,
      });
      expect(exported.document.moves).toEqual(log.moves);
    });

    it('v is the 1-based index of each move', () => {
      const moves = legalPrefix(THREE, 3);
      const log = openLog({ config: THREE, seats: humanAndTwoAi, moves });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const vs = exported.document.log.map((line) => line.v);
      expect(vs).toEqual([1, 2, 3]);
      expect(new Set(vs).size).toBe(3);
    });

    it('A quiet step still writes events', () => {
      const move = quietStep(THREE);
      const opening = makeMatch(THREE);
      const after = rules.apply(opening, move);
      expect(logEventsOf(geometry, { before: opening, after, move }), 'setup').toEqual([]);
      const log = openLog({
        config: THREE,
        seats: humanAndTwoAi,
        moves: [move],
        loggedAt: [STARTED_AT],
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const line = exported.document.log[0];
      expect(line).toHaveProperty('events');
      expect(line?.events).toEqual([]);
    });

    it('The filename uses startedAt', () => {
      const log = openLog({
        config: THREE,
        seats: humanAndTwoAi,
        startedAt: STARTED_AT,
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.filename).toBe('conquarrow-match-2026-12-03T120000-000Z.json');
    });

    it('BYOK stats are copied when the log has them', () => {
      const seatB = { llmHits: 1, llmFallbacks: 0, lastError: undefined };
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'byok', model: 'grok-4.7' },
        ],
        byokStats: { llmHits: 2, llmFallbacks: 0, lastError: undefined },
        byokStatsBySeat: { B: seatB },
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.byokStats?.llmHits).toBe(2);
      expect(exported.document.byokStatsBySeat?.['B']).toEqual(seatB);
      expect(exported.text).toBe(`${JSON.stringify(exported.document, null, 2)}\n`);
    });

    it('A heuristic move is marked server, a human move is not', () => {
      const moves = stepsAndPasses(THREE);
      const aStep = moves[0];
      const bStep = moves[2];
      if (aStep === undefined || bStep === undefined) throw new Error('setup: missing steps');
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'heuristic' },
        ],
        moves: [aStep, endTurn(), bStep],
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const aLine = exported.document.log.find((line) => line.seat === 'A');
      const bLine = exported.document.log.find((line) => line.seat === 'B');
      expect(aLine).toBeDefined();
      expect(aLine).not.toHaveProperty('by');
      expect(bLine?.by).toBe('server');
    });

    it('The header is the stamp stored at the start', () => {
      const heuristic: HeuristicStamp = {
        impl: 'beam-v1',
        rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
      };
      const log = createMatchLog({
        config: THREE,
        vsBot: true,
        botMode: 'heuristic',
        seats: humanAndTwoAi,
        humanSeat: A,
        botSeat: B,
        startedAt: STARTED_AT,
        build: STAMP_BUILD,
        heuristic,
      });
      expect(log.build).toBe(STAMP_BUILD);
      expect(log.heuristic).toEqual(heuristic);
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.build).toBe(STAMP_BUILD);
      expect(exported.document.heuristic?.impl).toBe('beam-v1');
      expect(exported.document.heuristic?.rivalry).toEqual({
        leaderPull: 2,
        shareForce: 1,
        attackOdds: true,
      });
      expect(exported.document.heuristic).toEqual(STAMP);
    });
  });

  describe('The summary cut count is the events', () => {
    it('summary.cuts equals the trailCut events in the log', () => {
      const moves = legalPrefix(THREE, 4);
      expect(moves.length).toBeLessThan(10);
      const replayCuts = eventsOfMoves(THREE, moves).reduce(
        (sum, list) => sum + trailCutCount(list),
        0,
      );
      expect(replayCuts, 'setup: a short log cannot hold the stored 33').not.toBe(33);
      const log = openLog({
        config: THREE,
        seats: humanAndTwoAi,
        moves,
        summary: { steps: 4, endTurns: 2, closes: 1, cuts: 33, firstCloseAt: 1 },
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const inFile = exported.document.log.reduce(
        (sum, line) => sum + trailCutCount(line.events),
        0,
      );
      expect(exported.document.summary.cuts).toBe(inFile);
      expect(exported.document.summary.cuts).toBe(replayCuts);
      expect(exported.document.summary.cuts).not.toBe(33);
      expect(exported.document.summary.steps).toBe(4);
      expect(exported.document.summary.endTurns).toBe(2);
      expect(exported.document.summary.closes).toBe(1);
      expect(exported.document.summary.firstCloseAt).toBe(1);
    });

    it('turns, winner and activePlayer come from the replay', () => {
      const moves = [endTurn(), endTurn(), endTurn()];
      const log = openLog({ config: THREE, seats: humanAndTwoAi, moves });
      const exported = requireExport(
        exportLocalMatch(
          log,
          tilingDeps((state) => ({ ...state, winner: B, activePlayer: C }), exportClock),
        ),
      );
      expect(exported.document.turns).toBe(3);
      expect(exported.document.winner).toBe('B');
      expect(exported.document.activePlayer).toBe('C');
      expect(exported.document.exportedAt).toBe(EXPORT_AT);
      expect(exported.document.startedAt).toBe(log.startedAt);
      expect(exported.document.exportedAt).not.toBe(exported.document.startedAt);
    });
  });
});
