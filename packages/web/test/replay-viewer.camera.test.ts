/**
 * P119 D12, D13 — camera gestures, fit and follow (E38, E39, E40) and keys
 * (E41), plus the pinned tunables in `config.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { makeLayout, makeMatch } from '@conquarrow/geometry-tiling';
import { DEFAULT_MATCH_CONFIG, MAX_PLAYERS, MIN_PLAYERS, type ArrowId } from '@conquarrow/contracts';
import { OFFSCREEN_MARGIN_FRACTION } from '../src/spectate';
import { createViewport, toLattice, toScreen, ZOOM, type Viewport } from '../src/viewport';
import { VIEWER_CONFIG, type KeyCommand } from '../src/replay-viewer/config';
import {
  arrowCentroid,
  boardSize,
  fitViewport,
  followViewport,
  pointerFromEvent,
  reduceCamera,
  wheelFromEvent,
  type CameraState,
} from '../src/replay-viewer/camera';
import { focusKindOf, handleViewerKey, keyCommand, type KeyInput } from '../src/replay-viewer/keys';
import type { ViewerMsg } from '../src/replay-viewer/machine';
import { config3 } from './replay-viewer.support';

const at = (viewport: Viewport): CameraState => ({ viewport, pointers: [] });
const base = createViewport(400, 300, { x: 2, y: -1 });
const near = (a: number, b: number): void => {
  expect(Math.abs(a - b)).toBeLessThan(1e-9);
};

describe('camera gestures (E40)', () => {
  it('one pointer drags the board under it; manual', () => {
    let c = reduceCamera(at(base), { type: 'down', pointer: { id: 1, x: 100, y: 100 } }, VIEWER_CONFIG);
    expect(c.manual).toBe(false);
    expect(c.camera.viewport).toBe(base);
    const under = toLattice(base, 100, 100);
    c = reduceCamera(c.camera, { type: 'move', pointer: { id: 1, x: 130, y: 80 } }, VIEWER_CONFIG);
    expect(c.manual).toBe(true);
    const s = toScreen(c.camera.viewport, under.x, under.y);
    near(s.x, 130);
    near(s.y, 80);
    expect(c.camera.viewport.scale).toBe(base.scale);
    expect(c.camera.pointers).toEqual([{ id: 1, x: 130, y: 80 }]);
  });

  it('a move from an unknown pointer does nothing', () => {
    const c = reduceCamera(at(base), { type: 'move', pointer: { id: 9, x: 1, y: 1 } }, VIEWER_CONFIG);
    expect(c).toEqual({ camera: at(base), manual: false });
    const down = reduceCamera(at(base), { type: 'down', pointer: { id: 1, x: 100, y: 100 } }, VIEWER_CONFIG).camera;
    expect(reduceCamera(down, { type: 'move', pointer: { id: 9, x: 1, y: 1 } }, VIEWER_CONFIG)).toEqual({ camera: down, manual: false });
  });

  it('a repeated down replaces that pointer; up and cancel remove only theirs', () => {
    let s = at(base);
    s = reduceCamera(s, { type: 'down', pointer: { id: 1, x: 0, y: 0 } }, VIEWER_CONFIG).camera;
    s = reduceCamera(s, { type: 'down', pointer: { id: 2, x: 5, y: 5 } }, VIEWER_CONFIG).camera;
    s = reduceCamera(s, { type: 'down', pointer: { id: 1, x: 3, y: 3 } }, VIEWER_CONFIG).camera;
    expect(s.pointers).toEqual([{ id: 2, x: 5, y: 5 }, { id: 1, x: 3, y: 3 }]);
    const up = reduceCamera(s, { type: 'up', id: 2 }, VIEWER_CONFIG);
    expect(up).toEqual({ camera: { viewport: base, pointers: [{ id: 1, x: 3, y: 3 }] }, manual: false });
    const cancel = reduceCamera(s, { type: 'cancel', id: 1 }, VIEWER_CONFIG);
    expect(cancel.camera.pointers).toEqual([{ id: 2, x: 5, y: 5 }]);
    expect(cancel.manual).toBe(false);
  });

  it('two pointers pinch about their midpoint and pan with it', () => {
    let s = at(base);
    s = reduceCamera(s, { type: 'down', pointer: { id: 1, x: 100, y: 150 } }, VIEWER_CONFIG).camera;
    s = reduceCamera(s, { type: 'down', pointer: { id: 2, x: 200, y: 150 } }, VIEWER_CONFIG).camera;
    const mid = toLattice(base, 150, 150);
    const r = reduceCamera(s, { type: 'move', pointer: { id: 2, x: 220, y: 150 } }, VIEWER_CONFIG);
    expect(r.manual).toBe(true);
    near(r.camera.viewport.scale, base.scale * 1.2);
    const after = toScreen(r.camera.viewport, mid.x, mid.y);
    near(after.x, 160);
    near(after.y, 150);
  });

  it('a pinch from one point keeps the zoom', () => {
    let s = at(base);
    s = reduceCamera(s, { type: 'down', pointer: { id: 1, x: 100, y: 100 } }, VIEWER_CONFIG).camera;
    s = reduceCamera(s, { type: 'down', pointer: { id: 2, x: 100, y: 100 } }, VIEWER_CONFIG).camera;
    const r = reduceCamera(s, { type: 'move', pointer: { id: 2, x: 140, y: 100 } }, VIEWER_CONFIG);
    expect(r.camera.viewport.scale).toBe(base.scale);
    near(r.camera.viewport.cx, base.cx - 20 / base.scale);
  });

  it('the wheel zooms about the cursor: up zooms in, down out, zero does nothing', () => {
    const under = toLattice(base, 50, 60);
    const zin = reduceCamera(at(base), { type: 'wheel', x: 50, y: 60, deltaY: -3 }, VIEWER_CONFIG);
    expect(zin.manual).toBe(true);
    near(zin.camera.viewport.scale, base.scale * VIEWER_CONFIG.zoomStep);
    const s = toScreen(zin.camera.viewport, under.x, under.y);
    near(s.x, 50);
    near(s.y, 60);
    const zout = reduceCamera(at(base), { type: 'wheel', x: 50, y: 60, deltaY: 3 }, VIEWER_CONFIG);
    near(zout.camera.viewport.scale, base.scale / VIEWER_CONFIG.zoomStep);
    expect(reduceCamera(at(base), { type: 'wheel', x: 1, y: 1, deltaY: 0 }, VIEWER_CONFIG)).toEqual({
      camera: at(base),
      manual: false,
    });
  });

  it('the zoom buttons zoom about the centre', () => {
    const zin = reduceCamera(at(base), { type: 'zoom', by: 1 }, VIEWER_CONFIG);
    near(zin.camera.viewport.scale, base.scale * VIEWER_CONFIG.zoomStep);
    near(zin.camera.viewport.cx, base.cx);
    near(zin.camera.viewport.cy, base.cy);
    expect(zin.manual).toBe(true);
    const zout = reduceCamera(at(base), { type: 'zoom', by: -1 }, VIEWER_CONFIG);
    near(zout.camera.viewport.scale, base.scale / VIEWER_CONFIG.zoomStep);
  });

  it('resize changes the size only, and is not manual', () => {
    const r = reduceCamera(at(base), { type: 'resize', width: 800, height: 500 }, VIEWER_CONFIG);
    expect(r).toEqual({ camera: at({ ...base, width: 800, height: 500 }), manual: false });
  });

  it('DOM events map to records relative to the target', () => {
    const currentTarget = { getBoundingClientRect: () => ({ left: 10, top: 20 }) };
    expect(pointerFromEvent({ pointerId: 4, clientX: 15, clientY: 27, currentTarget })).toEqual({ id: 4, x: 5, y: 7 });
    expect(wheelFromEvent({ clientX: 15, clientY: 27, deltaY: -2, currentTarget })).toEqual({
      type: 'wheel',
      x: 5,
      y: 7,
      deltaY: -2,
    });
  });
});

describe('fit and follow (E38, E39)', () => {
  const layout = makeLayout();
  const start = makeMatch(config3);
  const arrows = [...start.groups.keys()];

  it('arrowCentroid is the mean of the chevron', () => {
    const a = arrows[0] as ArrowId;
    const poly = layout.polygon(a);
    const c = arrowCentroid(layout, a);
    near(c.x, poly.reduce((s, p) => s + p.x, 0) / poly.length);
    near(c.y, poly.reduce((s, p) => s + p.y, 0) / poly.length);
    expect(arrowCentroid({ ...layout, polygon: () => [] }, a)).toEqual({ x: 0, y: 0 });
  });

  it('E38 fit puts every point inside the padding at the largest zoom that fits', () => {
    const points = [{ x: -2, y: -1 }, { x: 2, y: 1 }, { x: 0, y: 3 }];
    const v = fitViewport(points, 400, 300, 20);
    expect(v).toMatchObject({ cx: 0, cy: 1, width: 400, height: 300 });
    near(v.scale, Math.min(360 / 4, 260 / 4) > ZOOM.max ? ZOOM.max : Math.min(360 / 4, 260 / 4));
    for (const p of points) {
      const s = toScreen(v, p.x, p.y);
      expect(s.x).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(s.x).toBeLessThanOrEqual(380 + 1e-9);
      expect(s.y).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(s.y).toBeLessThanOrEqual(280 + 1e-9);
    }
  });

  it('E38 fit clamps the zoom both ways; a single point and no points', () => {
    expect(fitViewport([{ x: 0, y: 0 }, { x: 1000, y: 0 }], 400, 300, 0).scale).toBe(ZOOM.min);
    expect(fitViewport([{ x: 3, y: 4 }], 400, 300, 0)).toEqual(createViewport(400, 300, { x: 3, y: 4 }, ZOOM.max));
    expect(fitViewport([], 400, 300, 10)).toEqual(createViewport(400, 300));
    near(fitViewport([{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }], 100, 100, 0).scale, ZOOM.max);
    near(fitViewport([{ x: 0, y: 0 }, { x: 20, y: 0 }], 300, 100, 30).scale, ZOOM.min);
    near(fitViewport([{ x: 0, y: 0 }, { x: 4, y: 0 }], 300, 1000, 30).scale, 60);
    near(fitViewport([{ x: 0, y: 0 }, { x: 0, y: 4 }], 1000, 300, 30).scale, 60);
  });

  it('E39 follow keeps the viewport while every point is inside the margin', () => {
    const v = createViewport(400, 400);
    const margin = 400 * VIEWER_CONFIG.followMargin;
    const inside = toLattice(v, margin + 1, 400 - margin - 1);
    expect(followViewport(v, [inside, { x: 0, y: 0 }], VIEWER_CONFIG.followMargin)).toBe(v);
    expect(followViewport(v, [], VIEWER_CONFIG.followMargin)).toBe(v);
  });

  it.each([
    ['left', (m: number) => ({ sx: m - 1, sy: 200 })],
    ['right', (m: number) => ({ sx: 400 - m + 1, sy: 200 })],
    ['top', (m: number) => ({ sx: 200, sy: m - 1 })],
    ['bottom', (m: number) => ({ sx: 200, sy: 400 - m + 1 })],
  ])('E39 a point past the %s margin recentres on the points, keeping the zoom', (_side, place) => {
    const v = createViewport(400, 400);
    const margin = 400 * VIEWER_CONFIG.followMargin;
    const { sx, sy } = place(margin);
    const far = toLattice(v, sx, sy);
    const other = toLattice(v, 200, 200);
    const next = followViewport(v, [far, other], VIEWER_CONFIG.followMargin);
    near(next.cx, (far.x + other.x) / 2);
    near(next.cy, (far.y + other.y) / 2);
    expect(next.scale).toBe(v.scale);
  });

  it('E39 the margin is a fraction of the shorter side', () => {
    const v = createViewport(1000, 200);
    expect(followViewport(v, [toLattice(v, 949, 100)], 0.25)).toBe(v);
    expect(followViewport(v, [toLattice(v, 950, 100)], 0.25)).toBe(v);
    expect(followViewport(v, [toLattice(v, 50, 100)], 0.25)).toBe(v);
    expect(followViewport(v, [toLattice(v, 500, 50)], 0.25)).toBe(v);
    expect(followViewport(v, [toLattice(v, 500, 150)], 0.25)).toBe(v);
    expect(followViewport(v, [toLattice(v, 950.01, 100)], 0.25)).not.toBe(v);
    expect(followViewport(v, [toLattice(v, 49.99, 100)], 0.25)).not.toBe(v);
    expect(followViewport(v, [toLattice(v, 500, 49.99)], 0.25)).not.toBe(v);
    expect(followViewport(v, [toLattice(v, 500, 150.01)], 0.25)).not.toBe(v);
  });

  it('boardSize: full width, a share of the height, never under the minimum', () => {
    expect(boardSize({ innerWidth: 390, innerHeight: 844 }, VIEWER_CONFIG)).toEqual({ width: 390, height: 506 });
    expect(boardSize({ innerWidth: 390, innerHeight: 300 }, VIEWER_CONFIG)).toEqual({ width: 390, height: 240 });
  });
});

const input = (key: string, over: Partial<KeyInput> = {}): KeyInput => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  focus: 'none',
  ...over,
});

describe('keys (E41)', () => {
  it.each<[string, boolean, KeyCommand]>([
    [' ', false, 'toggle'],
    ['ArrowRight', false, 'stepForward'],
    ['ArrowLeft', false, 'stepBack'],
    ['ArrowRight', true, 'nextTurn'],
    ['ArrowLeft', true, 'prevTurn'],
    ['Home', false, 'toStart'],
    ['End', false, 'toEnd'],
    ['+', false, 'zoomIn'],
    ['=', false, 'zoomIn'],
    ['-', false, 'zoomOut'],
    ['Escape', false, 'leave'],
  ])('%j shift=%s → %s', (key, shiftKey, command) => {
    expect(keyCommand(input(key, { shiftKey }), VIEWER_CONFIG.keys)).toBe(command);
    expect(keyCommand(input(key, { shiftKey, focus: 'button' }), VIEWER_CONFIG.keys)).toBe(key === ' ' ? undefined : command);
  });

  it('modifiers and focused fields swallow nothing; unknown keys map to nothing', () => {
    for (const mod of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      expect(keyCommand(input('ArrowRight', { [mod]: true }), VIEWER_CONFIG.keys)).toBeUndefined();
    }
    expect(keyCommand(input('ArrowRight', { focus: 'field' }), VIEWER_CONFIG.keys)).toBeUndefined();
    expect(keyCommand(input('Escape', { focus: 'field' }), VIEWER_CONFIG.keys)).toBeUndefined();
    expect(keyCommand(input('x'), VIEWER_CONFIG.keys)).toBeUndefined();
    expect(keyCommand(input(' ', { shiftKey: true }), VIEWER_CONFIG.keys)).toBeUndefined();
    expect(keyCommand(input('Home', { shiftKey: true }), VIEWER_CONFIG.keys)).toBeUndefined();
  });

  it('bindings are data: a rebinding changes the map', () => {
    expect(keyCommand(input('p'), [{ key: 'p', command: 'toggle' }])).toBe('toggle');
    expect(keyCommand(input(' '), [{ key: 'p', command: 'toggle' }])).toBeUndefined();
  });

  it('focusKindOf', () => {
    expect(focusKindOf(null)).toBe('none');
    expect(focusKindOf(undefined)).toBe('none');
    expect(focusKindOf('INPUT')).toBe('none');
    expect(focusKindOf({ tagName: 'INPUT' })).toBe('field');
    expect(focusKindOf({ tagName: 'SELECT' })).toBe('field');
    expect(focusKindOf({ tagName: 'TEXTAREA' })).toBe('field');
    expect(focusKindOf({ tagName: 'BUTTON' })).toBe('button');
    expect(focusKindOf({ tagName: 'DIV' })).toBe('none');
  });

  it('handleViewerKey dispatches the command and prevents the default; otherwise neither', () => {
    const dispatched: ViewerMsg[] = [];
    const ev = (key: string, target: unknown, over: Record<string, boolean> = {}) => ({
      key,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target,
      preventDefault: vi.fn(),
      ...over,
    });
    const right = ev('ArrowRight', { tagName: 'DIV' }, { shiftKey: true });
    handleViewerKey(right, VIEWER_CONFIG.keys, (m) => dispatched.push(m));
    expect(dispatched).toEqual([{ type: 'command', command: 'nextTurn' }]);
    expect(right.preventDefault).toHaveBeenCalledTimes(1);
    for (const [key, target, over] of [
      [' ', { tagName: 'BUTTON' }, {}],
      ['ArrowRight', { tagName: 'INPUT' }, {}],
      ['ArrowRight', null, { ctrlKey: true }],
      ['ArrowRight', null, { altKey: true }],
      ['ArrowRight', null, { metaKey: true }],
      ['q', null, {}],
    ] as const) {
      const e = ev(key, target, over);
      handleViewerKey(e, VIEWER_CONFIG.keys, (m) => dispatched.push(m));
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(dispatched).toHaveLength(1);
    for (const target of [undefined, 'INPUT', { tagName: 3 }, {}]) {
      const e = ev('End', target);
      handleViewerKey(e, VIEWER_CONFIG.keys, (m) => dispatched.push(m));
      expect(e.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(dispatched.slice(1)).toEqual(Array.from({ length: 4 }, () => ({ type: 'command', command: 'toEnd' })));
  });
});

describe('VIEWER_CONFIG (the tunables Gilad decided, pinned)', () => {
  it('paces, timings and holds', () => {
    expect(VIEWER_CONFIG.paces).toEqual([
      { kind: 'rate', rate: 0.5 },
      { kind: 'rate', rate: 1 },
      { kind: 'rate', rate: 2 },
      { kind: 'rate', rate: 4 },
      { kind: 'rate', rate: 8 },
      { kind: 'turns' },
    ]);
    expect(VIEWER_CONFIG.defaultPace).toEqual({ kind: 'rate', rate: 1 });
    expect(VIEWER_CONFIG.timing).toEqual({ stepMs: 450, endTurnMs: 250, eventHoldMs: 600, turnMs: 1200, floorMs: 40 });
    expect(VIEWER_CONFIG.holdEvents).toEqual(['combat', 'trailCut', 'enclosureClosed', 'unitsConverted', 'seatVanished', 'matchWon']);
    expect(VIEWER_CONFIG.sliceMs).toBe(12);
  });

  it('O1–O6 as decided: all four entry points, unfinished games open', () => {
    expect(VIEWER_CONFIG.entryPoints).toEqual(['lobby-row', 'hud-game-over', 'open-file', 'last-match']);
    expect(VIEWER_CONFIG.allowUnfinished).toBe(true);
  });

  it('limits derive from the engine, not literals', () => {
    expect(VIEWER_CONFIG.limits).toEqual({ maxBytes: 8 * 1024 * 1024, maxMoves: 20_000, reasonChars: 160 });
    expect(VIEWER_CONFIG.configLimits).toEqual({
      maxR: DEFAULT_MATCH_CONFIG.R * 4,
      maxHomeOffset: DEFAULT_MATCH_CONFIG.homeOffset * 4,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
    });
    expect(VIEWER_CONFIG.followMargin).toBe(OFFSCREEN_MARGIN_FRACTION);
  });

  it('layout tunables', () => {
    expect(VIEWER_CONFIG).toMatchObject({
      feedWindow: 3,
      zoomStep: 1.25,
      fitPaddingPx: 48,
      boardHeightFraction: 0.6,
      minBoardHeightPx: 240,
    });
  });
});
