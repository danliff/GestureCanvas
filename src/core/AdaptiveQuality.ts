export interface QualityTier {
  particles: number;
  pixelRatio: number;
}

export interface QualityState {
  tier: number;
  tiers: QualityTier[];
  fps: number;
  frameMs: number;
}

/**
 * Watches frame times and walks a ladder of quality tiers: resolution goes
 * down before particle count. Upgrades are slower than downgrades so it
 * never oscillates.
 */
export class AdaptiveQuality {
  readonly tiers: QualityTier[];
  tier: number;
  fps = 60;
  frameMs = 16.7;
  enabled = true;
  workMs = 0;
  private samples: number[] = [];
  private work: number[] = [];
  private tooSlow = new Set<number>();
  private windowStart = 0;
  private goodWindows = 0;
  private lastChange = 0;

  constructor(maxParticles: number, devicePR: number, startTier?: number) {
    const pr = Math.min(devicePR, 2);
    const p = maxParticles;
    this.tiers = [
      { particles: p, pixelRatio: pr },
      { particles: p, pixelRatio: Math.max(1, pr * 0.75) },
      { particles: Math.round(p * 0.72), pixelRatio: Math.max(1, pr * 0.75) },
      { particles: Math.round(p * 0.5), pixelRatio: 1 },
      { particles: Math.round(p * 0.36), pixelRatio: 0.85 },
      { particles: Math.round(p * 0.24), pixelRatio: 0.7 },
    ];
    this.tier = startTier ?? AdaptiveQuality.guessStartTier();
  }

  /** conservative first guess; the frame-time loop then walks up or down */
  static guessStartTier(): number {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const ua = navigator.userAgent;
    const tablet = /iPad|Tablet/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const phone = !tablet && /Android|iPhone|iPod|Mobile/i.test(ua);
    const cores = navigator.hardwareConcurrency || 4;
    if (phone) return 3;
    if (tablet) return 2;
    if (cores <= 4 || (nav.deviceMemory ?? 8) <= 4) return 2;
    return 0;
  }

  get current(): QualityTier {
    return this.tiers[this.tier];
  }

  /**
   * Feed one frame; returns the new tier when it changes.
   * `workMs` is the CPU time the frame itself took (physics + render submit).
   * Frame intervals alone cannot show headroom on a vsync-locked display
   * (they never drop below 16.7 ms at 60 Hz), so upgrades require the frame
   * rate to be at the display limit AND the CPU work to use < 45 % of it.
   * A tier that was too slow once is never re-tried (no oscillation).
   */
  sample(dtMs: number, now: number, workMs = 0): QualityTier | null {
    this.samples.push(dtMs);
    this.work.push(workMs);
    if (!this.windowStart) this.windowStart = now;
    if (now - this.windowStart < 1500) return null;
    const p75 = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length * 0.75)];
    // use the 75th percentile: robust to single hitches
    this.frameMs = p75(this.samples);
    this.workMs = p75(this.work);
    this.fps = 1000 / (this.samples.reduce((a, b) => a + b, 0) / this.samples.length);
    this.samples = [];
    this.work = [];
    this.windowStart = now;
    if (!this.enabled || document.hidden) return null;

    if (this.frameMs > 21 && this.tier < this.tiers.length - 1 && now - this.lastChange > 1500) {
      this.tooSlow.add(this.tier);
      this.tier++;
      this.goodWindows = 0;
      this.lastChange = now;
      return this.current;
    }
    const atDisplayRate = this.frameMs < 18.5;
    const headroom = this.workMs < this.frameMs * 0.45;
    if (atDisplayRate && headroom) this.goodWindows++;
    else this.goodWindows = 0;
    if (this.goodWindows >= 3 && this.tier > 0 && !this.tooSlow.has(this.tier - 1) && now - this.lastChange > 4000) {
      this.tier--;
      this.goodWindows = 0;
      this.lastChange = now;
      return this.current;
    }
    return null;
  }
}
