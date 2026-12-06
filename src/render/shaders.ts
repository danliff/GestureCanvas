export const particleVertex = /* glsl */ `
#ifdef GPU_SIM
// simulation state lives in float textures: one texel per particle
uniform sampler2D tPos;
uniform sampler2D tCol;
uniform sampler2D tAux;
uniform int uTexWidth;
#else
attribute vec3 color;
attribute float size;
attribute float seed;
#endif
uniform float uTime;
uniform float uPixelRatio;
uniform float uSize;
uniform float uBreath;
varying vec3 vColor;
varying float vAlpha;
varying float vSpark;

void main() {
#ifdef GPU_SIM
  ivec2 tc = ivec2(gl_VertexID % uTexWidth, gl_VertexID / uTexWidth);
  vec3 p = texelFetch(tPos, tc, 0).xyz;
  vec4 cs = texelFetch(tCol, tc, 0);
  vec3 color = cs.rgb;
  float size = cs.a;
  float seed = texelFetch(tAux, tc, 0).w;
#else
  vec3 p = position;
#endif
  float ph = seed * 6.2831853;
  // micro flow: every particle drifts on its own small orbit
  p += vec3(
    sin(uTime * 0.9 + ph + p.y * 1.7),
    cos(uTime * 0.7 + ph * 1.3 + p.x * 1.3),
    sin(uTime * 0.8 + ph * 0.7 + p.z * 1.5)
  ) * 0.025;
  // breathing: slow radial pulse travelling up the shape
  p *= 1.0 + sin(uTime * 1.2 - p.y * 0.5) * 0.012 * uBreath;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;

  // twinkle: most particles shimmer softly, a few sparkle hard
  float tw = 0.72 + 0.28 * sin(uTime * (1.3 + seed * 3.1) + ph * 7.0);
  float spark = pow(max(0.0, sin(uTime * (0.6 + seed) + ph * 13.0)), 40.0) * step(0.86, fract(seed * 37.0));
  vSpark = spark;
  vColor = color * (tw + spark * 2.5);

  // depth cue: nearer = brighter, far = dimmer
  vAlpha = clamp(1.25 - (depth - 10.0) * 0.07, 0.35, 1.2);
  gl_PointSize = clamp(uSize * size * uPixelRatio * (1.0 + spark) * (12.0 / depth), 1.0, 64.0);
}
`;

export const particleFragment = /* glsl */ `
uniform float uIntensity;
varying vec3 vColor;
varying float vAlpha;
varying float vSpark;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  // gaussian core + faint halo
  float core = exp(-d * d * 28.0);
  float halo = exp(-d * d * 7.0) * 0.18;
  // cross flare on sparkles
  float flare = vSpark * (exp(-abs(c.x) * 40.0) + exp(-abs(c.y) * 40.0)) * (1.0 - d * 2.0) * 0.6;
  float a = (core + halo + flare) * vAlpha;
  gl_FragColor = vec4(vColor * a * uIntensity, 1.0);
}
`;

export const snowVertex = /* glsl */ `
attribute float seed;
uniform float uTime;
uniform float uPixelRatio;
uniform vec3 uBox;
varying float vAlpha;

void main() {
  vec3 p = position;
  float speed = 0.35 + seed * 0.55;
  p.y = mod(p.y - uTime * speed + uBox.y, uBox.y * 2.0) - uBox.y;
  p.x += sin(uTime * (0.3 + seed * 0.4) + seed * 30.0) * (0.3 + seed * 0.4);
  p.z += cos(uTime * 0.25 + seed * 20.0) * 0.25;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;
  vAlpha = smoothstep(uBox.y, uBox.y * 0.7, abs(p.y)) * clamp(18.0 / depth, 0.2, 1.0) * (0.35 + seed * 0.45);
  gl_PointSize = clamp((1.2 + seed * 2.6) * uPixelRatio * (14.0 / depth), 1.0, 28.0);
}
`;

export const snowFragment = /* glsl */ `
varying float vAlpha;
uniform vec3 uSnowColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(uSnowColor * a * a * vAlpha * 0.55, 1.0);
}
`;

export const asciiFragment = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tGlyphs;
uniform vec2 uResolution;
uniform float uCell;
uniform float uGlyphCount;
uniform float uMix;
varying vec2 vUv;

void main() {
  vec2 px = vUv * uResolution;
  vec2 cell = floor(px / uCell);
  vec2 cellCenter = (cell + 0.5) * uCell / uResolution;
  vec2 o = 0.25 * uCell / uResolution;
  vec3 col = (texture2D(tDiffuse, cellCenter).rgb * 2.0
    + texture2D(tDiffuse, cellCenter + vec2(o.x, o.y)).rgb
    + texture2D(tDiffuse, cellCenter + vec2(-o.x, o.y)).rgb
    + texture2D(tDiffuse, cellCenter + vec2(o.x, -o.y)).rgb
    + texture2D(tDiffuse, cellCenter + vec2(-o.x, -o.y)).rgb) / 6.0;
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  float level = clamp(pow(max(lum - 0.02, 0.0) * 3.2, 0.55), 0.0, 0.999);
  float idx = floor(level * uGlyphCount);
  vec2 inCell = fract(px / uCell);
  float g = texture2D(tGlyphs, vec2((idx + inCell.x) / uGlyphCount, inCell.y)).r;
  vec3 hue = col / max(max(col.r, max(col.g, col.b)), 1e-4);
  vec3 ascii = hue * g * (0.45 + level * 1.3);
  vec3 orig = texture2D(tDiffuse, vUv).rgb;
  gl_FragColor = vec4(mix(orig, ascii, uMix), 1.0);
}
`;

export const passVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
