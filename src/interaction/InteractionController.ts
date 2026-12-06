import * as THREE from 'three';
import type { ControlState, GestureEvent, HandAnalysis, TrackedHand, TrackingFrame } from '../core/types';
import { clamp, damp } from '../core/math';
import { HandSmoother } from '../tracking/HandSmoother';
import { GestureRecognizer } from '../gesture/GestureRecognizer';
import { GestureStateMachine } from '../gesture/GestureStateMachine';
import { CircleDetector, type CircleResult } from '../gesture/CircleDetector';
import type { ForceField, ParticleEngine } from '../particles/ParticleEngine';
import type { ShapeGenerator } from '../particles/ShapeGenerator';
import type { ShaderRenderer } from '../render/ShaderRenderer';

export type Action = (ctx: ActionContext) => void;
export interface ActionContext {
  controller: InteractionController;
  hand?: HandAnalysis;
}

export interface UIEvent {
  kind: 'gesture' | 'shape' | 'mode' | 'info' | 'circle' | 'wish' | 'wish_hover' | 'wish_tap';
  /** stable id for translation / tutorial matching (shape id, gesture id…) */
  id?: string;
  label: string;
  icon?: string;
  /** for circle events: the circle detection result */
  circle?: CircleResult;
  /** normalised screen position for wish hover events */
  position?: { x: number; y: number };
}

interface FieldState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  strength: number;
  radius: number;
  seen: boolean;
}

/**
 * The glue layer. Tracking frames arrive at camera rate (~30 Hz) and update
 * *targets*; the render loop (60 Hz+) eases the live values toward those
 * targets, so camera and display frame rates never have to match.
 */
export class InteractionController {
  readonly smoother = new HandSmoother();
  readonly recognizer = new GestureRecognizer();
  readonly sm = new GestureStateMachine(this.recognizer);
  readonly circleDetector = new CircleDetector();

  /** gesture id → action; extend or override freely */
  readonly bindings = new Map<string, Action>();

  // latest pipeline output (read by debug panel / preview)
  hands: TrackedHand[] = [];
  analyses: HandAnalysis[] = [];
  control: ControlState | null = null;
  lastFrame: TrackingFrame | null = null;
  trackingSource: 'camera' | 'simulated' | 'none' = 'none';
  /** current circle detection result (for trail rendering) */
  circleResult: CircleResult | null = null;
  /** wish mode active flag */
  wishModeActive = false;

  // continuous targets (set at tracking rate) and live values (render rate)
  scaleTarget = 1;
  scale = 1;
  spreadTarget = 1;
  yaw = 0;
  yawVelocity = 0;
  pitchTarget = 0;
  pitch = 0;
  autoRotate = 0.12;
  private pinchStartScale = 1;
  private twoHandStartSpread = 1;

  private fields = new Map<number, FieldState>();
  private mouseField: { x: number; y: number; active: boolean } = { x: 0, y: 0, active: false };
  private listeners = new Set<(e: UIEvent) => void>();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(
    readonly engine: ParticleEngine,
    readonly renderer: ShaderRenderer,
    readonly shapes: ShapeGenerator,
  ) {
    const shape = (id: string) => () => this.setShape(id);
    this.bindings.set('closed_fist', () => {
      this.spreadTarget = 1;
      this.setShape('tree', 'height');
    });
    this.bindings.set('thumb_up', shape('star'));
    this.bindings.set('finger_heart', shape('heart'));
    this.bindings.set('victory', shape('galaxy'));
    this.bindings.set('open_palm', ({ hand }) => this.explode(hand));
    this.bindings.set('fingers_crossed', () => {
      this.emitUI({ kind: 'wish', id: 'wish', label: 'Wish Mode', icon: '🤞' });
    });
  }

  onUIEvent(fn: (e: UIEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitUI(e: UIEvent) {
    this.listeners.forEach((fn) => fn(e));
  }

  // ── actions ───────────────────────────────────────────────────────────
  setShape(id: string, stagger: 'random' | 'height' = 'random') {
    if (!this.shapes.has(id)) return;
    this.engine.setShape(this.shapes.get(id), { staggerFrom: stagger });
    const def = this.shapes.list().find((d) => d.id === id);
    this.emitUI({ kind: 'shape', id, label: def?.label ?? id });
  }

  cycleShape(step: 1 | -1) {
    this.setShape(this.shapes.next(this.engine.shapeId || 'tree', step));
  }

  explode(hand?: HandAnalysis) {
    let origin = { x: 0, y: 0, z: 0 };
    if (hand) {
      const w = this.renderer.screenToWorld(hand.features.palm.x, hand.features.palm.y, this.tmp);
      this.renderer.model.updateMatrixWorld();
      const l = this.renderer.model.worldToLocal(w);
      origin = { x: l.x * 0.5, y: l.y * 0.5, z: 0 };
    }
    this.engine.explode(origin);
    this.emitUI({ kind: 'shape', id: 'exploded', label: 'Supernova' });
  }

  /** Explode from a display-normalized screen point (double-tap / double-click). */
  explodeAtScreen(x: number, y: number) {
    const w = this.renderer.screenToWorld(x, y, this.tmp);
    this.renderer.model.updateMatrixWorld();
    const l = this.renderer.model.worldToLocal(w);
    this.engine.explode({ x: l.x * 0.5, y: l.y * 0.5, z: 0 });
    this.emitUI({ kind: 'shape', id: 'exploded', label: 'Supernova' });
  }

  /** Multiply the model scale (two-finger pinch on touch screens). */
  pinchZoom(startScale: number, ratio: number) {
    this.scaleTarget = clamp(startScale * ratio, 0.35, 2.6);
  }

  /** Fire a gesture's action directly (dock buttons / keyboard / tests). */
  triggerGesture(id: string, hand?: HandAnalysis) {
    const action = this.bindings.get(id);
    if (!action) return false;
    const def = this.recognizer.definition(id);
    this.emitUI({ kind: 'gesture', id, label: def?.label ?? id, icon: def?.icon });
    action({ controller: this, hand });
    return true;
  }

  // ── tracking-rate path ───────────────────────────────────────────────
  onTrackingFrame(frame: TrackingFrame) {
    this.lastFrame = frame;
    this.trackingSource = frame.source;
    this.hands = this.smoother.update(frame);
    this.analyses = this.recognizer.analyze(this.hands, frame.aspect, frame.timestamp);
    this.control = this.sm.update(this.analyses, frame.timestamp, frame.aspect);
    for (const e of this.control.events) this.handleEvent(e);
    this.updateContinuous(frame);
    this.updateCircleDetection(frame);
  }

  private updateCircleDetection(frame: TrackingFrame) {
    // in wish mode: track index fingertip for gift hover instead of circle detection
    if (this.wishModeActive) {
      this.circleResult = null;
      for (const a of this.analyses) {
        if (a.status !== 'tracked') continue;
        const hand = this.hands.find((h) => h.id === a.handId);
        if (hand) {
          const tip = hand.landmarks[8];
          this.emitUI({ kind: 'wish_hover', label: '', position: { x: tip.x, y: tip.y } });
          break;
        }
      }
      return;
    }
    // find a hand with index extended and other fingers mostly curled (pointing gesture)
    let tip: { x: number; y: number; z: number } | null = null;
    for (const a of this.analyses) {
      if (a.status !== 'tracked') continue;
      const ext = a.features.extension;
      // index extended, middle/ring/pinky mostly curled
      if (ext[1] > 0.6 && ext[2] < 0.5 && ext[3] < 0.5 && ext[4] < 0.5) {
        // use the raw index tip landmark (landmark 8)
        const hand = this.hands.find((h) => h.id === a.handId);
        if (hand) {
          tip = hand.landmarks[8];
          break;
        }
      }
    }
    const result = this.circleDetector.update(tip, frame.timestamp);
    this.circleResult = result;
    if (result && result.progress >= 1) {
      this.emitUI({ kind: 'circle', id: 'circle_complete', label: 'Circle', icon: '⭕', circle: result });
    }
  }

  private handleEvent(e: GestureEvent) {
    const hand = 'handId' in e ? this.analyses.find((a) => a.handId === e.handId) : undefined;
    switch (e.type) {
      case 'gesture':
        this.triggerGesture(e.id, hand);
        break;
      case 'swipe':
        this.emitUI({ kind: 'gesture', id: `swipe.${e.direction}`, label: e.direction === 'right' ? 'Swipe →' : '← Swipe', icon: '👋' });
        this.cycleShape(e.direction === 'right' ? 1 : -1);
        break;
      case 'pinch-start':
        if (this.wishModeActive) {
          this.emitUI({ kind: 'wish_tap', label: 'Gift tap', icon: '🎁' });
        } else {
          this.pinchStartScale = this.scaleTarget;
          this.emitUI({ kind: 'mode', id: 'pinch', label: 'Pinch · scale', icon: '🤏' });
        }
        break;
      case 'twohand-start':
        this.twoHandStartSpread = this.spreadTarget;
        this.emitUI({ kind: 'mode', id: 'twohand', label: 'Two hands · space', icon: '🙌' });
        break;
      case 'pinch-end':
      case 'twohand-end':
        break;
    }
  }

  private updateContinuous(frame: TrackingFrame) {
    const c = this.control!;
    if (c.pinch.active) {
      const d = c.pinch.distance, d0 = c.pinch.startDistance;
      this.scaleTarget = clamp(this.pinchStartScale * Math.exp(1.5 * (d - d0)), 0.35, 2.6);
    }
    if (c.twoHand.active && c.twoHand.startDistance > 0.02) {
      const ratio = c.twoHand.distance / c.twoHand.startDistance;
      this.spreadTarget = clamp(this.twoHandStartSpread * Math.pow(ratio, 1.4), 0.45, 2.6);
    }

    // rotation: slow-to-moderate hand motion spins the model like a globe.
    // Fast motion is reserved for swipes; continuous modes freeze rotation.
    const primary = this.analyses.find((a) => a.handId === c.primaryHandId) ?? this.analyses[0];
    if (primary && c.mode === 'free' && primary.status === 'tracked') {
      const v = primary.features.velocity;
      const speed = primary.features.speed;
      if (speed > 0.04 && speed < 0.85) this.yawVelocity += v.x * 0.9;
      this.pitchTarget = clamp((primary.features.palm.y - 0.5) * 0.9, -0.4, 0.4);
    }

    // hand force fields (stored in world space, converted at render time)
    const seen = new Set<number>();
    for (const a of this.analyses) {
      seen.add(a.handId);
      const f = a.features;
      let st = this.fields.get(a.handId);
      const world = this.renderer.screenToWorld(f.palm.x, f.palm.y, this.tmp2).clone();
      if (!st) {
        st = { pos: world.clone(), vel: new THREE.Vector3(), strength: 0, radius: 2, seen: true };
        this.fields.set(a.handId, st);
      }
      const wx = this.renderer.screenToWorld(0.5 + f.velocity.x, 0.5 + f.velocity.y, this.tmp);
      const c0 = this.renderer.screenToWorld(0.5, 0.5, new THREE.Vector3());
      st.vel.set(wx.x - c0.x, wx.y - c0.y, 0).multiplyScalar(a.status === 'tracked' ? 1 : 0.3);
      st.pos.copy(world);
      const fade = a.status === 'tracked' ? 1 : 0.4;
      const inPinch = c.pinch.active && c.pinch.handId === a.handId;
      if (inPinch) { st.strength = -26 * fade; st.radius = 2.2; }
      else if (f.openness > 0.6) { st.strength = 30 * fade; st.radius = 2.5; }
      else if (f.openness < 0.25) { st.strength = -14 * fade; st.radius = 2.8; }
      else { st.strength = 12 * fade; st.radius = 2.0; }
      st.seen = true;
    }
    for (const [id, st] of this.fields) if (!seen.has(id)) { st.seen = false; this.fields.delete(id); }
    void frame;
  }

  // ── mouse fallback ───────────────────────────────────────────────────
  setMouseField(x: number, y: number, active: boolean) {
    this.mouseField = { x, y, active };
  }

  dragRotate(dx: number, dy: number) {
    this.yawVelocity += dx * 6;
    this.pitchTarget = clamp(this.pitchTarget + dy * 1.5, -0.5, 0.5);
  }

  zoom(delta: number) {
    this.scaleTarget = clamp(this.scaleTarget * Math.exp(-delta * 0.0012), 0.35, 2.6);
  }

  // ── render-rate path ─────────────────────────────────────────────────
  update(dt: number) {
    const handsPresent = this.analyses.length > 0;
    this.scale += (this.scaleTarget - this.scale) * damp(7, dt);
    this.engine.spread += (this.spreadTarget - this.engine.spread) * damp(5, dt);

    // inertial spin that relaxes back to a gentle auto-rotation
    this.yawVelocity = clamp(this.yawVelocity, -4, 4);
    const rest = handsPresent ? 0 : this.autoRotate;
    this.yawVelocity += (rest - this.yawVelocity) * damp(handsPresent ? 1.8 : 0.9, dt);
    this.yaw += this.yawVelocity * dt;
    if (!handsPresent && !this.mouseField.active) this.pitchTarget *= 1 - damp(0.8, dt);
    this.pitch += (this.pitchTarget - this.pitch) * damp(4, dt);

    const model = this.renderer.model;
    model.rotation.set(this.pitch, this.yaw, 0);
    model.scale.setScalar(this.scale);
    model.updateMatrixWorld();

    // world-space fields → model space
    const out: ForceField[] = [];
    const inv = this.scale;
    for (const st of this.fields.values()) {
      const local = model.worldToLocal(this.tmp.copy(st.pos));
      const lv = model.worldToLocal(this.tmp2.copy(st.pos).add(st.vel)).sub(local);
      out.push({ x: local.x, y: local.y, z: local.z, radius: st.radius / inv, strength: st.strength,
        vx: lv.x, vy: lv.y, vz: lv.z });
    }
    if (!handsPresent && this.mouseField.active) {
      const w = this.renderer.screenToWorld(this.mouseField.x, this.mouseField.y, this.tmp);
      const local = model.worldToLocal(w);
      out.push({ x: local.x, y: local.y, z: local.z, radius: 1.8 / inv, strength: 16, vx: 0, vy: 0, vz: 0 });
    }
    this.engine.fields = out;
    this.engine.update(dt);
  }

  reset() {
    this.smoother.reset();
    this.recognizer.reset();
    this.sm.reset();
    this.circleDetector.reset();
    this.analyses = [];
    this.hands = [];
    this.fields.clear();
    this.circleResult = null;
  }
}
