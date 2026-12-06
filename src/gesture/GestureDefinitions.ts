import type { HandFeatures } from '../core/types';
import { smoothstep } from '../core/math';

/**
 * A gesture is just a named scoring function over hand features.
 * Add a new gesture by appending a definition here (or calling
 * GestureRecognizer.register) — nothing else needs to change.
 */
export interface GestureDefinition {
  id: string;
  label: string;
  /** discrete gestures fire once; continuous ones drive a parameter */
  kind: 'discrete' | 'continuous';
  evaluate(f: HandFeatures): number;
  /** continuous gestures: score used to *stay* engaged once started
   *  (defaults to evaluate). Lets engagement be stricter than holding. */
  sustain?(f: HandFeatures): number;
  /** MediaPipe canned category that corroborates this gesture */
  canned?: string;
  /** how long the pose must be held before it fires */
  holdMs?: number;
  icon?: string;
}

const AND = (...xs: number[]) => Math.min(...xs);
const curled = (e: number) => 1 - e;
// thumb and index segments cross in the image (negative = they don't); the
// distance past the index line only filters grazing contacts
const crossedOver = (f: HandFeatures) => smoothstep(0.05, 0.2, f.cues.thumbPastIndex);

function pinchPose(f: HandFeatures): number {
  const [, , m, r, p] = f.extension;
  const thumbActive = smoothstep(0.55, 0.85, f.cues.thumbTipToPalm);
  const indexOut = smoothstep(0.6, 0.85, f.cues.indexTipToPalm);
  return AND(curled(m), curled(r), curled(p), thumbActive, indexOut);
}

export const DEFAULT_GESTURES: GestureDefinition[] = [
  {
    id: 'open_palm',
    label: 'Open Palm',
    icon: '✋',
    kind: 'discrete',
    canned: 'Open_Palm',
    holdMs: 220,
    evaluate: (f) => {
      const [t, i, m, r, p] = f.extension;
      return AND(i, m, r, p, smoothstep(0.35, 0.65, t), smoothstep(0.55, 0.85, f.pinchDistance));
    },
  },
  {
    id: 'closed_fist',
    label: 'Closed Fist',
    icon: '✊',
    kind: 'discrete',
    canned: 'Closed_Fist',
    holdMs: 220,
    evaluate: (f) => {
      const [, i, m, r, p] = f.extension;
      const tipsIn = 1 - smoothstep(0.75, 1.05, f.cues.indexTipToPalm);
      // a real fist keeps the thumb wrapped close to the palm (finger heart doesn't)
      const thumbTucked = 1 - smoothstep(0.8, 1.0, f.cues.thumbTipToPalm);
      return AND(curled(i), curled(m), curled(r), curled(p), 1 - f.cues.thumbUp, tipsIn, thumbTucked);
    },
  },
  {
    id: 'thumb_up',
    label: 'Thumb Up',
    icon: '👍',
    kind: 'discrete',
    canned: 'Thumb_Up',
    holdMs: 260,
    evaluate: (f) => {
      const [t, i, m, r, p] = f.extension;
      const free = smoothstep(0.3, 0.5, f.cues.dMid); // thumb not resting on the index
      return AND(smoothstep(0.4, 0.7, t), curled(i), curled(m), curled(r), curled(p), f.cues.thumbUp, free);
    },
  },
  {
    id: 'victory',
    label: 'Victory',
    icon: '✌️',
    kind: 'discrete',
    canned: 'Victory',
    holdMs: 240,
    evaluate: (f) => {
      const [, i, m, r, p] = f.extension;
      return AND(i, m, curled(r), curled(p), smoothstep(0.22, 0.42, f.cues.vSpread));
    },
  },
  {
    // Korean finger heart: thumb crossed over the index, other three fingers
    // folded. Primary cue: thumb and index segments cross in the image (2D "X"),
    // which held in every frame of a real webcam recording and in no other pose.
    // Fallback cue: tips pressed together with a bent index.
    id: 'finger_heart',
    label: 'Finger Heart',
    icon: '🫰',
    kind: 'discrete',
    holdMs: 260,
    evaluate: (f) => {
      const [, , m, r, p] = f.extension;
      const folded = (e: number) => 1 - smoothstep(0.35, 0.65, e);
      const raised = smoothstep(0.55, 0.8, f.cues.thumbTipToPalm);
      const outOfFist = smoothstep(0.6, 0.85, f.cues.indexTipToPalm);
      const touching = 1 - smoothstep(0.3, 0.55, Math.min(f.cues.dTip, f.cues.dMid));
      const bentIndex = 1 - smoothstep(0.9, 0.99, f.cues.indexStraight);
      const evidence = Math.max(crossedOver(f), Math.min(touching, bentIndex));
      return AND(folded(m), folded(r), folded(p), raised, outOfFist, evidence);
    },
  },
  {
    // Fingers Crossed (🤞): middle finger crosses over the index finger.
    // Both index and middle are relatively extended, ring+pinky are curled.
    // The key cue: middle fingertip is on the thumb-side of the index finger.
    id: 'fingers_crossed',
    label: 'Fingers Crossed',
    icon: '🤞',
    kind: 'discrete',
    holdMs: 200,
    evaluate: (f) => {
      const [, i, m, r, p] = f.extension;
      // Both index and middle should be somewhat extended
      const extended = AND(smoothstep(0.3, 0.6, i), smoothstep(0.3, 0.6, m));
      // Ring and pinky should be curled
      const folded = AND(curled(r), curled(p));
      // The middle-index crossing: middle tip is close to index and crosses over
      // We detect this via the cues: vSpread should be very small (fingers touching/crossing)
      const crossed = 1 - smoothstep(0.08, 0.25, f.cues.vSpread);
      // The tips should be close together (index tip to middle tip)
      const tipClose = smoothstep(0.02, 0.15, f.pinchDistance) * (1 - smoothstep(0.5, 0.8, f.pinchDistance));
      return AND(extended, folded, Math.max(crossed, tipClose * 0.8));
    },
  },
  {
    // Caliper pose: thumb + index active, other three fingers folded.
    // It must START with the fingers apart (a closed start is a finger heart);
    // once engaged it survives closing all the way, so it never turns into one.
    id: 'pinch',
    label: 'Pinch',
    icon: '🤏',
    kind: 'continuous',
    holdMs: 150,
    // a crossed thumb (finger heart) can never start a pinch
    evaluate: (f) => Math.min(pinchPose(f), smoothstep(0.38, 0.55, f.pinchDistance), 1 - crossedOver(f)),
    sustain: (f) => pinchPose(f),
  },
];
