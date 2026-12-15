/**
 * Spawner bands (§7): which band a radius falls in, and the clamping around it.
 * Band edges and values are read from `SPAWNER_BANDS`, never restated here.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_CONFIG,
  SPAWNER_BANDS,
  bandAtRadius,
  densityAtRadius,
  forceAtRadius,
} from '../src/index';

const R = DEFAULT_MATCH_CONFIG.R;

describe('SPAWNER_BANDS', () => {
  it('is a non-empty gradient ordered by ascending outer radius, ending open', () => {
    expect(SPAWNER_BANDS.length).toBeGreaterThan(0);
    for (let k = 1; k < SPAWNER_BANDS.length; k += 1) {
      const previous = SPAWNER_BANDS[k - 1];
      const band = SPAWNER_BANDS[k];
      expect(band?.upTo).toBeGreaterThan(previous?.upTo ?? Number.POSITIVE_INFINITY);
    }
    expect(SPAWNER_BANDS[SPAWNER_BANDS.length - 1]?.upTo).toBe(Number.POSITIVE_INFINITY);
  });

  it('keeps force and density positive proper fractions', () => {
    for (const { force, density } of SPAWNER_BANDS) {
      for (const share of [force, density]) {
        expect(share.num).toBeGreaterThan(0);
        expect(share.den).toBeGreaterThanOrEqual(share.num);
      }
    }
  });
});

describe('bandAtRadius', () => {
  it('returns the first band whose inclusive outer radius reaches r', () => {
    for (let r = 0; r <= R; r += 1) {
      const expected = SPAWNER_BANDS.find((band) => r <= band.upTo);
      expect(bandAtRadius(r, R)).toBe(expected);
    }
  });

  it('puts a radius exactly on a band edge in that band, and the next radius in the next', () => {
    for (let k = 0; k < SPAWNER_BANDS.length - 1; k += 1) {
      const band = SPAWNER_BANDS[k];
      const next = SPAWNER_BANDS[k + 1];
      if (band === undefined || next === undefined || band.upTo >= R) continue;
      expect(bandAtRadius(band.upTo, R)).toBe(band);
      expect(bandAtRadius(band.upTo + 1, R)).toBe(next);
    }
  });

  it('clamps a negative radius to the centre band', () => {
    expect(bandAtRadius(-3, R)).toBe(bandAtRadius(0, R));
  });

  it('clamps a radius beyond R to the band at R', () => {
    expect(bandAtRadius(R + 40, R)).toBe(bandAtRadius(R, R));
    // A small cutoff stops the gradient early: nothing past R is read.
    expect(bandAtRadius(50, 1)).toBe(bandAtRadius(1, 1));
    expect(bandAtRadius(50, 1)).toBe(SPAWNER_BANDS[0]);
  });

  it('treats a negative cutoff as zero, so every radius is the centre band', () => {
    expect(bandAtRadius(5, -2)).toBe(SPAWNER_BANDS[0]);
  });

  it('truncates fractional radii and cutoffs toward zero', () => {
    for (let r = 0; r < R; r += 1) {
      expect(bandAtRadius(r + 0.9, R)).toBe(bandAtRadius(r, R));
    }
    expect(bandAtRadius(R + 0.9, R + 0.9)).toBe(bandAtRadius(R, R));
    expect(bandAtRadius(-0.9, R)).toBe(bandAtRadius(0, R));
  });

  it('reads a radius or cutoff that is not a number as the rim band', () => {
    const rim = SPAWNER_BANDS[SPAWNER_BANDS.length - 1];
    expect(bandAtRadius(Number.NaN, R)).toBe(rim);
    expect(bandAtRadius(2, Number.NaN)).toBe(rim);
  });

  it('reaches the last band when the cutoff is far out', () => {
    expect(bandAtRadius(10_000, 10_000)).toBe(SPAWNER_BANDS[SPAWNER_BANDS.length - 1]);
  });
});

describe('forceAtRadius and densityAtRadius', () => {
  it('read the force and density of the band at r', () => {
    for (let r = 0; r <= R; r += 1) {
      expect(forceAtRadius(r, R)).toBe(bandAtRadius(r, R).force);
      expect(densityAtRadius(r, R)).toBe(bandAtRadius(r, R).density);
    }
  });

  it('is weakest at the rim and strongest at the centre (fast spawners where the fighting is)', () => {
    const centre = forceAtRadius(0, R);
    const rim = forceAtRadius(R, R);
    expect(centre.num * rim.den).toBeGreaterThan(rim.num * centre.den);
    const denseCentre = densityAtRadius(0, R);
    const denseRim = densityAtRadius(R, R);
    expect(denseCentre.num * denseRim.den).toBeGreaterThan(denseRim.num * denseCentre.den);
  });
});
