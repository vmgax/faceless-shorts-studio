// REAL3D — a realistic A380, built in code (2026-12-18). The owner found the kit's A380Mesh
// (a lathe body, slab wings, cylinder engines) too cartoony. This one keeps the house livery but
// takes its shape from the real aircraft:
//   - fuselage: lofted oval sections whose top, keel and width profiles were traced off side-view
//     photos (Wikimedia Commons): low radome tip, sloping forehead, keel sweeping up to the APU
//   - wings, tailplane, fin: NACA-section lofts with taper, sweep, dihedral and washout, plus
//     wingtip fences and flap-track fairings
//   - engines: lathed nacelles with a metal lip, fan blades, spinner, core cowl and plug
//   - painted detail in canvas textures: windows, doors, cockpit glass, panel and control-surface
//     lines; the fin's yellow stripe
// Building ANOTHER aircraft the same way (the house look needs every hero aircraft this real):
// trace its top, keel and half-width profiles off side and top views into `curve()` knots, loft
// sections (copy ovalLoft/fuseAt and set the section shape), make wings, tailplanes and fins with
// `liftingSurface()` from `Sec` stations (true span, chord, sweep, dihedral, thickness), nacelles
// and spinners with `lathe()`, flat parts with `plate()`, the port side with `mirrorX()`, and paint
// a canvas skin texture for windows, doors and panel lines (as skinTexture does). Materials:
// `paint()` for the livery, `std()` for metal, rubber and glass. Put the new model in the Short's
// own folder (the coordinator moves it to lib/real3d/ afterwards).
//
// Same frame as lib/aero3d.tsx: metres, nose tip at z = 0, +z aft, +x starboard, y up, y = 0 at
// the fuselage's mid-height. Airbus figures: length 72.7 m, span 79.8 m, height 24.1 m,
// fuselage 7.14 m wide and 8.41 m tall, tailplane span 30.4 m. In-between shapes are traced,
// close but not certified.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { DAY } from '../../brand';

export type V3 = [number, number, number];
type Knots = [number, number][];

/** Monotone cubic through the knots (Fritsch–Carlson: no overshoot), clamped at the ends. */
export const curve = (k: Knots) => {
  const n = k.length;
  const xs = k.map((p) => p[0]);
  const ys = k.map((p) => p[1]);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
};

const spow = (v: number, e: number) => Math.sign(v) * Math.pow(Math.abs(v), e);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// =============================================================================
// FUSELAGE
// =============================================================================
export const A380_LEN = 72.7;

// traced off side views: the radome tip sits at ~27% of the body's height; the crown reaches full
// height ~12 m back; the keel is flat by ~10 m; aft of the wing the keel sweeps up to an APU
// exhaust at ~35–50% of the height
const TOP = curve([
  [0, -1.8], [0.06, -1.35], [0.25, -0.85], [0.6, -0.3], [1.2, 0.35], [2.2, 1.1], [3.5, 1.9], [5, 2.75],
  [6.5, 3.35], [8.5, 3.78], [11, 4.08], [14, 4.2], [54, 4.2], [57, 4.05], [60, 3.55], [63, 2.75],
  [66, 1.75], [69, 0.85], [72.7, -0.05],
]);
const BOT = curve([
  [0, -1.8], [0.06, -2.2], [0.25, -2.6], [0.6, -2.98], [1.2, -3.3], [2.2, -3.6], [3.5, -3.85],
  [5.5, -4.07], [8, -4.17], [10, -4.2], [52, -4.2], [55, -4.05], [58, -3.7], [61, -3.25], [64, -2.85],
  [67, -2.45], [70, -2.0], [72.7, -1.45],
]);
const HW = curve([
  [0, 0], [0.06, 0.45], [0.25, 0.9], [0.6, 1.35], [1.2, 1.85], [2.2, 2.4], [3.5, 2.85], [5.5, 3.2],
  [8, 3.45], [11, 3.55], [14, 3.57], [51, 3.57], [55, 3.42], [59, 3.0], [63, 2.35], [67, 1.6],
  [70.5, 0.95], [72.7, 0.5],
]);
const WIDE = 0.45; // the section is widest this far up from the keel
const SQ = 2 / 2.2; // superellipse exponent: a touch fuller than an ellipse

type Oval = { top: number; bot: number; hw: number; yw: number };
const ovalPoint = (s: Oval, th: number, z: number, out: THREE.Vector3) => {
  const c = spow(Math.cos(th), SQ);
  const y = c >= 0 ? s.yw + (s.top - s.yw) * c : s.yw + (s.yw - s.bot) * c;
  return out.set(s.hw * spow(Math.sin(th), SQ), y, z);
};
export const fuseAt = (z: number): Oval => {
  const top = TOP(z);
  const bot = BOT(z);
  return { top, bot, hw: HW(z), yw: bot + WIDE * (top - bot) };
};
/** A point on the skin. th: 0 = crown, π/2 = starboard side, π = keel. */
export const fusePoint = (z: number, th: number, out = new THREE.Vector3()) => ovalPoint(fuseAt(z), th, z, out);
/** th of the starboard skin at height y (port is 2π − th). */
export const fuseTheta = (z: number, y: number) => {
  const s = fuseAt(z);
  const r = y >= s.yw ? (y - s.yw) / (s.top - s.yw) : (y - s.yw) / (s.yw - s.bot);
  return Math.acos(spow(Math.max(-1, Math.min(1, r)), 1 / SQ));
};

/** An oval loft along z with normals from the surface itself (no seam on the crown). */
function ovalLoft(zs: number[], at: (z: number) => Oval, seg: number, uvOf?: (z: number, j: number) => [number, number]) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const d = new THREE.Vector3();
  const z0 = zs[0];
  const z1 = zs[zs.length - 1];
  zs.forEach((z) => {
    const s = at(z);
    // normals are taken a hair inside the ends, where the section isn't degenerate
    const zn = Math.min(Math.max(z, z0 + 0.03), z1 - 0.01);
    const sa = at(zn + 0.01);
    const sb = at(zn - 0.01);
    const sn = at(zn);
    for (let j = 0; j <= seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      ovalPoint(s, th, z, p);
      pos.push(p.x, p.y, p.z);
      ovalPoint(sa, th, zn + 0.01, a);
      ovalPoint(sb, th, zn - 0.01, b);
      ovalPoint(sn, th + 0.004, zn, c);
      ovalPoint(sn, th - 0.004, zn, d);
      const n = a.sub(b).cross(c.sub(d)).normalize();
      nor.push(n.x, n.y, n.z);
      const [u, v] = uvOf ? uvOf(z, j) : [0, 0];
      uv.push(u, v);
    }
  });
  const R = seg + 1;
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const A = i * R + j;
      const B = (i + 1) * R + j;
      const C = i * R + j + 1;
      const D = (i + 1) * R + j + 1;
      idx.push(A, B, C, B, D, C);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const FUSE_SEG = 160;
const fuseStations = () => {
  const zs: number[] = [];
  for (let i = 0; i <= 64; i++) zs.push(14 * Math.pow(i / 64, 1.9));
  for (let z = 14.8; z < 52; z += 0.8) zs.push(z);
  for (let i = 0; i <= 70; i++) zs.push(52 + (A380_LEN - 52) * (i / 70));
  return zs;
};

// ---- the skin texture: u = z / length, v = th / 2π (flipY off) --------------------------------
const SKIN_W = 8192;
const SKIN_H = 1024;
const PAINT = '#F2F4F6';
const tx = (z: number) => (z / A380_LEN) * SKIN_W;
const ty = (th: number) => (th / (Math.PI * 2)) * SKIN_H;

// door stations traced off a side view (M = main deck, U = upper deck)
export const A380_DOORS = {
  main: [6.3, 16.7, 31.2, 46.0, 55.3],
  upper: [21.5, 36.2, 50.8],
  mainY: -0.75,
  upperY: 2.2,
};
export const A380_WINDOWS = { mainY: -0.4, upperY: 2.5, pitch: 0.533 };

/** A rounded rect on both sides of the skin: centre (z, y), size w (along z) × h (up). */
function skinRect(x: CanvasRenderingContext2D, z: number, y: number, w: number, h: number, r: number, mode: 'fill' | 'stroke') {
  const th0 = fuseTheta(z, y + h / 2);
  const th1 = fuseTheta(z, y - h / 2);
  const x0 = tx(z - w / 2);
  const x1 = tx(z + w / 2);
  const pxPerM = (ty(th1) - ty(th0)) / h;
  for (const port of [false, true]) {
    const y0 = port ? SKIN_H - ty(th1) : ty(th0);
    const y1 = port ? SKIN_H - ty(th0) : ty(th1);
    x.beginPath();
    x.roundRect(x0, y0, x1 - x0, y1 - y0, [{ x: (r * SKIN_W) / A380_LEN, y: r * pxPerM } as DOMPointInit]);
    if (mode === 'fill') x.fill();
    else x.stroke();
  }
}

export function skinTexture() {
  const c = document.createElement('canvas');
  c.width = SKIN_W;
  c.height = SKIN_H;
  const x = c.getContext('2d')!;
  x.fillStyle = PAINT;
  x.fillRect(0, 0, SKIN_W, SKIN_H);

  // skin panel seams: faint rings every ~2.6 m and two stringer lines a side
  x.fillStyle = 'rgba(104,114,126,0.13)';
  for (let z = 2.6; z < A380_LEN - 1; z += 2.6) x.fillRect(tx(z), 0, 1.6, SKIN_H);
  for (const yl of [-2.7, 0.95]) {
    for (let z = 3; z < 66; z += 0.25) {
      const th = fuseTheta(z, yl);
      x.fillRect(tx(z), ty(th), tx(0.26), 1.4);
      x.fillRect(tx(z), SKIN_H - ty(th), tx(0.26), 1.4);
    }
  }

  // windows: two rows, skipping the doors
  const D = A380_DOORS;
  const W = A380_WINDOWS;
  x.fillStyle = '#273038';
  const clear = (z: number, doors: number[]) => doors.every((d) => Math.abs(z - d) > 0.95);
  for (let z = 7.7; z <= 63; z += W.pitch) if (clear(z, D.main)) skinRect(x, z, W.mainY, 0.24, 0.36, 0.1, 'fill');
  for (let z = 13.2; z <= 57.5; z += W.pitch) if (clear(z, D.upper)) skinRect(x, z, W.upperY, 0.24, 0.34, 0.1, 'fill');

  // doors: an outline, a small window, a handle mark
  x.lineWidth = 3;
  x.strokeStyle = 'rgba(78,88,100,0.75)';
  for (const z of D.main) skinRect(x, z, D.mainY, 1.07, 1.93, 0.22, 'stroke');
  for (const z of D.upper) skinRect(x, z, D.upperY, 1.07, 1.85, 0.22, 'stroke');
  x.fillStyle = '#273038';
  for (const z of D.main) skinRect(x, z, D.mainY + 0.42, 0.2, 0.28, 0.08, 'fill');
  for (const z of D.upper) skinRect(x, z, D.upperY + 0.4, 0.2, 0.28, 0.08, 'fill');
  // lower-deck cargo doors
  x.lineWidth = 2.5;
  for (const z of [18.5, 49.5]) skinRect(x, z, -3.15, 2.8, 1.6, 0.12, 'stroke');

  // cockpit glass, worked out per texel in 3D: a band whose edges rise toward the back, split
  // into panes by their bearing from a point behind the windshield
  const c0 = Math.floor(tx(0.5));
  const c1 = Math.ceil(tx(5.8));
  const img = x.getImageData(c0, 0, c1 - c0, SKIN_H);
  const p = new THREE.Vector3();
  const panes: [number, number, number][] = [
    [0.03, 0.5, 9], // [from, to, aft limit z]
    [0.56, 0.93, 9],
    [0.99, 1.24, 5.25],
  ];
  const base = [0xf2, 0xf4, 0xf6]; // PAINT, in canvas (sRGB) units
  for (let col = 0; col < c1 - c0; col++) {
    const z = ((c0 + col + 0.5) / SKIN_W) * A380_LEN;
    for (let row = 0; row < SKIN_H; row++) {
      const th = ((row + 0.5) / SKIN_H) * Math.PI * 2;
      fusePoint(z, th, p);
      const lo = 0.42 + 0.13 * (z - 2);
      const hi = 0.93 + 0.05 * (z - 2);
      if (p.y < lo - 0.03 || p.y > hi + 0.03) continue;
      const al = Math.atan2(Math.abs(p.x), 6.0 - z);
      let edge = -1;
      for (const [a0, a1, zMax] of panes) {
        if (al > a0 - 0.02 && al < a1 + 0.02 && z < zMax + 0.03) {
          const r = Math.hypot(p.x, 6.0 - z);
          edge = Math.min((al - a0) * r, (a1 - al) * r, p.y - lo, hi - p.y, zMax - z);
        }
      }
      if (edge <= -0.02) continue;
      const k = Math.max(0, Math.min(1, (edge + 0.02) / 0.04)); // soft 4 cm edge
      const t = (p.y - lo) / (hi - lo);
      const g = [lerp(22, 62, t), lerp(27, 74, t), lerp(33, 90, t)];
      const o = (row * (c1 - c0) + col) * 4;
      img.data[o] = lerp(base[0], g[0], k);
      img.data[o + 1] = lerp(base[1], g[1], k);
      img.data[o + 2] = lerp(base[2], g[2], k);
    }
  }
  x.putImageData(img, c0, 0);

  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

// =============================================================================
// LIFTING SURFACES — NACA 4-digit sections lofted along the span
// =============================================================================
/** One spanwise station of a wing, tailplane or fin (metres; t = thickness/chord, m = camber). */
export type Sec = { span: number; le: number; chord: number; base: number; t: number; m: number; twist: number };
const NC = 40;
const CH = Array.from({ length: NC + 1 }, (_, i) => 0.5 * (1 - Math.cos((Math.PI * i) / NC)));
// around a section: trailing edge → upper surface → leading edge → lower surface → trailing edge
const LOOP = [...CH.slice().reverse().map((c) => ({ c, up: true })), ...CH.slice(1).map((c) => ({ c, up: false }))];
const naca = (c: number, t: number) => 5 * t * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1036 * c ** 4);
const camberAt = (c: number, m: number) => (m === 0 ? 0 : c < 0.4 ? (m / 0.16) * (0.8 * c - c * c) : (m / 0.36) * (0.2 + 0.8 * c - c * c));

/** Horizontal surfaces span along +x (thickness in y); vertical ones span along +y (thickness in x). */
export function liftingSurface(secs: Sec[], vertical: boolean, uvOf: (S: Sec, c: number, s: number) => [number, number]) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  secs.forEach((S) => {
    const ca = Math.cos(S.twist);
    const sa = Math.sin(S.twist);
    LOOP.forEach((L, s) => {
      const half = naca(L.c, S.t) * S.chord;
      const h = camberAt(L.c, S.m) * S.chord + (L.up ? half : -half);
      const d = (L.c - 0.25) * S.chord;
      const dd = d * ca + h * sa;
      const hh = -d * sa + h * ca;
      const z = S.le + 0.25 * S.chord + dd;
      if (vertical) pos.push(hh, S.span, z);
      else pos.push(S.span, S.base + hh, z);
      const [u, v] = uvOf(S, L.c, s / (LOOP.length - 1));
      uv.push(u, v);
    });
  });
  const R = LOOP.length;
  for (let k = 0; k < secs.length - 1; k++) {
    for (let s = 0; s < R - 1; s++) {
      const A = k * R + s;
      const B = (k + 1) * R + s;
      const C = k * R + s + 1;
      const D = (k + 1) * R + s + 1;
      if (vertical) idx.push(A, C, B, B, C, D);
      else idx.push(A, B, C, B, D, C);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  // close the tip with a flat fan
  const last = pos.slice((secs.length - 1) * R * 3);
  const cpos: number[] = [];
  const cen = [0, 0, 0];
  for (let i = 0; i < R; i++) for (let a = 0; a < 3; a++) cen[a] += last[i * 3 + a] / R;
  cpos.push(...cen, ...last);
  const out = vertical ? [0, 1, 0] : [1, 0, 0];
  const cidx: number[] = [];
  for (let i = 1; i < R; i++) {
    const a = [last[(i - 1) * 3] - cen[0], last[(i - 1) * 3 + 1] - cen[1], last[(i - 1) * 3 + 2] - cen[2]];
    const b = [last[i * 3] - cen[0], last[i * 3 + 1] - cen[1], last[i * 3 + 2] - cen[2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = n[0] * out[0] + n[1] * out[1] + n[2] * out[2];
    if (dot >= 0) cidx.push(0, i, i + 1);
    else cidx.push(0, i + 1, i);
  }
  const cap = new THREE.BufferGeometry();
  cap.setAttribute('position', new THREE.Float32BufferAttribute(cpos, 3));
  cap.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(R + 1).fill(out).flat(), 3));
  cap.setIndex(cidx);
  return { surface: g, cap };
}

/** The port copy of a starboard part: mirrored in x, winding flipped so it still faces out. */
export const mirrorX = (g: THREE.BufferGeometry) => {
  const m = g.clone();
  m.scale(-1, 1, 1);
  const index = m.getIndex();
  if (index) {
    const a = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i + 1];
      a[i + 1] = a[i + 2];
      a[i + 2] = t;
    }
    index.needsUpdate = true;
  } else {
    // non-indexed: swap the 2nd and 3rd vertex of every triangle, in every attribute
    for (const attr of Object.values(m.attributes) as THREE.BufferAttribute[]) {
      const k = attr.itemSize;
      const a = attr.array as Float32Array;
      for (let v = 0; v < attr.count; v += 3) {
        for (let e = 0; e < k; e++) {
          const t = a[(v + 1) * k + e];
          a[(v + 1) * k + e] = a[(v + 2) * k + e];
          a[(v + 2) * k + e] = t;
        }
      }
      attr.needsUpdate = true;
    }
  }
  return m;
};

// ---- wing (planform from lib/aero.tsx: true span 79.8 m, 33.5° quarter-chord sweep) ----------
const DIH = Math.tan((5.6 * Math.PI) / 180);
const WING = { root: 1.0, side: 3.55, kink: 13.8, tip: 39.75 };
export const wingLE = (x: number) => 28.6 + ((x - 3.55) * 25.3) / 36.2;
export const wingTE = (x: number) => (x <= 13.8 ? 46.6 - ((x - 3.55) * 0.4) / 10.25 : 46.2 + ((x - 13.8) * 11.4) / 25.95);
/** the wing's chord line height at span x */
export const wingY = (x: number) => -2.85 + Math.max(0, x - 3.55) * DIH;
const wingT = (x: number) => (x <= 3.55 ? 0.125 : x <= 13.8 ? 0.125 - ((x - 3.55) / 10.25) * 0.02 : 0.105 - ((x - 13.8) / 25.95) * 0.02);
const wingTwist = (x: number) => ((2 - (4.5 * Math.max(0, x - 3.55)) / 36.2) * Math.PI) / 180;
export const A380_ENGINES_X = [14.6, 25.9];

const wingSecs = (): Sec[] => {
  const xs = [WING.root, WING.side];
  for (let x = 4.5; x < WING.tip; x += 0.9) xs.push(x);
  xs.push(WING.tip);
  return xs.map((x) => ({ span: x, le: wingLE(x), chord: wingTE(x) - wingLE(x), base: wingY(x), t: wingT(x), m: 0.022, twist: wingTwist(x) }));
};

// ---- tailplane (span 30.4 m) and fin (tip 24.1 m above the ground) ---------------------------
const stabSecs = (): Sec[] => {
  const le = (x: number) => 59.5 + ((x - 3.0) * 8.1) / 12.2;
  const te = (x: number) => 68.9 + ((x - 1.5) * 1.2) / 13.3;
  const xs: number[] = [];
  for (let x = 0.5; x < 15.2; x += 0.7) xs.push(x);
  xs.push(15.2);
  const dih = Math.tan((4 * Math.PI) / 180);
  return xs.map((x) => ({ span: x, le: le(x), chord: te(x) - le(x), base: -0.3 + (x - 0.5) * dih, t: 0.105 - (x / 15.2) * 0.015, m: 0, twist: 0 }));
};
const FIN_TIP = 17.0;
const finLE = (y: number) => 52.5 + ((y - 4.2) * 13.5) / 12.8;
const finTE = (y: number) => 71.4 + ((y + 0.3) * -0.5) / 17.3;
const finSecs = (): Sec[] => {
  const ys: number[] = [];
  for (let y = -0.3; y < FIN_TIP; y += 0.65) ys.push(y);
  ys.push(FIN_TIP);
  return ys.map((y) => ({ span: y, le: finLE(y), chord: finTE(y) - finLE(y), base: 0, t: 0.078 - (y / FIN_TIP) * 0.008, m: 0, twist: 0 }));
};

// ---- surface textures --------------------------------------------------------------------------
const WING_GREY = '#C3CBD4';
const line = (x: CanvasRenderingContext2D, pts: [number, number][]) => {
  x.beginPath();
  pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)));
  x.stroke();
};

/** Wing: u = position around the section (0 TE upper, 0.5 LE, 1 TE lower), v = span fraction. */
function wingTexture() {
  const W = 2048;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = WING_GREY;
  x.fillRect(0, 0, W, H);
  const up = (ch: number) => (0.5 - ch / 2) * W;
  const lo = (ch: number) => (0.5 + ch / 2) * W;
  const v = (span: number) => ((span - WING.root) / (WING.tip - WING.root)) * H;
  x.strokeStyle = 'rgba(70,80,92,0.42)';
  x.lineWidth = 2.2;
  // slats / droop nose, both surfaces
  line(x, [[up(0.13), v(4)], [up(0.13), v(39.3)]]);
  line(x, [[lo(0.1), v(4)], [lo(0.1), v(39.3)]]);
  for (const s of [7, 12.5, 17.5, 22.5, 27.5, 32.5, 36.5]) line(x, [[up(0), v(s)], [up(0.13), v(s)]]);
  // flaps (inboard) and ailerons (outboard), upper and lower
  line(x, [[up(0.74), v(4)], [up(0.74), v(39)]]);
  line(x, [[lo(0.77), v(4)], [lo(0.77), v(39)]]);
  for (const s of [4, 13.8, 24, 30.5, 34.5, 39]) {
    line(x, [[up(1), v(s)], [up(0.74), v(s)]]);
    line(x, [[lo(1), v(s)], [lo(0.77), v(s)]]);
  }
  // spoiler panels on top
  line(x, [[up(0.61), v(5)], [up(0.61), v(30.5)]]);
  for (let s = 5; s <= 30.6; s += 3.2) line(x, [[up(0.61), v(s)], [up(0.74), v(s)]]);
  // a walkway outline and a few skin panel lines
  x.strokeStyle = 'rgba(70,80,92,0.16)';
  x.lineWidth = 1.6;
  for (const ch of [0.3, 0.45]) line(x, [[up(ch), v(4)], [up(ch), v(38)]]);
  for (let s = 6; s < 39; s += 2.4) line(x, [[up(0.13), v(s)], [up(0.61), v(s)]]);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Tailplane: the elevator line. */
function stabTexture() {
  const W = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = WING_GREY;
  x.fillRect(0, 0, W, 256);
  x.strokeStyle = 'rgba(70,80,92,0.42)';
  x.lineWidth = 2;
  for (const ch of [0.7]) {
    line(x, [[(0.5 - ch / 2) * W, 50], [(0.5 - ch / 2) * W, 252]]);
    line(x, [[(0.5 + ch / 2) * W, 50], [(0.5 + ch / 2) * W, 252]]);
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Fin, in metres: u = distance back from the leading edge / 26, v = depth below the tip / 18.
 *  House livery: black, with one yellow stripe up the leading edge and along the top. */
const FIN_U = 26;
const FIN_V = 18;
function finTexture() {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const x = c.getContext('2d')!;
  const u = (m: number) => (m / FIN_U) * S;
  const v = (m: number) => (m / FIN_V) * S;
  x.fillStyle = DAY.black;
  x.fillRect(0, 0, S, S);
  x.fillStyle = DAY.yellow;
  x.fillRect(0, 0, u(0.95), S); // up the leading edge
  x.fillRect(0, 0, S, v(0.6)); // along the top
  // rudder hinge line at 70% chord
  x.strokeStyle = 'rgba(255,255,255,0.10)';
  x.lineWidth = 3;
  const pts: [number, number][] = [];
  for (let y = 0; y <= FIN_TIP - 0.6; y += 0.5) pts.push([u(0.7 * (finTE(y) - finLE(y))), v(FIN_TIP - y)]);
  line(x, pts);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

// =============================================================================
// SMALL PARTS
// =============================================================================
/** A side outline (z, y) extruded across x, centred on x = 0, edges rounded. */
export function plate(pts: [number, number][], thick: number, bevel = thick * 0.35) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, thick - 2 * bevel),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 3,
    curveSegments: 4,
  });
  g.rotateY(-Math.PI / 2); // shape x → +z, extrusion → −x
  g.translate(thick / 2 - bevel, 0, 0);
  g.computeVertexNormals();
  return g;
}

/** A body of revolution from (radius, metres aft) points, its axis along +z. */
export const lathe = (pts: [number, number][], seg = 64) => {
  const g = new THREE.LatheGeometry(pts.map(([r, a]) => new THREE.Vector2(r, a)), seg);
  g.rotateX(Math.PI / 2); // lathe axis → +z (aft)
  return g;
};

// the engine (Trent 900 / GP7200 class: fan ~2.95 m): a = metres aft of the inlet lip
function engineParts() {
  const blades: THREE.BufferGeometry[] = [];
  const N = 22;
  for (let i = 0; i < N; i++) {
    const b = new THREE.BoxGeometry(0.05, 0.9, 0.34);
    b.rotateY(0.62); // blade pitch
    b.translate(0, 0.98, 0);
    b.rotateZ((i / N) * Math.PI * 2);
    b.translate(0, 0, 1.02);
    blades.push(b.toNonIndexed());
  }
  const merged = new THREE.BufferGeometry();
  const all = blades.flatMap((b) => Array.from(b.getAttribute('position').array as Float32Array));
  merged.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
  merged.computeVertexNormals();
  return {
    lip: lathe([[1.4, 0.2], [1.4, 0.07], [1.43, 0.012], [1.49, 0], [1.56, 0.03], [1.63, 0.14], [1.675, 0.3]]),
    cowl: lathe([[1.675, 0.3], [1.71, 0.5], [1.75, 0.9], [1.765, 1.6], [1.75, 2.8], [1.68, 3.9], [1.55, 4.8], [1.41, 5.36]]),
    inlet: lathe([[1.44, 1.2], [1.42, 0.7], [1.4, 0.2]]),
    duct: lathe([[1.33, 4.2], [1.36, 4.9], [1.395, 5.36]].reverse() as [number, number][]),
    spinner: lathe([[0.001, 0.42], [0.18, 0.55], [0.34, 0.72], [0.46, 0.92], [0.54, 1.12], [0.55, 1.22]], 48),
    fanDisc: new THREE.CircleGeometry(1.44, 64).rotateY(Math.PI).translate(0, 0, 1.22),
    blades: merged,
    core: lathe([[1.2, 4.9], [1.17, 5.6], [1.06, 6.5], [0.88, 7.2], [0.8, 7.36]]),
    coreExit: new THREE.RingGeometry(0.62, 0.8, 48).translate(0, 0, 7.36),
    plug: lathe([[0.66, 7.1], [0.62, 7.6], [0.48, 8.1], [0.25, 8.55], [0.001, 8.75]], 48),
  };
}

/** Where each engine hangs (starboard x; the port ones mirror). */
export const a380Engines = () =>
  A380_ENGINES_X.map((ex, i) => {
    const yc = wingY(ex);
    const axisY = yc - (i === 0 ? 2.35 : 2.15);
    const z0 = wingLE(ex) - (i === 0 ? 4.6 : 4.2);
    return { x: ex, axisY, z0, yc, le: wingLE(ex), exitZ: z0 + 8.75 };
  });

// =============================================================================
// THE AIRCRAFT
// =============================================================================
/** Painted aluminium with a clear coat (the livery). */
export const paint = (color: string, map?: THREE.Texture, rough = 0.34) =>
  new THREE.MeshPhysicalMaterial({ color: map ? '#FFFFFF' : color, map: map ?? null, roughness: rough, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.14 });
/** Plain metal, rubber, glass-black and the like. */
export const std = (color: string, metalness: number, roughness: number, side: THREE.Side = THREE.FrontSide) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, side });

function buildA380() {
  const fuse = ovalLoft(fuseStations(), fuseAt, FUSE_SEG, (z, j) => [z / A380_LEN, j / FUSE_SEG]);

  // the belly fairing, bulging past the fuselage where the wing roots meet it
  const fBot = curve([[19.5, -4.05], [22, -4.3], [25, -4.48], [29, -4.58], [44, -4.58], [49, -4.47], [53, -4.28], [56.5, -4.06]]);
  const fHw = curve([[19.5, 0.9], [22, 2.6], [25, 3.55], [29, 3.92], [44, 3.92], [49, 3.6], [53, 2.6], [56.5, 1.0]]);
  const fz: number[] = [];
  for (let z = 19.5; z <= 56.5; z += 0.5) fz.push(z);
  const fairing = ovalLoft(fz, (z) => ({ top: -1.0, bot: fBot(z), hw: fHw(z), yw: -1.0 - 0.15 * (-1.0 - fBot(z)) }), 96);

  const wing = liftingSurface(wingSecs(), false, (S, _c, s) => [s, (S.span - WING.root) / (WING.tip - WING.root)]);
  const stab = liftingSurface(stabSecs(), false, (S, _c, s) => [s, 0.2 + (0.8 * (S.span - 0.5)) / 14.7]);
  const fin = liftingSurface(finSecs(), true, (S, c) => [(c * S.chord) / FIN_U, (FIN_TIP - S.span) / FIN_V]);

  // wingtip fence, above and below the tip
  const ty0 = wingY(WING.tip);
  const fence = plate(
    [[53.6, ty0 + 0.1], [56.9, ty0 + 1.65], [57.75, ty0 + 1.65], [57.85, ty0], [57.45, ty0 - 0.9], [56.8, ty0 - 0.9], [54.6, ty0 - 0.15]],
    0.14,
  ).translate(WING.tip + 0.02, 0, 0);

  // flap-track fairings: canoes under the trailing edge
  const canoe = new THREE.SphereGeometry(1, 24, 12);
  const canoes = [7.5, 11.2, 19.5, 30.5, 34.6].map((cx) => {
    const te = wingTE(cx);
    const ch = te - wingLE(cx);
    const len = Math.max(3.2, ch * 0.42);
    const g = canoe.clone().scale(0.32, 0.42, len / 2);
    g.translate(cx, wingY(cx) - 0.32 - 0.02 * ch, te - len * 0.32);
    return g;
  });

  const eng = engineParts();
  const pylons = a380Engines().map((e) => {
    const ycl = e.yc - e.axisY; // chord line, engine-local
    const lel = e.le - e.z0;
    return plate(
      [[1.6, 1.72], [3.1, ycl - 0.1], [lel + 6.5, ycl + 0.1], [7.7, 0.88], [5.6, 1.44]],
      0.62,
      0.2,
    ).translate(0, 0, 0);
  });

  const tex = { skin: skinTexture(), wing: wingTexture(), stab: stabTexture(), fin: finTexture() };
  const mats = {
    skin: paint(PAINT, tex.skin),
    paint: paint(PAINT),
    wing: paint(WING_GREY, tex.wing, 0.42),
    stab: paint(WING_GREY, tex.stab, 0.42),
    plainWing: paint(WING_GREY, undefined, 0.42),
    fin: paint(DAY.black, tex.fin, 0.38),
    yellow: paint(DAY.yellow),
    pod: paint('#E3E8ED'),
    lip: std('#D6DBE0', 1, 0.22, THREE.DoubleSide),
    inlet: std('#8D949B', 0.6, 0.45, THREE.DoubleSide),
    duct: std('#2C3137', 0.3, 0.7, THREE.DoubleSide),
    fan: std('#5C626A', 0.85, 0.32, THREE.DoubleSide),
    fanDisc: std('#16191C', 0.2, 0.8),
    spinner: std('#3E434A', 0.7, 0.35),
    core: std('#A6ACB3', 0.65, 0.4, THREE.DoubleSide),
    plug: std('#4A4F56', 0.3, 0.7, THREE.DoubleSide),
    apu: std('#2A2E33', 0.3, 0.6, THREE.DoubleSide),
  };
  return {
    fuse,
    fairing,
    wingR: wing.surface,
    wingL: mirrorX(wing.surface),
    wingCapR: wing.cap,
    wingCapL: mirrorX(wing.cap),
    stabR: stab.surface,
    stabL: mirrorX(stab.surface),
    stabCapR: stab.cap,
    stabCapL: mirrorX(stab.cap),
    fin: fin.surface,
    finCap: fin.cap,
    fenceR: fence,
    fenceL: mirrorX(fence),
    canoesR: canoes,
    canoesL: canoes.map(mirrorX),
    eng,
    pylons,
    apu: new THREE.CircleGeometry(1, 40).scale(0.42, 0.6, 1).translate(0, -0.75, A380_LEN + 0.005),
    mats,
  };
}

const ENGINE_KEYS = ['lip', 'cowl', 'inlet', 'duct', 'spinner', 'fanDisc', 'blades', 'core', 'coreExit', 'plug'] as const;
const ENGINE_MAT: Record<(typeof ENGINE_KEYS)[number], string> = {
  lip: 'lip',
  cowl: 'pod',
  inlet: 'inlet',
  duct: 'duct',
  spinner: 'spinner',
  fanDisc: 'fanDisc',
  blades: 'fan',
  core: 'core',
  coreExit: 'duct',
  plug: 'plug',
};

export const Airliner: React.FC<{ position?: V3; rotation?: V3; shadows?: boolean }> = ({ position = [0, 0, 0], rotation = [0, 0, 0], shadows = true }) => {
  const A = useMemo(buildA380, []);
  const M = A.mats as Record<string, THREE.Material>;
  const cast = { castShadow: shadows, receiveShadow: shadows };
  const engines = a380Engines();
  return (
    <group position={position} rotation={rotation}>
      <mesh geometry={A.fuse} material={M.skin} {...cast} />
      <mesh geometry={A.fairing} material={M.paint} {...cast} />
      <mesh geometry={A.apu} material={M.apu} />
      <mesh geometry={A.wingR} material={M.wing} {...cast} />
      <mesh geometry={A.wingL} material={M.wing} {...cast} />
      <mesh geometry={A.wingCapR} material={M.plainWing} />
      <mesh geometry={A.wingCapL} material={M.plainWing} />
      <mesh geometry={A.fenceR} material={M.plainWing} {...cast} />
      <mesh geometry={A.fenceL} material={M.plainWing} {...cast} />
      {A.canoesR.map((g, i) => (
        <mesh key={`cr${i}`} geometry={g} material={M.plainWing} {...cast} />
      ))}
      {A.canoesL.map((g, i) => (
        <mesh key={`cl${i}`} geometry={g} material={M.plainWing} {...cast} />
      ))}
      <mesh geometry={A.stabR} material={M.stab} {...cast} />
      <mesh geometry={A.stabL} material={M.stab} {...cast} />
      <mesh geometry={A.stabCapR} material={M.plainWing} />
      <mesh geometry={A.stabCapL} material={M.plainWing} />
      <mesh geometry={A.fin} material={M.fin} {...cast} />
      <mesh geometry={A.finCap} material={M.yellow} />
      {engines.flatMap((e, i) =>
        [1, -1].map((side) => (
          <group key={`${i}${side}`} position={[side * e.x, e.axisY, e.z0]}>
            {ENGINE_KEYS.map((k) => (
              <mesh key={k} geometry={A.eng[k]} material={M[ENGINE_MAT[k]]} {...(k === 'cowl' || k === 'core' ? cast : {})} />
            ))}
            <mesh geometry={A.pylons[i]} material={M.plainWing} {...cast} />
          </group>
        )),
      )}
    </group>
  );
};
