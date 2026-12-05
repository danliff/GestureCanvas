/// <reference lib="webworker" />
// MediaPipe inference off the main thread. Receives ImageBitmaps, returns
// plain landmark arrays. One frame in flight at a time (backpressure is
// handled by the main thread). Camera frames never leave this device:
// the worker only returns landmark coordinates.
import { createMPDetector, runMPDetector } from './mediapipeDetector';
import type { DetectorConfig } from './DetectorBackend';

type Det = Awaited<ReturnType<typeof createMPDetector>>['det'];
let det: Det | null = null;
let lastTs = 0;
let lastProgress = 0;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const created = await createMPDetector(m.cfg as DetectorConfig, true, (value) => {
        const now = performance.now();
        if (value < 1 && now - lastProgress < 80) return; // throttle messages
        lastProgress = now;
        self.postMessage({ type: 'progress', value });
      });
      det = created.det;
      self.postMessage({ type: 'ready', delegate: created.delegate });
    } else if (m.type === 'frame') {
      const bitmap = m.bitmap as ImageBitmap;
      if (!det) {
        bitmap.close();
        self.postMessage({ type: 'error', message: 'not ready' });
        return;
      }
      const ts = Math.max(m.timestamp as number, lastTs + 1); // must increase
      lastTs = ts;
      try {
        const result = runMPDetector(det, bitmap, ts);
        self.postMessage({ type: 'result', result });
      } finally {
        bitmap.close();
      }
    } else if (m.type === 'close') {
      det?.close();
      det = null;
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: (err as Error).message ?? String(err) });
  }
};
