import * as THREE from 'three';

/**
 * Photo-based background scenes for the particle tree.
 * Each city scene loads a real photograph and renders it
 * as a fullscreen quad behind the 3D content.
 * Universe uses a simple star field (no photo).
 */

export interface ScenePreset {
  id: string;
  build(group: THREE.Group, params: SceneParams): SceneHandle;
}

export interface SceneParams {
  width: number;
  height: number;
  aspect: number;
}

export interface SceneHandle {
  update(time: number, dt: number): void;
  dispose(): void;
}

// ── photo scene config ──────────────────────────────────────────────────

interface PhotoConfig {
  id: string;
  file: string;         // filename in /backgrounds/
  /** vertical position bias: 0 = centre, negative = shift photo down (show more top) */
  vBias: number;
}

const PHOTO_SCENES: PhotoConfig[] = [
  { id: 'seoul',     file: 'seoul.webp',     vBias: 0 },
  { id: 'newyork',   file: 'newyork.webp',   vBias: 0 },
  { id: 'tokyo',     file: 'tokyo.webp',     vBias: 0 },
  { id: 'paris',     file: 'paris.webp',     vBias: 0 },
  { id: 'london',    file: 'london.webp',    vBias: 0 },
  { id: 'christmas', file: 'christmas.webp', vBias: 0 },
];

// ── photo background scene ──────────────────────────────────────────────

function photoScene(cfg: PhotoConfig): ScenePreset {
  return {
    id: cfg.id,
    build(group) {
      const loader = new THREE.TextureLoader();
      const geo = new THREE.PlaneGeometry(2, 2);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTex: { value: null as THREE.Texture | null },
          uTexAspect: { value: 16 / 9 },
          uViewAspect: { value: 1 },
          uVBias: { value: cfg.vBias },
          uOpacity: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.9999, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uTex;
          uniform float uTexAspect;
          uniform float uViewAspect;
          uniform float uVBias;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            vec2 uv = vUv;
            // cover-fit: scale UV to fill viewport while preserving photo aspect
            float ratio = uViewAspect / uTexAspect;
            if (ratio > 1.0) {
              // viewport wider than photo: crop top/bottom
              uv.y = (uv.y - 0.5) / ratio + 0.5 + uVBias;
            } else {
              // viewport taller than photo: crop sides
              uv.x = (uv.x - 0.5) * ratio + 0.5;
            }
            vec4 tex = texture2D(uTex, uv);
            gl_FragColor = vec4(tex.rgb, uOpacity);
          }
        `,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -100;
      group.add(mesh);

      // load the photo
      loader.load(`./backgrounds/${cfg.file}`, (tex) => {
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.uniforms.uTex.value = tex;
        mat.uniforms.uTexAspect.value = tex.image.width / tex.image.height;
      });

      // listen for viewport resize to update aspect
      const updateAspect = () => {
        mat.uniforms.uViewAspect.value = window.innerWidth / window.innerHeight;
      };
      updateAspect();
      window.addEventListener('resize', updateAspect);

      return {
        update(_time: number, dt: number) {
          // fade in
          const o = mat.uniforms.uOpacity;
          if (o.value < 1) {
            o.value = Math.min(1, o.value + dt * 2);
          }
        },
        dispose() {
          window.removeEventListener('resize', updateAspect);
          group.remove(mesh);
          geo.dispose();
          mat.dispose();
          if (mat.uniforms.uTex.value) {
            (mat.uniforms.uTex.value as THREE.Texture).dispose();
          }
        },
      };
    },
  };
}

// ── universe (dark starfield, no photo) ─────────────────────────────────

const universe: ScenePreset = {
  id: 'universe',
  build(_group) {
    return {
      update() {},
      dispose() {},
    };
  },
};

// ── Preset definitions ──────────────────────────────────────────────────

export const SCENE_PRESETS: ScenePreset[] = [
  universe,
  ...PHOTO_SCENES.map(photoScene),
];

export function getScenePreset(id: string): ScenePreset {
  return SCENE_PRESETS.find((s) => s.id === id) ?? SCENE_PRESETS[0];
}

// ═══════════════════════════════════════════════════════════════════════
//  BACKGROUND MANAGER
// ═══════════════════════════════════════════════════════════════════════

export class BackgroundManager {
  private group = new THREE.Group();
  private handle: SceneHandle | null = null;
  private currentId = 'universe';
  private fadingOut: { group: THREE.Group; handle: SceneHandle; opacity: number } | null = null;

  constructor(private scene: THREE.Scene) {
    this.group.renderOrder = -1;
    scene.add(this.group);
  }

  get sceneId(): string {
    return this.currentId;
  }

  setScene(id: string) {
    if (id === this.currentId) return;

    // start fade-out of current scene
    if (this.handle) {
      const oldGroup = this.group;
      this.fadingOut = { group: oldGroup, handle: this.handle, opacity: 1 };
      this.group = new THREE.Group();
      this.group.renderOrder = -1;
      this.scene.add(this.group);
    }

    this.currentId = id;
    const preset = getScenePreset(id);
    this.handle = preset.build(this.group, { width: 1, height: 1, aspect: 1 });
  }

  update(time: number, dt: number) {
    this.handle?.update(time, dt);

    // fade out old scene
    if (this.fadingOut) {
      this.fadingOut.opacity -= dt * 2;
      if (this.fadingOut.opacity <= 0) {
        this.fadingOut.handle.dispose();
        this.scene.remove(this.fadingOut.group);
        this.fadingOut = null;
      } else {
        this.fadingOut.group.traverse((child) => {
          if ((child as THREE.Mesh).material) {
            const m = (child as THREE.Mesh).material as THREE.Material & { uniforms?: Record<string, { value: number }> };
            if (m.uniforms?.uOpacity) {
              m.uniforms.uOpacity.value = this.fadingOut!.opacity;
            } else if ('opacity' in m) {
              (m as THREE.Material & { opacity: number }).opacity *= this.fadingOut!.opacity;
            }
          }
        });
      }
    }
  }

  dispose() {
    this.handle?.dispose();
    this.scene.remove(this.group);
    if (this.fadingOut) {
      this.fadingOut.handle.dispose();
      this.scene.remove(this.fadingOut.group);
    }
  }
}
