/**
 * P119 D12 — the viewer's camera: pure gesture mapping over `viewport.ts`.
 *
 * Handlers copy `{pointerId, clientX − rect.left, clientY − rect.top}` into a
 * `PointerRecord` and dispatch; everything else is here. One pointer drags, two
 * pinch about their midpoint, the wheel zooms about the cursor, a cancel clears.
 * A manual pan or zoom reports `manual`, which turns follow off.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { ArrowId } from '@conquarrow/contracts';
import type { TilingLayout } from '@conquarrow/geometry-tiling';
import {
  centerOn,
  clampZoom,
  createViewport,
  panBy,
  resize,
  toScreen,
  zoomAt,
  type Viewport,
} from '../viewport';
import type { ViewerConfig } from './config';

export interface PointerRecord {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface CameraState {
  readonly viewport: Viewport;
  readonly pointers: readonly PointerRecord[];
}

export type CameraMsg =
  | { readonly type: 'down'; readonly pointer: PointerRecord }
  | { readonly type: 'move'; readonly pointer: PointerRecord }
  | { readonly type: 'up'; readonly id: number }
  | { readonly type: 'cancel'; readonly id: number }
  | { readonly type: 'wheel'; readonly x: number; readonly y: number; readonly deltaY: number }
  | { readonly type: 'zoom'; readonly by: 1 | -1 }
  | { readonly type: 'resize'; readonly width: number; readonly height: number };

export interface CameraResult {
  readonly camera: CameraState;
  /** A pan or zoom the person made: follow turns off. */
  readonly manual: boolean;
}

/** The plain record a DOM pointer event maps to. */
export const pointerFromEvent = (e: {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly currentTarget: { getBoundingClientRect(): { readonly left: number; readonly top: number } };
}): PointerRecord => {
  const rect = e.currentTarget.getBoundingClientRect();
  return { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
};

/** The wheel message for a DOM wheel event: zoom about the cursor. */
export const wheelFromEvent = (e: {
  readonly clientX: number;
  readonly clientY: number;
  readonly deltaY: number;
  readonly currentTarget: { getBoundingClientRect(): { readonly left: number; readonly top: number } };
}): CameraMsg => {
  const rect = e.currentTarget.getBoundingClientRect();
  return { type: 'wheel', x: e.clientX - rect.left, y: e.clientY - rect.top, deltaY: e.deltaY };
};

const distance = (a: PointerRecord, b: PointerRecord): number => Math.hypot(a.x - b.x, a.y - b.y);

const pinch = (viewport: Viewport, before: readonly PointerRecord[], after: readonly PointerRecord[]): Viewport => {
  const [a0, b0] = before as readonly [PointerRecord, PointerRecord];
  const [a1, b1] = after as readonly [PointerRecord, PointerRecord];
  const mid0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const mid1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const d0 = distance(a0, b0);
  const factor = d0 === 0 ? 1 : distance(a1, b1) / d0;
  return panBy(zoomAt(viewport, mid0.x, mid0.y, factor), mid1.x - mid0.x, mid1.y - mid0.y);
};

const move = (camera: CameraState, pointer: PointerRecord): CameraResult => {
  const index = camera.pointers.findIndex((p) => p.id === pointer.id);
  const prior = camera.pointers[index];
  if (prior === undefined) return { camera, manual: false };
  const pointers = camera.pointers.map((p) => (p.id === pointer.id ? pointer : p));
  const viewport =
    pointers.length >= 2
      ? pinch(camera.viewport, camera.pointers, pointers)
      : panBy(camera.viewport, pointer.x - prior.x, pointer.y - prior.y);
  return { camera: { viewport, pointers }, manual: true };
};

const zoomBy = (camera: CameraState, x: number, y: number, factor: number): CameraResult => ({
  camera: { ...camera, viewport: zoomAt(camera.viewport, x, y, factor) },
  manual: true,
});

export const reduceCamera = (camera: CameraState, msg: CameraMsg, config: ViewerConfig): CameraResult => {
  const { zoomStep } = config;
  switch (msg.type) {
    case 'down':
      return {
        camera: { ...camera, pointers: [...camera.pointers.filter((p) => p.id !== msg.pointer.id), msg.pointer] },
        manual: false,
      };
    case 'move':
      return move(camera, msg.pointer);
    case 'up':
    case 'cancel':
      return { camera: { ...camera, pointers: camera.pointers.filter((p) => p.id !== msg.id) }, manual: false };
    case 'wheel':
      if (msg.deltaY === 0) return { camera, manual: false };
      return zoomBy(camera, msg.x, msg.y, msg.deltaY < 0 ? zoomStep : 1 / zoomStep);
    case 'zoom': {
      const { width, height } = camera.viewport;
      return zoomBy(camera, width / 2, height / 2, msg.by > 0 ? zoomStep : 1 / zoomStep);
    }
    case 'resize':
      return { camera: { ...camera, viewport: resize(camera.viewport, msg.width, msg.height) }, manual: false };
  }
};

/** Layout-space centroid of an arrow's chevron. */
export const arrowCentroid = (layout: TilingLayout, arrow: ArrowId): { readonly x: number; readonly y: number } => {
  const poly = layout.polygon(arrow);
  const n = Math.max(1, poly.length);
  return {
    x: poly.reduce((sum, p) => sum + p.x, 0) / n,
    y: poly.reduce((sum, p) => sum + p.y, 0) / n,
  };
};

type Point = { readonly x: number; readonly y: number };

/** The initial view: every point on screen inside the padding, zoom clamped. */
export const fitViewport = (points: readonly Point[], width: number, height: number, padding: number): Viewport => {
  if (points.length === 0) return createViewport(width, height);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (width - 2 * padding) / Math.max(maxX - minX, 1),
    (height - 2 * padding) / Math.max(maxY - minY, 1),
  );
  return createViewport(width, height, { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, clampZoom(scale));
};

/**
 * E39: recentre on the move only when one of its points is outside the
 * margin; the zoom never changes. Inside the margin, the same viewport.
 */
export const followViewport = (viewport: Viewport, points: readonly Point[], marginFraction: number): Viewport => {
  if (points.length === 0) return viewport;
  const margin = Math.min(viewport.width, viewport.height) * marginFraction;
  const outside = points.some((p) => {
    const s = toScreen(viewport, p.x, p.y);
    return s.x < margin || s.x > viewport.width - margin || s.y < margin || s.y > viewport.height - margin;
  });
  if (!outside) return viewport;
  const n = points.length;
  return centerOn(
    viewport,
    points.reduce((sum, p) => sum + p.x, 0) / n,
    points.reduce((sum, p) => sum + p.y, 0) / n,
  );
};

/** The board's size for a window: full width, a share of the height. */
export const boardSize = (
  screen: { readonly innerWidth: number; readonly innerHeight: number },
  config: ViewerConfig,
): { readonly width: number; readonly height: number } => ({
  width: screen.innerWidth,
  height: Math.max(config.minBoardHeightPx, Math.round(screen.innerHeight * config.boardHeightFraction)),
});
