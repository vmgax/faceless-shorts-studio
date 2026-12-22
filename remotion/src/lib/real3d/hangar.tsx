// REAL3D — hangar realism (2026-12-18): a polished concrete floor that reflects the aircraft and
// the lights, ribbed steel cladding, columns, a translucent daylight band and roof skylights.
// Used by HangarSet (sets.tsx). Metres; the floor is horizontal at y = floor.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

/** A seeded random generator, so every render of a frame is identical. */
const rng = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

/** Polished concrete, one 24 m tile: soft mottling, trowel swirls, slab joints every 6 m, a few
 *  tyre marks. Returned as colour (sRGB) and as a gloss mask for the reflection (joints and
 *  marks reflect less). */
export function concreteTextures() {
  const N = 1024;
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    return c;
  };
  const col = make();
  const x = col.getContext('2d')!;
  const r = rng(7);
  x.fillStyle = '#767D85';
  x.fillRect(0, 0, N, N);
  // large soft mottling, light and dark
  for (let i = 0; i < 260; i++) {
    const cx = r() * N;
    const cy = r() * N;
    const rad = 20 + r() * 120;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const dark = r() < 0.5;
    g.addColorStop(0, dark ? 'rgba(70,76,84,0.10)' : 'rgba(235,238,242,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  // fine aggregate speckle
  for (let i = 0; i < 26000; i++) {
    const v = 120 + Math.floor(r() * 90);
    x.fillStyle = `rgba(${v},${v + 3},${v + 7},0.18)`;
    x.fillRect(r() * N, r() * N, 1.2, 1.2);
  }
  // tyre marks: long faint arcs
  x.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    x.strokeStyle = `rgba(40,44,50,${0.05 + r() * 0.06})`;
    x.lineWidth = 6 + r() * 10;
    const x0 = r() * N;
    x.beginPath();
    x.moveTo(x0, -20);
    x.bezierCurveTo(x0 + (r() - 0.5) * 500, N * 0.35, x0 + (r() - 0.5) * 500, N * 0.7, x0 + (r() - 0.5) * 300, N + 20);
    x.stroke();
  }
  // slab joints (sawn), every 6 m = N / 4
  x.fillStyle = 'rgba(62,67,74,0.75)';
  for (let k = 0; k < 4; k++) {
    x.fillRect(k * (N / 4), 0, 2.5, N);
    x.fillRect(0, k * (N / 4), N, 2.5);
  }
  // gloss mask: white = full gloss
  const gl = make();
  const y = gl.getContext('2d')!;
  y.fillStyle = '#FFFFFF';
  y.fillRect(0, 0, N, N);
  const r2 = rng(11);
  for (let i = 0; i < 180; i++) {
    const cx = r2() * N;
    const cy = r2() * N;
    const rad = 30 + r2() * 160;
    const g = y.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, 'rgba(0,0,0,0.22)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    y.fillStyle = g;
    y.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  y.fillStyle = '#000000';
  for (let k = 0; k < 4; k++) {
    y.fillRect(k * (N / 4) - 2, 0, 7, N);
    y.fillRect(0, k * (N / 4) - 2, N, 7);
  }
  const tex = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 16;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { color: tex(col, true), gloss: tex(gl, false), tile: 24 };
}

/** Trapezoidal profiled steel sheet: vertical ribs, lit from one side. One tile = 1 m. */
export function claddingTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 16;
  const x = c.getContext('2d')!;
  x.fillStyle = '#B9C0C8';
  x.fillRect(0, 0, 128, 16);
  for (let k = 0; k < 3; k++) {
    const o = k * 42.7;
    x.fillStyle = '#CDD3DA';
    x.fillRect(o + 4, 0, 5, 16); // lit flank
    x.fillStyle = '#C3C9D0';
    x.fillRect(o + 9, 0, 8, 16); // rib crown
    x.fillStyle = '#9DA5AE';
    x.fillRect(o + 17, 0, 5, 16); // shaded flank
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---- the polished-floor reflection ------------------------------------------------------------
// A three.js Reflector renders the scene mirrored in the floor plane; this layer adds that image
// on top of the lit floor (additive: polished concrete = diffuse + a glossy reflection), blurred a
// little, stronger at grazing angles (Fresnel), weaker in the joints and scuffs.
const ReflectShader = {
  name: 'FloorReflection',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uGloss: { value: null },
    uRepeat: { value: new THREE.Vector2(1, 1) },
    uStrength: { value: 0.3 },
    uBlur: { value: 0.007 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec2 vTile;
    varying vec3 vWorld;
    uniform vec2 uRepeat;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vTile = uv * uRepeat;
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D uGloss;
    uniform float uStrength;
    uniform float uBlur;
    varying vec4 vUv;
    varying vec2 vTile;
    varying vec3 vWorld;
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      vec2 uv = vUv.xy / vUv.w;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 16; i++) {
        float a = float(i) * 2.39996;
        float r = sqrt((float(i) + 0.5) / 16.0);
        acc += texture2D(tDiffuse, uv + vec2(cos(a), sin(a) * 0.6) * r * uBlur).rgb;
      }
      acc /= 16.0;
      vec3 V = normalize(cameraPosition - vWorld);
      float fres = 0.12 + 0.88 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
      float gloss = texture2D(uGloss, vTile).r;
      gl_FragColor = vec4(acc * uStrength * fres * gloss, 1.0);
    }`,
};

export const FloorReflection: React.FC<{ y: number; w: number; d: number; cz: number; strength?: number; gloss: THREE.Texture; tile: number }> = ({
  y,
  w,
  d,
  cz,
  strength = 0.3,
  gloss,
  tile,
}) => {
  const mesh = useMemo(() => {
    const geo = new THREE.PlaneGeometry(w, d);
    const r = new Reflector(geo, { textureWidth: 1080, textureHeight: 1920, clipBias: 0.003, shader: ReflectShader, multisample: 4 });
    const m = r.material as THREE.ShaderMaterial;
    m.uniforms.uGloss.value = gloss;
    m.uniforms.uRepeat.value.set(w / tile, d / tile);
    m.uniforms.uStrength.value = strength;
    m.transparent = true;
    m.blending = THREE.AdditiveBlending;
    m.depthWrite = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
    // render the mirror image once per frame: not again inside the AO pass's normal/depth render
    const draw = r.onBeforeRender;
    r.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
      if (scene.overrideMaterial) return;
      draw.call(this, renderer, scene, camera, geometry, material, group);
    };
    r.rotation.x = -Math.PI / 2;
    r.position.set(0, y + 0.004, cz);
    r.renderOrder = 1;
    r.userData.envHide = true;
    return r;
  }, [y, w, d, cz, strength, gloss, tile]);
  return <primitive object={mesh} />;
};
