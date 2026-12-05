import type { Handedness, RawHand, TrackedHand, TrackingFrame, Vec3 } from '../core/types';
import { dist2 } from '../core/math';
import { LANDMARK_FILTER, OneEuroFilter, type OneEuroParams } from './OneEuroFilter';

interface Slot {
  id: number;
  handedness: Handedness;
  /** running vote, >0 means Right */
  handVote: number;
  filters: OneEuroFilter[];
  landmarks: Vec3[];
  confidence: number;
  canned?: { name: string; score: number };
  firstSeen: number;
  lastSeen: number;
}

export interface SmootherOptions {
  /** keep a lost hand alive ("coasting") this long, ms */
  graceMs: number;
  /** a hand re-acquired after this gap restarts its filters (no lerp from stale pose) */
  resetAfterMs: number;
  /** max wrist travel (display units) to treat a detection as the same hand */
  matchRadius: number;
  filter: OneEuroParams;
}

const DEFAULTS: SmootherOptions = {
  graceMs: 350,
  resetAfterMs: 200,
  matchRadius: 0.28,
  filter: LANDMARK_FILTER,
};

/**
 * Gives every hand a stable identity across frames, smooths its 21 landmarks
 * with One Euro filters, stabilises the left/right label, and keeps a hand
 * "coasting" for a short grace period when the detector drops it.
 */
export class HandSmoother {
  private slots: Slot[] = [];
  private nextId = 1;
  readonly opts: SmootherOptions;

  constructor(opts: Partial<SmootherOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  update(frame: TrackingFrame): TrackedHand[] {
    const t = frame.timestamp;
    const tSec = t / 1000;
    const unmatched = new Set(this.slots);
    const assignments: Array<[Slot | null, RawHand]> = [];

    // Greedy nearest-wrist matching, preferring the same handedness label.
    const pairs: Array<{ slot: Slot; hand: RawHand; cost: number }> = [];
    for (const hand of frame.hands) {
      for (const slot of this.slots) {
        const d = dist2(hand.landmarks[0], slot.landmarks[0]);
        if (d > this.opts.matchRadius) continue;
        pairs.push({ slot, hand, cost: d + (slot.handedness === hand.handedness ? 0 : 0.12) });
      }
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const usedHands = new Set<RawHand>();
    for (const p of pairs) {
      if (!unmatched.has(p.slot) || usedHands.has(p.hand)) continue;
      unmatched.delete(p.slot);
      usedHands.add(p.hand);
      assignments.push([p.slot, p.hand]);
    }
    for (const hand of frame.hands) if (!usedHands.has(hand)) assignments.push([null, hand]);

    for (const [existing, hand] of assignments) {
      let slot = existing;
      if (!slot) {
        slot = {
          id: this.nextId++,
          handedness: hand.handedness,
          handVote: hand.handedness === 'Right' ? 2 : -2,
          filters: Array.from({ length: 63 }, () => new OneEuroFilter(this.opts.filter)),
          landmarks: hand.landmarks.map((p) => ({ ...p })),
          confidence: hand.handednessScore,
          firstSeen: t,
          lastSeen: t,
        };
        this.slots.push(slot);
      } else if (t - slot.lastSeen > this.opts.resetAfterMs) {
        slot.filters.forEach((f) => f.reset());
      }
      // Hysteresis on the left/right label: flips need sustained evidence.
      const vote = (hand.handedness === 'Right' ? 1 : -1) * hand.handednessScore;
      slot.handVote = Math.max(-3, Math.min(3, slot.handVote + vote));
      if (slot.handVote > 1.5) slot.handedness = 'Right';
      else if (slot.handVote < -1.5) slot.handedness = 'Left';

      for (let i = 0; i < 21; i++) {
        const src = hand.landmarks[i];
        const f = slot.filters;
        slot.landmarks[i] = {
          x: f[i * 3].filter(src.x, tSec),
          y: f[i * 3 + 1].filter(src.y, tSec),
          z: f[i * 3 + 2].filter(src.z, tSec),
        };
      }
      slot.confidence = hand.handednessScore;
      slot.canned = hand.canned;
      slot.lastSeen = t;
    }

    // Expire hands that have been gone longer than the grace period.
    this.slots = this.slots.filter((s) => t - s.lastSeen <= this.opts.graceMs);

    return this.slots.map((s) => {
      const coasting = s.lastSeen < t;
      const age = t - s.lastSeen;
      return {
        id: s.id,
        handedness: s.handedness,
        status: coasting ? 'coasting' : 'tracked',
        landmarks: s.landmarks,
        confidence: coasting ? s.confidence * (1 - age / this.opts.graceMs) : s.confidence,
        canned: coasting ? undefined : s.canned,
        firstSeen: s.firstSeen,
        lastSeen: s.lastSeen,
      };
    });
  }

  reset() {
    this.slots = [];
  }
}
