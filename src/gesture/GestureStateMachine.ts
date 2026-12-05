import type { ControlMode, ControlState, GestureEvent, HandAnalysis } from '../core/types';
import { dist2 } from '../core/math';
import type { GestureRecognizer } from './GestureRecognizer';

export interface StateMachineConfig {
  enterThreshold: number;
  exitThreshold: number;
  /** a new gesture may pre-empt the active one only with this margin */
  preemptMargin: number;
  defaultHoldMs: number;
  minHoldFrames: number;
  releaseMs: number;
  cooldownMs: number;
  pinchEnter: number;
  pinchExit: number;
  pinchReleaseMs: number;
  twoHandOpenness: number;
  twoHandExitOpenness: number;
  twoHandEngageMs: number;
  /** discrete gestures are ignored right after a continuous control ends */
  postContinuousLockMs: number;
  swipeLockMs: number;
}

export const DEFAULT_SM_CONFIG: StateMachineConfig = {
  enterThreshold: 0.68,
  exitThreshold: 0.42,
  preemptMargin: 0.15,
  defaultHoldMs: 220,
  minHoldFrames: 4,
  releaseMs: 180,
  cooldownMs: 450,
  pinchEnter: 0.66,
  pinchExit: 0.38,
  pinchReleaseMs: 200,
  twoHandOpenness: 0.6,
  twoHandExitOpenness: 0.35,
  twoHandEngageMs: 260,
  postContinuousLockMs: 380,
  swipeLockMs: 550,
};

interface Timer {
  since: number;
  frames: number;
}

/**
 * Arbitrates everything the hands do into one unambiguous control state.
 *
 * Priority (highest first):   two-hand  >  pinch  >  swipe  >  discrete pose
 *
 * Continuous controls suppress discrete gestures entirely, discrete gestures
 * need confidence ≥ enter for holdMs AND minHoldFrames, they stay active
 * until confidence < exit for releaseMs (hysteresis), and every trigger is
 * followed by a cooldown.
 */
export class GestureStateMachine {
  cfg: StateMachineConfig;
  private mode: ControlMode = 'idle';
  private active: { id: string; lowSince: number | null } | null = null;
  private candidate: { id: string; timer: Timer; score: number } | null = null;
  private cooldownUntil = 0;
  private lockedUntil = 0;
  private pinch = { handId: null as number | null, timer: null as Timer | null, lowSince: null as number | null, start: 0, distance: 0 };
  private twoHand = { timer: null as Timer | null, lowSince: null as number | null, start: 0, distance: 0 };
  private primaryHandId: number | null = null;
  private now = 0;

  constructor(private recognizer: GestureRecognizer, cfg: Partial<StateMachineConfig> = {}) {
    this.cfg = { ...DEFAULT_SM_CONFIG, ...cfg };
  }

  update(hands: HandAnalysis[], t: number, aspect: number): ControlState {
    const events: GestureEvent[] = [];
    const cfg = this.cfg;
    this.now = t;

    if (hands.length === 0) {
      // Hand gone past the smoother's grace period: release everything,
      // but keep the scene as it is (no shape change on loss).
      this.endPinch(events, t);
      this.endTwoHand(events, t);
      this.active = null;
      this.candidate = null;
      this.mode = 'idle';
      this.primaryHandId = null;
      return this.snapshot(events);
    }

    // ── 1. two-hand spatial control ────────────────────────────────────
    const pair = hands.length >= 2 ? [hands[0], hands[1]] : null;
    const handDist = pair
      ? dist2(
          { x: pair[0].features.palm.x * aspect, y: pair[0].features.palm.y },
          { x: pair[1].features.palm.x * aspect, y: pair[1].features.palm.y },
        )
      : 0;
    if (this.mode === 'two_hand') {
      const minOpen = pair ? Math.min(pair[0].features.openness, pair[1].features.openness) : 0;
      if (!pair || minOpen < cfg.twoHandExitOpenness) {
        this.twoHand.lowSince ??= t;
        if (!pair || t - this.twoHand.lowSince > cfg.releaseMs) this.endTwoHand(events, t);
      } else {
        this.twoHand.lowSince = null;
      }
      if (pair) this.twoHand.distance = handDist;
    } else if (pair && pair.every((h) => h.status === 'tracked' && h.features.openness > cfg.twoHandOpenness)) {
      this.twoHand.timer = this.advance(this.twoHand.timer, t);
      if (this.held(this.twoHand.timer, t, cfg.twoHandEngageMs)) {
        this.endPinch(events, t);
        this.mode = 'two_hand';
        this.twoHand.start = handDist;
        this.twoHand.distance = handDist;
        this.twoHand.lowSince = null;
        this.candidate = null;
        events.push({ type: 'twohand-start' });
      }
    } else {
      this.twoHand.timer = null;
    }

    // ── 2. pinch (one-hand continuous) ─────────────────────────────────
    if (this.mode === 'pinch') {
      const h = hands.find((x) => x.handId === this.pinch.handId);
      if (!h) {
        this.endPinch(events, t);
      } else {
        this.pinch.distance = h.features.pinchDistance;
        if ((h.sustain.pinch ?? 0) < cfg.pinchExit) {
          this.pinch.lowSince ??= t;
          if (t - this.pinch.lowSince > cfg.pinchReleaseMs) this.endPinch(events, t);
        } else {
          this.pinch.lowSince = null;
        }
      }
    } else if (this.mode !== 'two_hand') {
      const best = hands
        .filter((h) => h.status === 'tracked')
        .sort((a, b) => (b.scores.pinch ?? 0) - (a.scores.pinch ?? 0))[0];
      if (best && (best.scores.pinch ?? 0) >= cfg.pinchEnter && best.scores.pinch >= best.top.score - 0.05) {
        if (this.pinch.handId !== best.handId) this.pinch.timer = null;
        this.pinch.handId = best.handId;
        this.pinch.timer = this.advance(this.pinch.timer, t);
        const hold = this.recognizer.definition('pinch')?.holdMs ?? 150;
        if (this.held(this.pinch.timer, t, hold)) {
          this.mode = 'pinch';
          this.pinch.start = best.features.pinchDistance;
          this.pinch.distance = best.features.pinchDistance;
          this.pinch.lowSince = null;
          this.candidate = null;
          events.push({ type: 'pinch-start', handId: best.handId });
        }
      } else {
        this.pinch.timer = null;
      }
    }

    if (this.mode === 'pinch' || this.mode === 'two_hand') {
      this.primaryHandId = this.mode === 'pinch' ? this.pinch.handId : hands[0].handId;
      return this.snapshot(events);
    }
    this.mode = 'free';
    // Two open hands are about to engage spatial control: hold discrete poses back.
    if (this.twoHand.timer) {
      this.candidate = null;
      this.primaryHandId = hands[0].handId;
      return this.snapshot(events);
    }

    // ── 3. swipe ───────────────────────────────────────────────────────
    const swiper = hands.find((h) => h.swipe);
    if (swiper?.swipe && t >= this.lockedUntil) {
      events.push({ type: 'swipe', direction: swiper.swipe, handId: swiper.handId });
      this.lockedUntil = t + cfg.swipeLockMs;
      this.candidate = null;
      this.primaryHandId = swiper.handId;
      return this.snapshot(events);
    }

    // ── 4. discrete poses ──────────────────────────────────────────────
    const discrete = this.recognizer.definitions.filter((d) => d.kind === 'discrete');
    let primary: HandAnalysis | null = null;
    let best = { id: '', score: 0 };
    for (const h of hands) {
      for (const d of discrete) {
        const s = h.scores[d.id] ?? 0;
        if (s > best.score) {
          best = { id: d.id, score: s };
          primary = h;
        }
      }
    }
    this.primaryHandId = primary?.handId ?? hands[0].handId;

    // hysteresis on the active gesture
    if (this.active) {
      const s = Math.max(...hands.map((h) => h.scores[this.active!.id] ?? 0));
      if (s >= cfg.exitThreshold) this.active.lowSince = null;
      else {
        this.active.lowSince ??= t;
        if (t - this.active.lowSince > cfg.releaseMs) this.active = null;
      }
    }

    const locked = t < this.lockedUntil;
    const activeScore = this.active
      ? Math.max(...hands.map((h) => h.scores[this.active!.id] ?? 0))
      : 0;
    const eligible =
      !locked &&
      best.score >= cfg.enterThreshold &&
      best.id !== this.active?.id &&
      (!this.active || best.score > activeScore + cfg.preemptMargin) &&
      primary?.status === 'tracked';

    if (eligible && primary) {
      if (this.candidate?.id !== best.id) {
        this.candidate = { id: best.id, timer: { since: t, frames: 0 }, score: best.score };
      }
      this.candidate.timer.frames++;
      this.candidate.score = best.score;
      const hold = this.recognizer.definition(best.id)?.holdMs ?? cfg.defaultHoldMs;
      if (this.held(this.candidate.timer, t, hold) && t >= this.cooldownUntil) {
        this.active = { id: best.id, lowSince: null };
        this.cooldownUntil = t + cfg.cooldownMs;
        events.push({ type: 'gesture', id: best.id, confidence: best.score, handId: primary.handId });
        this.candidate = null;
      }
    } else if (!this.candidate || best.id !== this.candidate.id || best.score < cfg.exitThreshold) {
      this.candidate = null;
    }
    return this.snapshot(events);
  }

  private advance(timer: Timer | null, t: number): Timer {
    if (!timer) return { since: t, frames: 1 };
    timer.frames++;
    return timer;
  }

  private held(timer: Timer | null, t: number, holdMs: number) {
    return !!timer && t - timer.since >= holdMs && timer.frames >= this.cfg.minHoldFrames;
  }

  private endPinch(events: GestureEvent[], t: number) {
    if (this.mode === 'pinch') {
      events.push({ type: 'pinch-end', handId: this.pinch.handId ?? -1 });
      this.lockedUntil = Math.max(this.lockedUntil, t + this.cfg.postContinuousLockMs);
      this.mode = 'free';
    }
    this.pinch.handId = null;
    this.pinch.timer = null;
    this.pinch.lowSince = null;
  }

  private endTwoHand(events: GestureEvent[], t: number) {
    if (this.mode === 'two_hand') {
      events.push({ type: 'twohand-end' });
      this.lockedUntil = Math.max(this.lockedUntil, t + this.cfg.postContinuousLockMs);
      this.mode = 'free';
    }
    this.twoHand.timer = null;
    this.twoHand.lowSince = null;
  }

  private snapshot(events: GestureEvent[]): ControlState {
    const hold = this.candidate
      ? this.recognizer.definition(this.candidate.id)?.holdMs ?? this.cfg.defaultHoldMs
      : 1;
    return {
      mode: this.mode,
      events,
      activeGesture: this.active?.id ?? null,
      candidate: this.candidate
        ? {
            id: this.candidate.id,
            score: this.candidate.score,
            progress: Math.min(1, (this.now - this.candidate.timer.since) / hold),
          }
        : null,
      primaryHandId: this.primaryHandId,
      pinch: {
        active: this.mode === 'pinch',
        distance: this.pinch.distance,
        startDistance: this.pinch.start,
        handId: this.pinch.handId,
      },
      twoHand: {
        active: this.mode === 'two_hand',
        distance: this.twoHand.distance,
        startDistance: this.twoHand.start,
      },
      lockedUntil: this.lockedUntil,
    };
  }

  reset() {
    this.mode = 'idle';
    this.active = null;
    this.candidate = null;
    this.pinch = { handId: null, timer: null, lowSince: null, start: 0, distance: 0 };
    this.twoHand = { timer: null, lowSince: null, start: 0, distance: 0 };
  }
}
