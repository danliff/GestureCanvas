import type { Handedness, RawHand, Vec3 } from '../core/types';

/**
 * Forward-kinematics hand model that produces MediaPipe-compatible 21-point
 * landmarks. Used by unit tests, the in-app hand simulator (no camera) and
 * the end-to-end test harness.
 */
export type PoseName =
  | 'open_palm'
  | 'closed_fist'
  | 'thumb_up'
  | 'victory'
  | 'finger_heart'
  | 'pinch'
  | 'relaxed'
  | 'point';

export interface PoseParams {
  /** curl 0..1 for thumb, index, middle, ring, pinky */
  curl: [number, number, number, number, number];
  /** optional: place thumb tip at this offset from the index tip (palm units) */
  pinchGap?: number;
  /** thumb tip placed on index middle segment (finger heart) */
  heart?: boolean;
  /** thumb pointing straight up (thumbs-up) */
  thumbUp?: boolean;
  /** extra spread between index & middle (victory) */
  vSpread?: number;
}

export const POSES: Record<PoseName, PoseParams> = {
  open_palm: { curl: [0, 0, 0, 0, 0] },
  relaxed: { curl: [0.3, 0.3, 0.35, 0.4, 0.45] },
  closed_fist: { curl: [0.85, 1, 1, 1, 1] },
  thumb_up: { curl: [0, 1, 1, 1, 1], thumbUp: true },
  victory: { curl: [0.9, 0, 0, 1, 1], vSpread: 0.22 },
  finger_heart: { curl: [0, 0.62, 1, 1, 1], heart: true },
  pinch: { curl: [0, 0.12, 1, 1, 1], pinchGap: 0.6 },
  point: { curl: [0.9, 0, 1, 1, 1] },
};

interface Finger {
  base: [number, number];
  dir: number; // radians, 0 = up (−y)
  len: [number, number, number];
}

// Right hand, palm facing camera, display space (mirrored), palm units.
const FINGERS: Finger[] = [
  { base: [-0.3, -0.95], dir: -0.12, len: [0.42, 0.25, 0.22] },
  { base: [-0.02, -1.0], dir: 0, len: [0.47, 0.29, 0.24] },
  { base: [0.24, -0.93], dir: 0.1, len: [0.43, 0.27, 0.23] },
  { base: [0.45, -0.8], dir: 0.22, len: [0.33, 0.2, 0.2] },
];

function fingerChain(f: Finger, curl: number, spread = 0): Vec3[] {
  const angles = [80, 100, 70].map((a) => (a * curl * Math.PI) / 180);
  const dir = f.dir + spread;
  const ux = Math.sin(dir), uy = -Math.cos(dir);
  const pts: Vec3[] = [{ x: f.base[0], y: f.base[1], z: 0 }];
  let acc = 0;
  let p = pts[0];
  for (let j = 0; j < 3; j++) {
    acc += angles[j];
    const along = Math.cos(acc), toward = Math.sin(acc);
    p = {
      x: p.x + ux * along * f.len[j],
      y: p.y + uy * along * f.len[j],
      z: p.z - toward * f.len[j], // curl toward camera
    };
    pts.push(p);
  }
  return pts;
}

export function buildHand(pose: PoseParams | PoseName): Vec3[] {
  const P: PoseParams = typeof pose === 'string' ? POSES[pose] : pose;
  const lm: Vec3[] = new Array(21);
  lm[0] = { x: 0, y: 0, z: 0 };

  const spread = P.vSpread ?? 0;
  const chains = FINGERS.map((f, i) =>
    fingerChain(f, P.curl[i + 1], i === 0 ? -spread : i === 1 ? spread * 0.5 : 0),
  );
  chains.forEach((c, i) => c.forEach((p, j) => (lm[5 + i * 4 + j] = p)));

  // Thumb
  const cmc: Vec3 = { x: -0.36, y: -0.22, z: 0 }; // thumb side of the index line
  lm[1] = cmc;
  let tip: Vec3;
  if (P.heart) {
    // Thumb crosses OVER the index middle phalanx: its tip ends past the
    // index line (the 2D "X" seen in real webcam recordings).
    const m = lm[6], n = lm[7];
    tip = { x: (m.x + n.x) / 2 + 0.12, y: (m.y + n.y) / 2 - 0.04, z: Math.min(m.z, n.z) - 0.08 };
  } else if (P.pinchGap !== undefined) {
    // caliper: thumb pad faces the index pad, offset towards the thumb side
    const it = lm[8], g = P.pinchGap;
    tip = { x: it.x - g * 0.95, y: it.y + 0.08 + g * 0.3, z: it.z };
  } else if (P.thumbUp) {
    tip = { x: -0.5, y: -1.6, z: -0.1 };
  } else {
    const c = P.curl[0];
    // extended: up-left; curled: folded across the palm towards the pinky
    tip = {
      x: -0.78 * (1 - c) + 0.12 * c,
      y: -0.62 * (1 - c) - 0.5 * c,
      z: -0.35 * c,
    };
  }
  lm[4] = tip;
  // place MCP/IP on a gently bent line from CMC to tip
  const bend = P.heart || P.pinchGap !== undefined ? 0.06 : 0.02;
  for (const [idx, f] of [[2, 0.4], [3, 0.72]] as const) {
    lm[idx] = {
      x: cmc.x + (tip.x - cmc.x) * f - bend,
      y: cmc.y + (tip.y - cmc.y) * f,
      z: cmc.z + (tip.z - cmc.z) * f,
    };
  }
  return lm;
}

export interface Placement {
  x: number; // display-normalized centre of palm
  y: number;
  size: number; // wrist→middle MCP length in display heights
  rotation?: number; // radians
  handedness?: Handedness;
  aspect?: number;
}

/** Map palm-unit landmarks into display-normalized coordinates. */
export function placeHand(lm: Vec3[], pl: Placement): Vec3[] {
  const aspect = pl.aspect ?? 4 / 3;
  const rot = pl.rotation ?? 0;
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const mirror = pl.handedness === 'Left' ? -1 : 1;
  return lm.map((p) => {
    const x0 = p.x * mirror, y0 = p.y + 0.5; // centre the palm
    const rx = x0 * cs - y0 * sn, ry = x0 * sn + y0 * cs;
    return {
      x: pl.x + (rx * pl.size) / aspect,
      y: pl.y + ry * pl.size,
      z: p.z * pl.size,
    };
  });
}

export function syntheticRawHand(pose: PoseParams | PoseName, pl: Placement): RawHand {
  return {
    handedness: pl.handedness ?? 'Right',
    handednessScore: 0.97,
    landmarks: placeHand(buildHand(pose), pl),
  };
}

/** Add Gaussian-ish jitter to landmarks (for robustness tests). */
export function jitter(lm: Vec3[], amount: number, rng: () => number = Math.random): Vec3[] {
  return lm.map((p) => ({
    x: p.x + (rng() - 0.5) * 2 * amount,
    y: p.y + (rng() - 0.5) * 2 * amount,
    z: p.z + (rng() - 0.5) * 2 * amount,
  }));
}
