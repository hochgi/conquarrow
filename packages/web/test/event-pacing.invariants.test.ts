/**
 * docs/spec/event-pacing/event-pacing.md — Invariants 1–12, one it() each.
 * Swept over every fixture and the slider's speeds.
 */

import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import { applyMovesSequentially } from '../src/botPlayback';
import { spectatedStepGapMs, stepPlaybackGapMs } from '../src/conversionPlayback';
import { catchUpFor, effectiveSpeed } from '../src/fx/catchUp';
import { captionText, seatNames } from '../src/fx/caption';
import { presentSteps, type FxOverlay } from '../src/fx/present';
import { scaleOverlays, tier1SettleMs } from '../src/fx/plan';
import { createSkipControl } from '../src/fx/skip';
import { FX_MS, tierOf } from '../src/fx/timing';
import { groupTiming } from '../src/spectate';
import { openingState, playbackOpts, recorder, stubRules, threeMoves } from './botPlayback.support';
import {
  allSteps,
  closureStep,
  geometry,
  heavyCombatStep,
  routineStep,
  SPEEDS,
} from './event-pacing.support';

const present = (s: ReturnType<typeof routineStep>): readonly FxOverlay[] =>
  presentSteps([s], { geometry, seq: 0 });

const TIER1_KINDS = ['combat', 'combatHeavy', 'closed', 'captured', 'captureFresh', 'lost', 'cut', 'vanish'] as const;
const TIER3_KINDS = ['moved', 'trailLaid', 'refused', 'turn'] as const;

describe('event-pacing invariants', () => {
  it('1. Every tier-1 duration shall be longer than every tier-3 duration.', () => {
    const minTier1 = Math.min(...TIER1_KINDS.map((k) => FX_MS[k]));
    const maxTier3 = Math.max(...TIER3_KINDS.map((k) => FX_MS[k]));
    expect(minTier1).toBeGreaterThan(maxTier3);
    expect(tierOf('territoryHold')).toBe(1);
    expect(tierOf('caption')).toBe(2);
  });

  it('2. Scaling at speed 1 shall leave every overlay unchanged; at any speed it keeps kinds, ids, order and offset order.', () => {
    for (const s of allSteps()) {
      const base = present(s);
      expect(scaleOverlays(base, 1)).toEqual(base);
      for (const speed of SPEEDS) {
        const scaled = scaleOverlays(base, speed);
        expect(scaled.map((o) => [o.kind, o.id])).toEqual(base.map((o) => [o.kind, o.id]));
        for (let i = 0; i < base.length; i += 1) {
          for (let j = 0; j < base.length; j += 1) {
            const bi = base[i]?.offsetMs ?? 0;
            const bj = base[j]?.offsetMs ?? 0;
            const si = scaled[i]?.offsetMs ?? 0;
            const sj = scaled[j]?.offsetMs ?? 0;
            if (bi <= bj) expect(si).toBeLessThanOrEqual(sj);
          }
        }
      }
    }
  });

  it('3. The tier-1 settle of a scaled set equals the scaled tier-1 settle, within rounding.', () => {
    for (const s of allSteps()) {
      const base = present(s);
      for (const speed of SPEEDS) {
        const scaled = tier1SettleMs(scaleOverlays(base, speed));
        expect(Math.abs(scaled - tier1SettleMs(base) / speed)).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it("4. While spectated with motion on, the gap after a step is at least that step's tier-1 settle.", () => {
    for (const s of allSteps()) {
      for (const speed of SPEEDS) {
        const gap = spectatedStepGapMs({ step: s, geometry, speed, reducedMotion: false });
        expect(gap).toBeGreaterThanOrEqual(tier1SettleMs(scaleOverlays(present(s), speed)));
      }
    }
  });

  it('5. The gap after a spectated step is never shorter than the ordinary scaled gap.', () => {
    for (const s of allSteps()) {
      for (const speed of SPEEDS) {
        for (const reducedMotion of [false, true]) {
          const gap = spectatedStepGapMs({ step: s, geometry, speed, reducedMotion });
          expect(gap).toBeGreaterThanOrEqual(groupTiming({ speed, boundary: false, reducedMotion }).gapMs);
        }
      }
    }
    for (const speed of SPEEDS) {
      expect(
        stepPlaybackGapMs({ spectated: true, converted: false, reducedMotion: false, speed }),
      ).toBe(groupTiming({ speed, boundary: false, reducedMotion: false }).gapMs);
    }
  });

  it('6. A batch’s step offsets are non-decreasing in step order.', () => {
    const steps = allSteps();
    const overlays = presentSteps(steps, { geometry, seq: 0 });
    // Overlays come out step by step; the first overlay of each step carries its start.
    const firsts: number[] = [];
    let at = 0;
    for (const s of steps) {
      const own = present(s);
      const first = overlays[at];
      const own0 = own[0];
      if (first !== undefined && own0 !== undefined) firsts.push(first.offsetMs - own0.offsetMs);
      at += own.length;
    }
    for (let i = 1; i < firsts.length; i += 1) {
      expect(firsts[i] ?? 0).toBeGreaterThanOrEqual(firsts[i - 1] ?? 0);
    }
  });

  it('7. A territory hold cell ends exactly when the same cell’s capture fill starts.', () => {
    for (const speed of SPEEDS) {
      const overlays = scaleOverlays(present(closureStep()), speed);
      const hold = overlays.find((o): o is Extract<FxOverlay, { kind: 'territoryHold' }> => o.kind === 'territoryHold');
      const fill = overlays.find((o): o is Extract<FxOverlay, { kind: 'captureFill' }> => o.kind === 'captureFill');
      expect(hold?.cells.length).toBeGreaterThan(0);
      for (const cell of hold?.cells ?? []) {
        const f = fill?.cells.find((c) => c.arrow === cell.arrow);
        expect((hold?.offsetMs ?? 0) + cell.delayMs + (hold?.durationMs ?? 0)).toBe(
          (fill?.offsetMs ?? -1) + (f?.delayMs ?? -1),
        );
      }
    }
  });

  it('8. A territory hold never covers a cell that holds a group in after.', () => {
    for (const s of allSteps()) {
      for (const o of present(s)) {
        if (o.kind !== 'territoryHold') continue;
        for (const cell of o.cells) expect(s.after.groups.has(cell.arrow)).toBe(false);
      }
    }
  });

  it('9. Skip gives the same final state and the same applied moves, in order, as the unskipped burst.', async () => {
    const moves = threeMoves();
    for (let at = 0; at <= moves.length; at += 1) {
      const plain = recorder();
      const { rules: r1, applyCalls: c1 } = stubRules();
      const end1 = await applyMovesSequentially(r1, openingState(), moves, playbackOpts(plain));
      const rec = recorder();
      const { rules, applyCalls } = stubRules();
      const skip = createSkipControl();
      if (at === 0) skip.request('burst');
      let sleeps = 0;
      const end = await applyMovesSequentially(rules, openingState(), moves, {
        ...playbackOpts(rec),
        skip,
        sleep: (ms) => {
          sleeps += 1;
          if (sleeps === at) skip.request('burst');
          return rec.sleep(ms);
        },
      });
      expect(end).toEqual(end1);
      expect(applyCalls.map((c) => c.move)).toEqual(c1.map((c) => c.move));
      expect(rec.applied.map((e) => e.index)).toEqual(plain.applied.map((e) => e.index));
    }
  });

  it('10. A caption names seats only through the injected label function.', () => {
    for (const s of allSteps()) {
      const events: readonly GameEvent[] = resolveEvents(s);
      const text = captionText(events, seatNames(s.before.players, (l) => `<${l}>`));
      if (text === undefined) continue;
      expect(text).toMatch(/<[ABC]>/);
      expect(text.replace(/<[ABC]>/g, '')).not.toMatch(/\b[ABC]\b/);
    }
  });

  it('11. Catch-up speed is never lower than the chosen speed.', () => {
    for (const speed of [...SPEEDS, 0.1, 9]) {
      for (const active of [false, true]) {
        expect(effectiveSpeed(speed, { active })).toBeGreaterThanOrEqual(Math.min(3, Math.max(0.5, speed)));
      }
    }
  });

  it('12. Equal inputs give equal overlays, gaps, captions and catch-up results.', () => {
    for (const s of allSteps()) {
      expect(present(s)).toEqual(present(s));
      expect(spectatedStepGapMs({ step: s, geometry, speed: 1.75, reducedMotion: false })).toBe(
        spectatedStepGapMs({ step: s, geometry, speed: 1.75, reducedMotion: false }),
      );
      const names = seatNames(s.before.players, (l) => l);
      expect(captionText(resolveEvents(s), names)).toBe(captionText(resolveEvents(s), names));
    }
    const fight = heavyCombatStep();
    const args = {
      rules: { apply: () => fight.after } as never,
      start: fight.before,
      moves: Array.from({ length: 12 }, () => fight.move),
      geometry,
      speed: 1,
      reducedMotion: false,
    };
    expect(catchUpFor(args)).toEqual(catchUpFor(args));
  });
});
