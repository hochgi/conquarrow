/**
 * docs/spec/local-match-export/local-match-export.edge-cases.feature
 * One it() per Gherkin scenario. Pure helpers — no DOM, no test-kit.
 */

import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { endTurn, mintArrowId, step, type GameState } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { BOT_RIVALRY } from '../src/botRivalry';
import { BUILD_STAMP, buildStampFrom } from '../src/buildStamp';
import {
  eventsOfBatch,
  exportLocalMatch,
  heuristicStamp,
  inGameDownloadText,
  recordCuts,
  savedDownloadText,
  trailCutsOf,
} from '../src/localExport';
import {
  appendMoves,
  appendMovesWithSummary,
  createMatchLog,
  foldMatchSummary,
  serializeMatchLog,
  type HeuristicStamp,
} from '../src/matchLog';
import { stateDigest } from '../src/online-replay';
import { isResumable, parseResumeLog, replayResumeLog } from '../src/resume';
import { LESSONS } from '../src/tutorial/catalogue';
import {
  A,
  ARROW_0,
  ARROW_1,
  B,
  gameState,
  oneStep,
  summaryOf,
  zeros,
} from './match-summary-telemetry.support';
import {
  C,
  SIX,
  STAMP_BUILD,
  STARTED_AT,
  THREE,
  TWO,
  Z,
  geometry,
  movesUntilTrailCut,
  changedPaths,
  downloadHandler,
  eventsOfMoves,
  expectNoForbidden,
  humanSeats,
  jsonField,
  legalPrefix,
  mutateLeaderPull,
  objectCalls,
  openLog,
  readSrc,
  recordSource,
  requireExport,
  rules,
  stepsAndPasses,
  tilingDeps,
  viteConfigSource,
} from './local-match-export.support';

const at = (line: { readonly at?: string } | undefined): string => {
  expect(line).toHaveProperty('at');
  if (line?.at === undefined) throw new Error('line has no at');
  return line.at;
};

describe('Local match export — seats, old saves, cuts, resume', () => {
  describe('Every chair is a row, and by follows the kind', () => {
    it('Five heuristic seats and one human have no botSeat', () => {
      const opening = makeMatch(SIX);
      const seats = opening.players.map((player, index) => ({
        player,
        kind: index === 0 ? ('human' as const) : ('heuristic' as const),
      }));
      const log = openLog({
        config: SIX,
        seats,
        moves: stepsAndPasses(SIX),
        vsBot: true,
        botMode: 'mixed',
        botSeat: B,
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.seats).toHaveLength(6);
      expectNoForbidden(exported.document);
      expect(exported.document.seats[0]).toEqual({
        seat: 0,
        player: 'A',
        kind: 'human',
        name: 'Player A',
      });
      for (const row of exported.document.seats.slice(1)) {
        expect(row.name).toBe('AI');
        expect(row.kind).toBe('heuristic');
      }
      for (const line of exported.document.log) {
        if (line.seat === 'A') expect(line).not.toHaveProperty('by');
        else expect(line.by).toBe('server');
      }
      expect(exported.document.log.some((line) => line.seat === 'A')).toBe(true);
      for (const letter of ['B', 'C', 'D', 'E', 'F']) {
        expect(exported.document.log.some((line) => line.seat === letter)).toBe(true);
      }
    });

    it('An all-human log has no by', () => {
      const moves = legalPrefix(TWO, 2);
      expect(moves.every((move) => move.kind === 'step'), 'setup: two steps').toBe(true);
      const log = openLog({
        config: TWO,
        seats: humanSeats([A, B]),
        moves,
        vsBot: false,
        botMode: 'human-hotseat',
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      for (const line of exported.document.log) expect(line).not.toHaveProperty('by');
      expect(exported.document.seats.every((row) => row.kind === 'human')).toBe(true);
    });

    it('A BYOK seat keeps its model and drops any key', () => {
      const played = stepsAndPasses(THREE);
      const bStep = played[2];
      if (bStep === undefined) throw new Error('setup: B did not step');
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'byok', model: 'grok-4.7' },
          { player: C, kind: 'human' },
        ],
        moves: [played[0], endTurn(), bStep].filter((move) => move !== undefined),
        vsBot: true,
        botMode: 'byok',
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.seats[1]).toEqual({
        seat: 1,
        player: 'B',
        kind: 'byok',
        name: 'BYOK',
        model: 'grok-4.7',
      });
      const bLine = exported.document.log.find((line) => line.seat === 'B');
      expect(bLine).toBeDefined();
      expect(bLine).not.toHaveProperty('by');
      expectNoForbidden(exported.document);
    });

    it('An agent seat is Agent, not a server move', () => {
      const played = stepsAndPasses(THREE);
      const cStep = played[4];
      if (cStep === undefined) throw new Error('setup: C did not step');
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'human' },
          { player: C, kind: 'agent' },
        ],
        moves: played,
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.seats[2]).toEqual({
        seat: 2,
        player: 'C',
        kind: 'agent',
        name: 'Agent',
      });
      expect(exported.document.seats[2]).not.toHaveProperty('model');
      const cLine = exported.document.log.find((line) => line.seat === 'C');
      expect(cLine).toBeDefined();
      expect(cLine).not.toHaveProperty('by');
    });

    it('A line whose seat is not in the table omits by', () => {
      const log = openLog({
        config: THREE,
        seats: [{ player: A, kind: 'human' }],
        moves: [endTurn(), endTurn()],
      });
      const exported = requireExport(
        exportLocalMatch(log, tilingDeps((state) => ({ ...state, activePlayer: Z }))),
      );
      const zLines = exported.document.log.filter((line) => line.seat === 'Z');
      expect(zLines).toHaveLength(1);
      expect(zLines[0]?.seat).toBe('Z');
      expect(zLines[0]).not.toHaveProperty('by');
    });

    it('A finished BYOK game and a 2-seat tutorial both export', () => {
      const finished = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'byok', model: 'grok-4.7' },
        ],
        moves: [endTurn()],
        winner: B,
        vsBot: true,
        botMode: 'byok',
      });
      expect(isResumable(finished), 'setup: resume refuses a finished BYOK log').toBe(false);
      const exported = requireExport(
        exportLocalMatch(
          finished,
          tilingDeps((state) => ({ ...state, winner: B, activePlayer: C })),
        ),
      );
      expect(exported.ok).toBe(true);
      expect(exported.document.winner).toBe('B');

      const lesson = LESSONS[0];
      if (lesson === undefined) throw new Error('setup: no lesson');
      expect(lesson.config.playerCount, 'setup: tutorial is 2 seats').toBe(2);
      const tutorial = openLog({
        config: lesson.config,
        seats: humanSeats([A, B]),
        vsBot: false,
        botMode: 'human-hotseat',
      });
      expect(isResumable(tutorial), 'setup: resume refuses a 2-seat log').toBe(false);
      expect(exportLocalMatch(tutorial, tilingDeps()).ok).toBe(true);
    });
  });

  describe('What an old or partial save can still say', () => {
    it('A pre-packet save exports events and omits the stamp and at', () => {
      const move = legalPrefix(THREE, 1)[0];
      if (move === undefined) throw new Error('setup: no move');
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        moves: [move],
        stamp: false,
      });
      expect(log.loggedAt).toBeUndefined();
      expect(log.build).toBeUndefined();
      expect(log.heuristic).toBeUndefined();
      const expected = eventsOfMoves(THREE, log.moves);
      mutateLeaderPull(99, () => {
        const exported = requireExport(exportLocalMatch(log, tilingDeps()));
        expect(exported.document).not.toHaveProperty('build');
        expect(exported.document).not.toHaveProperty('heuristic');
        expect(exported.document.heuristic).not.toEqual(BOT_RIVALRY);
        for (const [index, line] of exported.document.log.entries()) {
          expect(line).not.toHaveProperty('at');
          expect(line.seat).toBe('A');
          expect(line.v).toBe(index + 1);
          expect(line).toHaveProperty('events');
          expect(line.events).toEqual(expected[index]);
        }
      });
    });

    it('A short loggedAt stamps only the moves it covers', () => {
      const moves = legalPrefix(THREE, 3);
      const loggedAt = ['2026-12-03T12:00:00.000Z'];
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        moves,
        loggedAt,
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.log[0]?.at).toBe(loggedAt[0]);
      expect(exported.document.log[1]).not.toHaveProperty('at');
      expect(exported.document.log[2]).not.toHaveProperty('at');
    });

    it('loggedAt entries past the moves are ignored', () => {
      const move = legalPrefix(THREE, 1)[0];
      if (move === undefined) throw new Error('setup: no move');
      const first = '2026-12-03T12:00:00.000Z';
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        moves: [move],
        loggedAt: [first, '2026-12-03T13:00:00.000Z'],
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.log).toHaveLength(1);
      expect(exported.document.log[0]?.at).toBe(first);
    });

    it('A shared clock reading is still written', () => {
      const moves = legalPrefix(TWO, 2);
      const ms = Date.parse('2026-12-03T12:00:00.000Z');
      let reads = 0;
      const clock = (): number => {
        reads += 1;
        return ms;
      };
      const base = openLog({ config: TWO, seats: humanSeats([A, B]), stamp: false });
      const log = appendMoves(base, moves, clock);
      expect(reads).toBe(2);
      expect(log.loggedAt).toEqual(['2026-12-03T12:00:00.000Z', '2026-12-03T12:00:00.000Z']);
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const first = at(exported.document.log[0]);
      const second = at(exported.document.log[1]);
      expect(first).toBe(second);
      expect(first).toBe('2026-12-03T12:00:00.000Z');
    });

    it('A stepping clock gives one time per move', () => {
      const moves = legalPrefix(TWO, 2);
      const start = Date.parse('2026-12-03T12:00:00.000Z');
      let ticks = 0;
      const clock = (): number => {
        const ms = start + ticks * 1000;
        ticks += 1;
        return ms;
      };
      const base = openLog({ config: TWO, seats: humanSeats([A, B]), stamp: false });
      const log = appendMoves(base, moves, clock);
      expect(log.loggedAt).toEqual(['2026-12-03T12:00:00.000Z', '2026-12-03T12:00:01.000Z']);
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const first = Date.parse(at(exported.document.log[0]));
      const second = Date.parse(at(exported.document.log[1]));
      expect(second - first).toBe(1000);
      expect(first).toBeLessThan(second);
    });
  });

  describe('Replay failure is not a v2 file', () => {
    it('A move the rules refuse is not exported as v2', () => {
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        moves: [endTurn()],
      });
      const refusing = (): GameState => {
        throw new Error('move refused');
      };
      const result = exportLocalMatch(log, tilingDeps(refusing));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('move refused');
      expect(result.reason).not.toContain('\n');
      const download = inGameDownloadText(log, tilingDeps(refusing));
      expect(download.text).toBe(serializeMatchLog(log));
      expect(download.text).not.toContain('"formatVersion": 2');
      expect(jsonField(download.text, 'formatVersion')).toBeUndefined();
    });

    it('A saved log that will not replay downloads the raw text', () => {
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        moves: [step(mintArrowId('tiling:a:not-a-real-arrow'), mintArrowId('tiling:a:1,5,0'), 1)],
        stamp: false,
      });
      const body = JSON.parse(serializeMatchLog(log)) as { legacyNote?: string };
      body.legacyNote = 'do-not-drop';
      const raw = `${JSON.stringify(body)}\n`;
      const parsed = parseResumeLog(raw);
      expect(parsed.ok, 'setup: the stored string parses').toBe(true);
      if (!parsed.ok) return;
      expect(replayResumeLog(parsed.log).ok, 'setup: the moves will not replay').toBe(false);
      expect(serializeMatchLog(parsed.log), 'setup: a re-serialize drops the extra field').not.toBe(
        raw,
      );
      const download = savedDownloadText(raw, tilingDeps());
      expect(download.text).toBe(raw);
      expect(download.filename).toBe('conquarrow-resume.json');
    });

    it('A stored string that does not parse downloads raw', () => {
      const raw = '{"version":2,"note":"keep-me"}';
      expect(parseResumeLog(raw).ok, 'setup: not a version-1 log').toBe(false);
      const download = savedDownloadText(raw, tilingDeps());
      expect(download.text).toBe(raw);
      expect(download.filename).toBe('conquarrow-resume.json');
    });

    it('An empty log exports an empty line list', () => {
      const log = openLog({ config: THREE, seats: humanSeats([A, B, C]) });
      const opening = makeMatch(log.config);
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.log).toEqual([]);
      expect(exported.document.moves).toEqual([]);
      expect(exported.document.summary.cuts).toBe(0);
      expect(exported.document.activePlayer).toBe(String(opening.activePlayer));
      expect(exported.document).not.toHaveProperty('winner');
    });
  });

  describe('Cuts count trailCut events, and closes stay the proxy', () => {
    it('Two trailCuts in one batch add 2', () => {
      const summary = summaryOf({ cuts: 4, closes: 3, steps: 1 });
      const board = gameState();
      const folded = foldMatchSummary(summary, [oneStep()], board, board, 0, { trailCuts: 2 });
      expect(folded.cuts).toBe(6);
      expect(folded.closes).toBe(3);
    });

    it('A trail shrink that is not a trailCut adds nothing', () => {
      const before = gameState({ trails: [[B, [ARROW_0, ARROW_1]]] });
      const after = gameState({ trails: [[B, [ARROW_1]]] });
      const folded = foldMatchSummary(zeros(), [oneStep()], before, after, 0, { trailCuts: 0 });
      expect(folded.cuts).toBe(0);
    });

    it('A close still counts, and a trailCut does not set firstCloseAt', () => {
      const before = gameState();
      const after = gameState({ territory: [[ARROW_0, A]] });
      const folded = foldMatchSummary(zeros(), [oneStep()], before, after, 7, { trailCuts: 1 });
      expect(folded.cuts).toBe(1);
      expect(folded.closes).toBe(1);
      expect(folded.firstCloseAt).toBe(7);
    });

    it('An empty batch ignores trailCuts and does not read the clock', () => {
      const summary = summaryOf({ steps: 5, endTurns: 1, closes: 2, cuts: 3, firstCloseAt: 1 });
      const before = gameState({ trails: [[B, [ARROW_0, ARROW_1]]] });
      const after = gameState({
        territory: [[ARROW_0, A]],
        trails: [[B, [ARROW_1]]],
      });
      const folded = foldMatchSummary(summary, [], before, after, 4, { trailCuts: 9 });
      expect(folded).toEqual(summary);
      let reads = 0;
      const clock = (): number => {
        reads += 1;
        return 0;
      };
      const log = {
        ...createMatchLog({
          config: THREE,
          vsBot: false,
          botMode: 'human-hotseat',
          seats: humanSeats([A, B, C]),
          humanSeat: A,
          botSeat: undefined,
          startedAt: STARTED_AT,
        }),
        summary,
        moves: [oneStep()],
      };
      const next = appendMovesWithSummary(log, [], before, after, clock, 9);
      expect(next.summary).toEqual(summary);
      expect(next.moves).toEqual(log.moves);
      expect(reads).toBe(0);
    });
  });

  describe('The stamp is a copy, and the build falls back', () => {
    it('Mutating BOT_RIVALRY after create does not change the export', () => {
      const passed = { leaderPull: 4, shareForce: 1, attackOdds: false };
      const created = createMatchLog({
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
        heuristic: { impl: 'beam-v1', rivalry: passed },
      });
      passed.leaderPull = 0;
      expect(created.heuristic?.rivalry.leaderPull).toBe(4);
      expect(created.heuristic?.rivalry).not.toBe(passed);
      const copied = requireExport(exportLocalMatch(created, tilingDeps()));
      expect(copied.document.heuristic?.rivalry.leaderPull).toBe(4);

      const atCreate = BOT_RIVALRY.leaderPull;
      const stamp = heuristicStamp(BOT_RIVALRY);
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
        heuristic: stamp,
      });
      mutateLeaderPull(atCreate + 7, () => {
        expect(log.heuristic?.rivalry.leaderPull).toBe(atCreate);
        const exported = requireExport(exportLocalMatch(log, tilingDeps()));
        expect(exported.document.heuristic?.rivalry.leaderPull).toBe(atCreate);
      });
    });

    it('buildStampFrom falls back to dev', () => {
      const src = readSrc('buildStamp.ts');
      expect(src).not.toMatch(/rev-parse|child_process|execFile|execSync/);
      expect(buildStampFrom(undefined)).toBe('dev');
      expect(buildStampFrom('')).toBe('dev');
      expect(buildStampFrom('   ')).toBe('dev');
      expect(buildStampFrom(STAMP_BUILD)).toBe(STAMP_BUILD);
    });
  });

  describe('Resume still reads a version-1 save', () => {
    it('A version-1 save without the new fields still parses and replays', () => {
      const move = legalPrefix(THREE, 1)[0];
      if (move === undefined) throw new Error('setup: no move');
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human' },
          { player: B, kind: 'heuristic' },
        ],
        moves: [move],
        botSeat: B,
        vsBot: true,
        botMode: 'heuristic',
        stamp: false,
      });
      const raw = serializeMatchLog(log);
      const parsed = JSON.parse(raw) as { build?: unknown; heuristic?: unknown; loggedAt?: unknown };
      expect(parsed.build).toBeUndefined();
      expect(parsed.heuristic).toBeUndefined();
      expect(parsed.loggedAt).toBeUndefined();
      const result = parseResumeLog(raw);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.log.botSeat).toBe(B);
      const replayed = replayResumeLog(result.log);
      expect(replayed.ok).toBe(true);
      if (!replayed.ok) return;
      expect(stateDigest(replayed.state)).toBe(stateDigest(rules.apply(makeMatch(THREE), move)));
    });

    it('A round-trip keeps the stamp and the times', () => {
      const move = legalPrefix(THREE, 1)[0];
      if (move === undefined) throw new Error('setup: no move');
      const loggedAt = ['2026-12-03T12:00:00.000Z'];
      for (const impl of ['beam-v1', 'greedy-v1'] as const) {
        const heuristic: HeuristicStamp = {
          impl,
          rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
        };
        const log = openLog({
          config: THREE,
          seats: humanSeats([A, B, C]),
          moves: [move],
          build: STAMP_BUILD,
          heuristic,
          loggedAt,
        });
        const parsed = parseResumeLog(serializeMatchLog(log));
        expect(parsed.ok, impl).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.log.build).toBe(STAMP_BUILD);
        expect(parsed.log.heuristic).toEqual(heuristic);
        expect(parsed.log.loggedAt).toEqual(loggedAt);
      }
    });

    it('A dirty stamp does not fail the save', () => {
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        stamp: false,
      });
      const body = JSON.parse(serializeMatchLog(log)) as Record<string, unknown>;
      body['build'] = 12;
      body['heuristic'] = 'fast';
      body['loggedAt'] = 'nope';
      const result = parseResumeLog(JSON.stringify(body));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.log).not.toHaveProperty('build');
      expect(result.log).not.toHaveProperty('heuristic');
      expect(result.log).not.toHaveProperty('loggedAt');
    });

    it('A version that is not 1 is still rejected', () => {
      const log = openLog({
        config: THREE,
        seats: humanSeats([A, B, C]),
        stamp: false,
      });
      const body = JSON.parse(serializeMatchLog(log)) as { version: number };
      body.version = 2;
      const result = parseResumeLog(JSON.stringify(body));
      expect(result.ok).toBe(false);
    });
  });

  describe('Omitted fields, one-line reasons, and a counted cut', () => {
    it('A newline in the error is one line, and an empty reason is could not export', () => {
      const log = openLog({ config: TWO, seats: humanSeats([A, B]), moves: [endTurn()] });
      const refused = (err: unknown) => (): GameState => {
        throw err;
      };
      const reasonOf = (err: unknown): string => {
        const result = exportLocalMatch(log, tilingDeps(refused(err)));
        expect(result.ok).toBe(false);
        if (result.ok) throw new Error('export succeeded');
        return result.reason;
      };
      const broken = reasonOf(new Error('move\nrefused'));
      expect(broken).toBe('move refused');
      expect(broken).not.toContain('\n');
      expect(reasonOf(new Error(''))).toBe('could not export');
      expect(reasonOf('not an Error')).toBe('could not export');
    });

    it('A blank build is omitted, and a missing heuristic is omitted', () => {
      const seats = humanSeats([A, B]);
      const opened = {
        config: TWO,
        vsBot: false,
        botMode: 'human-hotseat' as const,
        seats,
        humanSeat: A,
        botSeat: undefined,
        startedAt: STARTED_AT,
      };
      expect(createMatchLog({ ...opened, build: '   ' })).not.toHaveProperty('build');
      expect(createMatchLog({ ...opened, build: '' })).not.toHaveProperty('build');
      expect(createMatchLog(opened)).not.toHaveProperty('heuristic');
      const blank = { ...openLog({ config: TWO, seats, stamp: false }), build: '   ' };
      mutateLeaderPull(99, () => {
        const exported = requireExport(exportLocalMatch(blank, tilingDeps()));
        expect(exported.document).not.toHaveProperty('build');
        expect(exported.document).not.toHaveProperty('heuristic');
        expect(exported.document.heuristic).not.toEqual(BOT_RIVALRY);
      });
    });

    it('model is only a non-empty string on a byok seat', () => {
      const log = openLog({
        config: THREE,
        seats: [
          { player: A, kind: 'human', model: 'grok-4.7' },
          { player: B, kind: 'byok', model: '' },
          { player: C, kind: 'byok' },
        ],
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document.seats[0]).not.toHaveProperty('model');
      expect(exported.document.seats[1]).not.toHaveProperty('model');
      expect(exported.document.seats[2]).not.toHaveProperty('model');
    });

    it('summary.cuts counts a real trailCut, and turns counts only endTurn', () => {
      const moves = movesUntilTrailCut();
      const log = openLog({
        config: TWO,
        seats: humanSeats([A, B]),
        moves,
        summary: { steps: 0, endTurns: 0, closes: 0, cuts: 0, firstCloseAt: undefined },
      });
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      const inFile = exported.document.log.reduce(
        (sum, line) => sum + line.events.filter((event) => event.kind === 'trailCut').length,
        0,
      );
      expect(inFile).toBeGreaterThan(0);
      expect(exported.document.summary.cuts).toBe(inFile);
      expect(exported.document.summary.cuts).toBeGreaterThan(0);

      const stepMove = legalPrefix(TWO, 1)[0];
      if (stepMove === undefined) throw new Error('setup: no step');
      const turned = openLog({
        config: TWO,
        seats: humanSeats([A, B]),
        moves: [stepMove, endTurn()],
      });
      const counted = requireExport(exportLocalMatch(turned, tilingDeps()));
      expect(counted.document.moves).toHaveLength(2);
      expect(counted.document.turns).toBe(1);
    });

    it('A log with no BYOK stats omits both keys', () => {
      const log = openLog({ config: TWO, seats: humanSeats([A, B]), stamp: false });
      expect(log.byokStats).toBeUndefined();
      expect(log.byokStatsBySeat).toBeUndefined();
      const exported = requireExport(exportLocalMatch(log, tilingDeps()));
      expect(exported.document).not.toHaveProperty('byokStats');
      expect(exported.document).not.toHaveProperty('byokStatsBySeat');
    });

    it('A successful in-game export downloads the v2 text', () => {
      const log = openLog({ config: TWO, seats: humanSeats([A, B]) });
      const download = inGameDownloadText(log, tilingDeps());
      expect(jsonField(download.text, 'format')).toBe('conquarrow-local-export');
      expect(jsonField(download.text, 'formatVersion')).toBe(2);
      expect(download.filename).toBe('conquarrow-match-2026-12-03T120000-000Z.json');
    });

    it('A saved log that parses and exports downloads the v2 text', () => {
      const log = openLog({ config: TWO, seats: humanSeats([A, B]), stamp: false });
      const raw = serializeMatchLog(log);
      expect(parseResumeLog(raw).ok, 'setup: the stored string parses').toBe(true);
      const download = savedDownloadText(raw, tilingDeps());
      expect(download.text).not.toBe(raw);
      expect(jsonField(download.text, 'formatVersion')).toBe(2);
      expect(download.filename).toBe('conquarrow-match-2026-12-03T120000-000Z.json');
      expect(download.filename).not.toBe('conquarrow-resume.json');
    });

    it('A null or mistyped heuristic is omitted, not a parse error', () => {
      const log = openLog({ config: TWO, seats: humanSeats([A, B]), stamp: false });
      const base = JSON.parse(serializeMatchLog(log)) as Record<string, unknown>;
      const dirty = [
        null,
        { impl: 'beam-v1', rivalry: { leaderPull: '2', shareForce: 1, attackOdds: true } },
        { impl: 'beam-v1', rivalry: { leaderPull: 2, shareForce: '1', attackOdds: true } },
        { impl: 'beam-v1', rivalry: { leaderPull: 2, shareForce: 1, attackOdds: 1 } },
      ];
      for (const heuristic of dirty) {
        const result = parseResumeLog(JSON.stringify({ ...base, heuristic }));
        expect(result.ok, JSON.stringify(heuristic)).toBe(true);
        if (!result.ok) return;
        expect(result.log).not.toHaveProperty('heuristic');
      }
    });

    it('A number or empty loggedAt entry is a hole, and that line omits at', () => {
      const moves = legalPrefix(TWO, 3);
      const log = openLog({ config: TWO, seats: humanSeats([A, B]), moves, stamp: false });
      const body = JSON.parse(serializeMatchLog(log)) as Record<string, unknown>;
      const kept = '2026-12-03T12:00:00.000Z';
      body['loggedAt'] = [12, '', kept, ['x']];
      const parsed = parseResumeLog(JSON.stringify(body));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.log.loggedAt?.[0]).toBeUndefined();
      expect(parsed.log.loggedAt?.[1]).toBeUndefined();
      expect(parsed.log.loggedAt?.[2]).toBe(kept);
      expect(parsed.log.loggedAt?.[3]).toBeUndefined();
      const exported = requireExport(exportLocalMatch(parsed.log, tilingDeps()));
      expect(exported.document.log[0]).not.toHaveProperty('at');
      expect(exported.document.log[1]).not.toHaveProperty('at');
      expect(exported.document.log[2]?.at).toBe(kept);
    });

    it('appendMovesWithSummary adds the trailCuts it is given', () => {
      const before = makeMatch(TWO);
      const log = createMatchLog({
        config: TWO,
        vsBot: false,
        botMode: 'human-hotseat',
        seats: humanSeats([A, B]),
        humanSeat: A,
        botSeat: undefined,
        startedAt: STARTED_AT,
      });
      const next = appendMovesWithSummary(log, [endTurn()], before, before, () => 0, 2);
      expect(next.summary.cuts).toBe(2);
    });

    it('BUILD_STAMP is the Vite define, the git sha when that command succeeds', () => {
      const defined =
        typeof __CONQUARROW_BUILD__ === 'string' ? __CONQUARROW_BUILD__ : undefined;
      expect(BUILD_STAMP).toBe(buildStampFrom(defined));
      let sha: string | undefined;
      try {
        const out = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
          encoding: 'utf8',
        }).trim();
        if (out.length > 0) sha = out;
      } catch {
        sha = undefined;
      }
      if (sha !== undefined) {
        expect(BUILD_STAMP).toBe(sha);
        expect(BUILD_STAMP).not.toBe('dev');
      }
    });

    it('recordCuts is 0 when the replay throws, and the trailCut count when it applies', () => {
      const before = makeMatch(TWO);
      const move = rules.legalMoves(before).find((candidate) => candidate.kind === 'step');
      if (move === undefined) throw new Error('setup: no step');
      const throwing = (): GameState => {
        throw new Error('replay failed');
      };
      expect(recordCuts(geometry, { apply: throwing }, before, [move])).toBe(0);
      const played = movesUntilTrailCut();
      const counted = trailCutsOf(eventsOfBatch(geometry, rules, before, played).flat());
      expect(counted).toBeGreaterThan(0);
      expect(recordCuts(geometry, rules, before, played)).toBe(counted);
    });
  });

  describe('Wiring', () => {
    it('The app stamps new logs, and online download stays the server body', () => {
      const app = readSrc('App.tsx');
      const calls = objectCalls(app, 'createMatchLog');
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call).toMatch(/build:\s*BUILD_STAMP/);
        expect(call).toMatch(/heuristic:\s*heuristicStamp\(/);
      }
      const onlineLog = objectCalls(readSrc('online-shell-ui.ts'), 'createMatchLog');
      expect(onlineLog.length).toBeGreaterThan(0);
      for (const call of onlineLog) {
        expect(call).toMatch(/build:\s*BUILD_STAMP/);
        expect(call).toMatch(/heuristic:\s*heuristicStamp\(/);
      }
      const record = recordSource(app);
      expect(record).toContain('() => Date.now()');
      expect(record).toContain('recordCuts');

      const handler = downloadHandler(app);
      expect(handler).toContain('downloadMatchLog');
      const online = handler.slice(handler.indexOf('exportGame'));
      expect(online).toContain('exportGame');
      expect(online).toContain('downloadJsonText');
      expect(online).not.toContain('exportLocalMatch');

      const vite = viteConfigSource();
      expect(vite).toContain('__CONQUARROW_BUILD__');
      expect(vite).toContain('rev-parse');
      expect(vite).toContain('--short=12');
      expect(vite).toContain('HEAD');
      expect(vite).toMatch(/['"]dev['"]/);

      // Source only: adding or editing a package's own tests leaves the engine unchanged.
      const changed = changedPaths().filter(
        (path) =>
          path.startsWith('packages/rules-core/src/') || path.startsWith('packages/contracts/src/'),
      );
      expect(changed).toEqual([]);
    });
  });
});
