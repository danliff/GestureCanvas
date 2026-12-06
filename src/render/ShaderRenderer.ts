import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ParticleEngine, type ParticleSim } from '../particles/ParticleEngine';
import { GpuParticleEngine } from '../particles/GpuParticleEngine';
import { BackgroundManager } from './BackgroundScene';
import {
  asciiFragment,
  particleFragment,
  particleVertex,
  passVertex,
  snowFragment,
  snowVertex,
} from './shaders';

export type RenderMode = 'points' | 'ascii';

const GLYPHS = ' .`:-=+*cox%#@';

/**
 * All GPU work: one BufferGeometry + ShaderMaterial for the particle cloud
 * (a single draw call), a second one for snow, and a post chain of
 * (ASCII) → Bloom → Output. Owns and disposes every GPU resource it creates.
 */
export class ShaderRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** the particle model: rotation / scale are applied here, not per particle */
  readonly model = new THREE.Group();
  mode: RenderMode = 'points';
  pixelRatio: number;
  bloomEnabled = true;

  private geometry: THREE.BufferGeometry;
  private material: THREE.ShaderMaterial;
  private points: THREE.Points;
  private snow: THREE.Points;
  private snowMaterial: THREE.ShaderMaterial;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private ascii: ShaderPass;
  private glyphTexture: THREE.CanvasTexture;
  /** CPU simulation only: the engine's typed arrays, re-uploaded every frame */
  private posAttr: THREE.BufferAttribute | null = null;
  private colorAttr: THREE.BufferAttribute | null = null;
  private sizeAttr: THREE.BufferAttribute | null = null;
  /** GPU simulation only: state stays in textures, nothing is uploaded */
  private gpu: GpuParticleEngine | null = null;
  readonly backgrounds: BackgroundManager;
  private asciiMix = 0;
  private resizeObserver: ResizeObserver;
  /** horizontal framing: 0 = centred, >0 = subject pushed right (fraction of width) */
  private focus = { x: 0, y: 0 };
  private focusTarget = { x: 0, y: 0 };
  private size = { w: 1, h: 1 };
  private onContextLost = (e: Event) => {
    e.preventDefault(); // allow the browser to restore the context
    this.contextLost = true;
  };
  private onContextRestored = () => {
    this.contextLost = false;
    if (this.posAttr && this.colorAttr && this.sizeAttr) {
      this.posAttr.needsUpdate = this.colorAttr.needsUpdate = this.sizeAttr.needsUpdate = true;
    }
    this.gpu?.reset();
  };
  contextLost = false;
  /** on-screen size of the subject relative to the 900 px / 45° reference:
   *  small or portrait viewports pack the same particles into fewer pixels,
   *  so point size and intensity are scaled to keep brightness per area equal */
  private viewScale = 1;

  constructor(private container: HTMLElement, private engine: ParticleSim, pixelRatio = Math.min(devicePixelRatio, 2)) {
    this.pixelRatio = pixelRatio;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setClearColor(0x010203, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    this.camera.position.set(0, 0.4, 13.5);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(this.model);
    this.backgrounds = new BackgroundManager(this.scene);

    this.geometry = new THREE.BufferGeometry();
    const simUniforms: Record<string, THREE.IUniform> = {};
    if (engine instanceof GpuParticleEngine) {
      // ── particle cloud: positions / colours are sampled from the sim textures ──
      this.gpu = engine;
      // placeholder attribute: it only tells three.js how many points to draw
      this.geometry.setAttribute('position', new THREE.BufferAttribute(new Int8Array(engine.capacity * 3), 3));
      simUniforms.tPos = { value: null };
      simUniforms.tCol = { value: null };
      simUniforms.tAux = { value: engine.auxTexture };
      simUniforms.uTexWidth = { value: engine.texWidth };
    } else if (engine instanceof ParticleEngine) {
      // ── particle cloud: shares the engine's typed arrays directly ─────────
      this.posAttr = new THREE.BufferAttribute(engine.positions, 3).setUsage(THREE.DynamicDrawUsage);
      this.colorAttr = new THREE.BufferAttribute(engine.colors, 3).setUsage(THREE.DynamicDrawUsage);
      this.sizeAttr = new THREE.BufferAttribute(engine.sizes, 1).setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('position', this.posAttr);
      this.geometry.setAttribute('color', this.colorAttr);
      this.geometry.setAttribute('size', this.sizeAttr);
      this.geometry.setAttribute('seed', new THREE.BufferAttribute(engine.seeds, 1));
    }
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 40);
    this.material = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      defines: this.gpu ? { GPU_SIM: '' } : {},
      uniforms: {
        ...simUniforms,
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uSize: { value: 2.2 },
        uBreath: { value: 1 },
        uIntensity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.model.add(this.points);

    // ── snow: fully procedural in the vertex shader (zero CPU cost) ──────
    const SNOW = 1400;
    const box = new THREE.Vector3(16, 10, 9);
    const sp = new Float32Array(SNOW * 3), ss = new Float32Array(SNOW);
    for (let i = 0; i < SNOW; i++) {
      sp[i * 3] = (Math.random() * 2 - 1) * box.x;
      sp[i * 3 + 1] = (Math.random() * 2 - 1) * box.y;
      sp[i * 3 + 2] = -10 + Math.random() * 18;
      ss[i] = Math.random();
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    snowGeo.setAttribute('seed', new THREE.BufferAttribute(ss, 1));
    this.snowMaterial = new THREE.ShaderMaterial({
      vertexShader: snowVertex,
      fragmentShader: snowFragment,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uBox: { value: box },
        uSnowColor: { value: new THREE.Color(0.82, 0.88, 1.0) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.snow = new THREE.Points(snowGeo, this.snowMaterial);
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);

    // ── post-processing ───────────────────────────────────────────────────
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.42, 0.34);
    this.glyphTexture = makeGlyphAtlas(GLYPHS);
    this.ascii = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        tGlyphs: { value: this.glyphTexture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uCell: { value: 9 },
        uGlyphCount: { value: GLYPHS.length },
        uMix: { value: 0 },
      },
      vertexShader: passVertex,
      fragmentShader: asciiFragment,
    });
    this.ascii.enabled = false;
    // ASCII first, bloom second: glyphs are cut from the crisp image and then glow
    this.composer.addPass(this.ascii);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  setSnowColor(rgb: [number, number, number]) {
    (this.snowMaterial.uniforms.uSnowColor.value as THREE.Color).setRGB(rgb[0], rgb[1], rgb[2]);
  }

  setBackgroundScene(id: string) {
    this.backgrounds.setScene(id);
  }

  /** Shift the subject on screen (fractions of the viewport; +x right, +y down),
   *  e.g. to make room for landing-page text. */
  setFocus(x: number, y = 0, immediate = false) {
    this.focusTarget = { x, y };
    if (immediate) {
      this.focus = { x, y };
      this.applyViewOffset();
      this.camera.updateProjectionMatrix();
    }
  }

  private applyViewOffset() {
    const { w, h } = this.size;
    const f = this.focus;
    if (Math.abs(f.x) < 1e-4 && Math.abs(f.y) < 1e-4) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, -f.x * w, -f.y * h, w, h);
  }

  setMode(mode: RenderMode) {
    this.mode = mode;
  }

  setPixelRatio(pr: number) {
    this.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.material.uniforms.uPixelRatio.value = pr;
    this.snowMaterial.uniforms.uPixelRatio.value = pr;
    this.resize();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.size = { w, h };
    this.camera.aspect = w / h;
    // keep the shape framed in portrait windows too
    this.camera.fov = w / h < 1 ? 45 / Math.max(0.55, w / h) : 45;
    const p11 = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.viewScale = Math.min(1.25, Math.max(0.35, (h / 900) * (p11 / 2.4142)));
    this.applyViewOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.ascii.uniforms.uResolution.value.set(w * this.pixelRatio, h * this.pixelRatio);
    this.ascii.uniforms.uCell.value = Math.round(9 * this.pixelRatio);
  }

  render(time: number, dt: number) {
    if (this.contextLost) return;
    const f = this.focus, ft = this.focusTarget;
    if (f.x !== ft.x || f.y !== ft.y) {
      const k = 1 - Math.exp(-dt * 3);
      f.x += (ft.x - f.x) * k;
      f.y += (ft.y - f.y) * k;
      if (Math.abs(f.x - ft.x) < 1e-3 && Math.abs(f.y - ft.y) < 1e-3) this.focus = { ...ft };
      this.applyViewOffset();
      this.camera.updateProjectionMatrix();
    }
    const n = this.engine.activeCount;
    this.geometry.setDrawRange(0, n);
    const u = this.material.uniforms;
    if (this.gpu) {
      this.gpu.step(this.renderer);
      u.tPos.value = this.gpu.positionTexture;
      u.tCol.value = this.gpu.colorTexture;
    } else if (this.posAttr && this.colorAttr && this.sizeAttr) {
      this.posAttr.clearUpdateRanges();
      this.posAttr.addUpdateRange(0, n * 3);
      this.posAttr.needsUpdate = true;
      if ((this.engine as ParticleEngine).colorsDirty) {
        this.colorAttr.clearUpdateRanges();
        this.colorAttr.addUpdateRange(0, n * 3);
        this.colorAttr.needsUpdate = true;
        this.sizeAttr.clearUpdateRanges();
        this.sizeAttr.addUpdateRange(0, n);
        this.sizeAttr.needsUpdate = true;
      }
    }
    u.uTime.value = time;
    // keep overall brightness stable across particle-count tiers
    // (past ~60k the points are already near one pixel, so they dim and shrink more slowly)
    const dense = Math.max(1, n / 60000);
    const k = Math.min(n, 60000);
    u.uIntensity.value = Math.min(1.6, Math.pow(30000 / k, 0.6)) * Math.pow(dense, -0.32) * 0.5 * Math.pow(this.viewScale, 0.8);
    u.uSize.value = 2.0 * Math.min(1.5, Math.pow(30000 / k, 0.35)) * Math.pow(dense, -0.21) * Math.pow(this.viewScale, 0.6);
    this.snowMaterial.uniforms.uTime.value = time;
    this.backgrounds.update(time, dt);

    // cross-fade into / out of ASCII
    const target = this.mode === 'ascii' ? 1 : 0;
    this.asciiMix += (target - this.asciiMix) * (1 - Math.exp(-dt * 6));
    if (Math.abs(this.asciiMix - target) < 0.002) this.asciiMix = target;
    this.ascii.enabled = this.asciiMix > 0;
    this.ascii.uniforms.uMix.value = this.asciiMix;
    this.bloom.enabled = this.bloomEnabled;
    // reduce bloom when a photo background is active to avoid washing out the image
    const hasPhoto = this.backgrounds.sceneId !== 'universe';
    this.bloom.strength = hasPhoto ? 0.35 : 0.85;
    this.bloom.radius = hasPhoto ? 0.3 : 0.42;
    this.composer.render(dt);
  }

  /** display-normalized [0,1] point → world-space point on the z=0 plane */
  screenToWorld(x: number, y: number, out = new THREE.Vector3()): THREE.Vector3 {
    const ndc = new THREE.Vector3(x * 2 - 1, -(y * 2 - 1), 0.5).unproject(this.camera);
    const dir = ndc.sub(this.camera.position).normalize();
    const t = -this.camera.position.z / dir.z;
    return out.copy(this.camera.position).addScaledVector(dir, t);
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.backgrounds.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.geometry.dispose();
    this.material.dispose();
    this.gpu?.dispose();
    this.snow.geometry.dispose();
    this.snowMaterial.dispose();
    this.glyphTexture.dispose();
    this.bloom.dispose();
    this.ascii.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function makeGlyphAtlas(chars: string): THREE.CanvasTexture {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S * chars.length;
  c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.font = `bold ${S * 0.82}px "SF Mono", Menlo, Consolas, monospace`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  [...chars].forEach((ch, i) => g.fillText(ch, i * S + S / 2, S / 2 + 2));
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}
