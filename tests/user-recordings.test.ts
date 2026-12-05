// Regression tests on a user's own webcam recordings (landmarks only),
// captured with the in-app recorder (debug mode, R key).
// The recordings are personal data and are NOT committed to the public
// repository (see .gitignore): when they are absent these tests are skipped.
import { describe, expect, it } from 'vitest';
import { GestureRecognizer } from '../src/gesture/GestureRecognizer';
import type { RawHand, TrackedHand } from '../src/core/types';
import { Pipeline } from './helpers';

type Rec = Array<{ t: number; aspect: number; hands: RawHand[] }>;
// glob: resolves to {} when the files are not present (no import error)
const files = import.meta.glob<Rec>('./fixtures/user-*.json', { eager: true, import: 'default' });
const heart = files['./fixtures/user-finger-heart.json'] ?? null;
const palm = files['./fixtures/user-open-palm.json'] ?? null;

const score = (rec: Rec) => rec.map((f) => {
  const h = f.hands[0];
  const th: TrackedHand = { id: 1, handedness: h.handedness, status: 'tracked', landmarks: h.landmarks, confidence: 1, canned: h.canned, firstSeen: 0, lastSeen: 0 };
  return new GestureRecognizer().analyze([th], f.aspect, 0)[0];
});

describe.skipIf(!heart || !palm)('user webcam recordings (local only)', () => {
  it('finger heart: every frame scores as heart, never as a pinch start', () => {
    for (const a of score(heart!)) {
      expect(a.top.id).toBe('finger_heart');
      expect(a.scores.finger_heart).toBeGreaterThan(0.68);
      expect(a.scores.pinch).toBeLessThan(0.2);
    }
  });
  it('finger heart: the live pipeline fires the heart exactly once', () => {
    const p = new Pipeline();
    for (const f of heart!) p.step(f.hands);
    const ev = p.events();
    expect(ev.filter((e) => e.type === 'pinch-start')).toHaveLength(0);
    expect(ev.filter((e) => e.type === 'gesture').map((e) => (e as { id: string }).id)).toEqual(['finger_heart']);
  });
  it('open palm recording never looks like a heart', () => {
    for (const a of score(palm!)) expect(a.scores.finger_heart).toBeLessThan(0.2);
  });
});
