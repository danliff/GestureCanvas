import type { HandFeatures, Vec3 } from '../core/types';
import { smoothstep } from '../core/math';

// MediaPipe landmark indices
export const LM = {
  WRIST: 0,
  THUMB: [1, 2, 3, 4],
  INDEX: [5, 6, 7, 8],
  MIDDLE: [9, 10, 11, 12],
  RING: [13, 14, 15, 16],
  PINKY: [17, 18, 19, 20],
} as const;

const d = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Convert display-normalized landmarks to isotropic units (x scaled by aspect). */
export function isotropic(lm: Vec3[], aspect: number): Vec3[] {
  return lm.map((p) => ({ x: p.x * aspect, y: p.y, z: p.z * aspect }));
}

function fingerExtension(P: Vec3[], chain: readonly number[], wrist: Vec3): number {
  const [mcp, pip, dip, tip] = chain.map((i) => P[i]);
  const len = d(mcp, pip) + d(pip, dip) + d(dip, tip);
  const straightness = d(mcp, tip) / Math.max(len, 1e-6);
  const reach = d(tip, wrist) / Math.max(d(pip, wrist), 1e-6);
  // Fuzzy AND: a finger folded at the knuckle (MCP) keeps straight phalanges
  // but its tip falls back toward the wrist, so "reach" must veto straightness.
  return Math.min(smoothstep(0.6, 0.88, straightness), smoothstep(0.95, 1.22, reach));
}

/**
 * Rotation-invariant geometric description of a hand. Everything is
 * normalised by palm size so it works at any distance from the camera.
 */
export function computeStaticFeatures(
  landmarks: Vec3[],
  aspect: number,
): Omit<HandFeatures, 'velocity' | 'speed' | 'direction'> {
  const P = isotropic(landmarks, aspect);
  const W = P[LM.WRIST];
  const scale =
    (d(W, P[5]) + d(W, P[9]) + d(W, P[17]) * 1.08) / 3 || 1e-3;

  const palmIso = [0, 5, 9, 13, 17].reduce(
    (acc, i) => ({ x: acc.x + P[i].x / 5, y: acc.y + P[i].y / 5, z: acc.z + P[i].z / 5 }),
    { x: 0, y: 0, z: 0 },
  );

  // Thumb: straight AND held away from the index base / palm.
  const thumbLen = d(P[2], P[3]) + d(P[3], P[4]);
  const thumbStraight = smoothstep(0.82, 0.96, d(P[2], P[4]) / Math.max(thumbLen, 1e-6));
  const thumbAway = smoothstep(0.38, 0.75, d(P[4], P[5]) / scale);
  const thumbFromPalm = smoothstep(0.55, 0.95, d(P[4], palmIso) / scale);
  const thumbExt = 0.25 * thumbStraight + 0.45 * thumbAway + 0.3 * thumbFromPalm;

  const extension: HandFeatures['extension'] = [
    thumbExt,
    fingerExtension(P, LM.INDEX, W),
    fingerExtension(P, LM.MIDDLE, W),
    fingerExtension(P, LM.RING, W),
    fingerExtension(P, LM.PINKY, W),
  ];

  // Thumb direction (image y points down → "up" is negative y).
  const tdx = P[4].x - P[2].x, tdy = P[4].y - P[2].y;
  const tl = Math.hypot(tdx, tdy) || 1;
  const thumbUp = smoothstep(0.45, 0.8, -tdy / tl) * smoothstep(0.15, 0.45, (P[5].y - P[4].y) / scale);

  // Finger-heart cues: thumb tip crosses the index finger's middle segment.
  const dTip = d(P[4], P[8]) / scale;
  const dMid = Math.min(d(P[4], P[6]), d(P[4], P[7])) / scale;
  const indexLen = d(P[5], P[6]) + d(P[6], P[7]) + d(P[7], P[8]);
  const indexStraight = d(P[5], P[8]) / Math.max(indexLen, 1e-6);

  // Finger-heart "X": in the image, the thumb (2→4) and index (5→8) segments
  // cross and the thumb tip ends up past the index line. This holds even when
  // MediaPipe straightens the occluded crossed fingers (it usually does).
  // Positive = crossed (distance past the line), negative = not crossed.
  const cr = (a: Vec3, b: Vec3, c: Vec3) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const segmentsCross =
    Math.sign(cr(P[2], P[4], P[5])) !== Math.sign(cr(P[2], P[4], P[8])) &&
    Math.sign(cr(P[5], P[8], P[2])) !== Math.sign(cr(P[5], P[8], P[4]));
  const tipOff = Math.abs(cr(P[5], P[8], P[4])) / Math.max(Math.hypot(P[8].x - P[5].x, P[8].y - P[5].y), 1e-6) / scale;
  const thumbPastIndex = segmentsCross ? tipOff : -tipOff;

  return {
    palm: {
      x: palmIso.x / aspect,
      y: palmIso.y,
      z: palmIso.z / aspect,
    },
    scale,
    extension,
    openness: (extension[1] + extension[2] + extension[3] + extension[4]) / 4,
    pinchDistance: dTip,
    cues: {
      thumbUp,
      dTip,
      dMid,
      // only meaningful when the thumb actually touches the index middle segment
      crossing: smoothstep(-0.02, 0.12, dTip - dMid) * (1 - smoothstep(0.18, 0.32, dMid)),
      indexStraight,
      indexTipToPalm: d(P[8], palmIso) / scale,
      thumbTipToPalm: d(P[4], palmIso) / scale,
      vSpread: d(P[8], P[12]) / scale,
      thumbPastIndex,
    },
  };
}
