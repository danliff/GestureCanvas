import { clamp, easeInOutCubic, gaussian, mulberry32 } from '../core/math';
import type { ShapeData } from './ShapeGenerator';

/** A local force field in model space (driven by hands or the mouse). */
export interface ForceField {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** >0 repels, <0 attracts */
  strength: number;
  /** field velocity: particles inside are dragged along ("wake") */
  vx: number;
  vy: number;
  vz: number;
}

export interface PhysicsParams {
  stiffness: number; // spring constant once settled
  looseStiffness: number; // spring constant before a particle's turn in a morph
  dampingRatio: number; // ζ relative to critical damping
  morphDuration: number; // s
  stagger: number; // fraction of morph spent staggering particle start times
  flow: number; // background noise-field strength
  morphFlow: number; // extra swirl while morphing
  maxSpeed: number;
}

export const DEFAULT_PHYSICS: PhysicsParams = {
  stiffness: 10,
  looseStiffness: 0.35,
  dampingRatio: 0.72,
  morphDuration: 2.6,
  stagger: 0.55,
  flow: 0.35,
  morphFlow: 3.2,
  maxSpeed: 24,
};

/** What the controller, renderer and app need from a particle simulation (CPU or GPU). */
export interface ParticleSim {
  readonly capacity: number;
  activeCount: number;
  params: PhysicsParams;
  shapeId: string;
  exploded: boolean;
  spread: number;
  fields: ForceField[];
  readonly morphProgress: number;
  setShape(shape: ShapeData, opts?: { staggerFrom?: 'random' | 'height' }): void;
  explode(origin?: { x: number; y: number; z: number }, power?: number): void;
  update(dt: number): void;
  setActiveCount(n: number): void;
}

/**
 * CPU particle simulation on flat typed arrays (no per-particle objects):
 *   a = k(t)·(target − p) − c(k)·v + noise(p,t) + Σ fields
 * k(t) ramps per particle with a staggered ease-in-out, so morphs ripple
 * through the cloud instead of snapping. Positions are always integrated,
 * never assigned, so there can be no teleporting particles.
 */
export class ParticleEngine implements ParticleSim {
  readonly capacity: number;
  activeCount: number;
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly targets: Float32Array;
  readonly colors: Float32Array;
  readonly targetColors: Float32Array;
  readonly sizes: Float32Array;
  readonly targetSizes: Float32Array;
  readonly seeds: Float32Array;
  private readonly delays: Float32Array;
  private readonly jitterDirs: Float32Array;
  private readonly scatter: Float32Array;

  params: PhysicsParams = { ...DEFAULT_PHYSICS };
  shapeId = '';
  exploded = false;
  /** two-hand "space" expansion (1 = shape as designed) */
  spread = 1;
  fields: ForceField[] = [];
  /** set true whenever colors/sizes changed this frame */
  colorsDirty = true;

  private morphStart = -1e9;
  private time = 0;
  private colorSettle = 0;

  constructor(capacity: number, activeCount = capacity) {
    this.capacity = capacity;
    this.activeCount = Math.min(activeCount, capacity);
    const n3 = capacity * 3;
    this.positions = new Float32Array(n3);
    this.velocities = new Float32Array(n3);
    this.targets = new Float32Array(n3);
    this.colors = new Float32Array(n3);
    this.targetColors = new Float32Array(n3);
    this.sizes = new Float32Array(capacity);
    this.targetSizes = new Float32Array(capacity);
    this.seeds = new Float32Array(capacity);
    this.delays = new Float32Array(capacity);
    this.jitterDirs = new Float32Array(n3);
    this.scatter = new Float32Array(n3);
    const rng = mulberry32(42);
    for (let i = 0; i < capacity; i++) {
      this.seeds[i] = rng();
      this.delays[i] = rng();
      const a = rng() * Math.PI * 2, u = rng() * 2 - 1, s = Math.sqrt(1 - u * u);
      const m = 0.4 + rng() * 0.6;
      this.jitterDirs[i * 3] = s * Math.cos(a) * m;
      this.jitterDirs[i * 3 + 1] = u * m;
      this.jitterDirs[i * 3 + 2] = s * Math.sin(a) * m;
      // start as a faint distant nebula, so the first shape "condenses" in
      const r = 9 + rng() * 8;
      this.positions[i * 3] = s * Math.cos(a) * r;
      this.positions[i * 3 + 1] = u * r;
      this.positions[i * 3 + 2] = s * Math.sin(a) * r;
    }
  }

  /** Morph to a new target shape (positions + colours + sizes). */
  setShape(shape: ShapeData, opts: { staggerFrom?: 'random' | 'height' } = {}) {
    this.shapeId = shape.id;
    this.exploded = false;
    this.targets.set(shape.positions.subarray(0, this.capacity * 3));
    this.targetColors.set(shape.colors.subarray(0, this.capacity * 3));
    this.targetSizes.set(shape.sizes.subarray(0, this.capacity));
    if (opts.staggerFrom === 'height') {
      for (let i = 0; i < this.capacity; i++) {
        this.delays[i] = clamp((this.targets[i * 3 + 1] + 4) / 8, 0, 1) * 0.8 + this.seeds[i] * 0.2;
      }
    } else {
      for (let i = 0; i < this.capacity; i++) this.delays[i] = this.seeds[(i * 7919) % this.capacity];
    }
    this.morphStart = this.time;
    this.colorSettle = 0;
  }

  /** Blow the cloud apart from `origin` (model space). Particles drift until the next shape. */
  explode(origin = { x: 0, y: 0, z: 0 }, power = 1) {
    const rng = mulberry32((this.time * 1000) | 0);
    for (let i = 0; i < this.capacity; i++) {
      const k = i * 3;
      let dx = this.positions[k] - origin.x + this.jitterDirs[k] * 0.8;
      let dy = this.positions[k + 1] - origin.y + this.jitterDirs[k + 1] * 0.8;
      let dz = this.positions[k + 2] - origin.z + this.jitterDirs[k + 2] * 0.8;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const dist = (2.2 + rng() * 4.2 + Math.abs(gaussian(rng)) * 1.2) * power;
      this.scatter[k] = this.positions[k] + dx * dist;
      this.scatter[k + 1] = this.positions[k + 1] + dy * dist * 0.8;
      this.scatter[k + 2] = this.positions[k + 2] + dz * dist;
      const kick = (4 + rng() * 7) * power;
      this.velocities[k] += dx * kick;
      this.velocities[k + 1] += dy * kick;
      this.velocities[k + 2] += dz * kick;
    }
    this.exploded = true;
    this.morphStart = this.time;
  }

  /** 0..1 progress of the current morph (for UI / tests). */
  get morphProgress(): number {
    return clamp((this.time - this.morphStart) / this.params.morphDuration, 0, 1);
  }

  update(dtIn: number) {
    // clamp dt so a background tab / hitch can't blow up the integrator
    const dt = Math.min(dtIn, 1 / 30);
    this.time += dt;
    const p = this.params;
    const t = this.time;
    const elapsed = t - this.morphStart;
    const dur = p.morphDuration;
    const staggerSpan = dur * p.stagger;
    const rampSpan = dur - staggerSpan;
    const n = this.activeCount;
    const P = this.positions, V = this.velocities, T = this.exploded ? this.scatter : this.targets, J = this.jitterDirs;
    const spread = this.spread;
    const expand = Math.max(0, spread - 1) * 2.2;
    const contract = Math.min(1, spread);
    const fields = this.fields;
    const nf = fields.length;
    const maxV2 = p.maxSpeed * p.maxSpeed;
    const explodedK = 0.55;
    const flow = p.flow * (this.exploded ? 2.2 : 1);

    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const seed = this.seeds[i];
      // staggered, eased stiffness ramp
      const local = clamp((elapsed - this.delays[i] * staggerSpan) / rampSpan, 0, 1);
      const ramp = easeInOutCubic(local);
      const stiff = this.exploded ? explodedK : p.looseStiffness + (p.stiffness - p.looseStiffness) * ramp;
      const damping = 2 * p.dampingRatio * Math.sqrt(stiff) + (this.exploded ? 0.25 : 0);

      const px = P[k], py = P[k + 1], pz = P[k + 2];
      let vx = V[k], vy = V[k + 1], vz = V[k + 2];
      const tx = T[k] * contract + J[k] * expand;
      const ty = T[k + 1] * contract + J[k + 1] * expand;
      const tz = T[k + 2] * contract + J[k + 2] * expand;

      let ax = stiff * (tx - px) - damping * vx;
      let ay = stiff * (ty - py) - damping * vy;
      let az = stiff * (tz - pz) - damping * vz;

      // divergence-free-ish flow field: stronger mid-morph (swirl), gentle at rest
      const swirl = flow + p.morphFlow * (ramp * (1 - ramp)) * 4;
      const ph = seed * 6.2831;
      ax += Math.sin(py * 1.3 + t * 0.7 + ph) * swirl;
      ay += Math.sin(pz * 1.1 + t * 0.9 + ph * 1.7) * swirl * 0.6;
      az += Math.sin(px * 1.2 + t * 0.8 + ph * 0.5) * swirl;

      for (let f = 0; f < nf; f++) {
        const F = fields[f];
        const dx = px - F.x, dy = py - F.y, dz = pz - F.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const r2 = F.radius * F.radius;
        if (d2 >= r2) continue;
        const d = Math.sqrt(d2) + 1e-4;
        const fall = 1 - d / F.radius;
        const mag = F.strength * fall * fall;
        ax += (dx / d) * mag;
        ay += (dy / d) * mag;
        az += (dz / d) * mag;
        const wake = fall * 3.5;
        ax += (F.vx - vx) * wake;
        ay += (F.vy - vy) * wake;
        az += (F.vz - vz) * wake;
      }

      vx += ax * dt; vy += ay * dt; vz += az * dt;
      const v2 = vx * vx + vy * vy + vz * vz;
      if (v2 > maxV2) {
        const s = p.maxSpeed / Math.sqrt(v2);
        vx *= s; vy *= s; vz *= s;
      }
      V[k] = vx; V[k + 1] = vy; V[k + 2] = vz;
      P[k] = px + vx * dt; P[k + 1] = py + vy * dt; P[k + 2] = pz + vz * dt;
    }

    // colours/sizes ease toward target; skip work once settled
    if (this.colorSettle < 1) {
      const a = 1 - Math.exp(-dt * 2.2);
      const C = this.colors, TC = this.targetColors, S = this.sizes, TS = this.targetSizes;
      for (let i = 0; i < n; i++) {
        const local = clamp((elapsed - this.delays[i] * staggerSpan) / rampSpan + 0.15, 0, 1);
        const w = a * local;
        const k = i * 3;
        C[k] += (TC[k] - C[k]) * w;
        C[k + 1] += (TC[k + 1] - C[k + 1]) * w;
        C[k + 2] += (TC[k + 2] - C[k + 2]) * w;
        S[i] += (TS[i] - S[i]) * w;
      }
      this.colorsDirty = true;
      if (elapsed > dur + 3) this.colorSettle = 1;
    } else {
      this.colorsDirty = false;
    }
  }

  /** Mean distance between current and target positions (tests / debug). */
  meanError(): number {
    let s = 0;
    const n = this.activeCount;
    const T = this.exploded ? this.scatter : this.targets;
    for (let i = 0; i < n * 3; i += 3) {
      s += Math.hypot(this.positions[i] - T[i], this.positions[i + 1] - T[i + 1], this.positions[i + 2] - T[i + 2]);
    }
    return s / n;
  }

  setActiveCount(n: number) {
    this.activeCount = clamp(Math.floor(n), 1000, this.capacity);
    this.colorSettle = 0; // make sure newly revealed particles get colours
  }
}
