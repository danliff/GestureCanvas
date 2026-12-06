// End-to-end tests against the PRODUCTION build (or a deployed URL).
//
//   npm run test:e2e                      build, serve with `vite preview` (same
//                                         security headers as vercel.json), test
//   node scripts/e2e.mjs --base <url>     test an existing deployment
//   add --headed to watch, --only <group> to run one group
//
// Real browser, real WebGL, real MediaPipe model. Camera input is faked with
// Chrome's --use-file-for-fake-video-capture fed with Y4M clips built from
// MediaPipe's public sample photos. Safari is covered with Playwright WebKit
// (layout / WebGL / touch; WebKit has no fake camera). Real cameras and real
// phones still need manual verification — see docs/TESTING.md.
import { chromium, webkit, devices } from 'playwright';
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'test-results');
const cache = join(out, 'fixtures');
mkdirSync(cache, { recursive: true });
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const headed = process.argv.includes('--headed');
const ONLY = arg('--only');
const REMOTE = arg('--base');
const PORT = 4179;
const BASE = (REMOTE ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, '') + '/';
const ORIGIN = new URL(BASE).origin;
const results = [];
const W = 640, H = 480;

const IMAGES = {
  victory: 'https://storage.googleapis.com/mediapipe-tasks/gesture_recognizer/victory.jpg',
  thumbs_up: 'https://storage.googleapis.com/mediapipe-tasks/gesture_recognizer/thumbs_up.jpg',
  two_hands: 'https://storage.googleapis.com/mediapipe-tasks/hand_landmarker/woman_hands.jpg',
  pointing_up: 'https://storage.googleapis.com/mediapipe-tasks/gesture_recognizer/pointing_up.jpg',
};

function record(group, name, pass, detail = {}) {
  results.push({ group, name, pass, ...detail });
  console.log(`${pass ? '✔' : '✘'} [${group}] ${name}`, Object.keys(detail).length ? JSON.stringify(detail) : '');
}

async function startServer() {
  if (REMOTE) return null;
  if (!process.argv.includes('--no-build')) execSync('npm run build', { cwd: root, stdio: 'inherit' });
  const proc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE)).ok) return proc; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('vite preview did not start');
}

const chromeArgs = (video, extra = []) => [
  '--use-fake-device-for-media-stream',
  ...(video ? [`--use-file-for-fake-video-capture=${video}`] : []),
  '--ignore-gpu-blocklist',
  '--enable-gpu',
  '--autoplay-policy=no-user-gesture-required',
  '--js-flags=--expose-gc',
  ...extra,
];

async function launchChrome(video, { fakeUI = true, extra = [] } = {}) {
  const opts = { headless: !headed, args: chromeArgs(video, [...(fakeUI ? ['--use-fake-ui-for-media-stream'] : []), ...extra]) };
  try {
    return await chromium.launch({ ...opts, channel: 'chrome' }); // installed Chrome: real GPU
  } catch {
    return chromium.launch(opts); // bundled Chromium
  }
}

// Instrumentation injected before any page script: counts camera requests,
// keeps the streams to check that tracks are really stopped, records CSP
// violations.
const INIT = () => {
  window.__gum = { calls: 0, streams: [], constraints: [] };
  const md = navigator.mediaDevices;
  if (md?.getUserMedia) {
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      window.__gum.calls++;
      window.__gum.constraints.push(c);
      const s = await orig(c);
      window.__gum.streams.push(s);
      return s;
    };
  }
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
};
const liveTracks = (page) => page.evaluate(() => window.__gum.streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length);

/** MediaPipe's WASM prints INFO/W-level logs through console.error/warn; those are not errors. */
const isMediaPipeLog = (t) => /^(INFO|W\d{4}|I\d{4}|E\d{4} .*(gl_context|inference_feedback))[: ]/.test(t) || /XNNPACK|OpenGL error checking/.test(t);

async function openPage(browser, query = '', ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...ctxOpts });
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !isMediaPipeLog(m.text())) errors.push(`console: ${m.text()}`);
  });
  page.on('requestfailed', (r) => {
    // aborted by our own route() in the failure test, or by navigation
    if (!/ERR_ABORTED|cancelled/i.test(r.failure()?.errorText ?? '')) errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
  });
  page.on('response', (r) => requests.push({ url: r.url(), status: r.status() }));
  await page.goto(BASE + query);
  await page.waitForFunction(() => window.__app !== undefined && window.__shell !== undefined, null, { timeout: 20000 });
  return { page, errors, ctx, requests };
}

const snap = (page) => page.evaluate(() => window.__app.snapshot());
const csp = (page) => page.evaluate(() => window.__csp);

async function waitFor(page, fn, arg, timeout = 20000) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 100 });
    return true;
  } catch { return false; }
}

/** Decode a JPEG in the browser and write a 640×480 I420 Y4M clip. */
async function buildY4M(browser, name, url) {
  const file = join(cache, `${name}.y4m`);
  if (existsSync(file)) return file;
  const res = await fetch(url);
  const b64 = Buffer.from(await res.arrayBuffer()).toString('base64');
  const page = await browser.newPage();
  const rgba = await page.evaluate(async ({ b64, W, H }) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const s = Math.max(W / img.width, H / img.height);
    g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
    return Array.from(g.getImageData(0, 0, W, H).data);
  }, { b64, W, H });
  await page.close();
  const Y = Buffer.alloc(W * H), U = Buffer.alloc(W * H / 4), V = Buffer.alloc(W * H / 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    Y[y * W + x] = Math.max(0, Math.min(255, 0.299 * r + 0.587 * g + 0.114 * b));
    if (y % 2 === 0 && x % 2 === 0) {
      const j = (y / 2) * (W / 2) + x / 2;
      U[j] = Math.max(0, Math.min(255, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b));
      V[j] = Math.max(0, Math.min(255, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b));
    }
  }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, U, V]);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F30:1 Ip A1:1 C420jpeg\n`);
  writeFileSync(file, Buffer.concat([header, ...Array(30).fill(frame)]));
  return file;
}

// ───────────────────────────────────────────────────────────────────────────
// A. landing page, metadata, sharing, privacy
async function testLanding(browser) {
  const G = 'landing';
  const { page, errors, ctx, requests } = await openPage(browser, '', { locale: 'zh-CN', permissions: ['clipboard-read', 'clipboard-write'] });
  await page.waitForTimeout(2500);
  const s = await snap(page);
  const ui = await page.evaluate(() => ({
    state: window.__shell.state,
    h1: document.querySelector('.landing h1').textContent,
    ctaCamera: !!document.querySelector('[data-start="camera"]')?.offsetParent,
    ctaTouch: !!document.querySelector('[data-start="touch"]')?.offsetParent,
    privacy: document.querySelector('.privacy-note').textContent,
    gum: window.__gum.calls,
    debugVisible: getComputedStyle(document.querySelector('.debug')).display !== 'none',
    devButtons: [...document.querySelectorAll('.shell button')].some((b) => /sim|record|debug/i.test(b.textContent)),
  }));
  record(G, 'landing renders particles + hero + both CTAs', ui.state === 'landing' && s.particles > 5000 && ui.ctaCamera && ui.ctaTouch && ui.h1 === '圣诞快乐', { h1: ui.h1, particles: s.particles, tier: s.qualityTier, fps: +s.fps.toFixed(0) });
  record(G, 'camera is NOT requested before the user clicks start', ui.gum === 0, { getUserMediaCalls: ui.gum });
  record(G, 'privacy notice visible on landing', /不录制/.test(ui.privacy) && /不上传/.test(ui.privacy), { text: ui.privacy.trim() });
  record(G, 'developer UI hidden by default', !ui.debugVisible && !ui.devButtons, { debugVisible: ui.debugVisible });
  await page.screenshot({ path: join(out, 'A1-landing-desktop.png') });

  // metadata
  const meta = await page.evaluate(() => {
    const m = (sel) => document.querySelector(sel)?.getAttribute('content') ?? document.querySelector(sel)?.getAttribute('href');
    return {
      title: document.title, description: m('meta[name="description"]'), ogTitle: m('meta[property="og:title"]'), ogDesc: m('meta[property="og:description"]'),
      ogImage: m('meta[property="og:image"]'), ogUrl: m('meta[property="og:url"]'), twitter: m('meta[name="twitter:card"]'),
      icon: m('link[rel="icon"]'), apple: m('link[rel="apple-touch-icon"]'), manifest: m('link[rel="manifest"]'),
    };
  });
  record(G, 'title, description, Open Graph + Twitter card present', !!(meta.title && meta.description && meta.ogTitle && meta.ogDesc && meta.ogImage && meta.twitter === 'summary_large_image'), meta);
  record(G, 'og:image / og:url are absolute URLs', /^https?:\/\//.test(meta.ogImage) && /^https?:\/\//.test(meta.ogUrl), { ogImage: meta.ogImage });
  const assets = {};
  for (const p of ['/og-cover.jpg', '/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest', '/robots.txt']) {
    const r = await page.request.get(ORIGIN + p);
    assets[p] = `${r.status()} ${r.headers()['content-type'] ?? ''}`;
  }
  record(G, 'share cover, favicons, manifest served', Object.values(assets).every((v) => v.startsWith('200')), assets);

  // privacy modal
  await page.click('.landing [data-act="privacy"]');
  await page.waitForTimeout(400);
  const priv = await page.evaluate(() => document.querySelector('[data-modal="privacy"]').classList.contains('show') && document.querySelector('[data-privacy-body]').textContent);
  await page.screenshot({ path: join(out, 'A2-privacy.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const closed = await page.evaluate(() => !document.querySelector('.modal.show'));
  record(G, 'privacy modal opens (local processing / no upload / no mic) and closes with Esc', !!priv && /不使用麦克风/.test(priv) && /不录制、不保存、不上传/.test(priv) && closed);

  // language switch
  await page.click('.landing [data-act="lang"]');
  await page.waitForTimeout(300);
  const en = await page.evaluate(() => ({ h1: document.querySelector('.landing h1').textContent, cta: document.querySelector('[data-start="camera"]').textContent.trim(), lang: document.documentElement.lang }));
  // the toggle cycles zh → en → ko → zh: two more clicks return to Chinese
  await page.click('.landing [data-act="lang"]');
  await page.waitForTimeout(150);
  const ko = await page.evaluate(() => document.documentElement.lang);
  await page.click('.landing [data-act="lang"]');
  await page.waitForTimeout(150);
  const back = await page.evaluate(() => document.documentElement.lang);
  record(G, 'language toggle cycles en → ko → zh', ko === 'ko-KR' && back === 'zh-CN', { ko, back });
  record(G, 'language toggle zh ⇄ en', en.h1 === 'Merry Christmas' && /camera/i.test(en.cta) && en.lang === 'en', en);

  // theme
  const c0 = await page.evaluate(() => Array.from(window.__app.shapes.get(window.__app.engine.shapeId).colors.slice(0, 30)));
  await page.click('.landing .theme-dot[data-theme="ice"]');
  await page.waitForTimeout(300);
  const th = await page.evaluate(() => ({ url: location.search, colors: Array.from(window.__app.shapes.get(window.__app.engine.shapeId).colors.slice(0, 30)), accent: getComputedStyle(document.getElementById('app')).getPropertyValue('--accent').trim() }));
  const changed = th.colors.some((v, i) => Math.abs(v - c0[i]) > 0.05);
  record(G, 'theme picker recolours particles + updates URL', changed && th.url.includes('theme=ice'), { url: th.url, accent: th.accent });

  // share / copy link
  await page.click('.landing [data-act="customize"]');
  await page.fill('[data-share-msg]', '新年快乐 Mia');
  await page.fill('[data-share-from]', 'Leo');
  await page.click('[data-act="copy"]');
  await page.waitForTimeout(400);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `ERR ${e.message}`);
  const shareUI = await page.evaluate(() => ({ h1: document.querySelector('.landing h1').textContent, snackbar: document.querySelector('[data-snackbar]').textContent, url: location.search }));
  await page.screenshot({ path: join(out, 'A3-share.png') });
  const u = new URL(clip.startsWith('ERR') ? 'http://x' : clip);
  record(G, 'customise greeting → live preview + Copy Link puts a share URL on the clipboard',
    u.searchParams.get('msg') === '新年快乐 Mia' && u.searchParams.get('from') === 'Leo' && u.searchParams.get('theme') === 'ice' && shareUI.h1 === '新年快乐 Mia' && /已复制/.test(shareUI.snackbar),
    { clipboard: clip, snackbar: shareUI.snackbar });
  await page.keyboard.press('Escape');

  // same-origin only + clean console
  const foreign = requests.filter((r) => !r.url.startsWith(ORIGIN) && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  const bad = requests.filter((r) => r.status >= 400);
  record(G, 'all requests same-origin, none failed', foreign.length === 0 && bad.length === 0, { requests: requests.length, foreign: foreign.map((r) => r.url), bad });
  record(G, 'no browser errors / CSP violations', errors.length === 0 && (await csp(page)).length === 0, { errors, csp: await csp(page) });
  await ctx.close();
}

async function testUrlParams(browser) {
  const G = 'url-params';
  const xss = '<img src=x onerror="window.__pwned=1">';
  const long = '一二三四五六七八九十'.repeat(6);
  for (const [label, q, check] of [
    ['custom greeting + signature + theme', `?msg=${encodeURIComponent('Merry Christmas, Mia')}&from=Leo&theme=sakura&lang=en`,
      (r) => r.h1 === 'Merry Christmas, Mia' && r.from === 'from Leo' && r.themeOn === 'sakura' && r.title.startsWith('Merry Christmas, Mia')],
    ['HTML in ?msg is shown as text, never executed', `?msg=${encodeURIComponent(xss)}`,
      (r) => r.h1 === xss.slice(0, 40) && !r.pwned && r.imgs === 0],
    ['over-long ?msg is truncated (40 chars), unknown theme falls back', `?msg=${encodeURIComponent(long)}&theme=nope`,
      (r) => [...r.h1].length === 40 && r.themeOn === 'classic'],
  ]) {
    const { page, errors, ctx } = await openPage(browser, q);
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => ({
      h1: document.querySelector('.landing h1').textContent, from: document.querySelector('.landing [data-from]').textContent,
      themeOn: document.querySelector('.landing .theme-dot.on')?.dataset.theme, title: document.title,
      pwned: !!window.__pwned, imgs: document.querySelectorAll('.shell img').length,
    }));
    record(G, label, check(r) && errors.length === 0, { ...r, errors });
    await ctx.close();
  }
}

// B. touch / mouse fallback mode on desktop
async function testTouchMode(browser) {
  const G = 'touch-mouse';
  const { page, errors, ctx } = await openPage(browser, '');
  await page.waitForTimeout(1200);
  await page.click('[data-start="touch"]');
  await page.waitForTimeout(1500);
  let st = await page.evaluate(() => ({ state: window.__shell.state, tut: window.__shell.tutorial.stepKey, gum: window.__gum.calls, interactive: window.__app.interactive }));
  record(G, 'touch/mouse CTA enters experience without requesting the camera', st.state === 'experience' && st.gum === 0 && st.interactive, st);
  record(G, 'touch/mouse help card shown on first visit', st.tut === 'touch');
  await page.screenshot({ path: join(out, 'B1-touch-mode.png') });
  await page.click('.tutorial [data-next]');

  for (const id of ['star', 'heart', 'galaxy', 'saturn', 'tree']) {
    await page.click(`.shapebar [data-shape="${id}"]`);
    await page.waitForTimeout(id === 'tree' ? 3300 : 3000);
    const s = await snap(page);
    const label = await page.textContent('[data-shape-name]');
    record(G, `shape button → ${id}`, s.shape === id && s.morph >= 1, { shape: s.shape, morph: +s.morph.toFixed(2), title: label });
    if (id === 'heart') await page.screenshot({ path: join(out, 'B2-heart.png') });
  }
  await page.click('.shapebar [data-act="explode"]');
  await page.waitForTimeout(1200);
  record(G, 'burst button explodes particles', (await snap(page)).shape === 'exploded');
  await page.click('.shapebar [data-shape="tree"]');
  await page.click('.shapebar [data-act="ascii"]');
  await page.waitForTimeout(2600);
  record(G, 'ASCII render mode', (await snap(page)).renderMode === 'ascii');
  await page.screenshot({ path: join(out, 'B3-ascii.png') });
  await page.click('.shapebar [data-act="ascii"]');

  const yaw0 = await page.evaluate(() => window.__app.controller.yaw);
  await page.mouse.move(640, 400); await page.mouse.down(); await page.mouse.move(900, 420, { steps: 8 }); await page.mouse.up();
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({ yaw: window.__app.controller.yaw, scale: window.__app.controller.scaleTarget }));
  record(G, 'mouse drag rotates, wheel zooms', after.yaw - yaw0 > 0.3 && after.scale > 1.2, { dYaw: +(after.yaw - yaw0).toFixed(2), scale: +after.scale.toFixed(2) });
  await page.mouse.dblclick(640, 420);
  await page.waitForTimeout(300);
  record(G, 'double-click bursts at the pointer', (await snap(page)).shape === 'exploded');
  await page.click('.shapebar [data-shape="tree"]');

  // sound
  await page.click('.experience [data-act="sound"]');
  await page.waitForTimeout(800);
  const audioOn = await page.evaluate(() => ({ enabled: window.__shell.audio.enabled, state: window.__shell.audio.state }));
  await page.click('.experience [data-act="sound"]');
  await page.waitForTimeout(1800);
  const audioOff = await page.evaluate(() => ({ enabled: window.__shell.audio.enabled, state: window.__shell.audio.state }));
  record(G, 'background music on (Web Audio running) / mute (suspended)', audioOn.enabled && audioOn.state === 'running' && !audioOff.enabled && audioOff.state !== 'running', { audioOn, audioOff });

  // fullscreen
  await page.click('.experience [data-act="fullscreen"]');
  await page.waitForTimeout(800);
  const fs = await page.evaluate(() => !!document.fullscreenElement);
  if (fs) { await page.click('.experience [data-act="fullscreen"]'); await page.waitForTimeout(500); }
  const fsOff = await page.evaluate(() => !document.fullscreenElement);
  record(G, 'fullscreen button enters and leaves fullscreen', fs && fsOff, { entered: fs, left: fsOff });

  // immersive idle
  await page.mouse.move(10, 10);
  await page.waitForTimeout(4600);
  const idle = await page.evaluate(() => document.querySelector('.shell').classList.contains('idle'));
  await page.mouse.move(300, 300);
  await page.waitForTimeout(100);
  const back = await page.evaluate(() => !document.querySelector('.shell').classList.contains('idle'));
  record(G, 'immersive: controls fade after 4 s idle, return on movement', idle && back);

  // debug mode (hidden): D key
  await page.keyboard.press('d');
  await page.waitForTimeout(400);
  const dbg = await page.evaluate(() => getComputedStyle(document.querySelector('.debug')).display !== 'none');
  await page.keyboard.press('d');
  record(G, 'hidden debug panel toggles with D', dbg);

  await page.click('.experience [data-act="exit"]');
  await page.waitForTimeout(900);
  st = await page.evaluate(() => ({ state: window.__shell.state, interactive: window.__app.interactive }));
  record(G, 'exit returns to the landing page', st.state === 'landing' && !st.interactive, st);
  record(G, 'no browser errors / CSP violations', errors.length === 0 && (await csp(page)).length === 0, { errors });
  await ctx.close();
}

// C. phones / tablets (Chrome emulation with touch)
async function noOverflow(page) {
  return page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight;
    const bad = [];
    for (const el of document.querySelectorAll('.shell button, .shell h1, .shell .lede, .shell .privacy-note')) {
      if (!el.offsetParent || getComputedStyle(el).visibility === 'hidden') continue;
      if (el.closest('.shapebar') || el.closest('.scene-selector') || el.closest('.modal:not(.show)') || el.closest('.tutorial:not(.show)')) continue; // scrollable / hidden
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1)) bad.push(`${el.className || el.tagName} ${r.left|0},${r.top|0},${r.right|0},${r.bottom|0}`);
    }
    return { scrollW: document.documentElement.scrollWidth, vw, vh, bad };
  });
}

async function testMobile(browser) {
  const G = 'mobile';
  for (const [name, dev] of [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']], ['iPad Mini', devices['iPad Mini']], ['iPhone 13 landscape', devices['iPhone 13 landscape']]]) {
    const { page, errors, ctx } = await openPage(browser, '?lang=zh', { ...dev });
    await page.waitForTimeout(2500);
    const l = await noOverflow(page);
    const s = await snap(page);
    const tag = name.replace(/\s+/g, '-');
    await page.screenshot({ path: join(out, `C-${tag}-landing.png`) });
    record(G, `${name}: landing fits viewport, no horizontal scroll`, l.bad.length === 0 && l.scrollW <= l.vw, { ...l, tier: s.qualityTier, particles: s.particles, pr: s.pixelRatio });
    record(G, `${name}: starts on a reduced quality tier`, s.qualityTier >= 2, { tier: s.qualityTier, particles: s.particles });

    await page.tap('[data-start="touch"]');
    await page.waitForTimeout(1200);
    await page.tap('.tutorial [data-next]');
    await page.waitForTimeout(600);
    const l2 = await noOverflow(page);
    await page.screenshot({ path: join(out, `C-${tag}-experience.png`) });
    record(G, `${name}: experience controls fit viewport`, l2.bad.length === 0, l2);

    // two-finger pinch via raw touch events (CDP)
    const cdp = await ctx.newCDPSession(page);
    const cx = l.vw / 2, cy = l.vh / 2;
    const scale0 = await page.evaluate(() => window.__app.controller.scaleTarget);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 30 - i * 8, y: cy, id: 1 }, { x: cx + 30 + i * 8, y: cy, id: 2 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const scale1 = await page.evaluate(() => window.__app.controller.scaleTarget);
    record(G, `${name}: two-finger pinch zooms`, scale1 > scale0 * 1.5, { from: +scale0.toFixed(2), to: +scale1.toFixed(2) });

    // double tap → burst
    await page.touchscreen.tap(cx, cy + 40);
    await page.waitForTimeout(120);
    await page.touchscreen.tap(cx, cy + 40);
    await page.waitForTimeout(300);
    record(G, `${name}: double-tap bursts`, (await snap(page)).shape === 'exploded');
    record(G, `${name}: no browser errors`, errors.length === 0, { errors });
    await ctx.close();
  }
}

// D. camera flows with Chrome's fake camera (real MediaPipe inference)
async function testCameraFlow(browser, fixtures) {
  const G = 'camera';
  const { page, errors, ctx, requests } = await openPage(browser, '?lang=zh', { permissions: ['camera'] });
  await page.waitForTimeout(800);
  // collect progress samples while loading
  await page.click('[data-start="camera"]');
  const progress = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const p = await page.evaluate(() => ({ s: window.__app.tracker.status, p: window.__app.tracker.progress, panel: document.querySelector('[data-panel]').classList.contains('show') ? document.querySelector('[data-panel-title]').textContent + ' ' + document.querySelector('[data-panel-pct]').textContent : '' }));
    progress.push(p);
    if (p.s === 'running') break;
    await page.waitForTimeout(60);
  }
  await page.screenshot({ path: join(out, 'D1-camera-running.png') });
  const last = progress.at(-1);
  const panelTexts = [...new Set(progress.map((p) => p.panel).filter(Boolean))];
  const gumInfo = await page.evaluate(() => ({ calls: window.__gum.calls, audio: window.__gum.constraints[0]?.audio, backend: window.__app.tracker.backendKind, delegate: window.__app.tracker.delegate }));
  record(G, 'start → permission → model progress → running', last.s === 'running' && panelTexts.length > 0, { panel: panelTexts.slice(0, 2).concat(panelTexts.slice(-1)), samples: progress.length, ...gumInfo });
  record(G, 'camera requested once, without microphone', gumInfo.calls === 1 && gumInfo.audio === false, gumInfo);
  const modelReqs = requests.filter((r) => /gesture_recognizer\.task|vision_wasm.*\.wasm/.test(r.url)).map((r) => `${r.status} ${r.url.replace(ORIGIN, '')}`);
  record(G, 'model + wasm loaded same-origin (200)', modelReqs.length === 2 && modelReqs.every((r) => r.startsWith('200')), { modelReqs });

  // tutorial: step 1 'raise a hand' completes on the real detection
  const tut0 = await page.evaluate(() => window.__shell.tutorial.stepKey);
  const advanced = await waitFor(page, () => window.__shell.tutorial.stepKey === 'palm', null, 15000);
  record(G, 'first-run tutorial starts and advances when a real hand is detected', tut0 === 'hand' && advanced, { first: tut0 });
  await page.screenshot({ path: join(out, 'D2-tutorial.png') });
  const gesture = await waitFor(page, () => window.__app.snapshot().shape === 'galaxy', null, 15000);
  record(G, 'victory (fake camera) → galaxy, preview visible', gesture && await page.evaluate(() => document.querySelector('.preview').classList.contains('show')));
  await page.click('.tutorial [data-skip]');

  // toggle off → released; on → running again without re-downloading the model
  await page.click('.experience [data-act="camera"]');
  await page.waitForTimeout(500);
  const off = await page.evaluate(() => ({ on: window.__app.cameraOn, src: window.__app.tracker.video.srcObject === null, preview: document.querySelector('.preview').classList.contains('show') }));
  const liveOff = await liveTracks(page);
  record(G, 'camera button OFF stops every track (indicator light off)', !off.on && off.src && !off.preview && liveOff === 0, { ...off, liveTracks: liveOff });
  await page.click('.experience [data-act="camera"]');
  const again = await waitFor(page, () => window.__app.tracker.status === 'running' && window.__app.tracker.hz > 3, null, 15000);
  const modelReqs2 = requests.filter((r) => /gesture_recognizer\.task/.test(r.url)).length;
  record(G, 'camera button ON resumes tracking, model not downloaded again', again && modelReqs2 === 1, { modelRequests: modelReqs2 });

  // backgrounding the tab releases the camera
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  const hiddenLive = await liveTracks(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const resumed = await waitFor(page, () => window.__app.cameraOn, null, 15000);
  record(G, 'tab hidden → camera released; visible → resumes', hiddenLive === 0 && resumed, { liveWhileHidden: hiddenLive });

  // exit → everything released
  await page.click('.experience [data-act="exit"]');
  await page.waitForTimeout(800);
  const ex = await page.evaluate(() => ({ state: window.__shell.state, status: window.__app.tracker.status, modelReady: window.__app.tracker.modelReady }));
  const liveExit = await liveTracks(page);
  record(G, 'exit releases camera + model worker', ex.state === 'landing' && liveExit === 0 && !ex.modelReady && ex.status === 'idle', { ...ex, liveTracks: liveExit });

  // refresh: still works, tutorial remembered
  await page.reload();
  await page.waitForFunction(() => window.__shell !== undefined);
  await page.click('[data-start="camera"]');
  const ok = await waitFor(page, () => window.__app.tracker.status === 'running', null, 30000);
  const tutAfter = await page.evaluate(() => window.__shell.tutorial.stepKey);
  record(G, 'after refresh: camera works again, tutorial not repeated', ok && tutAfter === null, { tutorial: tutAfter });
  record(G, 'no browser errors / CSP violations', errors.length === 0 && (await csp(page)).length === 0, { errors, csp: await csp(page) });
  await ctx.close();
  void fixtures;
}

async function testCameraFixture(browser, label, expect, query = '?lang=zh') {
  const G = 'camera';
  const { page, errors, ctx } = await openPage(browser, query, { permissions: ['camera'] });
  await page.evaluate(() => localStorage.setItem('gpa.tutorial.v1', '1'));
  await page.click('[data-start="camera"]');
  const running = await waitFor(page, () => window.__app.tracker?.status === 'running', null, 30000);
  if (!running) {
    record(G, `[${label}] tracker running`, false, { status: await page.evaluate(() => `${window.__app.tracker?.status} ${window.__app.tracker?.statusDetail}`), errors });
    await ctx.close();
    return;
  }
  const gotHands = expect.hands > 0 ? await waitFor(page, (n) => window.__app.handsTracked >= n, expect.hands, 15000) : true;
  await waitFor(page, () => window.__app.tracker.hz > 5, null, 15000);
  await page.waitForTimeout(2500);
  const s = await snap(page);
  const info = await page.evaluate(() => ({
    hands: window.__app.controller.analyses.map((a) => ({ side: a.handedness, top: a.top.id, score: +a.top.score.toFixed(2) })),
    backend: window.__app.tracker.backendKind,
  }));
  const detail = { hz: s.trackingHz, inferMs: +s.inferenceMs.toFixed(1), delegate: s.delegate, backend: info.backend, fps: +s.fps.toFixed(0), hands: info.hands };
  if (expect.shape) record(G, `[${label}] ${expect.hands} hand(s) → ${expect.shape}`, gotHands && s.shape === expect.shape, { ...detail, shape: s.shape });
  else record(G, `[${label}] ${expect.hands} hand(s), no false trigger`, gotHands && info.hands.length === expect.hands && !s.activeGesture, { ...detail, gesture: s.activeGesture });
  await page.screenshot({ path: join(out, `D-${label}.png`) });
  // full dispose frees the GPU canvas and the camera
  const disposed = await page.evaluate(() => { window.__shell.dispose(); window.__app.dispose(); return !document.querySelector('#app canvas'); });
  record(G, `[${label}] dispose frees camera + WebGL canvas`, disposed && (await liveTracks(page)) === 0);
  record(G, `[${label}] no browser errors`, errors.length === 0, { errors });
  await ctx.close();
}

async function testCameraDenied() {
  const G = 'camera-failure';
  // real denial: no fake-UI auto-accept, Chrome denies the permission prompt
  const b = await launchChrome(null, { fakeUI: false, extra: ['--deny-permission-prompts'] });
  const { page, errors, ctx } = await openPage(b, '?lang=zh');
  await page.waitForTimeout(1500);
  await page.click('[data-start="camera"]');
  const shown = await waitFor(page, () => document.querySelector('[data-panel]').classList.contains('error'), null, 15000);
  await page.waitForTimeout(900); // let the landing → experience transition finish
  const ui = await page.evaluate(() => ({ title: document.querySelector('[data-panel-title]').textContent, actions: [...document.querySelectorAll('[data-panel-actions] button')].map((b) => b.textContent), problem: window.__app.tracker.problem, interactive: window.__app.interactive }));
  await page.screenshot({ path: join(out, 'E1-camera-denied.png') });
  record(G, 'permission denied → explanation + retry + touch fallback', shown && ui.problem === 'denied' && ui.actions.length === 2 && ui.interactive, ui);
  await page.click('[data-panel-actions] button:last-child');
  await page.click('.shapebar [data-shape="heart"]');
  await page.waitForTimeout(3000);
  record(G, 'after denial the particle art still works (touch/mouse)', (await snap(page)).shape === 'heart');
  record(G, 'no uncaught errors on denial', errors.length === 0, { errors });
  await ctx.close();
  await b.close();
}

async function testModelFailure(browser) {
  const G = 'camera-failure';
  const { page, errors, ctx } = await openPage(browser, '?lang=zh', { permissions: ['camera'] });
  await page.evaluate(() => localStorage.setItem('gpa.tutorial.v1', '1'));
  await page.route('**/models/gesture_recognizer.task', (r) => r.fulfill({ status: 503, body: 'unavailable' }));
  await page.click('[data-start="camera"]');
  const shown = await waitFor(page, () => document.querySelector('[data-panel]').classList.contains('error'), null, 30000);
  const ui = await page.evaluate(() => ({ title: document.querySelector('[data-panel-title]').textContent, live: window.__gum.streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length }));
  await page.screenshot({ path: join(out, 'E2-model-failed.png') });
  record(G, 'model download failure → error panel, camera released', shown && /模型加载失败/.test(ui.title) && ui.live === 0, ui);
  await page.unroute('**/models/gesture_recognizer.task');
  await page.click('[data-panel-actions] button:first-child');
  const ok = await waitFor(page, () => window.__app.tracker.status === 'running', null, 30000);
  record(G, 'retry after failure succeeds', ok);
  const unexpected = errors.filter((e) => !/503|gesture_recognizer/.test(e));
  record(G, 'no unexpected browser errors', unexpected.length === 0, { errors });
  await ctx.close();
}

// E. gesture → particle wiring through the in-app simulator (debug mode)
async function testSimulatedGestures(browser) {
  const G = 'sim-gestures';
  const { page, errors, ctx } = await openPage(browser, '?nocam&debug');
  await page.evaluate(() => window.__shell.enterExperience(false));
  await page.click('.tutorial [data-next]').catch(() => undefined);
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.__app.toggleSim(true));
  const hold = async (pose, ms = 1200, extra = {}) => {
    await page.evaluate(({ pose, extra }) => window.__app.sim.setHand(0, { pose, ...extra }), { pose, extra });
    await page.waitForTimeout(ms);
  };
  for (const [pose, shape] of [['thumb_up', 'star'], ['finger_heart', 'heart'], ['victory', 'galaxy'], ['closed_fist', 'tree'], ['open_palm', 'exploded'], ['closed_fist', 'tree']]) {
    await hold('relaxed', 600);
    await hold(pose, 1300);
    const s = await snap(page);
    record(G, `${pose} → ${shape}`, s.shape === shape, { shape: s.shape, active: s.activeGesture });
  }
  await hold('relaxed', 600);
  await hold('pinch', 600, { pinchGap: 0.6 });
  const scales = [];
  for (let g = 0.6; g <= 1.3; g += 0.05) {
    await page.evaluate((g) => window.__app.sim.setHand(0, { pose: 'pinch', pinchGap: g }), g);
    await page.waitForTimeout(90);
    scales.push(await page.evaluate(() => window.__app.controller.scaleTarget));
  }
  const s = await snap(page);
  record(G, 'pinch scales continuously', s.mode === 'pinch' && scales.at(-1) > scales[0] * 1.4, { from: +scales[0].toFixed(2), to: +scales.at(-1).toFixed(2) });
  await hold('relaxed', 900);
  await page.evaluate(() => {
    const sim = window.__app.sim;
    sim.setHand(0, { pose: 'open_palm', x: 0.62, y: 0.55, size: 0.18, handedness: 'Right' });
    sim.setHand(1, { pose: 'open_palm', x: 0.38, y: 0.55, size: 0.18, handedness: 'Left' });
  });
  await page.waitForTimeout(700);
  for (let i = 0; i <= 10; i++) {
    await page.evaluate((i) => { const sim = window.__app.sim; sim.setHand(0, { x: 0.62 + i * 0.018 }); sim.setHand(1, { x: 0.38 - i * 0.018 }); }, i);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(900);
  const s2 = await snap(page);
  record(G, 'two hands apart → space expands', s2.mode === 'two_hand' && s2.spread > 1.4, { spread: +s2.spread.toFixed(2) });
  await page.evaluate(() => { const sim = window.__app.sim; sim.hands.length = 1; sim.setHand(0, { pose: 'closed_fist', x: 0.5 }); });
  await page.waitForTimeout(1500);
  await hold('relaxed', 700, { x: 0.2 });
  const before = (await snap(page)).shape;
  for (let i = 0; i <= 8; i++) {
    await page.evaluate((x) => window.__app.sim.setHand(0, { x }), 0.2 + i * 0.075);
    await page.waitForTimeout(33);
  }
  await page.waitForTimeout(900);
  const s3 = await snap(page);
  record(G, 'swipe right → next shape', before === 'tree' && s3.shape === 'star', { before, after: s3.shape });
  record(G, 'no browser errors', errors.length === 0, { errors });
  await ctx.close();
}

// F. performance + leak checks
async function testPerformance(browser) {
  const G = 'performance';
  const { page, errors, ctx } = await openPage(browser, '?nocam&adaptive=0&tier=0');
  await page.waitForTimeout(5000);
  const full = await snap(page);
  record(G, 'full particle count at top tier (this machine)', full.particles === full.capacity && full.capacity >= 50000, { fps: +full.fps.toFixed(1), p75ms: +full.frameMs.toFixed(1), physicsMs: +full.physicsMs.toFixed(2) });
  await ctx.close();
  const r2 = await openPage(browser, '?nocam&tier=5');
  await r2.page.waitForTimeout(14000);
  const up = await snap(r2.page);
  record(G, 'adaptive quality climbs from the lowest tier when frames are fast', up.qualityTier < 5, { tier: up.qualityTier, particles: up.particles, fps: +up.fps.toFixed(0) });
  await r2.ctx.close();
  record(G, 'no browser errors', errors.length === 0 && r2.errors.length === 0, { errors: [...errors, ...r2.errors] });
}

async function testLeaks(browser) {
  const G = 'memory';
  const { page, errors, ctx } = await openPage(browser, '', { permissions: ['camera'] });
  await page.evaluate(() => localStorage.setItem('gpa.tutorial.v1', '1'));
  const measure = () => page.evaluate(() => {
    window.gc?.();
    const m = window.__app.renderer.renderer.info.memory;
    return { heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), geometries: m.geometries, textures: m.textures, programs: window.__app.renderer.renderer.info.programs.length };
  });
  const cycle = async () => {
    await page.click('[data-start="camera"]');
    await waitFor(page, () => window.__app.tracker.status === 'running' && window.__app.tracker.hz > 3, null, 30000);
    for (let k = 0; k < 2; k++) {
      await page.click('.experience [data-act="camera"]');
      await page.waitForTimeout(300);
      await page.click('.experience [data-act="camera"]');
      await waitFor(page, () => window.__app.tracker.status === 'running', null, 15000);
    }
    for (const id of ['star', 'heart', 'galaxy']) await page.click(`.shapebar [data-shape="${id}"]`);
    await page.click('.shapebar [data-act="ascii"]');
    await page.waitForTimeout(400);
    await page.click('.shapebar [data-act="ascii"]');
    await page.click('.experience [data-act="exit"]');
    await page.waitForTimeout(1200);
  };
  // warm-up cycle: first use compiles shaders / uploads textures (not a leak)
  await cycle();
  await page.waitForTimeout(1500);
  const m0 = await measure();
  for (let i = 0; i < 4; i++) await cycle();
  await page.waitForTimeout(2000);
  const m1 = await measure();
  const live = await liveTracks(page);
  const gum = await page.evaluate(() => window.__gum.calls);
  record(G, '4× enter/exit + 8× camera toggles (after warm-up): no live tracks left', live === 0, { getUserMediaCalls: gum, liveTracks: live });
  record(G, 'GPU resources stable (geometries / textures / programs)', m1.geometries === m0.geometries && m1.textures === m0.textures && m1.programs === m0.programs, { before: m0, after: m1 });
  record(G, 'JS heap stable (< 15 MB growth)', m1.heapMB - m0.heapMB < 15, { before: m0.heapMB, after: m1.heapMB });
  record(G, 'no browser errors', errors.length === 0, { errors });
  await ctx.close();
}

// G. Safari engine (Playwright WebKit): layout, WebGL, touch mode
async function testWebKit() {
  const G = 'webkit';
  let b;
  try { b = await webkit.launch({ headless: !headed }); } catch (e) { record(G, 'WebKit available', false, { error: e.message.split('\n')[0] }); return; }
  for (const [name, opts] of [['Desktop Safari', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', devices['iPhone 13']], ['iPad (gen 7)', devices['iPad (gen 7)']]]) {
    const { page, errors, ctx } = await openPage(b, '?lang=zh', opts);
    await page.waitForTimeout(3500);
    const s = await snap(page);
    const l = await noOverflow(page);
    const tag = name.replace(/\W+/g, '-');
    await page.screenshot({ path: join(out, `G-webkit-${tag}.png`) });
    record(G, `${name}: WebGL particles render, layout fits`, s.particles > 0 && s.fps > 5 && l.bad.length === 0 && l.scrollW <= l.vw, { particles: s.particles, fps: +s.fps.toFixed(0), tier: s.qualityTier, bad: l.bad });
    const touch = !!opts.hasTouch;
    if (touch) await page.tap('[data-start="touch"]'); else await page.click('[data-start="touch"]');
    await page.waitForTimeout(800);
    if (touch) await page.tap('.tutorial [data-next]'); else await page.click('.tutorial [data-next]');
    if (touch) await page.tap('.shapebar [data-shape="galaxy"]'); else await page.click('.shapebar [data-shape="galaxy"]');
    await page.waitForTimeout(3200);
    await page.screenshot({ path: join(out, `G-webkit-${tag}-galaxy.png`) });
    record(G, `${name}: touch/mouse mode + shape switch`, (await snap(page)).shape === 'galaxy');
    record(G, `${name}: no browser errors`, errors.length === 0, { errors });
    await ctx.close();
  }
  await b.close();
}

// ───────────────────────────────────────────────────────────────────────────
const server = await startServer();
const run = (g) => !ONLY || ONLY.split(',').includes(g);
try {
  const plain = await launchChrome(null);
  const gl = await (await plain.newPage()).evaluate(() => {
    const g = document.createElement('canvas').getContext('webgl2');
    const ext = g?.getExtension('WEBGL_debug_renderer_info');
    return g ? g.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'none';
  });
  console.log('target:', BASE, '| WebGL renderer:', gl);
  const fixtures = {};
  for (const [k, u] of Object.entries(IMAGES)) fixtures[k] = await buildY4M(plain, k, u);

  if (run('landing')) { await testLanding(plain); await testUrlParams(plain); }
  if (run('touch')) await testTouchMode(plain);
  if (run('mobile')) await testMobile(plain);
  if (run('sim')) await testSimulatedGestures(plain);
  if (run('perf')) await testPerformance(plain);
  await plain.close();

  if (run('camera')) {
    let b = await launchChrome(fixtures.victory);
    await testCameraFlow(b, fixtures);
    await testModelFailure(b);
    await b.close();
    b = await launchChrome(null);
    await testCameraFixture(b, 'test-pattern', { hands: 0 });
    await b.close();
    for (const [name, expect, q] of [
      ['victory', { hands: 1, shape: 'galaxy' }],
      ['thumbs_up', { hands: 1, shape: 'star' }],
      ['two_hands', { hands: 2 }],
      ['pointing_up', { hands: 1 }],
      ['victory', { hands: 1, shape: 'galaxy' }, '?worker=0'],
    ]) {
      b = await launchChrome(fixtures[name]);
      await testCameraFixture(b, q ? `${name}-main-thread` : name, expect, q ?? '?lang=zh');
      await b.close();
    }
    await testCameraDenied();
  }
  if (run('memory')) {
    const b = await launchChrome(fixtures.victory);
    await testLeaks(b);
    await b.close();
  }
  if (run('webkit')) await testWebKit();
  writeFileSync(join(out, 'results.json'), JSON.stringify({ target: BASE, date: new Date().toISOString(), webgl: gl, results }, null, 2));
} finally {
  server?.kill();
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? '\nFAILED:\n' + failed.map((f) => ` - [${f.group}] ${f.name}`).join('\n') : ''}`);
process.exit(failed.length ? 1 : 0);
