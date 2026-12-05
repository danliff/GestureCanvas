// Runs the real detector on the sample photos (via fake camera) and stores
// the raw landmarks as regression fixtures for the unit tests.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5181, BASE = `http://127.0.0.1:${PORT}/`;
const proc = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const out = {};
try {
  for (const name of ['victory', 'thumbs_up', 'two_hands', 'pointing_up']) {
    const video = join(root, 'test-results/fixtures', `${name}.y4m`);
    const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`] });
    const page = await b.newPage();
    await page.goto(BASE);
    await page.waitForFunction(() => window.__app?.controller.lastFrame?.hands.length > 0, null, { timeout: 40000 });
    await page.waitForTimeout(1500);
    out[name] = await page.evaluate(() => ({ aspect: window.__app.controller.lastFrame.aspect, hands: window.__app.controller.lastFrame.hands, backend: window.__app.tracker.backendKind }));
    console.log(name, out[name].hands.length, 'hand(s)', 'backend', out[name].backend, out[name].hands.map((h) => [h.handedness, h.canned]));
    await b.close();
  }
} finally { proc.kill(); }
mkdirSync(join(root, 'tests/fixtures'), { recursive: true });
writeFileSync(join(root, 'tests/fixtures/real-hands.json'), JSON.stringify(out));
