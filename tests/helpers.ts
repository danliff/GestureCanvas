import type { TrackingFrame, RawHand } from '../src/core/types';
import { syntheticRawHand, type PoseName, type Placement, type PoseParams } from '../src/sim/SyntheticHand';
import { HandSmoother } from '../src/tracking/HandSmoother';
import { GestureRecognizer } from '../src/gesture/GestureRecognizer';
import { GestureStateMachine } from '../src/gesture/GestureStateMachine';
import type { ControlState } from '../src/core/types';

export const ASPECT = 4 / 3;
export const frame = (t: number, hands: RawHand[]): TrackingFrame => ({
  timestamp: t, hands, inferenceMs: 5, source: 'simulated', aspect: ASPECT,
});
export const hand = (pose: PoseName | PoseParams, pl: Partial<Placement> = {}) =>
  syntheticRawHand(pose, { x: 0.5, y: 0.5, size: 0.25, ...pl });

/** Full pipeline harness: smoother → recognizer → state machine, 30 Hz. */
export class Pipeline {
  smoother = new HandSmoother();
  recognizer = new GestureRecognizer();
  sm = new GestureStateMachine(this.recognizer);
  t = 1000;
  log: ControlState[] = [];
  step(hands: RawHand[], dtMs = 33) {
    this.t += dtMs;
    const tracked = this.smoother.update(frame(this.t, hands));
    const analyses = this.recognizer.analyze(tracked, ASPECT, this.t);
    const s = this.sm.update(analyses, this.t, ASPECT);
    this.log.push(s);
    return { s, analyses };
  }
  hold(hands: RawHand[] | (() => RawHand[]), ms: number, dtMs = 33) {
    let last!: ReturnType<Pipeline['step']>;
    for (let e = 0; e < ms; e += dtMs) last = this.step(typeof hands === 'function' ? hands() : hands, dtMs);
    return last;
  }
  events() { return this.log.flatMap((s) => s.events); }
}
