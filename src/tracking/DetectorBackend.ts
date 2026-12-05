export interface DetectorConfig {
  /** folder holding vision_wasm[_module]_internal.{js,wasm} */
  wasmPath: string;
  modelPath: string;
  numHands: number;
  /** uncompressed byte sizes, for accurate progress */
  expectedBytes?: Record<string, number>;
}

/** Plain, structured-clone friendly detection result. */
export interface DetectResult {
  landmarks: Array<Array<{ x: number; y: number; z: number }>>;
  handedness: Array<{ categoryName: string; score: number } | undefined>;
  gestures: Array<{ categoryName: string; score: number } | undefined>;
  inferenceMs: number;
}

export interface DetectorBackend {
  readonly kind: 'worker' | 'main';
  init(onProgress?: (fraction: number) => void): Promise<'GPU' | 'CPU'>;
  /** must not be called again until the previous promise settles */
  detect(video: HTMLVideoElement, timestamp: number): Promise<DetectResult>;
  close(): void;
}

const INIT_TIMEOUT_MS = 90000;

/** Inference inside a module Web Worker: the render thread never blocks on it. */
export class WorkerBackend implements DetectorBackend {
  readonly kind = 'worker' as const;
  private worker: Worker;
  private pending: { resolve: (r: DetectResult) => void; reject: (e: Error) => void } | null = null;

  constructor(private cfg: DetectorConfig) {
    this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' });
  }

  init(onProgress?: (fraction: number) => void): Promise<'GPU' | 'CPU'> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('model initialisation timed out')), INIT_TIMEOUT_MS);
      this.worker.onerror = (e) => {
        clearTimeout(timer);
        e.preventDefault?.();
        reject(new Error(e.message || 'worker failed to start'));
      };
      this.worker.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === 'progress') {
          onProgress?.(m.value);
        } else if (m.type === 'ready') {
          clearTimeout(timer);
          this.worker.onmessage = (ev) => this.onMessage(ev);
          resolve(m.delegate);
        } else if (m.type === 'error') {
          clearTimeout(timer);
          reject(new Error(m.message));
        }
      };
      this.worker.postMessage({ type: 'init', cfg: absolutize(this.cfg) });
    });
  }

  private onMessage(e: MessageEvent) {
    const m = e.data;
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (m.type === 'result') p.resolve(m.result as DetectResult);
    else p.reject(new Error(m.message ?? 'detect failed'));
  }

  async detect(video: HTMLVideoElement, timestamp: number): Promise<DetectResult> {
    const bitmap = await createImageBitmap(video);
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.worker.postMessage({ type: 'frame', bitmap, timestamp }, [bitmap]);
    });
  }

  close() {
    this.pending?.reject(new Error('closed'));
    this.pending = null;
    this.worker.postMessage({ type: 'close' });
    this.worker.terminate();
  }
}

function absolutize(cfg: DetectorConfig): DetectorConfig {
  const abs = (p: string) => new URL(p, location.href).href;
  return { ...cfg, wasmPath: abs(cfg.wasmPath), modelPath: abs(cfg.modelPath) };
}

/** Fallback when module workers / OffscreenCanvas are unavailable. */
export class MainThreadBackend implements DetectorBackend {
  readonly kind = 'main' as const;
  private det: import('./mediapipeDetector').MPDetector | null = null;
  private run: typeof import('./mediapipeDetector').runMPDetector | null = null;
  constructor(private cfg: DetectorConfig) {}
  async init(onProgress?: (fraction: number) => void) {
    const mp = await import('./mediapipeDetector');
    const { det, delegate } = await mp.createMPDetector(absolutize(this.cfg), false, onProgress);
    this.det = det;
    this.run = mp.runMPDetector;
    return delegate;
  }
  async detect(video: HTMLVideoElement, timestamp: number) {
    if (!this.det || !this.run) throw new Error('not initialised');
    return this.run(this.det, video, timestamp);
  }
  close() {
    this.det?.close();
    this.det = null;
  }
}
