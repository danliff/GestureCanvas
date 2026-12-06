import * as THREE from 'three';
import { clamp, mulberry32 } from '../core/math';
import { DEFAULT_PHYSICS, type ForceField, type ParticleSim, type PhysicsParams } from './ParticleEngine';
import type { ShapeData } from './ShapeGenerator';

const TEX_W = 1024;
const MAX_FIELDS = 6;

const quadVertex = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const header = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** writes the initial state (position / velocity / colour+size) */
const initFragment = header + /* glsl */ `
uniform sampler2D tInitPos;
uniform sampler2D tInitCol;
uniform float uColScale;
layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oVel;
layout(location = 2) out vec4 oCol;
void main() {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  oPos = vec4(texelFetch(tInitPos, tc, 0).xyz, 1.0);
  oVel = vec4(0.0);
  oCol = texelFetch(tInitCol, tc, 0) * uColScale;
}
`;

/** explosion: where every particle drifts to (xyz) and how hard it is kicked (w) */
const scatterFragment = header + /* glsl */ `
uniform sampler2D tPos;
uniform sampler2D tAux;
uniform vec3 uOrigin;
uniform float uPower;
uniform float uSeed;
out vec4 oScatter;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  vec3 p = texelFetch(tPos, tc, 0).xyz;
  vec3 j = texelFetch(tAux, tc, 0).xyz;
  vec3 d = p - uOrigin + j * 0.8;
  float len = length(d);
  d = len > 1e-5 ? d / len : vec3(0.0, 1.0, 0.0);
  vec2 s = gl_FragCoord.xy + uSeed;
  float r1 = hash(s), r2 = hash(s + 17.3), r3 = max(hash(s + 41.7), 1e-6), r4 = hash(s + 73.1);
  float gauss = sqrt(-2.0 * log(r3)) * cos(6.2831853 * r4);
  float dist = (2.2 + r1 * 4.2 + abs(gauss) * 1.2) * uPower;
  oScatter = vec4(p + d * vec3(dist, dist * 0.8, dist), (4.0 + r2 * 7.0) * uPower);
}
`;

/** one integration step: the same equation as the CPU ParticleEngine */
const simFragment = header + /* glsl */ `
uniform sampler2D tPos;
uniform sampler2D tVel;
uniform sampler2D tCol;
uniform sampler2D tTarget;     // xyz target, w stagger delay
uniform sampler2D tTargetCol;  // rgb, size
uniform sampler2D tAux;        // xyz jitter direction, w seed
uniform sampler2D tScatter;    // xyz drift target, w kick
uniform float uDt;
uniform float uTime;
uniform float uElapsed;
uniform float uStaggerSpan;
uniform float uRampSpan;
uniform float uExploded;
uniform float uKick;
uniform vec3 uKickOrigin;
uniform float uStiffness;
uniform float uLooseStiffness;
uniform float uDampingRatio;
uniform float uFlow;
uniform float uMorphFlow;
uniform float uMaxSpeed;
uniform float uContract;
uniform float uExpand;
uniform float uColorRate;
uniform int uFieldCount;
uniform vec4 uFieldPos[${MAX_FIELDS}]; // xyz, radius
uniform vec4 uFieldVel[${MAX_FIELDS}]; // xyz, strength
layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oVel;
layout(location = 2) out vec4 oCol;

float easeInOutCubic(float t) {
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;
}

void main() {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  vec3 p = texelFetch(tPos, tc, 0).xyz;
  vec3 v = texelFetch(tVel, tc, 0).xyz;
  vec4 target = texelFetch(tTarget, tc, 0);
  vec4 aux = texelFetch(tAux, tc, 0);
  vec4 scatter = texelFetch(tScatter, tc, 0);
  float seed = aux.w;

  if (uKick > 0.5) {
    vec3 d = p - uKickOrigin + aux.xyz * 0.8;
    float len = length(d);
    v += (len > 1e-5 ? d / len : vec3(0.0, 1.0, 0.0)) * scatter.w;
  }

  // staggered, eased stiffness ramp
  float local = clamp((uElapsed - target.w * uStaggerSpan) / uRampSpan, 0.0, 1.0);
  float ramp = easeInOutCubic(local);
  float stiff = mix(uLooseStiffness + (uStiffness - uLooseStiffness) * ramp, 0.55, uExploded);
  float damping = 2.0 * uDampingRatio * sqrt(stiff) + 0.25 * uExploded;

  vec3 goal = mix(target.xyz * uContract + aux.xyz * uExpand, scatter.xyz * uContract + aux.xyz * uExpand, uExploded);
  vec3 a = stiff * (goal - p) - damping * v;

  // flow field: stronger mid-morph (swirl), gentle at rest
  float swirl = uFlow + uMorphFlow * (ramp * (1.0 - ramp)) * 4.0;
  float ph = seed * 6.2831;
  a += vec3(
    sin(p.y * 1.3 + uTime * 0.7 + ph),
    sin(p.z * 1.1 + uTime * 0.9 + ph * 1.7) * 0.6,
    sin(p.x * 1.2 + uTime * 0.8 + ph * 0.5)
  ) * swirl;

  for (int f = 0; f < ${MAX_FIELDS}; f++) {
    if (f >= uFieldCount) break;
    vec3 d = p - uFieldPos[f].xyz;
    float radius = uFieldPos[f].w;
    float dist = length(d);
    if (dist >= radius) continue;
    dist += 1e-4;
    float fall = 1.0 - dist / radius;
    a += (d / dist) * (uFieldVel[f].w * fall * fall);
    a += (uFieldVel[f].xyz - v) * (fall * 3.5);
  }

  v += a * uDt;
  float speed = length(v);
  if (speed > uMaxSpeed) v *= uMaxSpeed / speed;
  oVel = vec4(v, 1.0);
  oPos = vec4(p + v * uDt, 1.0);

  // colour / size ease toward the target
  vec4 col = texelFetch(tCol, tc, 0);
  float w = uColorRate * clamp((uElapsed - target.w * uStaggerSpan) / uRampSpan + 0.15, 0.0, 1.0);
  oCol = col + (texelFetch(tTargetCol, tc, 0) - col) * w;
}
`;

/** True when this browser can run the simulation on the GPU (WebGL2 + float render targets). */
export function gpuSimSupported(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    const ok = !!gl.getExtension('EXT_color_buffer_float') && gl.getParameter(gl.MAX_DRAW_BUFFERS) >= 3
      && gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) >= 4 && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= TEX_W;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * GPU particle simulation: the spring / flow / force-field integrator of
 * ParticleEngine, run as a fragment shader over float textures (one texel per
 * particle, ping-ponged between two render targets). Nothing is read back or
 * uploaded per frame, so the particle count is bounded by fill rate rather
 * than by JavaScript — hundreds of thousands of particles at 60 fps.
 *
 * The controller drives it exactly like the CPU engine (setShape / explode /
 * update); the actual GPU pass runs in step(), called by the renderer.
 */
export class GpuParticleEngine implements ParticleSim {
  readonly capacity: number;
  activeCount: number;
  readonly texWidth = TEX_W;
  readonly texHeight: number;

  params: PhysicsParams = { ...DEFAULT_PHYSICS };
  shapeId = '';
  exploded = false;
  spread = 1;
  fields: ForceField[] = [];

  private time = 0;
  private morphStart = -1e9;
  private pendingDt = 0;
  private pendingExplode: { x: number; y: number; z: number; power: number } | null = null;
  private needsInit = true;

  private readonly seeds: Float32Array;
  private readonly targetData: Float32Array;
  private readonly targetColData: Float32Array;
  private readonly tTarget: THREE.DataTexture;
  private readonly tTargetCol: THREE.DataTexture;
  private readonly tAux: THREE.DataTexture;
  private tInitPos: THREE.DataTexture | null;
  private state: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly scatter: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly simMaterial: THREE.RawShaderMaterial;
  private readonly initMaterial: THREE.RawShaderMaterial;
  private readonly scatterMaterial: THREE.RawShaderMaterial;
  private readonly fieldPos = Array.from({ length: MAX_FIELDS }, () => new THREE.Vector4());
  private readonly fieldVel = Array.from({ length: MAX_FIELDS }, () => new THREE.Vector4());

  constructor(capacity: number, activeCount = capacity) {
    this.capacity = capacity;
    this.activeCount = Math.min(activeCount, capacity);
    const W = TEX_W, H = (this.texHeight = Math.ceil(capacity / W));
    const texels = W * H;

    const aux = new Float32Array(texels * 4);
    const init = new Float32Array(texels * 4);
    this.seeds = new Float32Array(capacity);
    const rng = mulberry32(42);
    for (let i = 0; i < capacity; i++) {
      const seed = (this.seeds[i] = rng());
      rng(); // (keeps the sequence aligned with the CPU engine)
      const a = rng() * Math.PI * 2, u = rng() * 2 - 1, s = Math.sqrt(1 - u * u);
      const m = 0.4 + rng() * 0.6;
      const k = i * 4;
      aux[k] = s * Math.cos(a) * m;
      aux[k + 1] = u * m;
      aux[k + 2] = s * Math.sin(a) * m;
      aux[k + 3] = seed;
      // start as a faint distant nebula, so the first shape "condenses" in
      const r = 9 + rng() * 8;
      init[k] = s * Math.cos(a) * r;
      init[k + 1] = u * r;
      init[k + 2] = s * Math.sin(a) * r;
    }
    this.targetData = new Float32Array(texels * 4);
    this.targetColData = new Float32Array(texels * 4);
    const dataTex = (data: Float32Array) => {
      const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.needsUpdate = true;
      return t;
    };
    this.tAux = dataTex(aux);
    this.tInitPos = dataTex(init);
    this.tTarget = dataTex(this.targetData);
    this.tTargetCol = dataTex(this.targetColData);

    const target = (count: number) =>
      new THREE.WebGLRenderTarget(W, H, {
        count,
        type: THREE.FloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
    this.state = [target(3), target(3)];
    this.scatter = target(1);

    const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: quadVertex,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      });
    this.initMaterial = material(initFragment, { tInitPos: { value: null }, tInitCol: { value: null }, uColScale: { value: 0 } });
    this.scatterMaterial = material(scatterFragment, {
      tPos: { value: null },
      tAux: { value: this.tAux },
      uOrigin: { value: new THREE.Vector3() },
      uPower: { value: 1 },
      uSeed: { value: 0 },
    });
    this.simMaterial = material(simFragment, {
      tPos: { value: null },
      tVel: { value: null },
      tCol: { value: null },
      tTarget: { value: this.tTarget },
      tTargetCol: { value: this.tTargetCol },
      tAux: { value: this.tAux },
      tScatter: { value: this.scatter.texture },
      uDt: { value: 0 },
      uTime: { value: 0 },
      uElapsed: { value: 0 },
      uStaggerSpan: { value: 1 },
      uRampSpan: { value: 1 },
      uExploded: { value: 0 },
      uKick: { value: 0 },
      uKickOrigin: { value: new THREE.Vector3() },
      uStiffness: { value: 0 },
      uLooseStiffness: { value: 0 },
      uDampingRatio: { value: 0 },
      uFlow: { value: 0 },
      uMorphFlow: { value: 0 },
      uMaxSpeed: { value: 0 },
      uContract: { value: 1 },
      uExpand: { value: 0 },
      uColorRate: { value: 0 },
      uFieldCount: { value: 0 },
      uFieldPos: { value: this.fieldPos },
      uFieldVel: { value: this.fieldVel },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMaterial);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** textures the renderer samples to draw the cloud (valid after step()) */
  get positionTexture(): THREE.Texture { return this.state[0].textures[0]; }
  get colorTexture(): THREE.Texture { return this.state[0].textures[2]; }
  get auxTexture(): THREE.Texture { return this.tAux; }

  setShape(shape: ShapeData, opts: { staggerFrom?: 'random' | 'height' } = {}) {
    this.shapeId = shape.id;
    this.exploded = false;
    this.pendingExplode = null;
    const n = this.capacity, T = this.targetData, C = this.targetColData;
    const P = shape.positions, SC = shape.colors, SS = shape.sizes, seeds = this.seeds;
    const byHeight = opts.staggerFrom === 'height';
    for (let i = 0; i < n; i++) {
      const k = i * 4, j = i * 3;
      T[k] = P[j]; T[k + 1] = P[j + 1]; T[k + 2] = P[j + 2];
      T[k + 3] = byHeight ? clamp((P[j + 1] + 4) / 8, 0, 1) * 0.8 + seeds[i] * 0.2 : seeds[(i * 7919) % n];
      C[k] = SC[j]; C[k + 1] = SC[j + 1]; C[k + 2] = SC[j + 2]; C[k + 3] = SS[i];
    }
    this.tTarget.needsUpdate = true;
    this.tTargetCol.needsUpdate = true;
    this.morphStart = this.time;
  }

  explode(origin = { x: 0, y: 0, z: 0 }, power = 1) {
    this.pendingExplode = { ...origin, power };
    this.exploded = true;
    this.morphStart = this.time;
  }

  get morphProgress(): number {
    return clamp((this.time - this.morphStart) / this.params.morphDuration, 0, 1);
  }

  /** advance simulation time; the GPU pass itself runs in step() */
  update(dtIn: number) {
    const dt = Math.min(dtIn, 1 / 30);
    this.time += dt;
    this.pendingDt = Math.min(this.pendingDt + dt, 1 / 30);
  }

  setActiveCount(n: number) {
    this.activeCount = clamp(Math.floor(n), 1000, this.capacity);
  }

  /** the GPU state was lost (context restore): re-form on the current shape */
  reset() {
    this.needsInit = true;
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget, rows: number) {
    this.quad.material = material;
    target.scissorTest = rows < this.texHeight;
    target.scissor.set(0, 0, this.texWidth, rows);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  /** Run the pending simulation step. Called once per frame by the renderer. */
  step(renderer: THREE.WebGLRenderer) {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const H = this.texHeight;

    if (this.needsInit) {
      this.needsInit = false;
      const iu = this.initMaterial.uniforms;
      // first run: a dark nebula; after a context restore: straight onto the shape
      const firstRun = !!this.tInitPos;
      iu.tInitPos.value = this.tInitPos ?? this.tTarget;
      iu.tInitCol.value = this.tTargetCol;
      iu.uColScale.value = firstRun ? 0 : 1;
      this.pass(renderer, this.initMaterial, this.state[0], H);
      if (this.tInitPos) {
        this.tInitPos.dispose();
        this.tInitPos = null;
      }
    }

    const dt = this.pendingDt;
    if (dt > 0) {
      this.pendingDt = 0;
      const p = this.params;
      const u = this.simMaterial.uniforms;
      const read = this.state[0], write = this.state[1];

      const ex = this.pendingExplode;
      this.pendingExplode = null;
      if (ex) {
        const su = this.scatterMaterial.uniforms;
        su.tPos.value = read.textures[0];
        (su.uOrigin.value as THREE.Vector3).set(ex.x, ex.y, ex.z);
        su.uPower.value = ex.power;
        su.uSeed.value = (this.time * 1000) % 4096;
        this.pass(renderer, this.scatterMaterial, this.scatter, H);
        (u.uKickOrigin.value as THREE.Vector3).set(ex.x, ex.y, ex.z);
      }
      u.uKick.value = ex ? 1 : 0;

      const dur = p.morphDuration;
      const staggerSpan = dur * p.stagger;
      u.tPos.value = read.textures[0];
      u.tVel.value = read.textures[1];
      u.tCol.value = read.textures[2];
      u.uDt.value = dt;
      u.uTime.value = this.time;
      u.uElapsed.value = this.time - this.morphStart;
      u.uStaggerSpan.value = staggerSpan;
      u.uRampSpan.value = dur - staggerSpan;
      u.uExploded.value = this.exploded ? 1 : 0;
      u.uStiffness.value = p.stiffness;
      u.uLooseStiffness.value = p.looseStiffness;
      u.uDampingRatio.value = p.dampingRatio;
      u.uFlow.value = p.flow * (this.exploded ? 2.2 : 1);
      u.uMorphFlow.value = p.morphFlow;
      u.uMaxSpeed.value = p.maxSpeed;
      u.uContract.value = Math.min(1, this.spread);
      u.uExpand.value = Math.max(0, this.spread - 1) * 2.2;
      u.uColorRate.value = 1 - Math.exp(-dt * 2.2);
      const nf = Math.min(this.fields.length, MAX_FIELDS);
      u.uFieldCount.value = nf;
      for (let f = 0; f < nf; f++) {
        const F = this.fields[f];
        this.fieldPos[f].set(F.x, F.y, F.z, F.radius);
        this.fieldVel[f].set(F.vx, F.vy, F.vz, F.strength);
      }
      // an explosion must reach every particle, not just the active tier
      const rows = ex ? H : Math.min(H, Math.ceil(this.activeCount / this.texWidth));
      this.pass(renderer, this.simMaterial, write, rows);
      this.state = [write, read];
    }

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
  }

  dispose() {
    this.state[0].dispose();
    this.state[1].dispose();
    this.scatter.dispose();
    this.tTarget.dispose();
    this.tTargetCol.dispose();
    this.tAux.dispose();
    this.tInitPos?.dispose();
    this.simMaterial.dispose();
    this.initMaterial.dispose();
    this.scatterMaterial.dispose();
    this.quad.geometry.dispose();
  }
}
