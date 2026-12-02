/**
 * docs/spec/event-pacing/event-pacing.edge-cases.feature — one it() per scenario.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import { describe, expect, it } from 'vitest';
import type { GameState } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import { spectatedStepGapMs, stepPlaybackGapMs } from '../src/conversionPlayback';
import { catchUpFor, effectiveSpeed } from '../src/fx/catchUp';
import { captionOverlays, captionText, seatNames } from '../src/fx/caption';
import { FX_STEP_GAP_MS, presentSteps, type FxOverlay } from '../src/fx/present';
import { scaleOverlay, scaleOverlays, tier1SettleMs } from '../src/fx/plan';
import { createSkipControl } from '../src/fx/skip';
import {
  A,
  B,
  C,
  closureStep,
  convertStep,
  cutStep,
  geometry,
  heavyCombatStep,
  labels,
  letters,
  loop,
  occupiedCaptureStep,
  routineStep,
  state,
  step,
  tile,
  vanishStep,
} from './event-pacing.support';

const kindsOf = (overlays: readonly FxOverlay[]): readonly string[] => overlays.map((o) => o.kind);

describe('Rule: Gaps', () => {
  it('Reduced motion keeps the base gap and ignores the settle', () => {
    expect(
      spectatedStepGapMs({ step: heavyCombatStep(), geometry, speed: 1, reducedMotion: true }),
    ).toBe(400);
  });

  it('Reduced motion scales the conversion hold', () => {
    expect(
      stepPlaybackGapMs({ spectated: true, converted: true, reducedMotion: true, speed: 2 }),
    ).toBe(250);
  });

  it('A non-spectated step takes the ordinary gap even after a fight', () => {
    expect(
      stepPlaybackGapMs({
        spectated: false,
        converted: false,
        reducedMotion: false,
        speed: 1,
        settleMs: 720,
      }),
    ).toBe(400);
    expect(
      stepPlaybackGapMs({
        spectated: false,
        converted: true,
        reducedMotion: false,
        speed: 1,
        settleMs: 720,
      }),
    ).toBe(400);
  });
});

describe('Rule: Batch offsets', () => {
  const routinePair = (): readonly [ReturnType<typeof routineStep>, ReturnType<typeof routineStep>] => {
    const a = tile(0, 0, 0);
    const b = geometry.outArrows(geometry.target(a))[0] ?? a;
    const c = geometry.outArrows(geometry.target(b))[0] ?? b;
    const s0 = state({ groups: [[a, A, 1]] });
    const s1 = state({ groups: [[b, A, 1]], trails: [[A, [a]]] });
    const s2 = state({ groups: [[c, A, 1]], trails: [[A, [a, b]]] });
    return [
      { before: s0, after: s1, move: step(a, b, 1) },
      { before: s1, after: s2, move: step(b, c, 1) },
    ];
  };

  it('A routine-only batch keeps the 130 ms step gap', () => {
    const advances = presentSteps(routinePair(), { geometry, seq: 0 }).filter(
      (o) => o.kind === 'advance',
    );
    expect(advances.map((o) => o.offsetMs)).toEqual([0, FX_STEP_GAP_MS]);
  });

  it("A step after a fight waits for the fight", () => {
    const fight = heavyCombatStep();
    const from = tile(1, 0, 0);
    const to = tile(2, 0, 0);
    const then = {
      before: fight.after,
      after: state({ groups: [[tile(0, 0, 0), A, 1], [to, A, 1]], territory: [[tile(7, 0, 0), B]], trails: [[A, [from]]] }),
      move: step(from, to, 1),
    };
    const fightSettle = tier1SettleMs(presentSteps([fight], { geometry, seq: 0 }));
    const overlays = presentSteps([fight, then], { geometry, seq: 0 });
    const advance = overlays.find((o) => o.kind === 'advance');
    expect(advance?.offsetMs).toBe(fightSettle);
    expect(fightSettle).toBe(720);
  });
});

describe('Rule: Scaling', () => {
  it('An overlay with no cells scales its offset and duration only', () => {
    const combat = presentSteps([heavyCombatStep()], { geometry, seq: 0 }).find(
      (o) => o.kind === 'combat',
    );
    if (combat === undefined) throw new Error('no combat');
    const shifted = { ...combat, offsetMs: 90 };
    const scaled = scaleOverlay(shifted, 2);
    expect(scaled).toEqual({ ...shifted, offsetMs: 45, durationMs: 360 });
  });

  it('Speed outside the slider range is clamped', () => {
    const base = presentSteps([closureStep()], { geometry, seq: 0 });
    expect(scaleOverlays(base, 10)).toEqual(scaleOverlays(base, 3));
    expect(scaleOverlays(base, 0.1)).toEqual(scaleOverlays(base, 0.5));
  });
});

describe('Rule: Territory hold', () => {
  it('A captured cell holding a stack is not held', () => {
    const overlays = presentSteps([closureStep()], { geometry, seq: 0 });
    const hold = overlays.find((o) => o.kind === 'territoryHold');
    const closing = loop[2];
    expect(hold !== undefined && 'cells' in hold && hold.cells.some((c) => c.arrow === closing)).toBe(false);
    const fill = overlays.find((o) => o.kind === 'captureFill');
    expect(fill !== undefined && 'cells' in fill && fill.cells.some((c) => c.arrow === closing)).toBe(true);
  });

  it('A trail that becomes territory is held as trail', () => {
    const hold = presentSteps([closureStep()], { geometry, seq: 0 }).find(
      (o): o is Extract<FxOverlay, { kind: 'territoryHold' }> => o.kind === 'territoryHold',
    );
    expect(hold?.cells.find((c) => c.arrow === loop[0])?.look).toEqual({ kind: 'trail', player: A });
  });

  it('A capture with every cell occupied has no hold', () => {
    const overlays = presentSteps([occupiedCaptureStep()], { geometry, seq: 0 });
    expect(kindsOf(overlays)).toContain('captureFill');
    expect(kindsOf(overlays)).not.toContain('territoryHold');
  });

  it('presentEvents without a step adds no hold', async () => {
    const { presentEvents } = await import('../src/fx/present');
    const overlays = presentEvents(resolveEvents(closureStep()), { geometry, seq: 0 });
    expect(kindsOf(overlays)).not.toContain('territoryHold');
  });
});

describe('Rule: Captions', () => {
  it('A batch with no major event has no caption', () => {
    const s = routineStep();
    expect(captionText(resolveEvents(s), seatNames(s.before.players, letters))).toBeUndefined();
    expect(captionOverlays([s], letters, { seq: 1, speed: 1 })).toEqual([]);
    expect(captionOverlays([], letters, { seq: 1, speed: 1 })).toEqual([]);
  });

  it('Elimination outranks every other major event', () => {
    const s = vanishStep();
    const names = seatNames(s.before.players, letters);
    const events = [...resolveEvents(cutStep()), ...resolveEvents(s)];
    expect(events.map((e) => e.kind)).toContain('combat');
    expect(captionText(events, names)).toBe('C is out');
    expect(captionText(resolveEvents(s), seatNames(s.before.players, labels({ C: 'you' })))).toBe(
      'You are out',
    );
  });

  it('Two seats with one label are told apart by letter', () => {
    const s = cutStep(B, C);
    const names = seatNames(s.before.players, labels({ A: 'you', B: 'AI', C: 'AI' }));
    expect(captionText(resolveEvents(s), names)).toBe("AI (B) cut AI (C)'s trail");
  });
});

describe('Rule: Skip and catch-up', () => {
  const spectatedIs = (value: boolean) => ({ spectated: (_g: GameState) => value });

  it('A burst skip clears when the burst ends', () => {
    const skip = createSkipControl();
    skip.request('burst');
    expect(skip.active()).toBe(true);
    skip.settle(routineStep().after, spectatedIs(true));
    expect(skip.active()).toBe(false);
  });

  it('Skip to my turn carries while the next seat is still spectated', () => {
    const skip = createSkipControl();
    skip.request('toMyTurn');
    skip.settle(routineStep().after, spectatedIs(true));
    expect(skip.active()).toBe(true);
    skip.settle(routineStep().after, spectatedIs(false));
    expect(skip.active()).toBe(false);

    skip.request('toMyTurn');
    skip.settle(state({ winner: A }), spectatedIs(true));
    expect(skip.active()).toBe(false);

    skip.request('toMyTurn');
    skip.settle(undefined, spectatedIs(true));
    expect(skip.active()).toBe(false);

    skip.request('toMyTurn');
    skip.settle(routineStep().after, undefined);
    expect(skip.active()).toBe(false);
  });

  it('A short catch-up keeps the chosen speed', () => {
    const fight = heavyCombatStep();
    const catchUp = catchUpFor({
      rules: { apply: () => fight.after } as never,
      start: fight.before,
      moves: Array.from({ length: 5 }, () => fight.move),
      geometry,
      speed: 1.5,
      reducedMotion: false,
    });
    expect(catchUp.active).toBe(false);
    expect(effectiveSpeed(1.5, catchUp)).toBe(1.5);
    expect(effectiveSpeed(2.5, { active: true })).toBe(2.5);
    expect(effectiveSpeed(9, { active: false })).toBe(3);
  });

  it('No start state, or a move the rules refuse, never catches up', () => {
    const fight = heavyCombatStep();
    const many = Array.from({ length: 50 }, () => fight.move);
    expect(
      catchUpFor({ rules: { apply: () => fight.after } as never, start: undefined, moves: many, speed: 1, reducedMotion: false }).active,
    ).toBe(false);
    const refusing = {
      apply: () => {
        throw new Error('illegal');
      },
    } as never;
    expect(
      catchUpFor({ rules: refusing, start: fight.before, moves: many, geometry, speed: 1, reducedMotion: false }).active,
    ).toBe(false);
  });

  it('The threshold is strict: exactly 8000 ms does not catch up', () => {
    const routine = routineStep();
    const moves = Array.from({ length: 20 }, () => routine.move);
    const exactly = catchUpFor({
      rules: { apply: () => routine.after } as never,
      start: routine.after,
      moves,
      geometry,
      speed: 1,
      reducedMotion: false,
    });
    expect(exactly.active).toBe(false);
    const over = catchUpFor({
      rules: { apply: () => routine.after } as never,
      start: routine.after,
      moves: [...moves, routine.move],
      geometry,
      speed: 1,
      reducedMotion: false,
    });
    expect(over.active).toBe(true);
  });
});

describe('Conversion at 1×', () => {
  it('A spectated conversion with motion waits 300 + 800 + 500', () => {
    expect(
      spectatedStepGapMs({ step: convertStep(), geometry, speed: 1, reducedMotion: false }),
    ).toBe(1600);
  });
});
