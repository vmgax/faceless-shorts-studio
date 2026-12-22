// REAL3D SCENE KIT · terrain — the outdoor ground: textured ground to the horizon, real grass
// blades, a fully marked runway, taxiways and roads, scrub, tree lines and mountains (2026-12-22).
// Built from shorts 28 (desert road) and 29 (airfield), with frame-qa's realism findings baked in:
// grass is a textured lawn plus instanced blades (never a flat one-colour green), concrete and
// asphalt carry per-pixel aggregate at true scale (never blocky squares), runway paint is worn and
// rubber-stained, and the ground runs to a horizon of trees or mountains instead of a hard edge.
//
// World frame: metres, y up, ground at y = 0, NORTH = −z, EAST = +x. A runway's `heading` is the
// compass direction a pilot lands on it (27 = 270°: landing toward the west, −x).
//
//   <Ground kind="lawn" size={600} />                          + a far plane to the horizon
//   <GrassBlades center={[0, 0, 4]} radius={12} count={90000} frame={f} />
//   <Runway at={[0, 0]} heading={270} length={2400} width={45} />   numbers 27 / 9, FAA markings
//   <Pavement from={[0, 60]} to={[400, 60]} width={23} lines="taxi" />
//   <TreeLine from={[-800, -900]} to={[900, -900]} /> · <Mountains radius={3800} /> · <Scrub area={[...]} />
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { V3 } from './studio';
import { SurfaceKind, surfaceFar, surfaceMaterial } from './surfaces';
import { cachedCanvas, hash01, pixelGrain, rng, texOf, wrapBlob } from './texkit';

// =================================================================================================
// GROUND
// =================================================================================================
/** Smooth value noise in 0..1 (a hashed lattice, smoothstep blend): for macro ground mottling. */
const lattice = (x: number, z: number, s: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const vnoise = (x: number, z: number, s: number) => {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const u = x - xi;
  const v = z - zi;
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  const a = lattice(xi, zi, s) + (lattice(xi + 1, zi, s) - lattice(xi, zi, s)) * su;
  const b = lattice(xi, zi + 1, s) + (lattice(xi + 1, zi + 1, s) - lattice(xi, zi + 1, s)) * su;
  return a + (b - a) * sv;
};
const fbm = (x: number, z: number, scale: number, s: number) =>
  0.55 * vnoise(x / scale, z / scale, s) + 0.3 * vnoise(x / (scale * 0.43), z / (scale * 0.43), s + 1) + 0.15 * vnoise(x / (scale * 0.17), z / (scale * 0.17), s + 2);

/** The macro colour swing per surface: [a, b] multipliers the mottling blends between. */
const MACRO: Partial<Record<SurfaceKind, [V3, V3]>> = {
  lawn: [
    [0.76, 0.87, 0.72],
    [1.2, 1.12, 0.84],
  ],
  sand: [
    [0.86, 0.84, 0.82],
    [1.1, 1.07, 1.02],
  ],
  concrete: [
    [0.92, 0.92, 0.92],
    [1.06, 1.05, 1.03],
  ],
  asphalt: [
    [0.88, 0.88, 0.9],
    [1.1, 1.09, 1.06],
  ],
};

/** A w × d ground plane at (cx, cz) whose vertex colours carry the macro mottling (patches of
 *  lusher and drier grass, darker and paler sand) at `scale` metres, sampled in world space. */
const mottledPlane = (w: number, d: number, cx: number, cz: number, kind: SurfaceKind, scale: number, amount: number, seed: number) => {
  const sx = Math.max(1, Math.min(256, Math.ceil(w / (scale / 6))));
  const sz = Math.max(1, Math.min(256, Math.ceil(d / (scale / 6))));
  const g = new THREE.PlaneGeometry(w, d, sx, sz);
  const [A, B] = MACRO[kind] ?? [
    [0.93, 0.93, 0.93],
    [1.07, 1.07, 1.07],
  ];
  const p = g.getAttribute('position');
  const col: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = cx + p.getX(i);
    const z = cz - p.getY(i); // the plane is laid flat with rotation −π/2 about x: local y → world −z
    const t = THREE.MathUtils.smoothstep(fbm(x, z, scale, seed), 0.28, 0.72);
    const b = 0.94 + 0.12 * fbm(x + 913, z - 377, scale * 0.35, seed + 7);
    for (let c = 0; c < 3; c++) col.push(1 + ((A[c] + (B[c] - A[c]) * t) * b - 1) * amount);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
};

/** A textured ground plane (true-scale tiles) with large-scale mottling, so it never reads as one
 *  flat colour from height, and by default a far plane in the same average colour (mottled too)
 *  out to the horizon, so there is no visible edge. */
export const Ground: React.FC<{
  kind?: SurfaceKind;
  /** metres: a square side, or [x, z] */
  size?: number | [number, number];
  center?: [number, number];
  y?: number;
  tint?: string;
  tile?: number;
  /** the plain plane beyond: true (auto colour), a colour, or false */
  far?: boolean | string;
  /** strength of the large-scale mottling (0 = off; default 1 for lawn and sand, 0.6 otherwise) */
  macro?: number;
  /** the mottling's patch size, metres */
  macroScale?: number;
  seed?: number;
}> = ({ kind = 'lawn', size = 600, center = [0, 0], y = 0, tint, tile, far = true, macro, macroScale = 90, seed = 3 }) => {
  const [w, d] = typeof size === 'number' ? [size, size] : size;
  const amount = macro ?? (kind === 'lawn' || kind === 'sand' ? 1 : 0.6);
  const m = useMemo(() => {
    const mat = surfaceMaterial(kind, w, d, { tint, tile });
    mat.vertexColors = amount > 0;
    return mat;
  }, [kind, w, d, tint, tile, amount]);
  const geo = useMemo(() => (amount > 0 ? mottledPlane(w, d, center[0], center[1], kind, macroScale, amount, seed) : new THREE.PlaneGeometry(w, d)), [w, d, center[0], center[1], kind, macroScale, amount, seed]);
  const farColor = useMemo(() => {
    if (!far) return null;
    const c = new THREE.Color(typeof far === 'string' ? far : surfaceFar(kind));
    if (tint && far === true) c.multiply(new THREE.Color(tint));
    return c;
  }, [far, kind, tint]);
  const farGeo = useMemo(
    () => (amount > 0 ? mottledPlane(20000, 20000, center[0], center[1], kind, Math.max(macroScale * 4, 400), amount * 0.8, seed + 50) : new THREE.PlaneGeometry(20000, 20000)),
    [center[0], center[1], kind, macroScale, amount, seed],
  );
  return (
    <>
      <mesh geometry={geo} position={[center[0], y, center[1]]} rotation={[-Math.PI / 2, 0, 0]} material={m} receiveShadow />
      {farColor ? (
        <mesh geometry={farGeo} position={[center[0], y - 0.08, center[1]]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <meshStandardMaterial color={farColor} roughness={1} vertexColors={amount > 0} />
        </mesh>
      ) : null}
    </>
  );
};

// =================================================================================================
// GRASS BLADES — the near ground of any outdoor shot taken from eye height or lower
// =================================================================================================
export type GrassProps = {
  center: V3;
  radius: number;
  count: number;
  frame: number;
  /** blade height, metres: mown airside grass 0.12 (the default), a field 0.24, rough grass 0.4 */
  height?: number;
  /** sway strength (0 = still) */
  wind?: number;
  /** keep a blade at (x, z)? e.g. stop at a runway edge: (x, z) => z > 22.6. Read once. */
  keep?: (x: number, z: number) => boolean;
  /** hue range (0..1): spring green 0.23–0.30, dry summer 0.14–0.2 */
  hue?: [number, number];
  seed?: number;
};

/** Instanced grass blades over a disc (densest at the centre, where the camera looks). Lay a
 *  <Ground kind="lawn"/> under them: the blades give the near relief, the lawn texture the rest. */
export const GrassBlades: React.FC<GrassProps> = ({ center, radius, count, frame, height = 0.12, wind = 1, keep, hue = [0.23, 0.3], seed = 5150 }) => {
  const built = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.016 * (height / 0.24) ** 0.5, height, 1, 3);
    g.translate(0, height / 2, 0);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / height;
      p.setX(i, p.getX(i) * (1 - y * 0.85));
      p.setZ(i, 0.05 * (height / 0.24) * y * y);
    }
    g.computeVertexNormals();
    const mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.8, side: THREE.DoubleSide }), count);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const r = rng(seed);
    const base: { p: THREE.Vector3; yaw: number; s: number; ph: number }[] = [];
    const c = new THREE.Color();
    let i = 0;
    let tries = 0;
    while (i < count && tries < count * 20) {
      tries++;
      const a = r() * Math.PI * 2;
      const d = Math.pow(r(), 0.55) * radius;
      const px = center[0] + Math.cos(a) * d;
      const pz = center[2] + Math.sin(a) * d;
      if (keep && !keep(px, pz)) continue;
      base.push({ p: new THREE.Vector3(px, center[1], pz), yaw: r() * 6.3, s: 0.6 + r() * 0.9, ph: r() * 6.3 });
      c.setHSL(hue[0] + r() * (hue[1] - hue[0]), 0.45 + r() * 0.2, 0.26 + r() * 0.2);
      mesh.setColorAt(i, c);
      i++;
    }
    mesh.count = i;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return { mesh, base };
    // `keep` is read once (pass a module-level function)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center[0], center[1], center[2], radius, count, height, hue[0], hue[1], seed]);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  built.base.forEach((b, i) => {
    q.setFromEuler(e.set(0.14 * wind * Math.sin(frame * 0.09 + b.ph + b.p.x * 0.5), b.yaw, 0, 'YXZ'));
    sc.set(b.s, b.s, b.s);
    m.compose(b.p, q, sc);
    built.mesh.setMatrixAt(i, m);
  });
  built.mesh.instanceMatrix.needsUpdate = true;
  return <primitive object={built.mesh} />;
};

// =================================================================================================
// PAINT — runway and taxiway markings as geometry (crisp at any distance) with worn paint
// =================================================================================================
type Quad = [number, number, number, number]; // x0, z0, x1, z1 in the strip's local frame

/** Flat quads at height y, UVs planar in metres / uvScale (so the wear texture tiles at true scale). */
const quadsGeometry = (qs: Quad[], y: number, uvScale = 3) => {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  qs.forEach(([x0, z0, x1, z1], k) => {
    const b = k * 4;
    const c: [number, number][] = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ];
    c.forEach(([x, z]) => {
      pos.push(x, y, z);
      uv.push(x / uvScale, z / uvScale);
    });
    // upward-facing whatever the corner order
    const up = (x1 - x0) * (z1 - z0) < 0;
    if (up) idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    else idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
};

/** Worn paint: mostly solid, flecked where the paint has chipped and tyres have scuffed it. */
const wearCanvas = () =>
  cachedCanvas('paint-wear', 512, 512, (x) => {
    const r = rng(61);
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 30; i++) wrapBlob(x, 512, r() * 512, r() * 512, 20 + r() * 80, 'rgba(150,150,145,0.18)');
    pixelGrain(x, 512, 512, r, 22, 0.05, 120);
  });

const paintMaterial = (color: string) => {
  const t = texOf(wearCanvas());
  const m = new THREE.MeshStandardMaterial({ color, map: t, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return m;
};

/** Tyre rubber laid down in a touchdown zone: dark streaks along the centreline, fading out. */
const rubberCanvas = () =>
  cachedCanvas('rubber', 256, 1024, (x) => {
    const r = rng(88);
    x.clearRect(0, 0, 256, 1024);
    for (let i = 0; i < 900; i++) {
      const u = 128 + (r() - 0.5) * (r() < 0.7 ? 120 : 220);
      const v0 = r() * 1024;
      const len = 40 + r() * 260;
      const g = x.createLinearGradient(0, v0, 0, v0 + len);
      const a = 0.05 + r() * 0.12;
      g.addColorStop(0, 'rgba(14,14,16,0)');
      g.addColorStop(0.3, `rgba(14,14,16,${a})`);
      g.addColorStop(1, 'rgba(14,14,16,0)');
      x.fillStyle = g;
      x.fillRect(u, v0, 2 + r() * 7, len);
    }
    // fade toward both ends and the edges
    x.globalCompositeOperation = 'destination-in';
    const fv = x.createLinearGradient(0, 0, 0, 1024);
    fv.addColorStop(0, 'rgba(0,0,0,0)');
    fv.addColorStop(0.18, 'rgba(0,0,0,1)');
    fv.addColorStop(0.6, 'rgba(0,0,0,0.8)');
    fv.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = fv;
    x.fillRect(0, 0, 256, 1024);
    x.globalCompositeOperation = 'source-over';
  });

/** A runway designator ('27', '9', '27L') as an alpha texture, glyphs 6 m × 18 m (FAA). */
const designatorTexture = (text: string) => {
  const m = text.match(/^(\d{1,2})([LCR]?)$/);
  const num = m ? m[1] : text;
  const letter = m ? m[2] : '';
  const GW = 160; // px per glyph width (6 m)
  const GH = 480; // px per glyph height (18 m)
  const rows = letter ? 2 : 1;
  const cols = Math.max(num.length, 1);
  const gapPx = 0.75 * GW; // 4.5 m between glyphs
  const W = Math.round(cols * GW + (cols - 1) * gapPx);
  const rowGap = Math.round(GH * 0.33);
  const H = rows * GH + (rows - 1) * rowGap;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = '#FFFFFF';
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  const glyph = (ch: string, cx: number, top: number) => {
    x.save();
    x.font = `700 ${GH}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    const mt = x.measureText(ch);
    const asc = mt.actualBoundingBoxAscent;
    const des = mt.actualBoundingBoxDescent;
    const wid = mt.actualBoundingBoxLeft + mt.actualBoundingBoxRight;
    // stretch to the glyph box: runway digits are tall and narrow
    x.translate(cx, top);
    x.scale((GW * 0.94) / Math.max(1, wid), GH / Math.max(1, asc + des));
    x.fillText(ch, (mt.actualBoundingBoxLeft - mt.actualBoundingBoxRight) / 2, asc);
    x.restore();
  };
  // the number is the row farther from the threshold: on top of the texture (the texture's top
  // points away from the approaching pilot)
  [...num].forEach((ch, i) => glyph(ch, GW / 2 + i * (GW + gapPx), 0));
  if (letter) glyph(letter, W / 2, GH + rowGap);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return { tex: t, w: (W / GW) * 6, h: (H / GH) * 18 };
};

/** Runway number for a heading in degrees: 270 → '27', 90 → '9' (FAA: no leading zero). */
export const runwayNumber = (heading: number) => {
  const n = Math.round((((heading % 360) + 360) % 360) / 10) || 36;
  return String(n);
};

// =================================================================================================
// RUNWAY
// =================================================================================================
export type RunwayProps = {
  /** centre, [x, z] */
  at: [number, number];
  /** landing direction at the first end, compass degrees (north −z, east +x) */
  heading: number;
  length?: number;
  width?: number;
  surface?: 'concrete' | 'asphalt';
  /** override the numbers: [first end, far end], e.g. ['27L', '9R'] */
  numbers?: [string, string];
  /** 'precision': threshold bars, numbers, centreline, aiming points, touchdown zone, edges ·
   *  'basic': threshold bars, numbers, centreline · 'none' */
  markings?: 'precision' | 'basic' | 'none';
  /** tyre rubber in the touchdown zones */
  rubber?: boolean;
  /** edge, threshold and end lights: 'off' (housings only), 'on' (glowing: night, dusk) */
  lights?: 'none' | 'off' | 'on';
  /** a paved shoulder each side (metres) */
  shoulder?: number;
  y?: number;
  tint?: string;
};

/** Distance along the runway from the first threshold to the start of its first-end paint, etc. */
export const RUNWAY_MARKS = { thresholdGap: 6, barLen: 45, numberGap: 12, numberLen: 18, aimAt: 311, aimLen: 46, tdzStep: 152 } as const;

/** A runway laid out like a real one (FAA precision markings, scaled to its width). Local frame:
 *  the first end (landing `heading`) is at local +z, the far end at −z; the group turns it to
 *  `heading`. Use runwayPoint() to place things relative to it. */
export const Runway: React.FC<RunwayProps> = ({
  at,
  heading,
  length = 2400,
  width = 45,
  surface = 'concrete',
  numbers,
  markings = 'precision',
  rubber = true,
  lights = 'off',
  shoulder = 0,
  y = 0.03,
  tint,
}) => {
  const L = length;
  const W = width;
  const M = RUNWAY_MARKS;
  const built = useMemo(() => {
    const white: Quad[] = [];
    const ends: { z: number; dir: 1 | -1; text: string }[] = [
      { z: L / 2, dir: -1, text: numbers?.[0] ?? runwayNumber(heading) },
      { z: -L / 2, dir: 1, text: numbers?.[1] ?? runwayNumber(heading + 180) },
    ];
    // along: distance from an end's threshold into the runway → local z
    const zAt = (end: (typeof ends)[number], s: number) => end.z + end.dir * s;
    const bar = (end: (typeof ends)[number], s0: number, s1: number, x0: number, x1: number) => {
      const z0 = zAt(end, s0);
      const z1 = zAt(end, s1);
      white.push([x0, Math.min(z0, z1), x1, Math.max(z0, z1)]);
    };
    const nums: { tex: THREE.Texture; w: number; h: number; z: number; yaw: number }[] = [];
    if (markings !== 'none') {
      const nSide = Math.max(2, Math.round(W / 7.5));
      const sw = Math.min(1.75, (W / 2 - 1.5) / (2 * nSide));
      for (const end of ends) {
        // threshold bars
        for (let i = 0; i < nSide; i++) {
          const xi = sw + i * 2 * sw;
          bar(end, M.thresholdGap, M.thresholdGap + M.barLen, xi, xi + sw);
          bar(end, M.thresholdGap, M.thresholdGap + M.barLen, -xi - sw, -xi);
        }
        // the number, its foot toward the threshold
        const d = designatorTexture(end.text);
        const s0 = M.thresholdGap + M.barLen + M.numberGap;
        nums.push({ ...d, z: zAt(end, s0 + d.h / 2), yaw: end.dir < 0 ? 0 : Math.PI });
        if (markings === 'precision') {
          // aiming points
          const inner = Math.min(11, W * 0.24);
          const aimW = Math.min(9, W * 0.2);
          if (L > 1200) {
            bar(end, M.aimAt, M.aimAt + M.aimLen, inner, inner + aimW);
            bar(end, M.aimAt, M.aimAt + M.aimLen, -inner - aimW, -inner);
          }
          // touchdown zone bars: 3, (aim), 2, 2, 1, 1 at 152 m steps
          if (L > 2000) {
            const pattern: [number, number][] = [
              [1, 3],
              [3, 2],
              [4, 2],
              [5, 1],
              [6, 1],
            ];
            for (const [k, n] of pattern) {
              const s = k * M.tdzStep;
              if (s + 23 > L / 2 - 60) continue;
              for (let j = 0; j < n; j++) {
                const x0 = inner + j * 3.3;
                bar(end, s, s + 22.5, x0, x0 + 1.8);
                bar(end, s, s + 22.5, -x0 - 1.8, -x0);
              }
            }
          }
        }
      }
      // centreline: 36 m dashes, 24 m gaps, between the numbers
      const s0 = M.thresholdGap + M.barLen + M.numberGap + M.numberLen + 12;
      const cw = markings === 'precision' ? 0.9 : 0.45;
      for (let z = L / 2 - s0; z - 36 > -L / 2 + s0; z -= 60) white.push([-cw / 2, z - 36, cw / 2, z]);
      if (markings === 'precision' && W >= 30) {
        white.push([W / 2 - 1.4, -L / 2, W / 2 - 0.5, L / 2]);
        white.push([-W / 2 + 0.5, -L / 2, -W / 2 + 1.4, L / 2]);
      }
    }
    const paint = white.length ? quadsGeometry(white, 0.012) : null;
    // lights: edges every 60 m, threshold (green, facing in) and end (red) bars
    const edge: V3[] = [];
    const green: V3[] = [];
    const red: V3[] = [];
    if (lights !== 'none') {
      for (let z = -L / 2; z <= L / 2 + 0.1; z += 60) for (const s of [-1, 1]) edge.push([s * (W / 2 + 1), 0.2, z]);
      for (let k = 0; k < 8; k++) {
        const xk = -W / 2 + (k + 0.5) * (W / 8);
        green.push([xk, 0.2, L / 2 + 1.5]);
        red.push([xk, 0.2, -L / 2 - 1.5]);
      }
    }
    return { paint, nums, edge, green, red };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L, W, heading, numbers?.[0], numbers?.[1], markings, lights]);
  const mats = useMemo(
    () => ({
      surface: surfaceMaterial(surface, W + 2 * shoulder, L, { tint }),
      shoulder: shoulder > 0 ? surfaceMaterial('asphalt', shoulder, L, { tint: '#B8B4AC' }) : null,
      paint: paintMaterial('#EFEFEA'),
      rubber: new THREE.MeshStandardMaterial({ map: texOf(rubberCanvas(), { srgb: true }), transparent: true, roughness: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
      housing: new THREE.MeshStandardMaterial({ color: '#2A2C2F', roughness: 0.5, metalness: 0.4 }),
    }),
    [surface, W, L, tint, shoulder],
  );
  const glow = lights === 'on';
  return (
    <group position={[at[0], y, at[1]]} rotation={[0, (-heading * Math.PI) / 180, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={mats.surface} receiveShadow>
        <planeGeometry args={[W, L]} />
      </mesh>
      {mats.shoulder
        ? [-1, 1].map((s) => (
            <mesh key={s} position={[s * (W / 2 + shoulder / 2), -0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.shoulder!} receiveShadow>
              <planeGeometry args={[shoulder, L]} />
            </mesh>
          ))
        : null}
      {built.paint ? <mesh geometry={built.paint} material={mats.paint} receiveShadow /> : null}
      {built.nums.map((n, i) => (
        <mesh key={i} position={[0, 0.013, n.z]} rotation={[-Math.PI / 2, 0, n.yaw]} receiveShadow>
          <planeGeometry args={[n.w, n.h]} />
          <meshStandardMaterial map={n.tex} color="#EFEFEA" roughness={0.62} transparent alphaTest={0.4} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
        </mesh>
      ))}
      {rubber && markings !== 'none'
        ? [1, -1].map((s) => (
            <mesh key={s} position={[0, 0.016, s * (L / 2 - 560)]} rotation={[-Math.PI / 2, 0, s > 0 ? Math.PI : 0]} material={mats.rubber}>
              <planeGeometry args={[Math.min(W * 0.6, 26), 900]} />
            </mesh>
          ))
        : null}
      {lights !== 'none' ? (
        <>
          <Lamps pts={built.edge} color={glow ? '#FFF3D6' : null} housing={mats.housing} />
          <Lamps pts={built.green} color={glow ? '#4DFF8A' : null} housing={mats.housing} />
          <Lamps pts={built.red} color={glow ? '#FF3B2E' : null} housing={mats.housing} />
        </>
      ) : null}
    </group>
  );
};

/** Where a point lands in the world: `along` metres from the runway's first threshold toward its
 *  far end, `across` metres to the right of the centreline (as the landing pilot sees it). */
export const runwayPoint = (rw: Pick<RunwayProps, 'at' | 'heading' | 'length'>, along: number, across = 0, y = 0): V3 => {
  const L = rw.length ?? 2400;
  const h = (rw.heading * Math.PI) / 180;
  const dir = [Math.sin(h), -Math.cos(h)]; // landing direction (x, z)
  const right = [Math.cos(h), Math.sin(h)];
  const s = along - L / 2;
  return [rw.at[0] + dir[0] * s + right[0] * across, y, rw.at[1] + dir[1] * s + right[1] * across];
};

/** Small light fixtures: a dark housing, and an HDR glow when `color` is set (needs bloom). */
const Lamps: React.FC<{ pts: V3[]; color: string | null; housing: THREE.Material }> = ({ pts, color, housing }) => {
  const meshes = useMemo(() => {
    const n = pts.length;
    const h = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.13, 0.36, 10), housing, n);
    const g = color ? new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(4), toneMapped: false }), n) : null;
    const m = new THREE.Matrix4();
    pts.forEach((p, i) => {
      m.makeTranslation(p[0], p[1] - 0.02, p[2]);
      h.setMatrixAt(i, m);
      if (g) {
        m.makeTranslation(p[0], p[1] + 0.2, p[2]);
        g.setMatrixAt(i, m);
      }
    });
    h.castShadow = true;
    h.frustumCulled = false;
    if (g) g.frustumCulled = false;
    return { h, g };
  }, [pts, color, housing]);
  return (
    <>
      <primitive object={meshes.h} />
      {meshes.g ? <primitive object={meshes.g} /> : null}
    </>
  );
};

// =================================================================================================
// PAVEMENT — taxiways, roads, service lanes
// =================================================================================================
/** A straight paved strip from `from` to `to` ([x, z]), with its lines:
 *  'taxi': a yellow centreline and double yellow edge lines (FAA taxiway) ·
 *  'road': a dashed yellow centre and white edge lines · 'none'. */
export const Pavement: React.FC<{
  from: [number, number];
  to: [number, number];
  width: number;
  surface?: 'asphalt' | 'concrete';
  lines?: 'taxi' | 'road' | 'none';
  y?: number;
  tint?: string;
}> = ({ from, to, width, surface = 'asphalt', lines = 'taxi', y = 0.02, tint }) => {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const L = Math.hypot(dx, dz);
  const yaw = Math.atan2(dx, dz);
  const built = useMemo(() => {
    const yellow: Quad[] = [];
    const white: Quad[] = [];
    if (lines === 'taxi') {
      yellow.push([-0.15, -L / 2, 0.15, L / 2]);
      for (const s of [-1, 1]) {
        const x0 = s * (width / 2 - 0.5);
        yellow.push([x0 - 0.075, -L / 2, x0 + 0.075, L / 2], [x0 - s * 0.3 - 0.075, -L / 2, x0 - s * 0.3 + 0.075, L / 2]);
      }
    } else if (lines === 'road') {
      for (let z = -L / 2; z + 3 < L / 2; z += 12) yellow.push([-0.06, z, 0.06, z + 3]);
      for (const s of [-1, 1]) white.push([s * (width / 2 - 0.3) - 0.075, -L / 2, s * (width / 2 - 0.3) + 0.075, L / 2]);
    }
    return { yellow: yellow.length ? quadsGeometry(yellow, 0.01) : null, white: white.length ? quadsGeometry(white, 0.01) : null };
  }, [L, width, lines]);
  const mats = useMemo(() => ({ surface: surfaceMaterial(surface, width, L, { tint }), yellow: paintMaterial('#E2B92E'), white: paintMaterial('#E9E9E3') }), [surface, width, L, tint]);
  return (
    <group position={[(from[0] + to[0]) / 2, y, (from[1] + to[1]) / 2]} rotation={[0, yaw, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={mats.surface} receiveShadow>
        <planeGeometry args={[width, L]} />
      </mesh>
      {built.yellow ? <mesh geometry={built.yellow} material={mats.yellow} receiveShadow /> : null}
      {built.white ? <mesh geometry={built.white} material={mats.white} receiveShadow /> : null}
    </group>
  );
};

// =================================================================================================
// HORIZON — tree lines, mountains, scrub
// =================================================================================================
/** A lumpy canopy blob: an icosphere pushed in and out by a hash of each vertex's place. */
const lumpGeometry = (detail = 2, amount = 0.44) => {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const h = Math.sin(p.getX(i) * 91.7 + p.getY(i) * 57.3 + p.getZ(i) * 73.1) * 43758.5453;
    const k = 1 - amount / 2 + amount * (h - Math.floor(h));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
};

/** A belt of trees along a line ([x, z] to [x, z]): clumped canopies of mixed size and green,
 *  `depth` metres deep. Reads as woods at the edge of an airfield or farm country. */
export const TreeLine: React.FC<{ from: [number, number]; to: [number, number]; count?: number; depth?: number; height?: [number, number]; color?: string; seed?: number }> = ({
  from,
  to,
  count = 160,
  depth = 30,
  height = [9, 18],
  color = '#3E5A2C',
  seed = 31,
}) => {
  const mesh = useMemo(() => {
    const geo = lumpGeometry();
    geo.translate(0, 0.7, 0); // sit the canopy's base just under its centre
    const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.95, flatShading: false }), count * 3);
    const r = rng(seed);
    const base = new THREE.Color(color);
    const c = new THREE.Color();
    const o = new THREE.Object3D();
    const dx = to[0] - from[0];
    const dz = to[1] - from[1];
    const L = Math.hypot(dx, dz) || 1;
    const nx = -dz / L;
    const nz = dx / L;
    let k = 0;
    for (let i = 0; i < count; i++) {
      const t = r();
      const off = (r() - 0.5) * depth;
      const H = height[0] + r() * (height[1] - height[0]);
      const cx = from[0] + dx * t + nx * off;
      const cz = from[1] + dz * t + nz * off;
      // each tree: 3 overlapping lumps
      for (let j = 0; j < 3; j++) {
        const s = H * (0.32 + r() * 0.12);
        o.position.set(cx + (r() - 0.5) * H * 0.35, H * (0.42 + j * 0.12) - s * 0.7, cz + (r() - 0.5) * H * 0.35);
        o.scale.set(s, s * (0.85 + r() * 0.3), s);
        o.rotation.set(0, r() * 6.3, 0);
        o.updateMatrix();
        m.setMatrixAt(k, o.matrix);
        c.copy(base).offsetHSL((r() - 0.5) * 0.04, (r() - 0.5) * 0.1, (r() - 0.5) * 0.08);
        m.setColorAt(k, c);
        k++;
      }
    }
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  }, [from[0], from[1], to[0], to[1], count, depth, height[0], height[1], color, seed]);
  return <primitive object={mesh} />;
};

/** A ring of mountains on the horizon (unlit, coloured like distant air: they don't slide). Two
 *  rings (near and far) read as layered ranges. Keep radius under the camera's far plane. */
export const Mountains: React.FC<{
  radius?: number;
  center?: [number, number];
  low?: number;
  high?: number;
  color?: string;
  farColor?: string;
  /** the air colour the foot of each range fades into (the sky's horizon / haze) */
  haze?: string;
  seed?: number;
}> = ({ radius = 3200, center = [0, 0], low = 40, high = 330, color = '#9C8B7E', farColor = '#B4B2BF', haze = '#E6D8C4', seed = 19 }) => {
  const geos = useMemo(() => {
    const ring = (R: number, lo: number, hi: number, sd: number, base: string, fade: number) => {
      const r = rng(sd);
      const N = 360;
      const ph = [r() * 6, r() * 6, r() * 6, r() * 6, r() * 6];
      const top = new THREE.Color(base);
      const foot = top.clone().lerp(new THREE.Color(haze), fade);
      const c = new THREE.Color();
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      const ridge = (a: number) =>
        lo + (hi - lo) * Math.max(0, 0.5 + 0.28 * Math.sin(a * 3 + ph[0]) + 0.2 * Math.sin(a * 7 + ph[1]) + 0.12 * Math.sin(a * 17 + ph[2]) + 0.07 * Math.sin(a * 41 + ph[3]) + 0.035 * Math.sin(a * 97 + ph[4]));
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const h = ridge(a);
        pos.push(Math.cos(a) * R, -20, Math.sin(a) * R, Math.cos(a) * R, h, Math.sin(a) * R);
        c.copy(foot);
        col.push(c.r, c.g, c.b);
        c.copy(top);
        col.push(c.r, c.g, c.b);
        if (i < N) {
          const k = i * 2;
          idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      return g;
    };
    return { near: ring(radius, low, high, seed, color, 0.45), far: ring(radius * 1.35, low * 3, high * 1.9, seed + 12, farColor, 0.35) };
  }, [radius, low, high, seed, color, farColor, haze]);
  return (
    <group position={[center[0], 0, center[1]]}>
      <mesh geometry={geos.far}>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} fog={false} />
      </mesh>
      <mesh geometry={geos.near}>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} fog={false} />
      </mesh>
    </group>
  );
};

/** Low desert scrub and stones over an area [x0, x1, z0, z1], skipping what `keep` rejects
 *  (a road: (x) => Math.abs(x) > 6). Merged: two draws however many bushes. */
export const Scrub: React.FC<{ area: [number, number, number, number]; count?: number; keep?: (x: number, z: number) => boolean; color?: string; stone?: string; size?: [number, number]; seed?: number }> = ({
  area,
  count = 600,
  keep,
  color = '#6B7350',
  stone = '#9A8468',
  size = [0.3, 0.9],
  seed = 29,
}) => {
  const g = useMemo(() => {
    const r = rng(seed);
    const bushes: THREE.BufferGeometry[] = [];
    const stones: THREE.BufferGeometry[] = [];
    const [x0, x1, z0, z1] = area;
    let n = 0;
    let tries = 0;
    while (n < count && tries < count * 20) {
      tries++;
      const x = x0 + r() * (x1 - x0);
      const z = z0 + r() * (z1 - z0);
      if (keep && !keep(x, z)) continue;
      n++;
      const s = size[0] + r() * (size[1] - size[0]);
      const lumps = 3 + Math.floor(r() * 4);
      for (let k = 0; k < lumps; k++) {
        const b = lumpGeometry(1, 0.44);
        const rad = s * (0.4 + r() * 0.4);
        b.scale(rad, rad * (0.6 + r() * 0.3), rad);
        b.translate(x + (r() - 0.5) * s * 1.5, s * 0.3 + r() * s * 0.2, z + (r() - 0.5) * s * 1.5);
        bushes.push(b);
      }
      if (r() < 0.5) {
        const st = new THREE.IcosahedronGeometry(0.12 + r() * 0.25, 0);
        st.scale(1, 0.55, 1);
        st.translate(x + 2 + r() * 6, 0.05, z + r() * 5);
        stones.push(st);
      }
    }
    return { bushes: bushes.length ? mergeGeometries(bushes) : null, stones: stones.length ? mergeGeometries(stones) : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area[0], area[1], area[2], area[3], count, size[0], size[1], seed]);
  return (
    <>
      {g.bushes ? (
        <mesh geometry={g.bushes} castShadow receiveShadow>
          <meshStandardMaterial color={color} roughness={1} />
        </mesh>
      ) : null}
      {g.stones ? (
        <mesh geometry={g.stones} receiveShadow>
          <meshStandardMaterial color={stone} roughness={1} flatShading />
        </mesh>
      ) : null}
    </>
  );
};

/** Deterministic jitter for hand placement: jitter(i, k) in [−0.5, 0.5). */
export const jitter = (i: number, k: number) => hash01(i, k) - 0.5;
