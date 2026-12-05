import { describe, expect, it } from 'vitest';
import { GestureRecognizer } from '../src/gesture/GestureRecognizer';
import { buildHand, placeHand, jitter, type PoseName } from '../src/sim/SyntheticHand';
import { mulberry32 } from '../src/core/math';
import type { TrackedHand } from '../src/core/types';
import { ASPECT } from './helpers';

const tracked = (landmarks: TrackedHand['landmarks']): TrackedHand => ({
  id: 1, handedness: 'Right', status: 'tracked', landmarks, confidence: 1, firstSeen: 0, lastSeen: 0,
});
const classify = (lm: TrackedHand['landmarks']) => new GestureRecognizer().analyze([tracked(lm)], ASPECT, 0)[0];

const EXPECT: Array<[PoseName, string]> = [
  ['open_palm', 'open_palm'], ['closed_fist', 'closed_fist'], ['thumb_up', 'thumb_up'],
  ['victory', 'victory'], ['finger_heart', 'finger_heart'], ['pinch', 'pinch'],
];

describe('GestureRecognizer (geometry)', () => {
  for (const [pose, id] of EXPECT) {
    it(`${pose} → ${id}`, () => {
      const a = classify(placeHand(buildHand(pose), { x: 0.5, y: 0.5, size: 0.25 }));
      expect(a.top.id).toBe(id);
      expect(a.top.score).toBeGreaterThan(0.7);
    });
  }

  it('is invariant to hand size, position and in-plane tilt (non-directional poses)', () => {
    for (const pose of ['open_palm', 'closed_fist', 'victory', 'pinch'] as PoseName[]) {
      for (const size of [0.12, 0.35]) for (const rot of [-0.5, 0.5]) for (const hand of ['Left', 'Right'] as const) {
        const a = classify(placeHand(buildHand(pose), { x: 0.3, y: 0.6, size, rotation: rot, handedness: hand }));
        expect(a.top.id, `${pose} size=${size} rot=${rot} ${hand}`).toBe(pose);
      }
    }
  });

  it('survives landmark jitter (2% of frame) in ≥90% of samples', () => {
    const rng = mulberry32(7);
    for (const [pose, id] of EXPECT) {
      let ok = 0;
      for (let k = 0; k < 50; k++) {
        const lm = jitter(placeHand(buildHand(pose), { x: 0.5, y: 0.5, size: 0.3 }), 0.004, rng);
        if (classify(lm).top.id === id) ok++;
      }
      expect(ok, pose).toBeGreaterThanOrEqual(45);
    }
  });

  it('relaxed / pointing hands do not trigger discrete gestures', () => {
    for (const pose of ['relaxed', 'point'] as PoseName[]) {
      const a = classify(placeHand(buildHand(pose), { x: 0.5, y: 0.5, size: 0.25 }));
      const discrete = Object.entries(a.scores).filter(([k]) => k !== 'pinch');
      for (const [k, v] of discrete) expect(v, `${pose}:${k}`).toBeLessThan(0.5);
    }
  });

  it('pinch: monotonic distance; engages only when open, sustains when closed', () => {
    let prev = -1;
    for (const gap of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const a = classify(placeHand(buildHand({ curl: [0, 0.12, 1, 1, 1], pinchGap: gap }), { x: 0.5, y: 0.5, size: 0.25 }));
      expect(a.features.pinchDistance).toBeGreaterThan(prev);
      expect(a.sustain.pinch, `sustain gap ${gap}`).toBeGreaterThan(0.6);
      if (gap >= 0.5) expect(a.scores.pinch, `engage gap ${gap}`).toBeGreaterThan(0.6);
      if (gap >= 0.5) expect(a.scores.finger_heart).toBeLessThan(0.3);
      prev = a.features.pinchDistance;
    }
  });

  it('finger heart is recognised in realistic variants (no crossing, loose fingers, tilt)', () => {
    const variants = [
      // thumb pressed on index tip instead of crossing its middle segment
      { curl: [0, 0.6, 1, 1, 1] as [number, number, number, number, number], pinchGap: 0.05 },
      // other fingers only partly folded
      { curl: [0, 0.62, 0.75, 0.8, 0.8] as [number, number, number, number, number], heart: true },
      { curl: [0, 0.75, 1, 1, 1] as [number, number, number, number, number], heart: true },
    ];
    for (const [i, v] of variants.entries()) {
      for (const rot of [-0.4, 0, 0.4]) for (const handedness of ['Left', 'Right'] as const) {
        const a = classify(placeHand(buildHand(v), { x: 0.5, y: 0.5, size: 0.25, rotation: rot, handedness }));
        expect(a.top.id, `variant ${i} rot ${rot} ${handedness}`).toBe('finger_heart');
        expect(a.scores.finger_heart).toBeGreaterThan(0.68);
        expect(a.scores.pinch).toBeLessThan(0.3); // closed start never engages pinch
      }
    }
  });

  it('canned MediaPipe category can only boost, never veto', () => {
    const lm = placeHand(buildHand('victory'), { x: 0.5, y: 0.5, size: 0.25 });
    const r = new GestureRecognizer();
    const a = r.analyze([{ ...tracked(lm), canned: { name: 'None', score: 0.9 } }], ASPECT, 0)[0];
    expect(a.scores.victory).toBeGreaterThan(0.9);
  });
});

describe('Swipe detection', () => {
  it('detects a fast horizontal swipe and its direction, ignores slow drift', () => {
    const r = new GestureRecognizer();
    const swipes: string[] = [];
    for (let i = 0; i < 12; i++) {
      const lm = placeHand(buildHand('open_palm'), { x: 0.25 + i * 0.05, y: 0.5, size: 0.25 }); // 1.5 widths/s
      const a = r.analyze([tracked(lm)], ASPECT, i * 33)[0];
      if (a.swipe) swipes.push(a.swipe);
    }
    expect(swipes).toEqual(['right']);

    const r2 = new GestureRecognizer();
    let any = false;
    for (let i = 0; i < 60; i++) {
      const lm = placeHand(buildHand('open_palm'), { x: 0.7 - i * 0.004, y: 0.5, size: 0.25 }); // slow
      any ||= !!r2.analyze([tracked(lm)], ASPECT, i * 33)[0].swipe;
    }
    expect(any).toBe(false);
  });
});
