// REAL3D — a realistic sky with volumetric clouds, drawn by one full-screen shader (2026-12-18).
// Replaces the puffy "clay" sphere clouds, which looked cartoony next to the realistic A380.
//
// How it works: every pixel builds its view ray from the camera, then
//   - above the horizon: a sky gradient (brand sky blues) with a soft sun glow
//   - below: a ray-march through a slab of cumulus a little below the aircraft. Density is 3D
//     fractal noise shaped so the clouds have flat bases and rounded, billowing tops; each sample
//     looks toward the sun to shade itself (Beer–Lambert), so tops are bright and bases grey
//   - through the gaps: deep sea blue; everything fades into haze with distance
// Pure GLSL, no textures, no packages, deterministic per frame (Remotion-safe). StudioRender
// draws it behind the scene (its `backdrop` prop), so the aircraft and the AO pass sit on top.
import * as THREE from 'three';
import type { V3 } from './studio';

export type CloudLook = {
  /** cloud base and top, metres (the aircraft flies at y = 0) */
  base: number;
  top: number;
  /** 0..1: share of the sky the clouds cover */
  cover: number;
  /** size of one cloud cell, metres */
  scale: number;
  /** direction toward the sun (any length) */
  sun: V3;
  /** slide the whole cloud field (metres, x and z): picks which clouds sit under the aircraft */
  shift?: [number, number];
};

export const CRUISE_CLOUDS: CloudLook = { base: -3300, top: -1350, cover: 0.5, scale: 1100, sun: [-0.45, 0.72, -0.4] };

const vert = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const frag = /* glsl */ `
precision highp float;
varying vec2 vNdc;
uniform mat4 uCamWorld;
uniform mat4 uProjInv;
uniform vec3 uCamPos;
uniform vec3 uSun;
uniform float uDrift;
uniform float uBase;
uniform float uTop;
uniform float uCover;
uniform float uScale;
uniform vec2 uShift;
const float TILE = 8.0; // the field repeats every TILE cloud cells along z (cloudTileM = TILE x scale)

const vec3 ZENITH = vec3(0.018, 0.14, 0.52);   // deep sky blue, linear
const vec3 HORIZON = vec3(0.46, 0.65, 0.88);   // pale sky at the horizon
const vec3 HAZE = vec3(0.46, 0.65, 0.88);   // = HORIZON: no seam
const vec3 SEA = vec3(0.004, 0.06, 0.24);      // deep sea blue
const vec3 SUN = vec3(1.0, 0.96, 0.9) * 2.1;

// Dave Hoskins' hash: even for small whole-number inputs (the tiled lattice), so no cell edges show
float hash(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
// value noise that repeats every per lattice cells along z, so the drifting field comes back to
// where it started after a whole number of cloudTileM (the loop's last frame matches frame 0)
float noise(vec3 x, float per) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec3 a = vec3(i.xy, mod(i.z, per));
  vec3 b = vec3(i.xy, mod(i.z + 1.0, per));
  return mix(
    mix(mix(hash(a), hash(a + vec3(1, 0, 0)), f.x), mix(hash(a + vec3(0, 1, 0)), hash(a + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(b), hash(b + vec3(1, 0, 0)), f.x), mix(hash(b + vec3(0, 1, 0)), hash(b + vec3(1, 1, 0)), f.x), f.y),
    f.z);
}
// fractal noise; each octave doubles the frequency, so the z period doubles with it
float fbm(vec3 p, int oct, float per) {
  float a = 0.5;
  float s = 0.0;
  float n = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    s += a * noise(p, per);
    n += a;
    p = p * 2.0 + vec3(1.7, 9.2, 3.1);
    per *= 2.0;
    a *= 0.5;
  }
  return s / n;
}
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }

// cloud density at p: cumulus cells whose tops rise higher the stronger the cell, flat bases,
// billowing edges
float density(vec3 p, int detailOct) {
  float h = (p.y - uBase) / (uTop - uBase);
  if (h <= 0.0 || h >= 1.0) return 0.0;
  vec3 q = vec3(p.x + uShift.x, p.y, p.z - uDrift + uShift.y) / uScale;
  // scales 0.5, 1.5, 4.0 x TILE are whole numbers, so every layer repeats with the tile
  float cell = fbm(vec3(q.x, h * 0.9, q.z) * 0.5, 3, TILE * 0.5) * 0.75 + fbm(vec3(q.x, h * 1.4, q.z) * 1.5 + 7.0, 2, TILE * 1.5) * 0.25;
  float strength = clamp(remap(cell, 1.0 - uCover * 0.8, 0.74, 0.0, 1.0), 0.0, 1.0);
  if (strength <= 0.0) return 0.0;
  float topH = 0.1 + 0.9 * pow(strength, 0.7);                    // stronger cells tower higher
  float dome = 1.0 - smoothstep(topH * 0.5, topH, h);            // rounded tops, not cones
  float c = strength * dome * smoothstep(0.0, 0.035, h);
  if (c <= 0.0) return 0.0;
  if (detailOct > 0) {
    float det = fbm(q * 4.0 + vec3(0.0, -h * 1.2, 0.0), detailOct, TILE * 4.0);
    c = remap(c, det * 0.7, 1.0, 0.0, 1.0);                      // billows; wisps at the edges
  }
  return clamp(c * 2.2, 0.0, 1.0);
}

vec3 sky(vec3 d) {
  float y = max(d.y, 0.0);
  vec3 c = mix(HORIZON, ZENITH, pow(clamp(y / 0.42, 0.0, 1.0), 0.6));
  float s = max(dot(d, uSun), 0.0);
  c += vec3(1.0, 0.95, 0.86) * (pow(s, 900.0) * 18.0 + pow(s, 12.0) * 0.18);
  return c;
}

void main() {
  vec4 vp = uProjInv * vec4(vNdc, 1.0, 1.0);
  vp /= vp.w;
  vec3 dir = normalize((uCamWorld * vec4(vp.xyz, 0.0)).xyz);
  vec3 ro = uCamPos;
  vec3 col = sky(dir);

  if (dir.y < -0.0005) {
    // the sea far below, hazed by distance
    float tSea = (uBase - 7000.0 - ro.y) / dir.y;
    col = mix(SEA, HAZE, 1.0 - exp(-tSea / 90000.0));

    float t0 = (uTop - ro.y) / dir.y;
    float t1 = min((uBase - ro.y) / dir.y, t0 + 9000.0);
    const int STEPS = 96;
    float dt = (t1 - t0) / float(STEPS);
    float t = t0 + dt * hash(vec3(gl_FragCoord.xy, 3.0));   // jitter: no banding
    float T = 1.0;
    vec3 L = vec3(0.0);
    float tHit = -1.0;
    for (int i = 0; i < STEPS; i++) {
      vec3 p = ro + dir * t;
      float d = density(p, 4);
      if (d > 0.002) {
        if (tHit < 0.0) tHit = t;
        float sigma = d * 0.035;
        // light: optical depth toward the sun
        float od = 0.0;
        for (int j = 1; j <= 4; j++) od += density(p + uSun * (float(j) * float(j) * 30.0), 1) * (float(j) * 2.0 - 1.0) * 30.0;
        float sunT = exp(-od * 0.02);
        float hh = (p.y - uBase) / (uTop - uBase);
        float powder = 1.0 - exp(-d * 6.0);
        vec3 amb = mix(vec3(0.26, 0.34, 0.47), vec3(0.74, 0.83, 0.97), hh);
        vec3 S = SUN * sunT * mix(0.5, 1.0, powder) * 0.7 + amb * 0.5;
        float a = exp(-sigma * dt);
        L += T * S * (1.0 - a);
        T *= a;
        if (T < 0.015) break;
      }
      t += dt;
    }
    if (tHit > 0.0) {
      vec3 cloud = L + col * T;
      col = mix(cloud, HAZE, 1.0 - exp(-tHit / 45000.0));
    }
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

/** The backdrop material; StudioRender keeps its camera uniforms current each frame. */
export const makeCloudSky = (look: CloudLook = CRUISE_CLOUDS) => {
  const sun = new THREE.Vector3(...look.sun).normalize();
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uCamWorld: { value: new THREE.Matrix4() },
      uProjInv: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uSun: { value: sun },
      uDrift: { value: 0 },
      uBase: { value: look.base },
      uTop: { value: look.top },
      uCover: { value: look.cover },
      uScale: { value: look.scale },
      uShift: { value: new THREE.Vector2(...(look.shift ?? [0, 0])) },
    },
  });
};

/** Cruise at ~250 m/s: the clouds slide aft under the aircraft. (Not loop-exact: for a Short,
 *  use flight.tsx's cloudTravel, which rounds the travel to whole cloudTileM.) */
export const cloudDrift = (frame: number, fps = 30, speed = 250) => (frame / fps) * speed;

/** How far the drifting cloud field travels before it repeats exactly (TILE cells in the shader). */
export const cloudTileM = (look: CloudLook = CRUISE_CLOUDS) => 8 * look.scale;
