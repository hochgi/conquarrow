/**
 * Spectated conversion hold and framing (P70).
 *
 * Pure: no clock, no DOM, no rAF. Overlay duration still lives on the
 * conversion overlay; this module only answers the gap before the next
 * spectated step and whether the camera must look at the converted stacks
 * before the hand-off starts.
 *
 * @see docs/spec/convert-spent/convert-spent.md
 */

import type { AppliedStep, ArrowId, GameState, GeometryPort, Move } from '@conquarrow/contracts';
import type { GameEvent } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import { scaleMs, scaleOverlays, tier1SettleMs } from './fx/plan';
import { presentSteps } from './fx/present';
import { FX_MS, FX_OFFSET_MS } from './fx/timing';
import type { CameraTarget, Fit, Pt } from './spectate';
import { arrowsOfMove, BASE_TIMING, groupTarget, groupTiming, SAFE_BOX } from './spectate';
import { toScreen, type Viewport } from './viewport';

/** Four equal beats of the conversion hand-off (ms). Same as `FX_MS.converted`. */
export const CONVERSION_HANDOFF_MS = FX_MS.converted;
/** Stillness after the hand-off has settled. Spectated playback only (ms). */
export const CONVERSION_HOLD_MS = 500;
/** Offset + hand-off + hold, at 1×. P111: scaled by the playback speed. */
export const CONVERSION_SPECTATED_GAP_MS =
  FX_OFFSET_MS.converted + CONVERSION_HANDOFF_MS + CONVERSION_HOLD_MS;

export interface StepPlaybackGapArgs {
  readonly spectated: boolean;
  readonly converted: boolean;
  readonly reducedMotion: boolean;
  readonly speed: number;
  /**
   * P111: the step's tier-1 settle at this speed. A spectated step with motion
   * on never moves on before it; reduced motion ignores it (P30's plain gap).
   */
  readonly settleMs?: number | undefined;
}

export interface ConversionFrameArgs {
  readonly viewport: Viewport;
  readonly camera: CameraTarget;
  readonly stepPoints: readonly Pt[];
  readonly convertedPoints: readonly Pt[];
  readonly speed: number;
  readonly reducedMotion: boolean;
}

export interface ConversionFrame extends Fit {
  /** Ease to {@link ConversionFrame.target} before the hand-off. */
  readonly ease: boolean;
  /**
   * How long the hand-off waits for that ease (ms). Zero when the camera
   * stays put. Scales with playback speed, like every other camera move.
   */
  readonly handoffWaitMs: number;
}

export type ConversionEvent = Extract<GameEvent, { kind: 'unitsConverted' }>;

/** `unitsConverted` events of one applied step, in resolve order. */
export const conversionsOf = (
  before: GameState,
  after: GameState,
  move: Move,
): readonly ConversionEvent[] =>
  resolveEvents({ before, after, move }).filter(
    (event): event is ConversionEvent => event.kind === 'unitsConverted',
  );

/**
 * Gap before the next step. Not spectated: the scaled ordinary gap, always.
 * Spectated: a converting step waits out the hand-off and the hold, any other
 * step the ordinary gap — both scaled by speed (P111) — and with motion on the
 * gap never ends before the step's tier-1 beat has settled.
 */
export const stepPlaybackGapMs = ({
  spectated,
  converted,
  reducedMotion,
  speed,
  settleMs = 0,
}: StepPlaybackGapArgs): number => {
  const ordinary = scaleMs(BASE_TIMING.gapMs, speed);
  if (!spectated) return ordinary;
  const hold = reducedMotion ? CONVERSION_HOLD_MS : CONVERSION_SPECTATED_GAP_MS;
  const base = converted ? scaleMs(hold, speed) : ordinary;
  return reducedMotion ? base : Math.max(base, settleMs);
};

export interface SpectatedStepGapArgs {
  readonly step: AppliedStep;
  readonly geometry?: GeometryPort | undefined;
  readonly speed: number;
  readonly reducedMotion: boolean;
}

/**
 * The gap after one spectated step, from the step itself: its conversion, and
 * the tier-1 settle of its overlays at this speed (P111).
 */
export const spectatedStepGapMs = ({
  step,
  geometry,
  speed,
  reducedMotion,
}: SpectatedStepGapArgs): number => {
  const overlays = scaleOverlays(presentSteps([step], { geometry, seq: 0 }), speed);
  return stepPlaybackGapMs({
    spectated: true,
    converted: conversionsOf(step.before, step.after, step.move).length > 0,
    reducedMotion,
    speed,
    settleMs: tier1SettleMs(overlays),
  });
};

const inSafeBox = (target: CameraTarget, viewport: Viewport, p: Pt): boolean => {
  const s = toScreen(
    { ...viewport, cx: target.cx, cy: target.cy, scale: target.scale },
    p.x,
    p.y,
  );
  const mx = (viewport.width * (1 - SAFE_BOX)) / 2;
  const my = (viewport.height * (1 - SAFE_BOX)) / 2;
  return (
    s.x >= mx - 1e-9 &&
    s.x <= viewport.width - mx + 1e-9 &&
    s.y >= my - 1e-9 &&
    s.y <= viewport.height - my + 1e-9
  );
};

const standingCamera = (viewport: Viewport): CameraTarget => ({
  cx: viewport.cx,
  cy: viewport.cy,
  scale: viewport.scale,
});

/**
 * Frame converted centroids that sit outside the current safe box. Several
 * stacks converted by one step share one `groupTarget` fit. Already-inside
 * leaves the camera put, so the hand-off can start at once.
 */
export const conversionFrame = (args: ConversionFrameArgs): ConversionFrame => {
  const stay: ConversionFrame = {
    target: args.camera,
    hardCut: false,
    ease: false,
    handoffWaitMs: 0,
  };
  const outside = args.convertedPoints.some(
    (p) => !inSafeBox(args.camera, args.viewport, p),
  );
  if (!outside) return stay;
  const fit = groupTarget([...args.stepPoints, ...args.convertedPoints], args.viewport);
  const moveMs = groupTiming({
    speed: args.speed,
    boundary: false,
    reducedMotion: args.reducedMotion,
  }).moveMs;
  return {
    target: fit.target,
    hardCut: fit.hardCut,
    ease: true,
    handoffWaitMs: fit.hardCut ? 0 : moveMs,
  };
};

export interface SpectatedConversionArgs {
  readonly before: GameState;
  readonly after: GameState;
  readonly move: Move;
  readonly spectated: boolean;
  readonly reducedMotion: boolean;
  readonly speed: number;
  readonly viewport: Viewport;
  readonly centroid: (id: ArrowId) => Pt;
  /** P111: lets the gap wait for the step's spatially staggered beats. */
  readonly geometry?: GeometryPort | undefined;
}

export interface SpectatedConversion {
  readonly gapMs: number;
  readonly frame: ConversionFrame;
}

/** Gap and conversion framing for one applied playback step. */
export const spectatedConversion = (args: SpectatedConversionArgs): SpectatedConversion => {
  const converted = conversionsOf(args.before, args.after, args.move);
  const step = { before: args.before, after: args.after, move: args.move };
  return {
    gapMs: args.spectated
      ? spectatedStepGapMs({
          step,
          geometry: args.geometry,
          speed: args.speed,
          reducedMotion: args.reducedMotion,
        })
      : scaleMs(BASE_TIMING.gapMs, args.speed),
    frame: conversionFrame({
      viewport: args.viewport,
      camera: standingCamera(args.viewport),
      stepPoints: arrowsOfMove(args.move).map(args.centroid),
      convertedPoints: converted.map((event) => args.centroid(event.arrow)),
      speed: args.speed,
      reducedMotion: args.reducedMotion,
    }),
  };
};
