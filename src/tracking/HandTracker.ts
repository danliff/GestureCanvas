import type { Handedness, RawHand, TrackingFrame } from '../core/types';
import {
  MainThreadBackend,
  WorkerBackend,
  type DetectResult,
  type DetectorBackend,
  type DetectorConfig,
} from './DetectorBackend';

export type TrackerStatus =
  | 'idle'
  | 'requesting-camera'
  | 'loading-model'
  | 'running'
  | 'no-camera'
  | 'error'
  | 'stopped';

/** Why the camera could not be used, for user-facing messages. */
export type CameraProblem = 'denied' | 'not-found' | 'busy' | 'insecure' | 'unsupported' | 'unknown';

export interface HandTrackerOptions extends DetectorConfig {
  /** upper bound on detection rate; rendering runs independently at display rate */
  targetHz: number;
  /** run inference in a Web Worker (falls back to main thread if unavailable) */
  useWorker: boolean;
  /** MediaPipe documents raw (unmirrored) frames as giving subject handedness.
   *  Some camera/driver combos invert it; flip with ?swapHands=1. */
  swapHandedness: boolean;
  width: number;
  height: number;
}

export const DEFAULT_TRACKER_OPTIONS: HandTrackerOptions = {
  wasmPath: __MP_WASM_PATH__,
  modelPath: '/models/gesture_recognizer.task',
  expectedBytes: __MP_ASSET_BYTES__,
  numHands: 2,
  targetHz: 30,
  useWorker: true,
  swapHandedness: false,
  width: 640,
  height: 480,
};

type Listener = (frame: TrackingFrame) => void;

/**
 * Owns the webcam stream and the detector backend. Runs its own loop
 * (requestVideoFrameCallback) with at most one frame in flight, so
 * detection cadence is fully decoupled from the render loop.
 * Emits frames in DISPLAY (mirrored) space.
 *
 * The camera can be switched off and on repeatedly (stopCamera / start):
 * the model stays loaded in between; dispose() releases everything.
 */
export class HandTracker {
  readonly opts: HandTrackerOptions;
  readonly video: HTMLVideoElement;
  status: TrackerStatus = 'idle';
  statusDetail = '';
  problem: CameraProblem | null = null;
  delegate = '';
  backendKind = '';
  /** measured detection frequency */
  hz = 0;
  lastInferenceMs = 0;
  /** model download progress 0..1 */
  progress = 0;

  private stream: MediaStream | null = null;
  private backend: DetectorBackend | null = null;
  private backendPromise: Promise<DetectorBackend | null> | null = null;
  private listeners = new Set<Listener>();
  private running = false;
  private session = 0;
  private inFlight = false;
  private lastVideoTime = -1;
  private lastRun = 0;
  private inferEma = 0;
  private hzWindow: number[] = [];
  private rvfcHandle = 0;
  private timeoutHandle = 0;
  private consecutiveFailures = 0;

  constructor(opts: Partial<HandTrackerOptions> = {}) {
    this.opts = { ...DEFAULT_TRACKER_OPTIONS, ...opts };
    this.video = document.createElement('video');
    // iOS Safari: inline playback without fullscreen, no audio, no autoplay block
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('muted', '');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  onFrame(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get cameraOn(): boolean {
    return this.running;
  }

  get modelReady(): boolean {
    return this.backend !== null;
  }

  /**
   * Opens the camera and (if needed) loads the model, in parallel.
   * Must be called from a user gesture the first time (permission prompt).
   */
  async start(onProgress?: (fraction: number) => void): Promise<boolean> {
    if (this.running) return true;
    const session = ++this.session;
    this.problem = null;
    if (!this.backendPromise) {
      this.progress = 0;
      this.backendPromise = this.createBackend((p) => {
        this.progress = p;
        onProgress?.(p);
      });
    } else if (this.backend) {
      onProgress?.(1);
    }

    const camOk = await this.openCamera();
    if (session !== this.session) {
      this.closeStream();
      return false;
    }
    if (!camOk) return false;

    if (!this.backend) this.setStatus('loading-model');
    const backend = await this.backendPromise;
    if (session !== this.session) {
      this.closeStream();
      return false;
    }
    if (!backend) {
      this.backendPromise = null; // allow a retry
      this.closeStream();
      return false;
    }
    this.backend = backend;
    this.running = true;
    this.lastVideoTime = -1;
    this.setStatus('running');
    this.schedule();
    return true;
  }

  private async openCamera(): Promise<boolean> {
    if (!window.isSecureContext) return this.fail('insecure', 'camera needs HTTPS');
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('unsupported', 'getUserMedia unsupported');
    this.setStatus('requesting-camera');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: this.opts.width },
          height: { ideal: this.opts.height },
          frameRate: { ideal: 30, max: 30 },
        },
      });
    } catch (err) {
      const name = (err as Error).name;
      const kind: CameraProblem =
        name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'not-found'
        : name === 'NotReadableError' || name === 'AbortError' ? 'busy'
        : 'unknown';
      return this.fail(kind, name || String(err));
    }
    // the camera might be revoked / unplugged while running
    this.stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (this.running) {
        this.stopCamera();
        this.fail('busy', 'camera disconnected');
      }
    });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);
    await this.waitForVideo();
    return true;
  }

  private fail(problem: CameraProblem, detail: string): false {
    this.problem = problem;
    this.setStatus('no-camera', detail);
    return false;
  }

  private async createBackend(onProgress: (p: number) => void): Promise<DetectorBackend | null> {
    const candidates: Array<() => DetectorBackend> = [];
    if (this.opts.useWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
      candidates.push(() => new WorkerBackend(this.opts));
    }
    candidates.push(() => new MainThreadBackend(this.opts));
    let lastErr = '';
    for (const make of candidates) {
      let b: DetectorBackend | null = null;
      try {
        b = make();
        this.delegate = await b.init(onProgress);
        this.backendKind = b.kind;
        onProgress(1);
        return b;
      } catch (err) {
        lastErr = (err as Error).message;
        console.warn(`[HandTracker] ${b?.kind ?? 'backend'} init failed:`, lastErr);
        b?.close();
        // a download failure will not be fixed by another backend
        if (/HTTP|stalled|Failed to fetch|NetworkError|Load failed/i.test(lastErr)) break;
      }
    }
    this.setStatus('error', lastErr);
    return null;
  }

  get aspect(): number {
    return this.video.videoWidth && this.video.videoHeight
      ? this.video.videoWidth / this.video.videoHeight
      : 4 / 3;
  }

  private waitForVideo(): Promise<void> {
    if (this.video.readyState >= 2 && this.video.videoWidth > 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        this.video.removeEventListener('loadeddata', done);
        resolve();
      };
      this.video.addEventListener('loadeddata', done);
      setTimeout(done, 4000);
    });
  }

  private schedule() {
    if (!this.running) return;
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (v.requestVideoFrameCallback) {
      this.rvfcHandle = v.requestVideoFrameCallback(() => this.tick());
    } else {
      this.timeoutHandle = window.setTimeout(() => this.tick(), 1000 / this.opts.targetHz);
    }
  }

  private tick() {
    if (!this.running || !this.backend) return;
    const now = performance.now();
    // Slow devices: leave idle time between inferences so rendering stays smooth.
    const minGap = Math.max(1000 / this.opts.targetHz - 4, this.inferEma * 1.25);
    if (!this.inFlight && this.video.currentTime !== this.lastVideoTime && now - this.lastRun >= minGap) {
      this.lastVideoTime = this.video.currentTime;
      this.lastRun = now;
      this.inFlight = true;
      const session = this.session;
      this.backend
        .detect(this.video, now)
        .then((r) => {
          this.consecutiveFailures = 0;
          this.inferEma += (r.inferenceMs - this.inferEma) * 0.1;
          if (this.running && session === this.session) this.emit(r, now);
        })
        .catch((err) => {
          // A failed inference must not kill the loop.
          if (this.running && ++this.consecutiveFailures % 30 === 1) console.warn('[HandTracker] inference failed', err);
        })
        .finally(() => (this.inFlight = false));
    }
    this.schedule();
  }

  private emit(r: DetectResult, captureTime: number) {
    this.lastInferenceMs = r.inferenceMs;
    const hands: RawHand[] = r.landmarks.map((lm, i) => {
      const cat = r.handedness[i];
      let handedness: Handedness = cat?.categoryName === 'Left' ? 'Left' : 'Right';
      if (this.opts.swapHandedness) handedness = handedness === 'Left' ? 'Right' : 'Left';
      const g = r.gestures[i];
      return {
        handedness,
        handednessScore: cat?.score ?? 0.5,
        // Mirror x so landmarks live in the same space as the mirrored preview.
        landmarks: lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
        canned: g ? { name: g.categoryName, score: g.score } : undefined,
      };
    });
    const now = performance.now();
    this.hzWindow.push(now);
    while (this.hzWindow.length && now - this.hzWindow[0] > 1000) this.hzWindow.shift();
    this.hz = this.hzWindow.length;
    const frame: TrackingFrame = {
      timestamp: captureTime,
      hands,
      inferenceMs: r.inferenceMs,
      source: 'camera',
      aspect: this.aspect,
    };
    this.listeners.forEach((fn) => fn(frame));
  }

  private setStatus(s: TrackerStatus, detail = '') {
    this.status = s;
    this.statusDetail = detail;
  }

  private closeStream() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
  }

  /** Release the camera (indicator light goes off); keep the model loaded. */
  stopCamera() {
    this.session++;
    this.running = false;
    const v = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void };
    if (this.rvfcHandle && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(this.rvfcHandle);
    clearTimeout(this.timeoutHandle);
    this.closeStream();
    this.hz = 0;
    this.hzWindow = [];
    if (this.status !== 'no-camera' && this.status !== 'error') this.setStatus('stopped');
  }

  /** Release camera, worker and model memory. The tracker can still be restarted. */
  release() {
    this.stopCamera();
    const pending = this.backendPromise;
    this.backendPromise = null;
    this.backend = null;
    pending?.then((b) => b?.close()).catch(() => undefined);
    this.setStatus('idle');
  }

  dispose() {
    this.release();
    this.listeners.clear();
    this.setStatus('stopped');
  }

}

export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
