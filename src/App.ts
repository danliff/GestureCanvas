import * as THREE from 'three';
import { AdaptiveQuality } from './core/AdaptiveQuality';
import { ParticleEngine, type ParticleSim } from './particles/ParticleEngine';
import { GpuParticleEngine, gpuSimSupported } from './particles/GpuParticleEngine';
import { ShapeGenerator } from './particles/ShapeGenerator';
import { ShaderRenderer } from './render/ShaderRenderer';
import { InteractionController } from './interaction/InteractionController';
import { HandTracker } from './tracking/HandTracker';
import { SimulatedHandSource } from './sim/SimulatedHandSource';
import type { PoseName } from './sim/SyntheticHand';
import { CameraPreview } from './ui/CameraPreview';
import { DebugPanel, type DebugSnapshot } from './ui/DebugPanel';
import { Hud } from './ui/Hud';
import type { TrackingFrame } from './core/types';
import { getTheme, type Theme } from './product/themes';
import { OrnamentManager } from './product/Ornaments';

export interface DeviceProfile {
  mobile: boolean;
  tablet: boolean;
  touch: boolean;
  lowEnd: boolean;
}

export function detectDevice(): DeviceProfile {
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
  // iPadOS reports a desktop Mac user agent
  const tablet = /iPad|Tablet/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const mobile = !tablet && /Android|iPhone|iPod|Mobile/i.test(ua);
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowEnd = (navigator.hardwareConcurrency || 4) <= 4 || (nav.deviceMemory ?? 8) <= 3;
  return { mobile, tablet, touch, lowEnd };
}

export interface AppOptions {
  /** particle cap; undefined = pick one for the simulation backend and device */
  maxParticles?: number;
  /** 'gpu' | 'cpu' forces a simulation backend; undefined = GPU when supported */
  sim?: 'gpu' | 'cpu';
  startTier?: number;
  /** false (?nocam) hides every camera feature (tests, kiosks) */
  camera: boolean;
  debug: boolean;
  swapHands: boolean;
  adaptive: boolean;
  worker: boolean;
  targetHz: number;
  theme: string;
  device: DeviceProfile;
}

export function optionsFromURL(): AppOptions {
  const q = new URLSearchParams(location.search);
  const num = (k: string) => (q.has(k) && q.get(k) !== '' ? Number(q.get(k)) : undefined);
  const device = detectDevice();
  return {
    maxParticles: num('particles'),
    sim: q.get('sim') === 'cpu' ? 'cpu' : q.get('sim') === 'gpu' ? 'gpu' : undefined,
    startTier: num('tier'),
    camera: !q.has('nocam'),
    debug: q.has('debug'),
    swapHands: q.get('swapHands') === '1',
    adaptive: q.get('adaptive') !== '0',
    worker: q.get('worker') !== '0',
    targetHz: num('hz') ?? (device.mobile ? 24 : device.tablet ? 26 : 30),
    theme: getTheme(q.get('theme')).id,
    device,
  };
}

const GPU_PARTICLES = 500000;
const GPU_PARTICLES_MOBILE = 150000;
const GPU_PARTICLES_MAX = 1000000;
const CPU_PARTICLES = 50000;
const CPU_PARTICLES_MAX = 60000;

const SIM_KEYS: Record<string, PoseName> = {
  '1': 'closed_fist', '2': 'thumb_up', '3': 'finger_heart', '4': 'victory', '5': 'open_palm', '6': 'pinch', '0': 'relaxed',
};

/**
 * The interactive scene: particles, renderer, hand tracking and input.
 * Product chrome (landing page, buttons, tutorial…) lives in product/Shell.
 */
export class App {
  readonly engine: ParticleSim;
  readonly simBackend: 'gpu' | 'cpu';
  readonly maxParticles: number;
  readonly shapes: ShapeGenerator;
  readonly renderer: ShaderRenderer;
  readonly controller: InteractionController;
  readonly quality: AdaptiveQuality;
  readonly tracker: HandTracker | null;
  readonly sim = new SimulatedHandSource();
  readonly hud: Hud;
  readonly debug: DebugPanel;
  readonly preview: CameraPreview;
  readonly ornaments: OrnamentManager;
  theme: Theme;

  errors: string[] = [];
  simEnabled = false;
  /** gestures / touch input are only live inside the experience */
  interactive = false;
  /** debug tools (simulated hand, recording) unlocked */
  debugUnlocked: boolean;
  private raf = 0;
  private last = 0;
  private time = 0;
  private physicsMs = 0;
  private frameDirty = false;
  private abort = new AbortController();
  private unsubs: Array<() => void> = [];
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: { d0: number; scale0: number } | null = null;
  private lastTap = { t: 0, x: 0, y: 0 };
  private disposed = false;
  private recording: { until: number; frames: unknown[] } | null = null;
  private countdown = 0;
  private warmTimer = 0;

  constructor(private root: HTMLElement, readonly opts: AppOptions) {
    this.debugUnlocked = opts.debug;
    const startTier = opts.startTier ?? AdaptiveQuality.guessStartTier();
    // the GPU simulation scales to hundreds of thousands of particles; the CPU
    // one (fallback for browsers without float render targets) tops out near 60k
    this.simBackend = opts.sim ?? (gpuSimSupported() ? 'gpu' : 'cpu');
    const gpu = this.simBackend === 'gpu';
    const fallback = gpu ? (opts.device.mobile ? GPU_PARTICLES_MOBILE : GPU_PARTICLES) : CPU_PARTICLES;
    const cap = gpu ? GPU_PARTICLES_MAX : CPU_PARTICLES_MAX;
    const requested = Number.isFinite(opts.maxParticles) ? (opts.maxParticles as number) : fallback;
    this.maxParticles = Math.round(Math.min(cap, Math.max(5000, requested)));
    this.quality = new AdaptiveQuality(this.maxParticles, devicePixelRatio || 1, startTier);
    this.quality.enabled = opts.adaptive;
    const tier = this.quality.current;
    this.engine = gpu
      ? new GpuParticleEngine(this.maxParticles, tier.particles)
      : new ParticleEngine(this.maxParticles, tier.particles);
    this.shapes = new ShapeGenerator(this.maxParticles);
    this.renderer = new ShaderRenderer(root, this.engine, tier.pixelRatio);
    this.controller = new InteractionController(this.engine, this.renderer, this.shapes);
    this.hud = new Hud(root);
    this.debug = new DebugPanel(root, opts.debug);
    this.tracker = opts.camera
      ? new HandTracker({
          swapHandedness: opts.swapHands,
          useWorker: opts.worker,
          targetHz: opts.targetHz,
          // phones: smaller frames are cheaper to copy; the model runs at ~224 px anyway
          width: opts.device.mobile ? 480 : 640,
          height: opts.device.mobile ? 360 : 480,
        })
      : null;
    this.preview = new CameraPreview(root, this.tracker?.video ?? null);
    this.ornaments = new OrnamentManager(this.renderer.model);

    this.unsubs.push(this.controller.onUIEvent((e) => this.onUIEvent(e)));
    this.unsubs.push(this.sim.onFrame((f) => this.simEnabled && this.ingest(f)));
    if (this.tracker) this.unsubs.push(this.tracker.onFrame((f) => !this.simEnabled && this.interactive && this.ingest(f)));

    this.theme = getTheme(opts.theme);
    this.applyTheme(this.theme, false);
    this.controller.setShape('tree', 'height');
    this.debug.setActions([
      { id: 'sim', label: 'Sim hand (S)', onClick: () => this.toggleSim() },
      { id: 'record', label: 'Record 3s (R)', onClick: () => this.startRecording() },
      { id: 'bloom', label: 'Bloom (B)', onClick: () => (this.renderer.bloomEnabled = !this.renderer.bloomEnabled) },
    ]);
    this.bindInput();
  }

  // ── lifecycle ─────────────────────────────────────────────────────────
  start() {
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  get cameraOn(): boolean {
    return !!this.tracker?.cameraOn;
  }

  /** Request the camera (+ load the model). Call from a user gesture. */
  async startCamera(onProgress?: (p: number) => void): Promise<boolean> {
    if (!this.tracker) return false;
    if (this.simEnabled) this.toggleSim(false);
    const ok = await this.tracker.start(onProgress);
    if (this.disposed) return false;
    this.preview.setVisible(ok);
    return ok;
  }

  /** Switch the camera off: the stream is stopped (indicator light off). */
  stopCamera() {
    this.tracker?.stopCamera();
    this.preview.setVisible(false);
    this.controller.reset();
  }

  /** Leave the experience: camera and model memory are released. */
  releaseCamera() {
    this.tracker?.release();
    this.preview.setVisible(false);
    this.controller.reset();
  }

  setInteractive(on: boolean) {
    this.interactive = on;
    if (!on) {
      this.controller.reset();
      this.controller.setMouseField(0, 0, false);
      this.pointers.clear();
      this.pinch = null;
    }
  }

  setTheme(id: string) {
    const theme = getTheme(id);
    if (theme.id === this.theme.id) return;
    this.theme = theme;
    this.applyTheme(theme, true);
  }

  setBackgroundScene(id: string) {
    this.renderer.setBackgroundScene(id);
  }

  get backgroundSceneId(): string {
    return this.renderer.backgrounds.sceneId;
  }

  private applyTheme(theme: Theme, reshape: boolean) {
    this.shapes.setColorMap(theme.map);
    this.renderer.setSnowColor(theme.snow);
    if (reshape && !this.engine.exploded && this.engine.shapeId) {
      this.engine.setShape(this.shapes.get(this.engine.shapeId));
    }
    this.warmShapes();
  }

  /**
   * Building a shape for hundreds of thousands of particles takes 100 ms+.
   * Build the ones not shown yet in the background, one at a time, so the
   * first switch to each shape does not stall the frame it starts on.
   */
  private warmShapes() {
    clearTimeout(this.warmTimer);
    if (this.maxParticles <= CPU_PARTICLES_MAX) return;
    const next = () => {
      if (this.disposed) return;
      const def = this.shapes.list().find((d) => !this.shapes.isCached(d.id));
      if (!def) return;
      this.shapes.get(def.id);
      this.warmTimer = window.setTimeout(next, 500);
    };
    this.warmTimer = window.setTimeout(next, 1500);
  }

  private onUIEvent(e: import('./interaction/InteractionController').UIEvent) {
    this.hud.show(e);
    if (e.kind === 'circle' && e.circle && e.circle.progress >= 1) {
      this.createOrnamentAtScreen(e.circle.cx, e.circle.cy);
    }
  }

  /** Create an ornament at a screen position (display-normalised 0..1). */
  createOrnamentAtScreen(x: number, y: number) {
    const tmp = new THREE.Vector3();
    const origin = this.renderer.screenToWorld(x, y, tmp);
    this.renderer.model.updateMatrixWorld();
    const local = this.renderer.model.worldToLocal(origin.clone());
    const type = this.ornaments.create(local, this.time);
    if (type) {
      this.hud.show({ kind: 'info', label: `✦ ${type}`, icon: '✦' });
    }
  }

  /** Create an ornament at a random position near the tree (button/keyboard fallback). */
  createOrnamentAtRandom() {
    const x = 0.4 + Math.random() * 0.2;
    const y = 0.3 + Math.random() * 0.3;
    this.createOrnamentAtScreen(x, y);
  }

  private ingest(frame: TrackingFrame) {
    this.controller.onTrackingFrame(frame);
    this.frameDirty = true;
    if (this.recording) this.recordFrame(frame);
  }

  // ── debug tools ───────────────────────────────────────────────────────
  /** R (debug): record 3 s of landmarks + scores to a local JSON file (for tuning). */
  startRecording(seconds = 3, countdown = 3) {
    if (this.recording || this.countdown) return;
    let n = countdown;
    const tick = () => {
      if (this.disposed) return;
      if (n > 0) {
        this.hud.show({ kind: 'info', label: `Get ready… ${n}`, icon: '●' });
        n--;
        this.countdown = window.setTimeout(tick, 1000);
        return;
      }
      this.countdown = 0;
      this.recording = { until: performance.now() + seconds * 1000, frames: [] };
      this.hud.show({ kind: 'info', label: `Recording ${seconds}s — hold the gesture`, icon: '●' });
    };
    tick();
  }

  private recordFrame(frame: TrackingFrame) {
    const rec = this.recording!;
    const r2 = (v: number) => Math.round(v * 1e4) / 1e4;
    rec.frames.push({
      t: Math.round(frame.timestamp),
      aspect: frame.aspect,
      hands: frame.hands.map((h) => ({
        handedness: h.handedness,
        canned: h.canned,
        landmarks: h.landmarks.map((p) => ({ x: r2(p.x), y: r2(p.y), z: r2(p.z) })),
      })),
      analyses: this.controller.analyses.map((a) => ({
        top: a.top,
        scores: a.scores,
        extension: a.features.extension,
        cues: a.features.cues,
      })),
      mode: this.controller.control?.mode,
      active: this.controller.control?.activeGesture,
    });
    if (frame.timestamp < rec.until) return;
    this.recording = null;
    const blob = new Blob([JSON.stringify({ version: 1, frames: rec.frames })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gesture-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    this.hud.show({ kind: 'info', label: `Saved ${rec.frames.length} frames to Downloads` });
  }

  toggleAscii(): boolean {
    this.renderer.setMode(this.renderer.mode === 'ascii' ? 'points' : 'ascii');
    return this.renderer.mode === 'ascii';
  }

  toggleSim(on = !this.simEnabled) {
    this.simEnabled = on;
    this.controller.reset();
    if (on) {
      this.sim.setHand(0, { pose: 'relaxed', x: 0.5, y: 0.55 });
      this.sim.start();
    } else {
      this.sim.stop();
      this.sim.clear();
    }
    this.debug.setActive('sim', on);
    this.hud.show({ kind: 'info', label: on ? 'Simulated hand · move mouse, keys 0–6' : 'Simulated hand off' });
  }

  unlockDebug() {
    this.debugUnlocked = true;
    this.debug.toggle(true);
  }

  // ── input: mouse, touch, keyboard ────────────────────────────────────
  private bindInput() {
    const sig = { signal: this.abort.signal };
    const canvas = this.renderer.renderer.domElement;
    const norm = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      return { x: (x - r.left) / r.width, y: (y - r.top) / r.height };
    };
    const pinchDistance = () => {
      const [a, b] = [...this.pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.interactive) return;
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this.pinch = { d0: Math.max(10, pinchDistance()), scale0: this.controller.scaleTarget };
        this.controller.setMouseField(0, 0, false);
      }
      // double-tap (touch) → burst; mouse uses dblclick below
      if (e.pointerType !== 'mouse' && this.pointers.size === 1) {
        const now = performance.now();
        const p = norm(e.clientX, e.clientY);
        if (now - this.lastTap.t < 320 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 40) {
          this.controller.explodeAtScreen(p.x, p.y);
          this.lastTap.t = 0;
        } else {
          this.lastTap = { t: now, x: e.clientX, y: e.clientY };
        }
      }
    }, sig);

    canvas.addEventListener('pointermove', (e) => {
      if (!this.interactive) return;
      const p = norm(e.clientX, e.clientY);
      const prev = this.pointers.get(e.pointerId);
      if (this.simEnabled) {
        this.sim.setHand(0, { x: p.x, y: p.y });
        return;
      }
      if (this.pinch && this.pointers.size >= 2 && prev) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.controller.pinchZoom(this.pinch.scale0, pinchDistance() / this.pinch.d0);
        return;
      }
      // hover (mouse) or touch-drag pushes particles around
      this.controller.setMouseField(p.x, p.y, e.pointerType === 'mouse' ? !prev : true);
      if (prev) {
        this.controller.dragRotate((e.clientX - prev.x) / canvas.clientWidth, (e.clientY - prev.y) / canvas.clientHeight);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
    }, sig);

    const endPointer = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (e.pointerType !== 'mouse' && this.pointers.size === 0) this.controller.setMouseField(0, 0, false);
    };
    canvas.addEventListener('pointerup', endPointer, sig);
    canvas.addEventListener('pointercancel', endPointer, sig);
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') this.controller.setMouseField(0, 0, false);
    }, sig);
    canvas.addEventListener('dblclick', (e) => {
      if (!this.interactive) return;
      const p = norm(e.clientX, e.clientY);
      this.controller.explodeAtScreen(p.x, p.y);
    }, sig);
    canvas.addEventListener('wheel', (e) => {
      if (!this.interactive) return;
      e.preventDefault();
      this.controller.zoom(e.deltaY);
    }, { ...sig, passive: false });
    // iOS Safari: stop page zoom / rubber-banding on the canvas
    for (const type of ['gesturestart', 'gesturechange']) {
      canvas.addEventListener(type, (e) => e.preventDefault(), { ...sig, passive: false } as AddEventListenerOptions);
    }

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
      const k = e.key.toLowerCase();
      if (k === 'd') {
        if (!this.debugUnlocked) this.unlockDebug();
        else this.debug.toggle();
        return;
      }
      if (!this.interactive) return;
      if (this.debugUnlocked && this.simEnabled && SIM_KEYS[k]) {
        this.sim.setPose(SIM_KEYS[k]);
        return;
      }
      const ids = this.shapes.list().map((s) => s.id);
      if (/^[1-9]$/.test(k) && ids[Number(k) - 1]) this.controller.setShape(ids[Number(k) - 1]);
      else if (k === 'a') this.root.dispatchEvent(new CustomEvent('app:ascii'));
      else if (k === 'e') this.controller.triggerGesture('open_palm');
      else if (k === 'h') this.root.classList.toggle('clean');
      else if (k === 'arrowright') this.controller.cycleShape(1);
      else if (k === 'arrowleft') this.controller.cycleShape(-1);
      else if (k === 'o') this.createOrnamentAtRandom();
      else if (k === 'w') this.root.dispatchEvent(new CustomEvent('app:wish'));
      else if (this.debugUnlocked && k === 'r') this.startRecording();
      else if (this.debugUnlocked && k === 's') this.toggleSim();
      else if (this.debugUnlocked && k === 'b') this.renderer.bloomEnabled = !this.renderer.bloomEnabled;
    }, sig);

    window.addEventListener('error', (e) => this.errors.push(String(e.message)), sig);
    window.addEventListener('unhandledrejection', (e) => this.errors.push(String(e.reason)), sig);
  }

  // ── render loop ───────────────────────────────────────────────────────
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dtMs = Math.min(100, now - this.last);
    this.last = now;
    const dt = dtMs / 1000;
    this.time += dt;

    const t0 = performance.now();
    this.controller.update(dt);
    this.physicsMs += (performance.now() - t0 - this.physicsMs) * 0.1;

    this.ornaments.update(this.time, dt);
    this.renderer.render(this.time, dt);

    if (this.frameDirty) {
      this.frameDirty = false;
      this.preview.draw(this.controller.hands, this.controller.control?.primaryHandId ?? null);
    }
    const cand = this.interactive ? this.controller.control?.candidate ?? null : null;
    this.hud.setHold(cand, cand ? this.controller.recognizer.definition(cand.id)?.icon : '');

    const tier = this.quality.sample(dtMs, now, performance.now() - t0);
    if (tier) {
      this.engine.setActiveCount(tier.particles);
      this.renderer.setPixelRatio(tier.pixelRatio);
    }
    this.debug.update(this.snapshot(), now);
  };

  /** number of tracked (not coasting) hands */
  get handsTracked(): number {
    return this.controller.analyses.filter((a) => a.status === 'tracked').length;
  }

  snapshot(): DebugSnapshot {
    const c = this.controller;
    const primary = c.analyses.find((a) => a.handId === c.control?.primaryHandId) ?? c.analyses[0];
    return {
      fps: this.quality.fps,
      frameMs: this.quality.frameMs,
      physicsMs: this.physicsMs,
      trackingHz: this.simEnabled ? 30 : this.tracker?.hz ?? 0,
      inferenceMs: this.tracker?.lastInferenceMs ?? 0,
      delegate: this.tracker?.delegate ?? '',
      source: this.simEnabled ? 'simulated' : this.tracker?.cameraOn ? 'camera' : 'none',
      trackerStatus: this.tracker?.status ?? 'disabled',
      particles: this.engine.activeCount,
      capacity: this.engine.capacity,
      pixelRatio: this.renderer.pixelRatio,
      qualityTier: this.quality.tier,
      hands: c.analyses.map((a) => ({
        id: a.handId, side: a.handedness, status: a.status, top: a.top.id, score: a.top.score,
        pinch: a.features.pinchDistance, speed: a.features.speed,
      })),
      mode: c.control?.mode ?? 'idle',
      activeGesture: c.control?.activeGesture ?? null,
      candidate: c.control?.candidate ?? null,
      scores: primary?.scores ?? {},
      scale: c.scale,
      spread: this.engine.spread,
      shape: this.engine.exploded ? 'exploded' : this.engine.shapeId,
      morph: this.engine.morphProgress,
      renderMode: this.renderer.mode,
      errors: this.errors.length,
    };
  }

  dispose() {
    clearTimeout(this.warmTimer);
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.countdown);
    this.abort.abort();
    this.unsubs.forEach((u) => u());
    this.tracker?.dispose();
    this.sim.dispose();
    this.ornaments.dispose();
    this.renderer.dispose();
    this.hud.dispose();
    this.debug.dispose();
    this.preview.dispose();
  }
}
