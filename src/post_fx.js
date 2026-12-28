// Screen-space filters / shaders for the GDS viewer.
//
// The scene is rendered into an off-screen target and then pushed through one full-screen
// fragment shader (see FRAGMENT_SHADER). The same pipeline is used for the live view and for
// image export, so exports look exactly like the viewport.
//
// All size-like parameters ("px") are expressed in viewport pixels and are scaled with the
// render resolution, so a 4K export of a halftone looks the same as the preview, only sharper.
import * as THREE from 'three';

/**
 * Filter catalogue. `params` map (in order) to uniform slots uP[0..7] and `colors` to uC0..uC2.
 * `mode` is the branch inside the fragment shader.
 */
export const FILTERS = {
  None: { mode: 0, params: [], colors: [] },
  'Black & White': {
    mode: 1,
    params: [
      { key: 'threshold', label: 'Hard threshold (0 = off)', min: 0, max: 1, step: 0.01, value: 0 },
    ],
    colors: [],
  },
  Sepia: {
    mode: 2,
    params: [{ key: 'exposure', label: 'Exposure', min: 0.3, max: 3, step: 0.01, value: 1 }],
    colors: [],
  },
  Cyanotype: {
    mode: 3,
    params: [{ key: 'exposure', label: 'Exposure', min: 0.3, max: 3, step: 0.01, value: 1 }],
    colors: [],
  },
  Duotone: {
    mode: 4,
    params: [{ key: 'balance', label: 'Balance', min: 0.3, max: 3, step: 0.01, value: 1 }],
    colors: [
      { key: 'shadow', label: 'Shadows', value: '#1b1464' },
      { key: 'highlight', label: 'Highlights', value: '#ffd34e' },
    ],
  },
  Tritone: {
    mode: 5,
    params: [{ key: 'balance', label: 'Balance', min: 0.3, max: 3, step: 0.01, value: 1 }],
    colors: [
      { key: 'shadow', label: 'Shadows', value: '#0d0221' },
      { key: 'mid', label: 'Midtones', value: '#ff2a6d' },
      { key: 'highlight', label: 'Highlights', value: '#05d9e8' },
    ],
  },
  Thermal: { mode: 6, params: [], colors: [] },
  Invert: { mode: 7, params: [], colors: [] },
  Blueprint: {
    mode: 8,
    params: [
      { key: 'strength', label: 'Line strength', min: 0.2, max: 8, step: 0.05, value: 1.2 },
      { key: 'width', label: 'Line width (px)', min: 0.5, max: 5, step: 0.1, value: 1.2 },
      { key: 'grid', label: 'Grid size (px, 0 = off)', min: 0, max: 120, step: 1, value: 28 },
    ],
    colors: [
      { key: 'paper', label: 'Paper', value: '#0b4a9e' },
      { key: 'lines', label: 'Lines', value: '#e9f3ff' },
    ],
  },
  'Neon Edges': {
    mode: 9,
    params: [
      { key: 'strength', label: 'Glow strength', min: 0.2, max: 12, step: 0.1, value: 1.2 },
      { key: 'width', label: 'Edge width (px)', min: 0.5, max: 6, step: 0.1, value: 1.5 },
      { key: 'keep', label: 'Keep original', min: 0, max: 1, step: 0.01, value: 0.12 },
    ],
    colors: [],
  },
  'Cel Shading': {
    mode: 10,
    params: [
      { key: 'bands', label: 'Shade bands', min: 2, max: 10, step: 1, value: 4 },
      { key: 'outline', label: 'Outline width (px)', min: 0, max: 6, step: 0.1, value: 1 },
      { key: 'threshold', label: 'Outline threshold', min: 0.05, max: 4, step: 0.05, value: 1.2 },
    ],
    colors: [{ key: 'outline', label: 'Outline color', value: '#0b0b10' }],
  },
  Posterize: {
    mode: 11,
    params: [{ key: 'levels', label: 'Levels per channel', min: 2, max: 16, step: 1, value: 4 }],
    colors: [],
  },
  'Dither (1-bit)': {
    mode: 12,
    params: [
      { key: 'size', label: 'Pixel size (px)', min: 1, max: 16, step: 1, value: 3 },
      { key: 'bias', label: 'Threshold bias', min: -0.5, max: 0.5, step: 0.01, value: 0 },
    ],
    colors: [
      { key: 'ink', label: 'Ink', value: '#14110f' },
      { key: 'paper', label: 'Paper', value: '#efe6cf' },
    ],
  },
  'Dither (Color)': {
    mode: 13,
    params: [
      { key: 'size', label: 'Pixel size (px)', min: 1, max: 16, step: 1, value: 3 },
      { key: 'levels', label: 'Levels per channel', min: 2, max: 8, step: 1, value: 3 },
    ],
    colors: [],
  },
  Halftone: {
    mode: 14,
    params: [
      { key: 'cell', label: 'Dot spacing (px)', min: 3, max: 40, step: 0.5, value: 10 },
      { key: 'angle', label: 'Angle (deg)', min: 0, max: 90, step: 1, value: 45 },
    ],
    colors: [
      { key: 'ink', label: 'Ink', value: '#101418' },
      { key: 'paper', label: 'Paper', value: '#f4efe2' },
    ],
  },
  'Halftone (CMYK)': {
    mode: 15,
    params: [{ key: 'cell', label: 'Dot spacing (px)', min: 3, max: 40, step: 0.5, value: 10 }],
    colors: [{ key: 'paper', label: 'Paper', value: '#fbf8ef' }],
  },
  Pixelate: {
    mode: 16,
    params: [
      { key: 'size', label: 'Pixel size (px)', min: 2, max: 64, step: 1, value: 8 },
      { key: 'levels', label: 'Color levels (0 = off)', min: 0, max: 16, step: 1, value: 0 },
    ],
    colors: [],
  },
  'CRT / Scanlines': {
    mode: 17,
    params: [
      { key: 'scan', label: 'Scanlines', min: 0, max: 1, step: 0.01, value: 0.55 },
      { key: 'mask', label: 'Phosphor mask', min: 0, max: 1, step: 0.01, value: 0.35 },
      { key: 'curve', label: 'Curvature', min: 0, max: 0.5, step: 0.01, value: 0.15 },
    ],
    colors: [],
  },
  'RGB Split / Glitch': {
    mode: 18,
    params: [
      { key: 'amount', label: 'Split (px)', min: 0, max: 60, step: 0.5, value: 8 },
      { key: 'angle', label: 'Angle (deg)', min: 0, max: 360, step: 1, value: 0 },
      { key: 'glitch', label: 'Glitch slices', min: 0, max: 1, step: 0.01, value: 0.2 },
    ],
    colors: [],
  },
};

export const FILTER_NAMES = Object.keys(FILTERS);

export const ADJUSTMENT_DEFAULTS = {
  mix: 1,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  grain: 0,
  vignette: 0,
};

const VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uSize;        // render size in pixels
uniform float uScale;      // render pixels per viewport pixel
uniform int uMode;
uniform float uP[8];
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform float uMix;
uniform float uBright;
uniform float uContrast;
uniform float uSat;
uniform float uGrain;
uniform float uVignette;
uniform float uFlipY;      // 1 = write rows top-down (for pixel read-back)
uniform float uStraight;   // 1 = straight alpha output, 0 = premultiplied (canvas)
varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float PI = 3.14159265359;

float luma(vec3 c) { return dot(c, LUMA); }

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 rot(vec2 p, float a) {
  float s = sin(a);
  float c = cos(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

vec3 adjust(vec3 c) {
  c = (c - 0.5) * uContrast + 0.5 + uBright;
  float l = luma(c);
  c = mix(vec3(l), c, uSat);
  return clamp(c, 0.0, 1.0);
}

// Straight-alpha, colour-adjusted sample of the rendered scene.
vec4 fetch(vec2 uv) {
  vec4 t = texture2D(tDiffuse, uv);
  vec3 c = t.a > 0.001 ? clamp(t.rgb / t.a, 0.0, 1.0) : vec3(0.0);
  return vec4(adjust(c), t.a);
}

// Sobel edge magnitude over colour + alpha; w is the kernel spacing in render pixels.
float edgeAt(vec2 uv, float w) {
  vec2 o = vec2(max(w, 0.5)) / uSize;
  vec4 tl = fetch(uv + vec2(-o.x,  o.y));
  vec4 t  = fetch(uv + vec2( 0.0,  o.y));
  vec4 tr = fetch(uv + vec2( o.x,  o.y));
  vec4 l  = fetch(uv + vec2(-o.x,  0.0));
  vec4 r  = fetch(uv + vec2( o.x,  0.0));
  vec4 bl = fetch(uv + vec2(-o.x, -o.y));
  vec4 b  = fetch(uv + vec2( 0.0, -o.y));
  vec4 br = fetch(uv + vec2( o.x, -o.y));
  vec4 gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  vec4 gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  return sqrt(dot(gx, gx) + dot(gy, gy));
}

// 8x8 Bayer threshold for an integer cell coordinate.
float bayer8(vec2 cell) {
  ivec2 p = ivec2(mod(cell, 8.0));
  int x = p.x;
  int y = p.y;
  int a = x ^ y;
  int v = ((a & 1) << 5) | ((y & 1) << 4) | ((a & 2) << 2) | ((y & 2) << 1) | ((a & 4) >> 1) | ((y & 4) >> 2);
  return (float(v) + 0.5) / 64.0;
}

vec3 grad3(float t, vec3 a, vec3 b, vec3 c) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, (t - 0.5) * 2.0);
}

vec3 thermal(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.0, 0.0, 0.02);
  vec3 c1 = vec3(0.10, 0.0, 0.45);
  vec3 c2 = vec3(0.65, 0.05, 0.45);
  vec3 c3 = vec3(0.95, 0.30, 0.10);
  vec3 c4 = vec3(1.0, 0.75, 0.05);
  vec3 c5 = vec3(1.0, 1.0, 0.85);
  float x = t * 5.0;
  if (x < 1.0) return mix(c0, c1, x);
  if (x < 2.0) return mix(c1, c2, x - 1.0);
  if (x < 3.0) return mix(c2, c3, x - 2.0);
  if (x < 4.0) return mix(c3, c4, x - 3.0);
  return mix(c4, c5, x - 4.0);
}

// Rotated dot-screen cell lookup: returns the position inside the cell (-0.5..0.5) and the uv of
// the cell centre (where the source colour is sampled).
vec2 screenCell(vec2 fc, float ang, float cellPx, out vec2 centreUv, out float aa) {
  vec2 p = rot(fc, -ang) / cellPx;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  centreUv = clamp(rot((id + 0.5) * cellPx, ang) / uSize, 0.0, 1.0);
  aa = 0.75 / cellPx;
  return f;
}

float dotCoverage(vec2 f, float ink, float aa) {
  float r = sqrt(clamp(ink, 0.0, 1.0)) * 0.7071;
  float cov = 1.0 - smoothstep(r - aa, r + aa, length(f));
  return cov * smoothstep(0.0, 0.06, ink);
}

float halftoneChannel(vec2 fc, float angDeg, float cellPx, int k) {
  vec2 cuv;
  float aa;
  vec2 f = screenCell(fc, radians(angDeg), cellPx, cuv, aa);
  vec3 rgb = fetch(cuv).rgb;
  float K = 1.0 - max(max(rgb.r, rgb.g), rgb.b);
  vec3 cmy = (1.0 - rgb - K) / max(1.0 - K, 0.001);
  float ink = k == 0 ? cmy.x : (k == 1 ? cmy.y : (k == 2 ? cmy.z : K));
  return dotCoverage(f, ink, aa);
}

void main() {
  vec2 uv = vUv;
  if (uFlipY > 0.5) uv.y = 1.0 - uv.y;
  vec2 fc = uv * uSize;

  vec4 src = fetch(uv);
  vec3 c = src.rgb;
  float a = src.a;
  vec3 res = c;
  float alpha = a;

  if (uMode == 1) {                                   // Black & White
    float g = luma(c);
    if (uP[0] > 0.0) g = step(uP[0], g);
    res = vec3(g);
  } else if (uMode == 2) {                            // Sepia
    float g = pow(luma(c), 1.0 / uP[0]);
    res = grad3(g, vec3(0.098, 0.055, 0.027), vec3(0.62, 0.43, 0.25), vec3(1.0, 0.94, 0.80));
  } else if (uMode == 3) {                            // Cyanotype
    float g = pow(luma(c), 1.0 / uP[0]);
    res = grad3(g, vec3(0.012, 0.067, 0.16), vec3(0.075, 0.34, 0.56), vec3(0.91, 0.965, 0.975));
  } else if (uMode == 4) {                            // Duotone
    float g = pow(luma(c), 1.0 / uP[0]);
    res = mix(uC0, uC1, g);
  } else if (uMode == 5) {                            // Tritone
    float g = pow(luma(c), 1.0 / uP[0]);
    res = grad3(g, uC0, uC1, uC2);
  } else if (uMode == 6) {                            // Thermal
    res = thermal(luma(c));
  } else if (uMode == 7) {                            // Invert
    res = 1.0 - c;
  } else if (uMode == 8) {                            // Blueprint
    float e = edgeAt(uv, uP[1] * uScale);
    float line = clamp(smoothstep(0.15, 0.75, e * uP[0] * 0.5), 0.0, 1.0);
    vec3 paper = uC0 * (0.8 + 0.5 * luma(c));
    res = mix(paper, uC1, line);
    if (uP[2] > 0.5) {
      float cellPx = uP[2] * uScale;
      vec2 q = abs(fract(fc / cellPx - 0.5) - 0.5) * cellPx;
      float minor = 1.0 - smoothstep(0.0, 1.0 * uScale, min(q.x, q.y));
      vec2 q5 = abs(fract(fc / (cellPx * 5.0) - 0.5) - 0.5) * cellPx * 5.0;
      float major = 1.0 - smoothstep(0.0, 1.5 * uScale, min(q5.x, q5.y));
      float grid = max(minor * 0.18, major * 0.38) * (1.0 - line);
      res = mix(res, uC1, grid);
    }
  } else if (uMode == 9) {                            // Neon edges
    float w = uP[1] * uScale;
    float e = edgeAt(uv, w) + 0.5 * edgeAt(uv, w * 2.5) + 0.25 * edgeAt(uv, w * 5.0);
    vec3 hue = c / max(max(c.r, max(c.g, c.b)), 0.05);
    hue = pow(clamp(hue, 0.0, 1.0), vec3(1.6));
    vec3 glow = hue * clamp(e * uP[0], 0.0, 4.0) + c * uP[2];
    res = 1.0 - exp(-glow * 1.6);
  } else if (uMode == 10) {                           // Cel shading
    float L = luma(c);
    float bands = floor(uP[0] + 0.5);
    float lq = (floor(min(L * bands, bands - 0.001)) + 0.5) / bands;
    vec3 chroma = min(c / max(L, 0.03), vec3(4.0));
    res = clamp(chroma * lq * 1.15, 0.0, 1.0);
    if (uP[1] > 0.0) {
      float e = edgeAt(uv, uP[1] * uScale);
      float line = smoothstep(uP[2], uP[2] * 1.4 + 0.001, e);
      res = mix(res, uC0, line);
      alpha = max(a, line);
    }
  } else if (uMode == 11) {                           // Posterize
    float lv = floor(uP[0] + 0.5);
    res = floor(min(c * lv, vec3(lv - 0.001))) / (lv - 1.0);
  } else if (uMode == 12) {                           // Dither (1-bit)
    float ps = max(uP[0], 1.0) * uScale;
    vec2 cell = floor(fc / ps);
    vec4 s = fetch(clamp((cell + 0.5) * ps / uSize, 0.0, 1.0));
    res = (luma(s.rgb) + uP[1]) > bayer8(cell) ? uC1 : uC0;
    alpha = s.a;
  } else if (uMode == 13) {                           // Dither (colour)
    float ps = max(uP[0], 1.0) * uScale;
    vec2 cell = floor(fc / ps);
    vec4 s = fetch(clamp((cell + 0.5) * ps / uSize, 0.0, 1.0));
    float lv = floor(uP[1] + 0.5) - 1.0;
    float t = bayer8(cell) - 0.5;
    res = clamp(floor((s.rgb + t / lv) * lv + 0.5) / lv, 0.0, 1.0);
    alpha = s.a;
  } else if (uMode == 14) {                           // Halftone (mono)
    vec2 cuv;
    float aa;
    vec2 f = screenCell(fc, radians(uP[1]), max(uP[0], 2.0) * uScale, cuv, aa);
    float ink = 1.0 - luma(fetch(cuv).rgb);
    res = mix(uC1, uC0, dotCoverage(f, ink, aa));
  } else if (uMode == 15) {                           // Halftone (CMYK)
    float cell = max(uP[0], 2.0) * uScale;
    float cC = halftoneChannel(fc, 15.0, cell, 0);
    float cM = halftoneChannel(fc, 75.0, cell, 1);
    float cY = halftoneChannel(fc, 0.0, cell, 2);
    float cK = halftoneChannel(fc, 45.0, cell, 3);
    res = uC0;
    res *= mix(vec3(1.0), vec3(0.0, 0.68, 0.94), cC);
    res *= mix(vec3(1.0), vec3(0.93, 0.0, 0.55), cM);
    res *= mix(vec3(1.0), vec3(1.0, 0.95, 0.0), cY);
    res *= mix(vec3(1.0), vec3(0.08, 0.08, 0.09), cK);
  } else if (uMode == 16) {                           // Pixelate
    float ps = max(uP[0], 1.0) * uScale;
    vec2 cell = floor(fc / ps);
    vec4 s = fetch(clamp((cell + 0.5) * ps / uSize, 0.0, 1.0));
    res = s.rgb;
    alpha = s.a;
    if (uP[1] >= 2.0) {
      float lv = floor(uP[1] + 0.5);
      res = floor(min(res * lv, vec3(lv - 0.001))) / (lv - 1.0);
    }
  } else if (uMode == 17) {                           // CRT
    vec2 cc = uv * 2.0 - 1.0;
    float k = uP[2];
    cc *= (1.0 + k * dot(cc, cc)) / (1.0 + 2.0 * k);
    vec2 uv2 = cc * 0.5 + 0.5;
    float dx = uScale / uSize.x;
    vec4 s = fetch(uv2);
    res = vec3(fetch(uv2 + vec2(dx, 0.0)).r, s.g, fetch(uv2 - vec2(dx, 0.0)).b);
    alpha = s.a;
    float scan = 0.5 + 0.5 * sin(2.0 * PI * uv2.y * uSize.y / (3.0 * uScale));
    res *= 1.0 - uP[0] * (1.0 - scan);
    int ch = int(mod(floor(fc.x / uScale), 3.0));
    vec3 m = vec3(1.0 - uP[1]);
    m[ch] = 1.0;
    res *= m / (1.0 - uP[1] / 3.0);
  } else if (uMode == 18) {                           // RGB split / glitch
    vec2 off = vec2(cos(radians(uP[1])), sin(radians(uP[1]))) * uP[0] * uScale / uSize;
    vec2 uvg = uv;
    if (uP[2] > 0.0) {
      float band = floor(fc.y / (10.0 * uScale));
      if (hash12(vec2(band, 7.0)) < uP[2] * 0.35) {
        uvg.x += (hash12(vec2(band, 13.0)) - 0.5) * uP[2] * 0.25;
      }
    }
    vec4 sr = fetch(uvg + off);
    vec4 sg = fetch(uvg);
    vec4 sb = fetch(uvg - off);
    res = vec3(sr.r, sg.g, sb.b);
    alpha = max(sr.a, max(sg.a, sb.a));
  }

  res = mix(c, res, uMix);
  alpha = mix(a, alpha, uMix);

  if (uGrain > 0.0) {
    float n = hash12(floor(fc / max(uScale, 1.0)) + 17.0) - 0.5;
    res += n * uGrain * 0.45;
  }
  if (uVignette > 0.0) {
    vec2 q = (uv - 0.5) * vec2(uSize.x / uSize.y, 1.0);
    res *= 1.0 - uVignette * smoothstep(0.25, 0.9, length(q));
  }

  res = clamp(res, 0.0, 1.0);
  if (uStraight > 0.5) {
    gl_FragColor = vec4(res, alpha);
  } else {
    gl_FragColor = vec4(res * alpha, alpha);
  }
}
`;

function hexToVec3(hex, out) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16) || 0;
  return out.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export class PostFX {
  constructor() {
    this.filterName = 'None';
    this.adjust = { ...ADJUSTMENT_DEFAULTS };
    /** Remembered parameter/colour values for each filter, so tweaks survive switching. */
    this.values = {};
    for (const [name, f] of Object.entries(FILTERS)) {
      this.values[name] = {
        params: Object.fromEntries(f.params.map((p) => [p.key, p.value])),
        colors: Object.fromEntries(f.colors.map((c) => [c.key, c.value])),
      };
    }

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uSize: { value: new THREE.Vector2(1, 1) },
        uScale: { value: 1 },
        uMode: { value: 0 },
        uP: { value: new Array(8).fill(0) },
        uC0: { value: new THREE.Vector3() },
        uC1: { value: new THREE.Vector3() },
        uC2: { value: new THREE.Vector3() },
        uMix: { value: 1 },
        uBright: { value: 0 },
        uContrast: { value: 1 },
        uSat: { value: 1 },
        uGrain: { value: 0 },
        uVignette: { value: 0 },
        uFlipY: { value: 0 },
        uStraight: { value: 0 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.liveTarget = null;
  }

  get filter() {
    return FILTERS[this.filterName];
  }

  /** True when the live view needs to go through the shader at all. */
  isActive() {
    const a = this.adjust;
    return (
      this.filter.mode !== 0 ||
      a.brightness !== 0 ||
      a.contrast !== 1 ||
      a.saturation !== 1 ||
      a.grain > 0 ||
      a.vignette > 0
    );
  }

  _makeSceneTarget(width, height, samples) {
    return new THREE.WebGLRenderTarget(width, height, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      samples,
    });
  }

  _updateUniforms(width, height, scale, straight, flipY) {
    const u = this.material.uniforms;
    const f = this.filter;
    const v = this.values[this.filterName];

    u.uSize.value.set(width, height);
    u.uScale.value = scale;
    u.uMode.value = f.mode;
    for (let i = 0; i < 8; i++) u.uP.value[i] = 0;
    f.params.forEach((p, i) => (u.uP.value[i] = v.params[p.key]));
    const slots = [u.uC0.value, u.uC1.value, u.uC2.value];
    slots.forEach((s) => s.set(0, 0, 0));
    f.colors.forEach((c, i) => hexToVec3(v.colors[c.key], slots[i]));

    u.uMix.value = this.adjust.mix;
    u.uBright.value = this.adjust.brightness;
    u.uContrast.value = this.adjust.contrast;
    u.uSat.value = this.adjust.saturation;
    u.uGrain.value = this.adjust.grain;
    u.uVignette.value = this.adjust.vignette;
    u.uFlipY.value = flipY ? 1 : 0;
    u.uStraight.value = straight ? 1 : 0;
  }

  /**
   * Render `scene` through the filter into `target` (null = the canvas).
   * `scale` is the render resolution relative to the viewport (pixels per viewport pixel).
   */
  render(
    renderer,
    scene,
    camera,
    { target = null, width, height, scale, samples, straight, flipY, sceneTarget },
  ) {
    const rt = sceneTarget || this._liveTarget(width, height, samples);
    const prevTarget = renderer.getRenderTarget();

    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);

    this.material.uniforms.tDiffuse.value = rt.texture;
    this._updateUniforms(width, height, scale, straight, flipY);
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
    renderer.setRenderTarget(prevTarget);
  }

  _liveTarget(width, height, samples) {
    const t = this.liveTarget;
    if (!t || t.width !== width || t.height !== height || t.samples !== samples) {
      if (t) t.dispose();
      this.liveTarget = this._makeSceneTarget(width, height, samples);
    }
    return this.liveTarget;
  }

  /**
   * Render at an arbitrary resolution and return straight-alpha RGBA bytes, top row first.
   * Throws if the GPU can't allocate the targets.
   */
  renderToPixels(renderer, scene, camera, width, height, scale, samples) {
    const sceneTarget = this._makeSceneTarget(width, height, samples);
    const outTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    try {
      this.render(renderer, scene, camera, {
        target: outTarget,
        width,
        height,
        scale,
        samples,
        straight: true,
        flipY: true,
        sceneTarget,
      });
      const pixels = new Uint8Array(width * height * 4);
      renderer.readRenderTargetPixels(outTarget, 0, 0, width, height, pixels);
      return pixels;
    } finally {
      sceneTarget.dispose();
      outTarget.dispose();
    }
  }

  /** Free GPU resources tied to a renderer (call before that renderer is disposed). */
  releaseTargets() {
    if (this.liveTarget) {
      this.liveTarget.dispose();
      this.liveTarget = null;
    }
  }
}
