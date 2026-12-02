/**
 * docs/spec/event-pacing/event-pacing.core.feature — one it() per scenario.
 * Pure helpers and server-rendered markup only; no DOM.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import { describe, expect, it } from 'vitest';
import { resolveEvents } from '@conquarrow/rules-core';
import { applyMovesSequentially } from '../src/botPlayback';
import { stepPlaybackGapMs, spectatedStepGapMs } from '../src/conversionPlayback';
import { catchUpFor, CATCH_UP_SPEED, CATCH_UP_THRESHOLD_MS, effectiveSpeed } from '../src/fx/catchUp';
import { captionText, seatNames } from '../src/fx/caption';
import { presentSteps, type FxOverlay } from '../src/fx/present';
import { scaleOverlays, tier1SettleMs } from '../src/fx/plan';
import { presentPlayback, type PlaybackFxRefs } from '../src/fx/playbackFx';
import { createSkipControl, skipOffer } from '../src/fx/skip';
import { FX_OFFSET_MS } from '../src/fx/timing';
import { DEFAULT_PREFS } from '../src/prefs';
import { playbackOpts, recorder, stubRules, threeMoves, openingState } from './botPlayback.support';
import {
  A,
  B,
  bLand,
  closureStep,
  convertStep,
  cutStep,
  geometry,
  heavyCombatStep,
  inside,
  labels,
  letters,
  lightCombatStep,
  routineStep,
} from './event-pacing.support';

const one = <K extends FxOverlay['kind']>(
  overlays: readonly FxOverlay[],
  kind: K,
): Extract<FxOverlay, { kind: K }> => {
  const found = overlays.filter((o): o is Extract<FxOverlay, { kind: K }> => o.kind === kind);
  expect(found).toHaveLength(1);
  const [first] = found;
  if (first === undefined) throw new Error(`no ${kind}`);
  return first;
};

const present = (s: ReturnType<typeof routineStep>): readonly FxOverlay[] =>
  presentSteps([s], { geometry, seq: 0 });

export const refsFor = (over: Partial<PlaybackFxRefs> = {}): PlaybackFxRefs => ({
  prefs: { current: DEFAULT_PREFS },
  catchUp: { current: { active: false } },
  skip: createSkipControl(),
  spectated: () => false,
  labelOf: letters,
  ...over,
});

describe('Rule: Major beats are longer, routine beats are not', () => {
  it('A fight plays for 560 ms, a heavy one for 720 ms', () => {
    expect(one(present(lightCombatStep()), 'combat').durationMs).toBe(560);
    const heavy = one(present(heavyCombatStep()), 'combat');
    expect(heavy.heavy).toBe(true);
    expect(heavy.durationMs).toBe(720);
  });

  it("A closure's pulse, fill and freshness keep their causal order", () => {
    const overlays = present(closureStep());
    const pulse = one(overlays, 'loopPulse');
    const fill = one(overlays, 'captureFill');
    const fresh = one(overlays, 'captureFresh');
    expect([pulse.offsetMs, pulse.durationMs]).toEqual([40, 520]);
    expect([fill.offsetMs, fill.durationMs]).toEqual([280, 560]);
    expect(fresh.offsetMs).toBe(500);
  });

  it('A routine step keeps its old timing', () => {
    const overlays = present(routineStep());
    expect(one(overlays, 'advance').durationMs).toBe(220);
    expect(one(overlays, 'trailLaid').durationMs).toBe(200);
  });
});

describe('Rule: Spectated playback waits for the beat', () => {
  it("The gap after a spectated fight covers the fight", () => {
    const s = heavyCombatStep();
    const settle = tier1SettleMs(present(s));
    expect(settle).toBe(720);
    const gap = spectatedStepGapMs({ step: s, geometry, speed: 1, reducedMotion: false });
    expect(gap).toBe(settle);
  });

  it('A spectated routine step keeps the ordinary gap', () => {
    expect(
      spectatedStepGapMs({ step: routineStep(), geometry, speed: 1, reducedMotion: false }),
    ).toBe(400);
  });

  it('The conversion gap scales with speed', () => {
    expect(
      stepPlaybackGapMs({ spectated: true, converted: true, reducedMotion: false, speed: 2 }),
    ).toBe(800);
    expect(
      spectatedStepGapMs({ step: convertStep(), geometry, speed: 2, reducedMotion: false }),
    ).toBe(800);
  });
});

describe("Rule: The speed slider scales a spectated step's effects", () => {
  it('At 2× every offset, duration and cell delay halves', () => {
    const base = present(closureStep());
    const scaled = scaleOverlays(base, 2);
    expect(scaled).toHaveLength(base.length);
    base.forEach((o, i) => {
      const s = scaled[i];
      expect(s?.id).toBe(o.id);
      expect(s?.offsetMs).toBe(Math.round(o.offsetMs / 2));
      expect(s?.durationMs).toBe(Math.round(o.durationMs / 2));
      if ('cells' in o && s !== undefined && 'cells' in s) {
        expect(s.cells.map((c) => c.delayMs)).toEqual(o.cells.map((c) => Math.round(c.delayMs / 2)));
      }
    });
    const viaRefs = presentPlayback([closureStep()], { geometry, seq: 0 }, refsFor({
      prefs: { current: { autoFocus: true, playbackSpeed: 2 } },
      spectated: () => true,
    }));
    expect(viaRefs.filter((o) => o.kind !== 'caption')).toEqual(scaled);
  });

  it("The human's own step plays at 1×", () => {
    const own = presentPlayback([closureStep()], { geometry, seq: 0 }, refsFor({
      prefs: { current: { autoFocus: true, playbackSpeed: 2 } },
      spectated: () => false,
    }));
    expect(own.filter((o) => o.kind !== 'caption')).toEqual(present(closureStep()));
  });
});

describe('Rule: The fill reveals new territory', () => {
  it('Captured empty ground is held empty until the fill arrives', () => {
    const overlays = present(closureStep());
    const hold = one(overlays, 'territoryHold');
    const fill = one(overlays, 'captureFill');
    const cell = hold.cells.find((c) => c.arrow === inside);
    expect(cell?.look).toEqual({ kind: 'empty' });
    const fillCell = fill.cells.find((c) => c.arrow === inside);
    expect(hold.offsetMs + (cell?.delayMs ?? -1) + hold.durationMs).toBe(
      fill.offsetMs + (fillCell?.delayMs ?? -2),
    );
    expect(hold.durationMs).toBe(FX_OFFSET_MS.captureFill);
  });

  it("Ground taken from another seat is held in that seat's colour", () => {
    const hold = one(present(closureStep()), 'territoryHold');
    expect(hold.cells.find((c) => c.arrow === bLand)?.look).toEqual({ kind: 'territory', player: B });
  });
});

describe('Rule: One caption names the major event', () => {
  const caption = (s: ReturnType<typeof cutStep>, labelOf = letters): string | undefined =>
    captionText(resolveEvents(s), seatNames(s.before.players, labelOf));

  it('A cut is captioned with both seats', () => {
    expect(caption(cutStep(A, B))).toBe("A cut B's trail");
  });

  it('A closure is captioned with its size', () => {
    const s = closureStep();
    const claimed = resolveEvents(s).find((e) => e.kind === 'enclosureClosed');
    expect(claimed?.kind === 'enclosureClosed' ? claimed.claimed.length : 0).toBe(5);
    expect(caption(s)).toBe('A closed a loop: 5 tiles');
  });

  it('A caption uses the seat labels', () => {
    expect(caption(cutStep(A, B), labels({ A: 'you', B: 'Ada' }))).toBe("You cut Ada's trail");
  });
});

describe('Rule: A burst can be skipped', () => {
  it('Skip applies the rest of the burst at once', async () => {
    const start = openingState();
    const moves = threeMoves();
    const plain = recorder();
    const { rules: r1 } = stubRules();
    const end1 = await applyMovesSequentially(r1, start, moves, playbackOpts(plain));

    const rec = recorder();
    const { rules, applyCalls } = stubRules();
    const skip = createSkipControl();
    const hooks: number[] = [];
    const end = await applyMovesSequentially(rules, start, moves, {
      ...playbackOpts(rec),
      skip,
      beforeApply: (_m, index) => {
        hooks.push(index);
        return Promise.resolve();
      },
      sleep: (ms) => {
        skip.request('burst');
        return rec.sleep(ms);
      },
    });
    expect(rec.sleeps).toEqual([400]);
    expect(hooks).toEqual([0]);
    expect(rec.applied.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(applyCalls.map((c) => c.move)).toEqual([...moves]);
    expect(end).toEqual(end1);
  });

  it('The Skip control shows only while a burst plays', () => {
    const off = { active: false };
    expect(skipOffer({ replaying: false, localPlayback: false, catchUp: off })).toBeUndefined();
    expect(skipOffer({ replaying: true, localPlayback: false, catchUp: off })).toEqual({
      label: 'Skip',
      mode: 'burst',
    });
  });
});

describe('Rule: A long catch-up plays faster', () => {
  it('A catch-up over 8 seconds plays at 2×', () => {
    // The stub lands every move on the fight's `after`: the first step is the
    // fight (720 ms), every later one changes nothing (400 ms). 720 + 19 × 400 > 8000.
    const fight = heavyCombatStep();
    const moves = Array.from({ length: 20 }, () => fight.move);
    const catchUp = catchUpFor({
      rules: { apply: () => fight.after } as never,
      start: fight.before,
      moves,
      geometry,
      speed: 1,
      reducedMotion: false,
    });
    expect(CATCH_UP_THRESHOLD_MS).toBe(8000);
    expect(catchUp.active).toBe(true);
    expect(effectiveSpeed(1, catchUp)).toBe(CATCH_UP_SPEED);
    expect(CATCH_UP_SPEED).toBe(2);
    expect(skipOffer({ replaying: true, localPlayback: false, catchUp })).toEqual({
      label: 'Skip to my turn',
      mode: 'toMyTurn',
    });
  });
});
