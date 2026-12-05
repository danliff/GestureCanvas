import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from '../src/tracking/OneEuroFilter';
import { mulberry32 } from '../src/core/math';

describe('OneEuroFilter', () => {
  it('suppresses jitter on a static signal', () => {
    const f = new OneEuroFilter();
    const rng = mulberry32(1);
    let rawVar = 0, outVar = 0;
    for (let i = 0; i < 300; i++) {
      const raw = 0.5 + (rng() - 0.5) * 0.01;
      const out = f.filter(raw, i / 30);
      if (i > 30) { rawVar += (raw - 0.5) ** 2; outVar += (out - 0.5) ** 2; }
    }
    expect(outVar).toBeLessThan(rawVar * 0.2);
  });
  it('follows fast motion with little lag', () => {
    const f = new OneEuroFilter();
    let out = 0;
    for (let i = 0; i <= 15; i++) out = f.filter(i * 0.05, i / 30); // 1.5 units/s ramp
    expect(Math.abs(out - 0.75)).toBeLessThan(0.06);
  });
});
