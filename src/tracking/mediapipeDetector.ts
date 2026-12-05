import { FilesetResolver, GestureRecognizer as MPGestureRecognizer, type Category } from '@mediapipe/tasks-vision';

import type { DetectorConfig, DetectResult } from './DetectorBackend';
import { installNetworkGuard } from './networkGuard';

// MediaPipe-specific code, imported by the worker and (lazily) by the
// main-thread fallback, so the main bundle does not carry MediaPipe.

export type MPDetector = MPGestureRecognizer;
export type ProgressFn = (fraction: number) => void;

/** Download stalls longer than this abort the load (slow is fine, stuck is not). */
const STALL_MS = 25000;

/**
 * fetch() that reports bytes as they arrive. `expected` is the uncompressed
 * size known at build time; Content-Length is only a fallback because hosts
 * may compress the response.
 */
async function fetchBytes(url: string, expected: number, onBytes: (n: number, total: number) => void): Promise<Uint8Array> {
  const ctl = new AbortController();
  let timer = setTimeout(() => ctl.abort(), STALL_MS);
  const bump = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(), STALL_MS);
  };
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.split('/').pop()}`);
    const encoded = res.headers.get('content-encoding');
    const total = expected || (!encoded && Number(res.headers.get('content-length'))) || 0;
    if (!res.body) {
      const buf = new Uint8Array(await res.arrayBuffer());
      onBytes(buf.length, total || buf.length);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bump();
      chunks.push(value);
      n += value.length;
      onBytes(n, total);
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Error('download stalled (network too slow or offline)');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Shared by the worker and the main-thread fallback. */
export async function createMPDetector(
  cfg: DetectorConfig,
  useModule: boolean,
  onProgress?: ProgressFn,
): Promise<{ det: MPDetector; delegate: 'GPU' | 'CPU' }> {
  installNetworkGuard(); // keep MediaPipe's usage telemetry on the device
  const variant = useModule ? 'vision_wasm_module_internal' : 'vision_wasm_internal';
  const fileset = await FilesetResolver.forVisionTasks(cfg.wasmPath, useModule);
  const loaded = [0, 0];
  const totals = [cfg.expectedBytes?.[variant] ?? 0, cfg.expectedBytes?.model ?? 0];
  const report = () => {
    const l = loaded[0] + loaded[1];
    const t = Math.max(totals[0] + totals[1], l, 1);
    onProgress?.(l / t);
  };
  const [wasm, model] = await Promise.all([
    fetchBytes(fileset.wasmBinaryPath, totals[0], (n, t) => { loaded[0] = n; totals[0] = t; report(); }),
    fetchBytes(cfg.modelPath, totals[1], (n, t) => { loaded[1] = n; totals[1] = t; report(); }),
  ]);
  // Hand the already-downloaded bytes to MediaPipe (no second download).
  const wasmUrl = URL.createObjectURL(new Blob([wasm as BlobPart], { type: 'application/wasm' }));
  let lastErr: unknown;
  try {
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const det = await MPGestureRecognizer.createFromOptions(
          { ...fileset, wasmBinaryPath: wasmUrl },
          {
            baseOptions: { modelAssetBuffer: model, delegate },
            runningMode: 'VIDEO',
            numHands: cfg.numHands,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          },
        );
        return { det, delegate };
      } catch (err) {
        lastErr = err;
      }
    }
  } finally {
    URL.revokeObjectURL(wasmUrl);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export function runMPDetector(det: MPDetector, image: TexImageSource, timestamp: number): DetectResult {
  const t0 = performance.now();
  const r = det.recognizeForVideo(image, timestamp);
  const inferenceMs = performance.now() - t0;
  const gestures: Category[][] = (r as unknown as { gestures: Category[][] }).gestures ?? [];
  const first = (c?: Category[]) => (c && c[0] ? { categoryName: c[0].categoryName, score: c[0].score } : undefined);
  return {
    landmarks: r.landmarks.map((hand) => hand.map((p) => ({ x: p.x, y: p.y, z: p.z }))),
    handedness: r.handedness.map(first),
    gestures: r.landmarks.map((_, i) => first(gestures[i])),
    inferenceMs,
  };
}
