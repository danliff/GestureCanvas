import { describe, expect, it } from 'vitest';
import { Pipeline, hand } from './helpers';
import { syntheticRawHand, buildHand, placeHand } from '../src/sim/SyntheticHand';
import { mulberry32 } from '../src/core/math';

const gestureEvents = (p: Pipeline) => p.events().filter((e) => e.type === 'gesture').map((e) => (e as { id: string }).id);

describe('GestureStateMachine', () => {
  it('requires the pose to be held before firing, then fires exactly once', () => {
    const p = new Pipeline();
    p.hold([hand('victory')], 120);
    expect(gestureEvents(p)).toEqual([]); // too short
    p.hold([hand('victory')], 1500);
    expect(gestureEvents(p)).toEqual(['victory']);
  });

  it('single-frame misdetections never trigger', () => {
    const p = new Pipeline();
    for (let i = 0; i < 60; i++) p.step([hand(i % 5 === 0 ? 'thumb_up' : 'relaxed')]);
    expect(gestureEvents(p)).toEqual([]);
  });

  it('hysteresis: brief dips below threshold do not release/re-fire', () => {
    const p = new Pipeline();
    p.hold([hand('victory')], 600);
    for (let i = 0; i < 10; i++) { p.step([hand('victory')]); p.step([hand('relaxed')]); }
    p.hold([hand('victory')], 600);
    expect(gestureEvents(p)).toEqual(['victory']);
  });

  it('sequential gestures each fire once in order', () => {
    const p = new Pipeline();
    for (const g of ['closed_fist', 'thumb_up', 'victory', 'finger_heart', 'open_palm'] as const) {
      p.hold([hand(g)], 800);
      p.hold([hand('relaxed')], 300);
    }
    expect(gestureEvents(p)).toEqual(['closed_fist', 'thumb_up', 'victory', 'finger_heart', 'open_palm']);
  });

  it('pinch is continuous, tracks distance, and suppresses discrete gestures', () => {
    const p = new Pipeline();
    const pinch = (gap: number) => syntheticRawHand({ curl: [0, 0.12, 1, 1, 1], pinchGap: gap }, { x: 0.5, y: 0.5, size: 0.25 });
    p.hold([pinch(0.5)], 400);
    expect(p.log.at(-1)!.mode).toBe('pinch');
    const d0 = p.log.at(-1)!.pinch.distance;
    // close the caliper all the way down (passes through heart-like shapes)
    for (let g = 0.5; g >= 0.05; g -= 0.03) p.step([pinch(g)]);
    p.hold([pinch(0.05)], 300);
    expect(p.log.at(-1)!.mode).toBe('pinch');
    expect(p.log.at(-1)!.pinch.distance).toBeLessThan(d0);
    expect(gestureEvents(p)).toEqual([]);
    expect(p.events().map((e) => e.type)).toContain('pinch-start');
  });

  it('a finger heart made from a touching start fires heart, never pinch', () => {
    const p = new Pipeline();
    p.hold([hand('relaxed')], 300);
    p.hold([syntheticRawHand({ curl: [0, 0.6, 1, 1, 1], pinchGap: 0.05 }, { x: 0.5, y: 0.5, size: 0.25 })], 900);
    expect(p.events().map((e) => e.type)).not.toContain('pinch-start');
    expect(gestureEvents(p)).toEqual(['finger_heart']);
  });

  it('two-hand mode beats single-hand gestures and reports hand distance', () => {
    const p = new Pipeline();
    let x = 0.15;
    p.hold(() => {
      x = Math.min(0.3, x + 0.002);
      return [
        syntheticRawHand('open_palm', { x: 0.5 - x, y: 0.5, size: 0.2, handedness: 'Left' }),
        syntheticRawHand('open_palm', { x: 0.5 + x, y: 0.5, size: 0.2, handedness: 'Right' }),
      ];
    }, 2000);
    const last = p.log.at(-1)!;
    expect(last.mode).toBe('two_hand');
    expect(last.twoHand.distance).toBeGreaterThan(last.twoHand.startDistance);
    expect(gestureEvents(p)).toEqual([]);
  });

  it('a swipe fires once and does not leak into pose gestures', () => {
    const p = new Pipeline();
    p.hold([hand('relaxed', { x: 0.2 })], 300);
    for (let i = 0; i < 10; i++) p.step([hand('open_palm', { x: 0.2 + i * 0.06 })]);
    p.hold([hand('relaxed', { x: 0.8 })], 400);
    const ev = p.events();
    expect(ev.filter((e) => e.type === 'swipe')).toHaveLength(1);
    expect(ev.find((e) => e.type === 'swipe')).toMatchObject({ direction: 'right' });
    expect(gestureEvents(p)).toEqual([]);
  });

  it('brief hand loss (< grace) keeps continuous control; long loss releases it cleanly', () => {
    const p = new Pipeline();
    const pinch = syntheticRawHand({ curl: [0, 0.12, 1, 1, 1], pinchGap: 0.5 }, { x: 0.5, y: 0.5, size: 0.25 });
    p.hold([pinch], 400);
    expect(p.log.at(-1)!.mode).toBe('pinch');
    p.hold([], 200); // dropout shorter than grace
    expect(p.log.at(-1)!.mode).toBe('pinch');
    p.hold([pinch], 200);
    expect(p.log.at(-1)!.mode).toBe('pinch');
    p.hold([], 800);
    expect(p.log.at(-1)!.mode).toBe('idle');
    expect(p.events().filter((e) => e.type === 'pinch-start')).toHaveLength(1);
    expect(p.events().filter((e) => e.type === 'pinch-end')).toHaveLength(1);
  });

  it('noisy real-world-like stream of an open palm fires exactly once', () => {
    const p = new Pipeline();
    const rng = mulberry32(3);
    for (let i = 0; i < 90; i++) {
      const lm = placeHand(buildHand('open_palm'), { x: 0.5 + (rng() - 0.5) * 0.01, y: 0.5, size: 0.25 })
        .map((q) => ({ x: q.x + (rng() - 0.5) * 0.008, y: q.y + (rng() - 0.5) * 0.008, z: q.z }));
      p.step(rng() < 0.08 ? [] : [{ handedness: 'Right', handednessScore: 0.9, landmarks: lm }]);
    }
    expect(gestureEvents(p)).toEqual(['open_palm']);
  });
});
