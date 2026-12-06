/**
 * P114 stamp — C13, E20, E21, E22
 * (docs/spec/heuristic-deny-close/*.feature).
 */
import { describe, expect, it } from 'vitest';
import { BOT_DENY_CLOSE } from '../src/botRivalry';
import { exportLocalMatch, heuristicStamp } from '../src/localExport';
import { createMatchLog, serializeMatchLog, type HeuristicStamp } from '../src/matchLog';
import { parseResumeLog } from '../src/resume';
import {
  A,
  B,
  STARTED_AT,
  STAMP,
  TWO,
  openLog,
  tilingDeps,
} from './local-match-export.support';

const started = (heuristic: HeuristicStamp) =>
  createMatchLog({
    config: TWO,
    vsBot: true,
    botMode: 'heuristic',
    seats: [
      { player: A, kind: 'human' },
      { player: B, kind: 'heuristic' },
    ],
    humanSeat: A,
    botSeat: B,
    startedAt: STARTED_AT,
    heuristic,
  });

describe('C13 the heuristic stamp carries denyClose', () => {
  it('C13 heuristicStamp and a v2 export carry the default denyClose weights', () => {
    expect(heuristicStamp()).toEqual({
      impl: 'beam-v1',
      rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
      denyClose: { weight: 0.5, delayOnly: 0.25 },
    });
    const log = started(heuristicStamp());
    const exported = exportLocalMatch(log, tilingDeps());
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.document.heuristic?.denyClose).toEqual({ weight: 0.5, delayOnly: 0.25 });
  });
});

describe('E20 a P113 save without denyClose still parses and keeps its stamp', () => {
  it('E20 parseResumeLog keeps impl and rivalry and has no denyClose', () => {
    const log = openLog({
      config: TWO,
      seats: [
        { player: A, kind: 'human' },
        { player: B, kind: 'heuristic' },
      ],
      vsBot: true,
      botMode: 'heuristic',
      botSeat: B,
      heuristic: STAMP,
    });
    const parsed = parseResumeLog(serializeMatchLog(log));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.log.heuristic).toEqual(STAMP);
    expect(parsed.log.heuristic).not.toHaveProperty('denyClose');
  });

  it('E20 createMatchLog copies a stamp that has no denyClose', () => {
    const log = started(STAMP);
    expect(log.heuristic).toEqual(STAMP);
    expect(log.heuristic).not.toHaveProperty('denyClose');
  });
});

describe('E21 a dirty denyClose is dropped, the rest of the stamp is kept', () => {
  it('E21 a string weight drops only denyClose', () => {
    const log = openLog({
      config: TWO,
      seats: [
        { player: A, kind: 'human' },
        { player: B, kind: 'heuristic' },
      ],
      vsBot: true,
      botMode: 'heuristic',
      botSeat: B,
      stamp: false,
    });
    const body = JSON.parse(serializeMatchLog(log)) as Record<string, unknown>;
    body['heuristic'] = {
      impl: 'beam-v1',
      rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
      denyClose: { weight: '0.5', delayOnly: 0.25 },
    };
    const parsed = parseResumeLog(JSON.stringify(body));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.log.heuristic).toEqual({
      impl: 'beam-v1',
      rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
    });
    expect(parsed.log.heuristic).not.toHaveProperty('denyClose');
  });

  it('E21 a string delayOnly drops only denyClose', () => {
    const log = openLog({
      config: TWO,
      seats: [
        { player: A, kind: 'human' },
        { player: B, kind: 'heuristic' },
      ],
      vsBot: true,
      botMode: 'heuristic',
      botSeat: B,
      stamp: false,
    });
    const body = JSON.parse(serializeMatchLog(log)) as Record<string, unknown>;
    body['heuristic'] = {
      impl: 'beam-v1',
      rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true },
      denyClose: { weight: 0.5, delayOnly: '0.25' },
    };
    const parsed = parseResumeLog(JSON.stringify(body));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.log.heuristic?.denyClose).toBeUndefined();
    expect(parsed.log.heuristic?.rivalry).toEqual({ leaderPull: 2, shareForce: 1, attackOdds: true });
  });
});

describe('E22 a new save round-trips denyClose', () => {
  it('E22 serialise and parse keep a copy of the default denyClose', () => {
    const stamp = heuristicStamp();
    const log = started(stamp);
    expect(log.heuristic?.denyClose).toEqual({ weight: 0.5, delayOnly: 0.25 });
    expect(log.heuristic?.denyClose).not.toBe(BOT_DENY_CLOSE);
    const parsed = parseResumeLog(serializeMatchLog(log));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.log.heuristic?.denyClose).toEqual({ weight: 0.5, delayOnly: 0.25 });
    expect(parsed.log.heuristic?.denyClose).not.toBe(BOT_DENY_CLOSE);
    expect(parsed.log.heuristic?.denyClose).not.toBe(stamp.denyClose);
  });
});
