// Prepares the same-origin MediaPipe assets that the app loads at runtime:
//  - copies the WASM runtime out of node_modules into a *versioned* folder
//    (public/mediapipe/<version>/) so it can be cached as immutable;
//  - makes sure the gesture model exists (it is committed to the repo; it is
//    only downloaded if missing) and verifies its SHA-256.
// Runs automatically before `npm run dev` and `npm run build` (also on Vercel).
import { existsSync, mkdirSync, cpSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'node_modules/@mediapipe/tasks-vision/package.json'), 'utf8'));
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const mpDir = join(root, 'public/mediapipe');
const wasmDst = join(mpDir, pkg.version);

mkdirSync(mpDir, { recursive: true });
for (const d of readdirSync(mpDir)) if (d !== pkg.version) rmSync(join(mpDir, d), { recursive: true, force: true });
cpSync(wasmSrc, wasmDst, { recursive: true });
console.log(`[assets] MediaPipe wasm ${pkg.version} -> public/mediapipe/${pkg.version}`);

const MODEL = {
  file: join(root, 'public/models/gesture_recognizer.task'),
  url: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  sha256: '97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482',
};
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

if (!existsSync(MODEL.file)) {
  console.log('[assets] model missing, downloading', MODEL.url);
  const res = await fetch(MODEL.url);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
  mkdirSync(dirname(MODEL.file), { recursive: true });
  writeFileSync(MODEL.file, Buffer.from(await res.arrayBuffer()));
}
const got = sha(readFileSync(MODEL.file));
if (got !== MODEL.sha256) {
  throw new Error(`[assets] gesture_recognizer.task checksum mismatch: ${got}`);
}
console.log('[assets] model OK (sha256 verified)');
