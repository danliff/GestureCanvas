// One Euro Filter (Casiez et al. 2012): low lag when moving fast,
// strong smoothing when (almost) still — exactly the jitter profile of
// camera-based landmarks.

class LowPass {
  value = 0;
  private initialized = false;
  filter(x: number, alpha: number): number {
    if (!this.initialized) {
      this.value = x;
      this.initialized = true;
    } else {
      this.value = alpha * x + (1 - alpha) * this.value;
    }
    return this.value;
  }
  reset() {
    this.initialized = false;
  }
}

const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

/** Defaults tuned for landmarks in normalized [0,1] image units. */
export const LANDMARK_FILTER: OneEuroParams = { minCutoff: 1.6, beta: 3.5, dCutoff: 1.0 };

export class OneEuroFilter {
  private x = new LowPass();
  private dx = new LowPass();
  private lastT = -1;

  constructor(private p: OneEuroParams = LANDMARK_FILTER) {}

  /** @param tSec timestamp in seconds */
  filter(value: number, tSec: number): number {
    if (this.lastT < 0) {
      this.lastT = tSec;
      this.dx.filter(0, 1);
      return this.x.filter(value, 1);
    }
    let dt = tSec - this.lastT;
    if (dt <= 1e-4) dt = 1 / 60;
    this.lastT = tSec;
    const derivative = (value - this.x.value) / dt;
    const edx = this.dx.filter(derivative, alpha(this.p.dCutoff, dt));
    const cutoff = this.p.minCutoff + this.p.beta * Math.abs(edx);
    return this.x.filter(value, alpha(cutoff, dt));
  }

  reset() {
    this.x.reset();
    this.dx.reset();
    this.lastT = -1;
  }
}
