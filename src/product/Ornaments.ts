import * as THREE from 'three';

/**
 * Christmas ornaments that can be attached to the particle tree.
 * Each ornament is a small group of glowing particles rendered as
 * a Points object inside the model group.
 */

export type OrnamentType =
  | 'bauble'   // transparent crystal bauble
  | 'star'     // golden star
  | 'butterfly' // iridescent butterfly
  | 'snowflake' // crystal snowflake
  | 'bow'      // delicate bow
  | 'bell'     // golden bell
  | 'heart'    // luminous heart
  | 'moon';    // small glowing moon

const ORNAMENT_TYPES: OrnamentType[] = ['bauble', 'star', 'butterfly', 'snowflake', 'bow', 'bell', 'heart', 'moon'];

interface OrnamentColors {
  primary: [number, number, number];
  secondary: [number, number, number];
  glow: [number, number, number];
}

const COLORS: Record<OrnamentType, OrnamentColors> = {
  bauble:    { primary: [0.6, 0.85, 1.4], secondary: [1.2, 1.0, 1.5], glow: [0.9, 0.95, 1.6] },
  star:      { primary: [1.8, 1.3, 0.4], secondary: [1.4, 1.0, 0.3], glow: [2.2, 1.6, 0.6] },
  butterfly: { primary: [0.8, 0.4, 1.3], secondary: [0.3, 0.9, 1.2], glow: [1.0, 0.7, 1.5] },
  snowflake: { primary: [0.8, 0.9, 1.3], secondary: [1.0, 1.1, 1.5], glow: [1.3, 1.4, 1.8] },
  bow:       { primary: [1.3, 0.2, 0.3], secondary: [1.6, 0.4, 0.5], glow: [1.8, 0.5, 0.6] },
  bell:      { primary: [1.6, 1.2, 0.3], secondary: [1.3, 0.9, 0.2], glow: [2.0, 1.5, 0.5] },
  heart:     { primary: [1.4, 0.3, 0.5], secondary: [1.6, 0.5, 0.7], glow: [1.8, 0.4, 0.6] },
  moon:      { primary: [1.3, 1.2, 0.8], secondary: [1.0, 0.95, 0.7], glow: [1.6, 1.5, 1.1] },
};

interface Ornament {
  type: OrnamentType;
  /** position in model space */
  position: THREE.Vector3;
  /** animation progress 0→1 */
  progress: number;
  /** screen position where the circle was drawn */
  origin: THREE.Vector3;
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  born: number;
}

const ORNAMENT_VERTEX = /* glsl */ `
  attribute float seed;
  attribute vec3 color;
  attribute float size;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uProgress;
  varying vec3 vColor;
  varying float vSeed;
  void main() {
    vColor = color;
    vSeed = seed;
    vec3 pos = position;
    // gentle breathing / sparkle
    float breath = 1.0 + 0.08 * sin(uTime * 2.5 + seed * 6.28);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = size * uPixelRatio * breath * uProgress;
  }
`;

const ORNAMENT_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSeed;
  uniform float uTime;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = dot(c, c) * 4.0;
    if (d > 1.0) discard;
    float alpha = (1.0 - d) * (1.0 - d);
    // sparkle twinkle
    float twinkle = 0.7 + 0.3 * sin(uTime * 4.0 + vSeed * 25.0);
    gl_FragColor = vec4(vColor * twinkle, alpha * 0.9);
  }
`;

const PARTICLES_PER_ORNAMENT = 32;
const MAX_ORNAMENTS = 20;

export class OrnamentManager {
  private ornaments: Ornament[] = [];
  private typeIndex = 0;
  private rng = 0;

  constructor(private modelGroup: THREE.Group) {}

  get count(): number {
    return this.ornaments.length;
  }

  /** Create a new ornament flying from `screenOrigin` to `treePosition` (both in model space). */
  create(screenOrigin: THREE.Vector3, time: number): OrnamentType | null {
    if (this.ornaments.length >= MAX_ORNAMENTS) return null;

    const type = ORNAMENT_TYPES[this.typeIndex % ORNAMENT_TYPES.length];
    this.typeIndex++;
    const colors = COLORS[type];

    // pick a balanced position on the tree
    const treePos = this.pickTreePosition();

    // build particle geometry for this ornament
    const geo = new THREE.BufferGeometry();
    const n = PARTICLES_PER_ORNAMENT;
    const positions = new Float32Array(n * 3);
    const colorArr = new Float32Array(n * 3);
    const seeds = new Float32Array(n);
    const sizes = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const a = this.nextRng() * Math.PI * 2;
      const u = this.nextRng() * 2 - 1;
      const s = Math.sqrt(1 - u * u);
      const r = 0.08 + this.nextRng() * 0.12;
      positions[i * 3] = s * Math.cos(a) * r;
      positions[i * 3 + 1] = u * r;
      positions[i * 3 + 2] = s * Math.sin(a) * r;
      seeds[i] = this.nextRng();
      sizes[i] = 2.5 + this.nextRng() * 3.5;

      const roll = this.nextRng();
      const c = roll < 0.3 ? colors.glow : roll < 0.65 ? colors.primary : colors.secondary;
      colorArr[i * 3] = c[0];
      colorArr[i * 3 + 1] = c[1];
      colorArr[i * 3 + 2] = c[2];
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);

    const mat = new THREE.ShaderMaterial({
      vertexShader: ORNAMENT_VERTEX,
      fragmentShader: ORNAMENT_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(devicePixelRatio, 2) },
        uProgress: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.position.copy(screenOrigin);
    this.modelGroup.add(points);

    const ornament: Ornament = {
      type,
      position: treePos,
      progress: 0,
      origin: screenOrigin.clone(),
      points,
      material: mat,
      born: time,
    };
    this.ornaments.push(ornament);
    return type;
  }

  /** Update all ornaments each frame. */
  update(time: number, _dt: number) {
    for (const o of this.ornaments) {
      const age = time - o.born;
      // fly to tree over 1.2s, then settle
      const flyDur = 1.2;
      if (age < flyDur) {
        const t = age / flyDur;
        const ease = t * t * (3 - 2 * t); // smoothstep
        o.points.position.lerpVectors(o.origin, o.position, ease);
        // arc upward during flight
        o.points.position.y += Math.sin(t * Math.PI) * 0.5;
        o.progress = ease;
      } else {
        o.points.position.copy(o.position);
        o.progress = 1;
      }
      o.material.uniforms.uTime.value = time;
      o.material.uniforms.uProgress.value = Math.min(1, o.progress * 1.5);
    }
  }

  /** Pick a position on the tree that avoids overlap. */
  private pickTreePosition(): THREE.Vector3 {
    const H = 7.6, base = -3.9, Rmax = 3.1;
    // try several candidates, pick the one farthest from existing ornaments
    let best = new THREE.Vector3(0, base + H * 0.5, 0);
    let bestDist = 0;
    for (let attempt = 0; attempt < 10; attempt++) {
      const h = 0.15 + this.nextRng() * 0.72;
      const y = base + h * H;
      const R = Rmax * Math.pow(1 - h, 1.02) * 0.85;
      const a = this.nextRng() * Math.PI * 2;
      const r = R * (0.5 + this.nextRng() * 0.45);
      const candidate = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
      let minDist = Infinity;
      for (const o of this.ornaments) {
        minDist = Math.min(minDist, candidate.distanceTo(o.position));
      }
      if (this.ornaments.length === 0) minDist = 1;
      if (minDist > bestDist) {
        bestDist = minDist;
        best = candidate;
      }
    }
    return best;
  }

  private nextRng(): number {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let t = this.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  dispose() {
    for (const o of this.ornaments) {
      this.modelGroup.remove(o.points);
      o.points.geometry.dispose();
      o.material.dispose();
    }
    this.ornaments = [];
  }
}
