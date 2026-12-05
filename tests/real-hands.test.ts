// Regression tests on REAL MediaPipe output (captured from the public
// MediaPipe sample photos via scripts/capture-fixtures.mjs).
import { describe, expect, it } from 'vitest';
import fx from './fixtures/real-hands.json';
import { GestureRecognizer } from '../src/gesture/GestureRecognizer';
import type { RawHand, TrackedHand } from '../src/core/types';

type Fixture = { aspect: number; hands: RawHand[] };
const F = fx as unknown as Record<string, Fixture>;
const analyze = (name: string, withCanned: boolean) => {
  const r = new GestureRecognizer();
  const hands: TrackedHand[] = F[name].hands.map((h, i) => ({
    id: i + 1, handedness: h.handedness, status: 'tracked', landmarks: h.landmarks, confidence: 1,
    canned: withCanned ? h.canned : undefined, firstSeen: 0, lastSeen: 0,
  }));
  return r.analyze(hands, F[name].aspect, 0);
};

describe('real MediaPipe landmarks', () => {
  for (const withCanned of [false, true]) {
    const tag = withCanned ? 'geometry + canned' : 'geometry only';
    it(`victory photo → victory (${tag})`, () => {
      const [a] = analyze('victory', withCanned);
      expect(a.top.id).toBe('victory');
      expect(a.top.score).toBeGreaterThan(0.68);
    });
    it(`thumbs-up photo → thumb_up (${tag})`, () => {
      const [a] = analyze('thumbs_up', withCanned);
      expect(a.top.id).toBe('thumb_up');
      expect(a.top.score).toBeGreaterThan(0.68);
    });
    it(`pointing photo → no discrete gesture (${tag})`, () => {
      const [a] = analyze('pointing_up', withCanned);
      for (const [k, v] of Object.entries(a.scores)) if (k !== 'pinch') expect(v, k).toBeLessThan(0.5);
    });
    it(`relaxed two-hand photo → no discrete gesture (${tag})`, () => {
      for (const a of analyze('two_hands', withCanned)) {
        for (const [k, v] of Object.entries(a.scores)) expect(v, k).toBeLessThan(0.6);
      }
    });
  }
});
