import { gaussian, mulberry32 } from '../core/math';

/** Target layout for every particle of one shape. */
export interface ShapeData {
  id: string;
  count: number;
  positions: Float32Array; // xyz
  colors: Float32Array; // linear rgb, may exceed 1 (HDR → bloom)
  sizes: Float32Array;
}

export interface ShapeDefinition {
  id: string;
  label: string;
  /** write `count` particles via emit(); order does not matter (shuffled later) */
  build(emit: Emitter, count: number, rng: () => number): void;
}

type RGB = [number, number, number];
export type Emitter = (x: number, y: number, z: number, color: RGB, size?: number) => void;

const C = {
  pine: [0.02, 0.22, 0.08] as RGB,
  green: [0.04, 0.42, 0.15] as RGB,
  emerald: [0.08, 0.78, 0.44] as RGB,
  gold: [1.0, 0.66, 0.22] as RGB,
  brightGold: [1.9, 1.3, 0.5] as RGB,
  warmWhite: [1.25, 1.05, 0.8] as RGB,
  amber: [0.9, 0.4, 0.08] as RGB,
  rose: [1.0, 0.12, 0.26] as RGB,
  crimson: [0.55, 0.02, 0.1] as RGB,
  pink: [1.1, 0.45, 0.55] as RGB,
  ice: [0.75, 0.9, 1.15] as RGB,
};

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const pick = (rng: () => number, ...cs: RGB[]) => cs[Math.floor(rng() * cs.length)];

/** Points of a filled, bevelled five-pointed star in the XY plane. */
function starPoint(rng: () => number, R: number, r: number, depth: number, surface: boolean): [number, number, number] {
  // pick one of 10 triangles (centre, vertex k, vertex k+1) weighted equally
  const k = Math.floor(rng() * 10);
  const ang = (i: number) => Math.PI / 2 + (i * Math.PI) / 5;
  const rad = (i: number) => (i % 2 === 0 ? R : r);
  const ax = Math.cos(ang(k)) * rad(k), ay = Math.sin(ang(k)) * rad(k);
  const bx = Math.cos(ang(k + 1)) * rad(k + 1), by = Math.sin(ang(k + 1)) * rad(k + 1);
  let u = rng(), v = rng();
  if (u + v > 1) { u = 1 - u; v = 1 - v; }
  const x = ax * u + bx * v, y = ay * u + by * v;
  const edge = u + v; // 0 at centre → 1 at outline
  const h = depth * (1 - edge);
  const z = surface ? (rng() < 0.5 ? -h : h) : (rng() * 2 - 1) * h;
  return [x, y, z];
}

/** Points of a filled eight-pointed star (octagram) in the XY plane.
 *  Used as the refined Christmas tree topper. */
function eightPointStar(rng: () => number, R: number, r: number, depth: number, surface: boolean): [number, number, number] {
  const k = Math.floor(rng() * 16);
  const ang = (i: number) => Math.PI / 2 + (i * Math.PI) / 8;
  const rad = (i: number) => (i % 2 === 0 ? R : r);
  const ax = Math.cos(ang(k)) * rad(k), ay = Math.sin(ang(k)) * rad(k);
  const bx = Math.cos(ang(k + 1)) * rad(k + 1), by = Math.sin(ang(k + 1)) * rad(k + 1);
  let u = rng(), v = rng();
  if (u + v > 1) { u = 1 - u; v = 1 - v; }
  const x = ax * u + bx * v, y = ay * u + by * v;
  const edge = u + v;
  const h = depth * (1 - edge);
  const z = surface ? (rng() < 0.5 ? -h : h) : (rng() * 2 - 1) * h;
  return [x, y, z];
}

export const TREE: ShapeDefinition = {
  id: 'tree',
  label: 'Christmas Tree',
  build(emit, n, rng) {
    const H = 7.6, base = -3.9, Rmax = 3.1, tiers = 7;
    const radiusAt = (h: number) => {
      const local = (h * tiers) % 1;
      return Rmax * Math.pow(1 - h, 1.02) * (0.52 + 0.48 * (1 - local)) + 0.06;
    };
    const nStar = Math.floor(n * 0.035);
    const nTrunk = Math.floor(n * 0.015);
    const nGarland = Math.floor(n * 0.06);
    const nFloor = Math.floor(n * 0.035);
    const nBody = n - nStar - nTrunk - nGarland - nFloor;

    for (let i = 0; i < nBody; i++) {
      const h = 1 - Math.sqrt(rng()); // uniform per cone surface area: no blown-out tip
      const y = base + h * H;
      const R = radiusAt(h);
      let r: number, a: number;
      if (rng() < 0.50) {
        // needles along branches, drooping outward
        const branches = 10 + Math.floor((1 - h) * 8);
        a = (Math.floor(rng() * branches) / branches) * Math.PI * 2 + h * 9 + gaussian(rng) * 0.10;
        r = R * Math.sqrt(rng());
      } else if (rng() < 0.65) {
        // inner volume fill: reduce visible gaps
        a = rng() * Math.PI * 2;
        r = R * Math.sqrt(rng()) * 0.85;
      } else {
        a = rng() * Math.PI * 2;
        r = R * (0.80 + rng() * 0.20); // outer shell
      }
      const droop = -0.24 * (r / Rmax) * (r / Rmax);
      const roll = rng();
      const color: RGB =
        roll < 0.045 ? pick(rng, C.gold, C.brightGold)
        : roll < 0.075 ? C.warmWhite
        : roll < 0.09 ? C.rose
        : mix(pick(rng, C.pine, C.green, C.emerald, C.green), C.emerald, rng() * 0.3 * (r / Math.max(R, 0.1)));
      // subtle size variation: random sparkle pops
      const sparkle = rng() < 0.03 ? 1.4 + rng() * 0.8 : 0;
      const size = roll < 0.09 ? 1.7 + rng() * 1.5 : 0.65 + rng() * 0.65 + sparkle;
      emit(Math.cos(a) * r, y + droop + gaussian(rng) * 0.03, Math.sin(a) * r, color, size);
    }
    // spiral garland of warm lights
    for (let i = 0; i < nGarland; i++) {
      const s = rng();
      const h = s * 0.92;
      const a = s * Math.PI * 2 * 4.5 + gaussian(rng) * 0.04;
      const r = radiusAt(h) * 1.02 + 0.04;
      emit(Math.cos(a) * r, base + h * H - 0.05 + gaussian(rng) * 0.03, Math.sin(a) * r,
        rng() < 0.5 ? C.warmWhite : C.gold, 1.0 + rng() * 0.8);
    }
    // glowing eight-pointed star on top
    for (let i = 0; i < nStar; i++) {
      const [x, y, z] = eightPointStar(rng, 0.72, 0.26, 0.16, rng() < 0.7);
      // luminous core particles near centre, golden rays at tips
      const dist = Math.sqrt(x * x + y * y);
      const isCore = dist < 0.18;
      const color: RGB = isCore
        ? mix(C.warmWhite, C.brightGold, rng() * 0.3)
        : rng() < 0.35 ? C.warmWhite : C.brightGold;
      const size = isCore ? 2.2 + rng() * 1.4 : 1.4 + rng() * 1.0;
      emit(x, base + H + 0.42 + y, z, color, size);
    }
    for (let i = 0; i < nTrunk; i++) {
      const a = rng() * Math.PI * 2, r = 0.30 * Math.sqrt(rng());
      emit(Math.cos(a) * r, base - rng() * 0.50, Math.sin(a) * r, mix(C.amber, C.pine, 0.6), 0.8);
    }
    // golden dust on the floor — leave space for gifts beneath
    for (let i = 0; i < nFloor; i++) {
      const a = rng() * Math.PI * 2, r = 0.5 + Math.sqrt(rng()) * 3.5;
      emit(Math.cos(a) * r, base - 0.55 + gaussian(rng) * 0.04, Math.sin(a) * r,
        mix(C.gold, C.warmWhite, rng()).map((v) => v * 0.45) as RGB, 0.6 + rng() * 0.6);
    }
  },
};

export const STAR: ShapeDefinition = {
  id: 'star',
  label: 'Star',
  build(emit, n, rng) {
    const nHalo = Math.floor(n * 0.12);
    for (let i = 0; i < n - nHalo; i++) {
      const surface = rng() < 0.72;
      const [x, y, z] = starPoint(rng, 3.1, 1.25, 0.95, surface);
      const edge = Math.hypot(x, y) / 3.1;
      const col = mix(C.warmWhite, rng() < 0.5 ? C.gold : C.amber, Math.min(1, edge * 1.3));
      emit(x, y + 0.2, z, col, surface ? 0.8 + rng() * 0.8 : 0.6);
    }
    for (let i = 0; i < nHalo; i++) {
      const a = rng() * Math.PI * 2, b = Math.acos(rng() * 2 - 1);
      const r = 3.3 + Math.pow(rng(), 2) * 2.2;
      emit(r * Math.sin(b) * Math.cos(a), r * Math.cos(b) + 0.2, r * Math.sin(b) * Math.sin(a) * 0.4,
        pick(rng, C.gold, C.warmWhite).map((v) => v * 0.55) as RGB, 0.5 + rng() * 0.9);
    }
  },
};

export const HEART: ShapeDefinition = {
  id: 'heart',
  label: 'Heart',
  build(emit, n, rng) {
    const s = 0.19;
    // the parametric curve crawls near the cusp and the tip: sample t by arc
    // length so particles do not pile up there
    const STEPS = 2048;
    const cdf = new Float32Array(STEPS + 1);
    const at = (t: number) => [16 * Math.pow(Math.sin(t), 3),
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)];
    for (let k = 1; k <= STEPS; k++) {
      const [x0, y0] = at(((k - 1) / STEPS) * Math.PI * 2), [x1, y1] = at((k / STEPS) * Math.PI * 2);
      cdf[k] = cdf[k - 1] + Math.hypot(x1 - x0, y1 - y0);
    }
    const sampleT = () => {
      const u = rng() * cdf[STEPS];
      let lo = 0, hi = STEPS;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cdf[mid] < u) lo = mid; else hi = mid; }
      return ((lo + (u - cdf[lo]) / Math.max(1e-6, cdf[hi] - cdf[lo])) / STEPS) * Math.PI * 2;
    };
    for (let i = 0; i < n; i++) {
      const t = sampleT();
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      const surface = rng() < 0.68;
      const k = surface ? 0.93 + rng() * 0.07 : Math.sqrt(rng());
      const x = hx * k * s, y = (hy * k + 2.5) * s;
      const puff = Math.sqrt(Math.max(0, 1 - k * k)) * 1.25 + 0.12;
      const z = surface ? (rng() < 0.5 ? -puff : puff) * (rng() < 0.6 ? 1 : rng()) : (rng() * 2 - 1) * puff;
      const roll = rng();
      const col = roll < 0.06 ? C.brightGold : roll < 0.14 ? C.pink : mix(C.rose, C.crimson, rng() * 0.6);
      emit(x, y, z, col, roll < 0.14 ? 1.4 : 0.7 + rng() * 0.6);
    }
  },
};

export const GALAXY: ShapeDefinition = {
  id: 'galaxy',
  label: 'Spiral Galaxy',
  build(emit, n, rng) {
    const arms = 3, R = 5.2, tilt = 0.42;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const put = (x: number, y: number, z: number, c: RGB, size: number) =>
      emit(x, y * ct - z * st, y * st + z * ct, c, size);
    const nCore = Math.floor(n * 0.17);
    for (let i = 0; i < nCore; i++) {
      const r = Math.abs(gaussian(rng)) * 0.55;
      const a = rng() * Math.PI * 2, b = Math.acos(rng() * 2 - 1);
      put(r * Math.sin(b) * Math.cos(a), r * Math.cos(b) * 0.6, r * Math.sin(b) * Math.sin(a),
        mix(C.warmWhite, C.gold, rng() * 0.6), 0.8 + rng());
    }
    for (let i = nCore; i < n; i++) {
      const r = 0.3 + Math.pow(rng(), 0.75) * R;
      const arm = Math.floor(rng() * arms);
      const spread = gaussian(rng) * (0.32 / (r * 0.4 + 0.5));
      const a = (arm / arms) * Math.PI * 2 + Math.log(r + 1) * 2.4 + spread;
      const thick = gaussian(rng) * 0.11 * (1.2 - r / R);
      const fr = r / R;
      const roll = rng();
      const col = roll < 0.05 ? C.warmWhite : mix(mix(C.gold, C.emerald, Math.min(1, fr * 1.6)), C.ice, Math.max(0, fr - 0.6) * 0.8);
      put(Math.cos(a) * r, thick, Math.sin(a) * r, col, roll < 0.05 ? 1.5 : 0.55 + rng() * 0.7);
    }
  },
};

export const SATURN: ShapeDefinition = {
  id: 'saturn',
  label: 'Ringed Planet',
  build(emit, n, rng) {
    const tilt = 0.45, ct = Math.cos(tilt), st = Math.sin(tilt);
    const nPlanet = Math.floor(n * 0.42);
    for (let i = 0; i < n; i++) {
      if (i < nPlanet) {
        const a = rng() * Math.PI * 2, u = rng() * 2 - 1;
        const r = 1.75 * (rng() < 0.8 ? 1 : Math.cbrt(rng()));
        const s = Math.sqrt(1 - u * u);
        const band = 0.5 + 0.5 * Math.sin(u * 14);
        const x = r * s * Math.cos(a), y = r * u, z = r * s * Math.sin(a);
        emit(x, y * ct - z * st, y * st + z * ct, mix(C.amber, C.gold, band), 0.7 + rng() * 0.5);
      } else {
        const a = rng() * Math.PI * 2;
        const r = 2.4 + Math.pow(rng(), 0.8) * 1.8;
        const gap = r > 3.35 && r < 3.5;
        if (gap) { i--; continue; }
        const x = Math.cos(a) * r, z = Math.sin(a) * r, y = gaussian(rng) * 0.025;
        const col = mix(C.warmWhite, C.emerald, (r - 2.4) / 1.8 * 0.7).map((v) => v * 0.8) as RGB;
        emit(x, y * ct - z * st, y * st + z * ct, col, 0.5 + rng() * 0.6);
      }
    }
  },
};

/**
 * Registry of particle shapes. Register a new ShapeDefinition and it becomes
 * reachable from swipes, the dock, and gesture bindings — no other changes.
 */
export class ShapeGenerator {
  private defs = new Map<string, ShapeDefinition>();
  private cache = new Map<string, ShapeData>();
  private colorMap: ((c: RGB) => RGB) | null = null;

  constructor(readonly capacity: number, defs: ShapeDefinition[] = [TREE, STAR, HEART, GALAXY, SATURN]) {
    defs.forEach((d) => this.register(d));
  }

  register(def: ShapeDefinition) {
    this.defs.set(def.id, def);
    this.cache.delete(def.id);
  }

  /** Re-colour every shape (themes). Cached shapes are rebuilt lazily. */
  setColorMap(map: ((c: RGB) => RGB) | null) {
    this.colorMap = map;
    this.cache.clear();
  }

  list(): ShapeDefinition[] {
    return [...this.defs.values()];
  }

  has(id: string) {
    return this.defs.has(id);
  }

  /** true once get(id) has built (and cached) this shape */
  isCached(id: string) {
    return this.cache.has(id);
  }

  get(id: string): ShapeData {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const def = this.defs.get(id);
    if (!def) throw new Error(`unknown shape "${id}"`);
    const data = generate(def, this.capacity);
    if (this.colorMap) {
      const c = data.colors;
      for (let i = 0; i < c.length; i += 3) {
        const o = this.colorMap([c[i], c[i + 1], c[i + 2]]);
        c[i] = o[0]; c[i + 1] = o[1]; c[i + 2] = o[2];
      }
    }
    this.cache.set(id, data);
    return data;
  }

  next(id: string, step: 1 | -1): string {
    const ids = [...this.defs.keys()];
    const i = ids.indexOf(id);
    return ids[(i + step + ids.length) % ids.length];
  }
}

export function generate(def: ShapeDefinition, count: number, seed = 1337): ShapeData {
  const rng = mulberry32(seed + hash(def.id));
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  let k = 0;
  const emit: Emitter = (x, y, z, c, size = 1) => {
    if (k >= count) return;
    positions[k * 3] = x; positions[k * 3 + 1] = y; positions[k * 3 + 2] = z;
    colors[k * 3] = c[0]; colors[k * 3 + 1] = c[1]; colors[k * 3 + 2] = c[2];
    sizes[k] = size;
    k++;
  };
  def.build(emit, count, rng);
  // Fill any shortfall by duplicating with tiny offsets.
  for (let i = 0; k < count; i++) {
    const j = i % Math.max(1, k);
    emit(positions[j * 3] + gaussian(rng) * 0.02, positions[j * 3 + 1] + gaussian(rng) * 0.02,
      positions[j * 3 + 2] + gaussian(rng) * 0.02, [colors[j * 3], colors[j * 3 + 1], colors[j * 3 + 2]], sizes[j]);
  }
  // Shuffle so any prefix (drawRange after quality downgrade) is a uniform sample.
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    for (let c = 0; c < 3; c++) {
      const a = positions[i * 3 + c]; positions[i * 3 + c] = positions[j * 3 + c]; positions[j * 3 + c] = a;
      const b = colors[i * 3 + c]; colors[i * 3 + c] = colors[j * 3 + c]; colors[j * 3 + c] = b;
    }
    const s = sizes[i]; sizes[i] = sizes[j]; sizes[j] = s;
  }
  return { id: def.id, count, positions, colors, sizes };
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
