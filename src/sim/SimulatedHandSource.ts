import type { Handedness, TrackingFrame } from '../core/types';
import { POSES, syntheticRawHand, type PoseName } from './SyntheticHand';

interface SimHand {
  pose: PoseName;
  x: number;
  y: number;
  size: number;
  handedness: Handedness;
  pinchGap?: number;
}

/**
 * A fake tracking source that emits synthetic landmarks at ~30 Hz through
 * the exact same pipeline as the camera. Drive it with the mouse in
 * "simulated hand" mode, or from scripts (e2e tests) via window.__app.sim.
 */
export class SimulatedHandSource {
  hands: SimHand[] = [];
  private timer = 0;
  private listeners = new Set<(f: TrackingFrame) => void>();
  /** drop frames with this probability (robustness testing) */
  dropRate = 0;
  jitter = 0.002;
  running = false;

  onFrame(fn: (f: TrackingFrame) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start(hz = 30) {
    if (this.running) return;
    this.running = true;
    this.timer = window.setInterval(() => this.emit(), 1000 / hz);
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
  }

  setHand(index: number, h: Partial<SimHand>) {
    const base: SimHand = this.hands[index] ?? { pose: 'relaxed', x: 0.5, y: 0.55, size: 0.22, handedness: index === 0 ? 'Right' : 'Left' };
    this.hands[index] = { ...base, ...h };
  }

  setPose(pose: PoseName, index = 0) {
    this.setHand(index, { pose });
  }

  clear() {
    this.hands = [];
  }

  private emit() {
    const hands = Math.random() < this.dropRate ? [] : this.hands.map((h) => {
      const params = h.pinchGap !== undefined && h.pose === 'pinch' ? { ...POSES.pinch, pinchGap: h.pinchGap } : h.pose;
      const raw = syntheticRawHand(params, { x: h.x, y: h.y, size: h.size, handedness: h.handedness });
      raw.landmarks = raw.landmarks.map((p) => ({
        x: p.x + (Math.random() - 0.5) * this.jitter,
        y: p.y + (Math.random() - 0.5) * this.jitter,
        z: p.z,
      }));
      return raw;
    });
    const frame: TrackingFrame = { timestamp: performance.now(), hands, inferenceMs: 0, source: 'simulated', aspect: 4 / 3 };
    this.listeners.forEach((fn) => fn(frame));
  }

  dispose() {
    this.stop();
    this.listeners.clear();
  }
}
