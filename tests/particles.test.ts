import { describe, expect, it } from 'vitest';
import { ParticleEngine } from '../src/particles/ParticleEngine';
import { ShapeGenerator } from '../src/particles/ShapeGenerator';

const N = 20000;
const shapes = new ShapeGenerator(N);

function run(e: ParticleEngine, seconds: number, dt = 1 / 60) {
  let maxStep = 0;
  for (let s = 0; s < seconds; s += dt) {
    const before = e.positions.slice(0, e.activeCount * 3);
    e.update(dt);
    for (let i = 0; i < before.length; i += 3) {
      const d = Math.hypot(e.positions[i] - before[i], e.positions[i + 1] - before[i + 1], e.positions[i + 2] - before[i + 2]);
      if (d > maxStep) maxStep = d;
    }
  }
  return maxStep;
}

describe('ShapeGenerator', () => {
  it('generates every registered shape with finite data and full count', () => {
    for (const def of shapes.list()) {
      const s = shapes.get(def.id);
      expect(s.positions.length).toBe(N * 3);
      expect(s.positions.every(Number.isFinite)).toBe(true);
      expect(s.colors.every(Number.isFinite)).toBe(true);
      let maxR = 0;
      for (let i = 0; i < N * 3; i += 3) maxR = Math.max(maxR, Math.hypot(s.positions[i], s.positions[i + 1], s.positions[i + 2]));
      expect(maxR, def.id).toBeLessThan(8);
    }
  });
  it('tree has a gold star at the top', () => {
    const s = shapes.get('tree');
    let top = 0, gold = 0;
    for (let i = 0; i < N; i++) if (s.positions[i * 3 + 1] > 3.2) { top++; if (s.colors[i * 3] > 0.9 && s.colors[i * 3 + 2] < 0.9) gold++; }
    expect(top).toBeGreaterThan(N * 0.02);
    expect(gold / top).toBeGreaterThan(0.4);
  });
  it('cycles through shapes for swipes', () => {
    expect(shapes.next('tree', 1)).toBe('star');
    expect(shapes.next('tree', -1)).toBe('saturn');
  });
});

describe('ParticleEngine', () => {
  it('morphs continuously (no teleports) and converges onto the shape', () => {
    const e = new ParticleEngine(N);
    e.setShape(shapes.get('tree'));
    run(e, 5);
    expect(e.meanError()).toBeLessThan(0.15);
    e.setShape(shapes.get('galaxy'));
    const maxStep = run(e, 5);
    // max speed 24 u/s at 60 fps → ≤ 0.4 u per frame, i.e. motion, not a jump
    expect(maxStep).toBeLessThanOrEqual(0.41);
    expect(e.meanError()).toBeLessThan(0.15);
  });
  it('morph is staggered: halfway through, the cloud is partially formed', () => {
    const e = new ParticleEngine(N);
    e.setShape(shapes.get('tree'));
    run(e, 5);
    e.setShape(shapes.get('heart'));
    const start = e.meanError();
    run(e, 1.0);
    const mid = e.meanError();
    expect(mid).toBeLessThan(start);
    expect(mid).toBeGreaterThan(0.2);
  });
  it('explodes outward and re-forms the tree on demand', () => {
    const e = new ParticleEngine(N);
    e.setShape(shapes.get('tree'));
    run(e, 4);
    const radius = () => { let s = 0; for (let i = 0; i < N * 3; i += 3) s += Math.hypot(e.positions[i], e.positions[i + 1], e.positions[i + 2]); return s / N; };
    const r0 = radius();
    e.explode();
    run(e, 2);
    expect(radius()).toBeGreaterThan(r0 * 2);
    e.setShape(shapes.get('tree'), { staggerFrom: 'height' });
    run(e, 5);
    expect(e.meanError()).toBeLessThan(0.2);
  });
  it('a repulsive field pushes nearby particles away', () => {
    const e = new ParticleEngine(N);
    e.setShape(shapes.get('star'));
    run(e, 4);
    const near = () => { let c = 0; for (let i = 0; i < N * 3; i += 3) if (Math.hypot(e.positions[i], e.positions[i + 1] - 0.2, e.positions[i + 2]) < 1) c++; return c; };
    const before = near();
    e.fields = [{ x: 0, y: 0.2, z: 0, radius: 2, strength: 60, vx: 0, vy: 0, vz: 0 }];
    run(e, 1);
    expect(near()).toBeLessThan(before * 0.5);
  });
  it('stays numerically stable with huge dt spikes', () => {
    const e = new ParticleEngine(N);
    e.setShape(shapes.get('tree'));
    for (let i = 0; i < 50; i++) e.update(i % 10 === 0 ? 2.0 : 1 / 60);
    expect(e.positions.every(Number.isFinite)).toBe(true);
  });
  it('50k particles update within a 60 fps budget on this machine', () => {
    const big = new ParticleEngine(50000);
    big.setShape(new ShapeGenerator(50000).get('tree'));
    big.fields = [{ x: 0, y: 0, z: 0, radius: 2, strength: 20, vx: 1, vy: 0, vz: 0 }];
    for (let i = 0; i < 20; i++) big.update(1 / 60);
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) big.update(1 / 60);
    const ms = (performance.now() - t0) / 60;
    console.log(`[perf] 50k particle update: ${ms.toFixed(2)} ms/frame`);
    expect(ms).toBeLessThan(8);
  });
});
