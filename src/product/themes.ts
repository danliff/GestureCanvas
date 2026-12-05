/**
 * Particle colour themes, selectable with ?theme=<id>.
 * A theme re-colours every shape while preserving each particle's luminance,
 * so the HDR highlights (and therefore the bloom) look the same in every theme.
 */
export type RGB = [number, number, number];

export interface Theme {
  id: string;
  /** css accent for UI chrome */
  accent: string;
  /** dot colour shown in the theme picker */
  swatch: string;
  snow: RGB;
  /** null = keep the shapes' authored colours */
  map: ((c: RGB) => RGB) | null;
}

const lum = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (t: number) => t * t * (3 - 2 * t);

/** dark → mid → highlight gradient picked by luminance, then rescaled to the source luminance */
function gradient(dark: RGB, mid: RGB, light: RGB, keepHue = 0.12) {
  return (c: RGB): RGB => {
    const L = lum(c);
    if (L <= 1e-5) return c;
    const t = Math.min(1, L / 0.9);
    const g = t < 0.5 ? mix(dark, mid, smooth(t * 2)) : mix(mid, light, smooth((t - 0.5) * 2));
    const k = L / Math.max(lum(g), 1e-4);
    const out: RGB = [g[0] * k, g[1] * k, g[2] * k];
    return mix(out, c, keepHue);
  };
}

/** luminance-preserving hue rotation (YIQ-style), keeps the palette's variety */
function hueRotate(deg: number, sat = 1): (c: RGB) => RGB {
  const a = (deg * Math.PI) / 180;
  const cs = Math.cos(a), sn = Math.sin(a);
  const m = [
    0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928,
    0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.140, 0.072 - cs * 0.072 - sn * 0.283,
    0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072,
  ];
  return (c: RGB): RGB => {
    const r = Math.max(0, m[0] * c[0] + m[1] * c[1] + m[2] * c[2]);
    const g = Math.max(0, m[3] * c[0] + m[4] * c[1] + m[5] * c[2]);
    const b = Math.max(0, m[6] * c[0] + m[7] * c[1] + m[8] * c[2]);
    const L = lum([r, g, b]);
    return [L + (r - L) * sat, L + (g - L) * sat, L + (b - L) * sat];
  };
}

export const THEMES: Theme[] = [
  { id: 'classic', accent: '#f3c77a', swatch: 'linear-gradient(135deg,#1f9d55,#f3c77a)', snow: [0.82, 0.88, 1.0], map: null },
  { id: 'aurora', accent: '#7ee8d8', swatch: 'linear-gradient(135deg,#3fd4c4,#8b6cff)', snow: [0.75, 0.95, 1.0], map: hueRotate(150, 1.1) },
  { id: 'sakura', accent: '#ffb3c8', swatch: 'linear-gradient(135deg,#ff5d8f,#ffe0ea)', snow: [1.0, 0.86, 0.92], map: gradient([0.45, 0.02, 0.12], [1.0, 0.25, 0.45], [1.25, 0.95, 1.0]) },
  { id: 'gold', accent: '#ffd37a', swatch: 'linear-gradient(135deg,#8a5a12,#ffe2a0)', snow: [1.0, 0.92, 0.78], map: gradient([0.35, 0.16, 0.02], [1.0, 0.6, 0.18], [1.3, 1.1, 0.8], 0.05) },
  { id: 'ice', accent: '#a8d8ff', swatch: 'linear-gradient(135deg,#1f5fbf,#e6f6ff)', snow: [0.85, 0.93, 1.0], map: gradient([0.03, 0.12, 0.4], [0.3, 0.65, 1.15], [0.95, 1.1, 1.3], 0.05) },
];

export function getTheme(id: string | null | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
