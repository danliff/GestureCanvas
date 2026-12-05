import type { HandAnalysis, HandFeatures, TrackedHand } from '../core/types';
import { computeStaticFeatures } from './HandFeatures';
import { DEFAULT_GESTURES, type GestureDefinition } from './GestureDefinitions';

export interface SwipeOptions {
  windowMs: number;
  minDistance: number; // display widths
  minSpeed: number; // display widths / s
  maxSlope: number; // |dy| / |dx|
  refractoryMs: number;
}

const SWIPE: SwipeOptions = {
  windowMs: 320,
  minDistance: 0.2,
  minSpeed: 1.1,
  maxSlope: 0.6,
  refractoryMs: 650,
};

interface HandHistory {
  samples: Array<{ t: number; x: number; y: number }>;
  vx: number;
  vy: number;
  lastT: number;
  refractoryUntil: number;
}

/**
 * Per-hand classification. Static geometry gives a score for every
 * registered gesture; temporal history gives velocity and swipe events.
 * MediaPipe's canned classifier can only *boost* a geometric score.
 */
export class GestureRecognizer {
  private defs: GestureDefinition[] = [...DEFAULT_GESTURES];
  private history = new Map<number, HandHistory>();
  swipe: SwipeOptions = { ...SWIPE };

  register(def: GestureDefinition) {
    this.defs = this.defs.filter((d) => d.id !== def.id).concat(def);
  }

  get definitions(): readonly GestureDefinition[] {
    return this.defs;
  }

  definition(id: string) {
    return this.defs.find((d) => d.id === id);
  }

  analyze(hands: TrackedHand[], aspect: number, t: number): HandAnalysis[] {
    const alive = new Set(hands.map((h) => h.id));
    for (const id of this.history.keys()) if (!alive.has(id)) this.history.delete(id);
    return hands.map((h) => this.analyzeHand(h, aspect, t));
  }

  private analyzeHand(hand: TrackedHand, aspect: number, t: number): HandAnalysis {
    const s = computeStaticFeatures(hand.landmarks, aspect);
    let hist = this.history.get(hand.id);
    if (!hist) {
      hist = { samples: [], vx: 0, vy: 0, lastT: t, refractoryUntil: 0 };
      this.history.set(hand.id, hist);
    }

    // Velocity (EMA of finite differences) from the smoothed palm centre.
    let swipe: 'left' | 'right' | undefined;
    if (hand.status === 'tracked') {
      const prev = hist.samples[hist.samples.length - 1];
      if (prev && t > prev.t) {
        const dt = (t - prev.t) / 1000;
        const a = Math.min(1, dt * 18);
        hist.vx += ((s.palm.x - prev.x) / dt - hist.vx) * a;
        hist.vy += ((s.palm.y - prev.y) / dt - hist.vy) * a;
      }
      hist.samples.push({ t, x: s.palm.x, y: s.palm.y });
      while (hist.samples.length && t - hist.samples[0].t > this.swipe.windowMs) hist.samples.shift();
      swipe = this.detectSwipe(hist, t);
    } else {
      // Coasting: decay velocity, never start a swipe from stale data.
      hist.vx *= 0.8;
      hist.vy *= 0.8;
    }
    hist.lastT = t;

    const features: HandFeatures = {
      ...s,
      velocity: { x: hist.vx, y: hist.vy },
      speed: Math.hypot(hist.vx, hist.vy),
      direction: Math.atan2(hist.vy, hist.vx),
    };

    const scores: Record<string, number> = {};
    const sustain: Record<string, number> = {};
    let top = { id: 'none', score: 0 };
    for (const def of this.defs) {
      let score = def.evaluate(features);
      if (def.canned && hand.canned?.name === def.canned) {
        score = Math.max(score, 0.5 * score + 0.5 * hand.canned.score);
      }
      // Fast motion blurs landmarks: discount static poses while moving fast.
      score *= 1 - Math.min(0.5, Math.max(0, features.speed - 0.8) * 0.5);
      scores[def.id] = score;
      if (def.kind === 'continuous') sustain[def.id] = def.sustain ? def.sustain(features) : score;
      if (score > top.score) top = { id: def.id, score };
    }

    return {
      handId: hand.id,
      handedness: hand.handedness,
      status: hand.status,
      features,
      scores,
      sustain,
      top,
      swipe,
    };
  }

  private detectSwipe(h: HandHistory, t: number): 'left' | 'right' | undefined {
    if (t < h.refractoryUntil || h.samples.length < 3) return undefined;
    const first = h.samples[0];
    const last = h.samples[h.samples.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0.05) return undefined;
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    if (Math.abs(dx) < this.swipe.minDistance) return undefined;
    if (Math.abs(dx) / dt < this.swipe.minSpeed) return undefined;
    if (Math.abs(dy) > Math.abs(dx) * this.swipe.maxSlope) return undefined;
    h.refractoryUntil = t + this.swipe.refractoryMs;
    h.samples = [last];
    return dx > 0 ? 'right' : 'left';
  }

  reset() {
    this.history.clear();
  }
}
