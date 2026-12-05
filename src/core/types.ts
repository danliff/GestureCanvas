// Shared data contracts between modules. Every stage of the pipeline only
// depends on these shapes, so sources (camera / simulator) and consumers
// (recognizer / renderer) can be swapped independently.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Handedness = 'Left' | 'Right';

/** One hand as delivered by a tracking source, in DISPLAY space:
 *  x,y normalized to [0,1] of the (mirrored) preview, y pointing down. */
export interface RawHand {
  handedness: Handedness;
  handednessScore: number;
  landmarks: Vec3[]; // 21 points
  /** Optional category from MediaPipe's canned gesture classifier. */
  canned?: { name: string; score: number };
}

export interface TrackingFrame {
  /** performance.now() timestamp of the video frame, ms */
  timestamp: number;
  hands: RawHand[];
  inferenceMs: number;
  source: 'camera' | 'simulated';
  /** video width / height, used to make geometry isotropic */
  aspect: number;
}

export type HandStatus = 'tracked' | 'coasting';

/** A hand after identity matching + One Euro smoothing. */
export interface TrackedHand {
  id: number;
  handedness: Handedness;
  status: HandStatus;
  landmarks: Vec3[];
  confidence: number;
  canned?: { name: string; score: number };
  firstSeen: number;
  lastSeen: number;
}

export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';

export interface HandFeatures {
  /** palm centre, display-normalized */
  palm: Vec3;
  /** wrist → middle-MCP length in aspect-corrected units */
  scale: number;
  /** 0 = fully curled, 1 = fully extended: [thumb, index, middle, ring, pinky] */
  extension: [number, number, number, number, number];
  /** mean extension of the four long fingers */
  openness: number;
  /** |thumbTip - indexTip| / scale */
  pinchDistance: number;
  /** palm velocity in display units / second (x right, y down) */
  velocity: { x: number; y: number };
  speed: number;
  /** radians, atan2(vy, vx) */
  direction: number;
  /** auxiliary geometric cues, exposed for gesture definitions + debugging */
  cues: Record<string, number>;
}

export interface HandAnalysis {
  handId: number;
  handedness: Handedness;
  status: HandStatus;
  features: HandFeatures;
  scores: Record<string, number>;
  /** continuous gestures: score for staying engaged */
  sustain: Record<string, number>;
  top: { id: string; score: number };
  swipe?: 'left' | 'right';
}

export type ControlMode = 'idle' | 'free' | 'pinch' | 'two_hand';

export type GestureEvent =
  | { type: 'gesture'; id: string; confidence: number; handId: number }
  | { type: 'swipe'; direction: 'left' | 'right'; handId: number }
  | { type: 'pinch-start' | 'pinch-end'; handId: number }
  | { type: 'twohand-start' | 'twohand-end' };

export interface ControlState {
  mode: ControlMode;
  events: GestureEvent[];
  activeGesture: string | null;
  candidate: { id: string; score: number; progress: number } | null;
  primaryHandId: number | null;
  pinch: { active: boolean; distance: number; startDistance: number; handId: number | null };
  twoHand: { active: boolean; distance: number; startDistance: number };
  lockedUntil: number;
}
