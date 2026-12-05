import { defineConfig, type Plugin } from 'vite';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const mpVersion: string = JSON.parse(
  readFileSync(join(root, 'node_modules/@mediapipe/tasks-vision/package.json'), 'utf8'),
).version;

/** byte sizes of the runtime assets → exact loading progress even when the
 *  host compresses responses (Content-Length is then the compressed size) */
function assetBytes() {
  const size = (p: string) => (existsSync(join(root, 'public', p)) ? statSync(join(root, 'public', p)).size : 0);
  return {
    vision_wasm_internal: size(`mediapipe/${mpVersion}/vision_wasm_internal.wasm`),
    vision_wasm_module_internal: size(`mediapipe/${mpVersion}/vision_wasm_module_internal.wasm`),
    model: size('models/gesture_recognizer.task'),
  };
}

/** Public site URL for absolute Open Graph links. Vercel provides the
 *  production domain at build time; SITE_URL overrides it. */
function siteUrl() {
  const raw = process.env.SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || 'localhost:4173';
  const url = /^https?:\/\//.test(raw) ? raw : `${raw.startsWith('localhost') ? 'http' : 'https'}://${raw}`;
  return url.replace(/\/$/, '');
}

function htmlSiteUrl(): Plugin {
  return {
    name: 'html-site-url',
    transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', siteUrl()),
  };
}

/** The production security headers live in vercel.json; `vite preview`
 *  serves the same ones so CSP problems show up locally before deploying. */
function productionHeaders(): Record<string, string> {
  const cfg = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  const all = cfg.headers.find((h: { source: string }) => h.source === '/(.*)');
  return Object.fromEntries(all.headers.filter((h: { key: string }) => h.key !== 'Strict-Transport-Security').map((h: { key: string; value: string }) => [h.key, h.value]));
}

export default defineConfig({
  server: { port: 5173, host: '127.0.0.1' },
  preview: { port: 4173, host: '127.0.0.1', headers: productionHeaders() },
  define: {
    __MP_WASM_PATH__: JSON.stringify(`/mediapipe/${mpVersion}`),
    __MP_ASSET_BYTES__: JSON.stringify(assetBytes()),
  },
  plugins: [htmlSiteUrl()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, sourcemap: false },
  // the MediaPipe detector runs in a module worker
  worker: { format: 'es' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as never);
