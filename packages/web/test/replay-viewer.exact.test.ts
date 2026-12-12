/**
 * P119 — exactness: the facts a plain `toEqual` / `toBeUndefined` cannot see.
 * An absent optional field is absent (no `x: undefined` key), the opening model
 * is exactly the documented one, and a few predicates are checked on the
 * inputs where their branches disagree.
 */

import { describe, expect, it } from 'vitest';
import type { PlayerId } from '@conquarrow/contracts';
import { makeLayout, makeMatch as openTimelineMatch } from '@conquarrow/geometry-tiling';
import { createViewport } from '../src/viewport';
import { arrowCentroid } from '../src/replay-viewer/camera';
import { VIEWER_CONFIG, type Pace } from '../src/replay-viewer/config';
import { initialModel } from '../src/replay-viewer/machine';
import { samePace } from '../src/replay-viewer/pacing';
import { parseReplaySource, type ReplayRecord } from '../src/replay-viewer/source';
import { extendTimeline, openTimeline, type Timeline } from '../src/replay-viewer/timeline';
import { viewOf } from '../src/replay-viewer/view-model';
import { config3, generated, geometry, matchLogDoc, onlineDoc, rules, text } from './replay-viewer.support';

const moves = generated(config3, 40);
const record = (): ReplayRecord => ({ format: 'match-log', config: config3, moves, seats: [], declared: {} });
const timelineOf = (): Timeline => {
  const deps = { rules, makeMatch: openTimelineMatch };
  const opened = openTimeline(record(), deps, VIEWER_CONFIG);
  if (!opened.ok) throw new Error(opened.reason);
  return extendTimeline(opened.timeline, deps, VIEWER_CONFIG, Number.MAX_SAFE_INTEGER);
};
const statics = { geometry, rules, config: VIEWER_CONFIG, source: 'file' } as const;
const parsed = (doc: unknown): ReplayRecord => {
  const r = parseReplaySource(text(doc), VIEWER_CONFIG);
  if (!r.ok) throw new Error('parse');
  return r.record;
};

describe('the opening model is exactly the documented one', () => {
  it('starts paused at move 0, following, with nothing pending', () => {
    const { model } = initialModel(3, createViewport(400, 300), VIEWER_CONFIG);
    expect(model.cursor).toStrictEqual({ cursor: 0, playing: false, pace: VIEWER_CONFIG.defaultPace, follow: true });
    expect(model.tickPending).toBe(false);
    expect(model.slicePending).toBe(false);
  });
});

describe('absent optional fields stay absent', () => {
  it('a record without a name or a fault has neither key', () => {
    const r = parsed(matchLogDoc({ name: undefined }));
    expect('name' in r).toBe(false);
    expect('fault' in r).toBe(false);
    expect('name' in parsed(onlineDoc({ name: 'Friday' }))).toBe(true);
  });

  it('a seat keeps only the fields it has', () => {
    const r = parsed(onlineDoc({ seats: [{ player: 'A' }, { player: 'B', kind: 'human' }, { player: 'C', name: 'N' }] }));
    expect(r.seats).toStrictEqual([{ player: 'A' }, { player: 'B', kind: 'human' }, { player: 'C', name: 'N' }]);
    const owner = parsed(onlineDoc({ seats: [{ player: 'A', owner: 'Ada' }, { player: 'B', model: 'm' }] }));
    expect(owner.seats).toStrictEqual([{ player: 'A', owner: 'Ada' }, { player: 'B', model: 'm' }]);
  });

  it('a ready view has no caption or end line key when it has none to show', () => {
    const view = viewOf({ ...initialModel(0, createViewport(400, 400), VIEWER_CONFIG).model, phase: 'ready', timeline: timelineOf() }, statics);
    expect(view.screen).toBe('ready');
    expect('caption' in view).toBe(false);
    expect('endLine' in view).toBe(false);
  });
});

describe('predicates, on the inputs where their branches disagree', () => {
  it('samePace never matches a rate with the turns pace', () => {
    const turns = { kind: 'turns' } as const;
    const rate = { kind: 'rate', rate: 1 } as const;
    expect(samePace(turns, turns)).toBe(true);
    expect(samePace(turns, rate)).toBe(false);
    expect(samePace(rate, turns)).toBe(false);
  });

  it('samePace compares kinds, not a rate a turns pace happens to carry', () => {
    const rate = { kind: 'rate', rate: 2 } as const;
    const wideTurns = { kind: 'turns' as const, rate: 2 };
    const turnsCarryingRate: Pace = wideTurns;
    expect(turnsCarryingRate.kind).toBe('turns');
    expect(samePace(rate, turnsCarryingRate)).toBe(false);
    expect(samePace(turnsCarryingRate, rate)).toBe(false);
  });

  it('arrowCentroid is the mean of a known polygon, not of its negation', () => {
    const layout = makeLayout();
    const arrow = [...openTimelineMatch(config3).groups.keys()][0];
    if (arrow === undefined) throw new Error('no arrow');
    const poly = [{ x: 1, y: 2 }, { x: 3, y: 6 }, { x: 5, y: 1 }, { x: 3, y: 3 }];
    expect(arrowCentroid({ ...layout, polygon: () => poly }, arrow)).toStrictEqual({ x: 3, y: 3 });
  });

  it('Final position is shown only on the last frame, even if an earlier frame has a winner', () => {
    const t = timelineOf();
    const frames = t.frames.map((f, i) => (i === 3 ? { ...f, state: { ...f.state, winner: 'A' as PlayerId } } : f));
    const view = viewOf(
      { ...initialModel(0, createViewport(400, 400), VIEWER_CONFIG).model, phase: 'ready', timeline: { ...t, frames }, cursor: { cursor: 3, playing: false, pace: VIEWER_CONFIG.defaultPace, follow: true } },
      statics,
    );
    if (view.screen !== 'ready') throw new Error('not ready');
    expect(view.turnLine).not.toBe('Final position');
    expect('endLine' in view).toBe(false);
  });

  it('a model with a timeline in any phase draws that timeline', () => {
    const view = viewOf({ ...initialModel(0, createViewport(400, 400), VIEWER_CONFIG).model, phase: 'disposed', timeline: timelineOf() }, statics);
    expect(view.screen).toBe('ready');
  });
});
