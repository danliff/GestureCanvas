// Renders the share cover (public/og-cover.jpg, 1200×630) from the real app
// in ?cover mode, plus PNG icons from public/favicon.svg.
// Usage: npm run make:social
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5183, BASE = `http://127.0.0.1:${PORT}/`;
const proc = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const launch = async () => { try { return await chromium.launch({ channel: 'chrome' }); } catch { return chromium.launch(); } };
const b = await launch();
try {
  const page = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(BASE + '?cover&nocam&lang=zh&adaptive=0&tier=0');
  await page.waitForFunction(() => window.__app?.engine.morphProgress >= 1, null, { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(root, 'public/og-cover.jpg'), type: 'jpeg', quality: 88 });
  console.log('og-cover.jpg written');

  const svg = readFileSync(join(root, 'public/favicon.svg'), 'utf8');
  for (const [name, size] of [['favicon-32.png', 32], ['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    // full-bleed dark background: platforms apply their own corner masks
    await p.setContent(`<body style="margin:0;background:#020304">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
    await p.screenshot({ path: join(root, 'public', name), omitBackground: name === 'favicon-32.png' });
    await p.close();
    console.log(name, 'written');
  }
} finally {
  await b.close();
  proc.kill();
}
