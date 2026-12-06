import type { Vec3 } from '../core/types';

/**
 * Detects when the user draws a circle in the air with their index fingertip.
 *
 * Algorithm:
 *  1. Accumulate index-tip positions in a sliding window.
 *  2. Fit a circle (least-squares) to the trajectory.
 *  3. Check angular coverage (must traverse ≥ 330° around the fitted centre).
 *  4. Check radius consistency (std-dev of radii < 25% of mean radius).
 *  5. Require the circle radius to be in a reasonable range.
 *  6. Cooldown prevents rapid repeated triggers.
 */
export interface CircleResult {
  /** normalised display-space centre of the drawn circle */
  cx: number;
  cy: number;
  /** radius in display units */
  radius: number;
  /** 0..1, how far along a circle the user has drawn so far */
  progress: number;
}

export class CircleDetector {
  private trail: Array<{ x: number; y: number; t: number }> = [];
  private cooldownUntil = 0;
  private lastCompleteAt = 0;

  /** min circle radius in display-normalised units */
  minRadius = 0.04;
  /** max circle radius */
  maxRadius = 0.25;
  /** trail window in ms */
  windowMs = 1800;
  /** cooldown between successful circle detections */
  cooldownMs = 2000;
  /** minimum angular coverage (radians) */
  minAngle = Math.PI * 1.83; // ~330°

  /** Call every frame with the index fingertip position (display-normalised).
   *  Returns null when no circle is in progress. */
  update(tip: Vec3 | null, t: number): CircleResult | null {
    if (!tip || t < this.cooldownUntil) {
      if (!tip) this.trail = [];
      return null;
    }
    this.trail.push({ x: tip.x, y: tip.y, t });
    // trim old samples
    while (this.trail.length && t - this.trail[0].t > this.windowMs) this.trail.shift();
    if (this.trail.length < 12) return null;

    // fit circle to trail
    const fit = fitCircle(this.trail);
    if (!fit) return null;
    const { cx, cy, r } = fit;
    if (r < this.minRadius || r > this.maxRadius) return null;

    // check radius consistency
    let sumDev = 0;
    for (const p of this.trail) {
      const d = Math.hypot(p.x - cx, p.y - cy);
      sumDev += (d - r) * (d - r);
    }
    const stdDev = Math.sqrt(sumDev / this.trail.length);
    if (stdDev / r > 0.28) return null;

    // compute angular coverage
    const angles = this.trail.map((p) => Math.atan2(p.y - cy, p.x - cx));
    let totalAngle = 0;
    for (let i = 1; i < angles.length; i++) {
      let da = angles[i] - angles[i - 1];
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      totalAngle += da;
    }
    const absAngle = Math.abs(totalAngle);
    const progress = Math.min(1, absAngle / this.minAngle);

    if (absAngle >= this.minAngle) {
      this.cooldownUntil = t + this.cooldownMs;
      this.lastCompleteAt = t;
      this.trail = [];
      return { cx, cy, radius: r, progress: 1 };
    }

    return { cx, cy, radius: r, progress };
  }

  /** Positions of the fingertip trail (for rendering the glow trail). */
  getTrail(): Array<{ x: number; y: number }> {
    return this.trail;
  }

  /** Whether a circle was just completed (within last 100ms). */
  justCompleted(t: number): boolean {
    return t - this.lastCompleteAt < 100;
  }

  reset() {
    this.trail = [];
    this.cooldownUntil = 0;
  }
}

/** Least-squares circle fit (Kåsa method). */
function fitCircle(pts: Array<{ x: number; y: number }>): { cx: number; cy: number; r: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sx2 = 0, sy2 = 0, sxy = 0, sx3 = 0, sy3 = 0, sx2y = 0, sxy2 = 0;
  for (const p of pts) {
    const x2 = p.x * p.x, y2 = p.y * p.y;
    sx += p.x; sy += p.y; sx2 += x2; sy2 += y2; sxy += p.x * p.y;
    sx3 += x2 * p.x; sy3 += y2 * p.y; sx2y += x2 * p.y; sxy2 += p.x * y2;
  }
  const A = n * sx2 - sx * sx;
  const B = n * sxy - sx * sy;
  const C = n * sy2 - sy * sy;
  const D = 0.5 * (n * (sx3 + sxy2) - sx * (sx2 + sy2));
  const E = 0.5 * (n * (sx2y + sy3) - sy * (sx2 + sy2));
  const det = A * C - B * B;
  if (Math.abs(det) < 1e-10) return null;
  const cx = (D * C - B * E) / det;
  const cy = (A * E - B * D) / det;
  let rSum = 0;
  for (const p of pts) rSum += Math.hypot(p.x - cx, p.y - cy);
  return { cx, cy, r: rSum / n };
}
