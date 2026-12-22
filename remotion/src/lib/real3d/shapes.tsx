// REAL3D SCENE KIT · shapes — geometry with SMOOTH bevels (2026-12-22).
// Frame-qa kept flagging faceted edges: studio.tsx's roundBox is an ExtrudeGeometry with flat face
// normals, so every bevel shows as 3 visible steps (short-31's tray table, the cabin's bins). Use
// these instead for anything the camera gets close to:
//   smoothSlab   a rounded-rectangle slab (table top, tray, panel, door, counter, screen) with an
//                exact rounded edge profile and analytic normals: flat faces stay flat, edges are
//                perfectly smooth, plan corners can be much rounder than the edge
//   smoothBox    a box with every edge on one radius (three's RoundedBoxGeometry: smooth normals)
//   creased      smooth any other geometry's normals except across real creases
//   Tube         a hose, cable or line through world points
// roundBox stays in studio.tsx unchanged (published Shorts use it).
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { V3 } from './studio';

/** A box with every edge rounded on radius r, smooth-shaded. Centred on the origin. */
export const smoothBox = (w: number, h: number, d: number, r = 0.02, segments = 5) =>
  new RoundedBoxGeometry(w, h, d, segments, Math.max(0.0001, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4)));

/** Smooth the normals of any geometry, keeping hard creases sharper than `deg` degrees. */
export const creased = (g: THREE.BufferGeometry, deg = 40) => toCreasedNormals(g, (deg * Math.PI) / 180);

/** A rounded-rectangle THREE.Shape centred on (cx, cy), with true circular corners. */
export const roundedRect = (w: number, h: number, r: number, cx = 0, cy = 0) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const s = new THREE.Shape();
  s.moveTo(x0 + rr, y0);
  s.lineTo(x0 + w - rr, y0);
  s.absarc(x0 + w - rr, y0 + rr, rr, -Math.PI / 2, 0, false);
  s.lineTo(x0 + w, y0 + h - rr);
  s.absarc(x0 + w - rr, y0 + h - rr, rr, 0, Math.PI / 2, false);
  s.lineTo(x0 + rr, y0 + h);
  s.absarc(x0 + rr, y0 + h - rr, rr, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + rr);
  s.absarc(x0 + rr, y0 + rr, rr, Math.PI, (3 * Math.PI) / 2, false);
  return s;
};

/** Points (and outward normals) around a rounded rectangle in the x–z plane, counter-clockwise
 *  seen from above (+y). Straight sides are split so long edges still shade evenly. */
const rrRing = (w: number, d: number, r: number, perCorner: number, perSide: number) => {
  const pts: [number, number][] = [];
  const nrm: [number, number][] = [];
  const corners: [number, number, number][] = [
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI],
    [w / 2 - r, -d / 2 + r, (3 * Math.PI) / 2],
  ];
  corners.forEach(([cx, cz, a0], k) => {
    for (let i = 0; i <= perCorner; i++) {
      const a = a0 + (i / perCorner) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      nrm.push([Math.cos(a), Math.sin(a)]);
    }
    // the straight side to the next corner
    const [nx, nz, na] = corners[(k + 1) % 4];
    const ea = na;
    const ex = nx + Math.cos(ea) * r;
    const ez = nz + Math.sin(ea) * r;
    const [sx, sz] = pts[pts.length - 1];
    const n0 = nrm[nrm.length - 1];
    for (let i = 1; i < perSide; i++) {
      const t = i / perSide;
      pts.push([sx + (ex - sx) * t, sz + (ez - sz) * t]);
      nrm.push([n0[0], n0[1]]);
    }
  });
  return { pts, nrm };
};

export type SlabOpts = {
  /** plan corner radius (metres); at least `edge` */
  corner?: number;
  /** edge radius: the rounding of the top and bottom edges (at most h / 2) */
  edge?: number;
  /** segments in each plan corner and in each edge quarter */
  cornerSeg?: number;
  edgeSeg?: number;
};

/** A slab: a rounded rectangle w (x) by d (z) in plan, h thick (y), centred on the origin, with
 *  rounded edges. Analytic normals: the flat top and bottom are exactly flat, the rounded edge is
 *  perfectly smooth (no bevel steps, no faceting). UVs: planar (x, z) on the faces, around and
 *  across on the rim. Rotate it for a vertical panel (a door: rotateX(Math.PI / 2)). */
export const smoothSlab = (w: number, d: number, h: number, o: SlabOpts = {}) => {
  const e = Math.max(1e-4, Math.min(o.edge ?? h * 0.35, h / 2 - 1e-5, w / 2 - 1e-4, d / 2 - 1e-4));
  const c = Math.max(e + 1e-4, Math.min(o.corner ?? e * 2, w / 2, d / 2));
  const cornerSeg = o.cornerSeg ?? 14;
  const edgeSeg = o.edgeSeg ?? 8;
  // the core outline: inset by e, its corners on (c - e)
  const ring = rrRing(w - 2 * e, d - 2 * e, c - e, cornerSeg, 2);
  const N = ring.pts.length;
  // the edge profile from the top face's rim (phi = 90°) round to the bottom's (phi = −90°)
  const prof: { phi: number; yc: number }[] = [];
  for (let i = 0; i <= edgeSeg; i++) prof.push({ phi: Math.PI / 2 - (i / edgeSeg) * (Math.PI / 2), yc: h / 2 - e });
  for (let i = 0; i <= edgeSeg; i++) prof.push({ phi: -(i / edgeSeg) * (Math.PI / 2), yc: -(h / 2 - e) });
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  // perimeter length (for the rim's u)
  const cum = [0];
  for (let i = 1; i <= N; i++) {
    const a = ring.pts[i - 1];
    const b = ring.pts[i % N];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const L = cum[N];
  // rim: (N + 1) columns (the last repeats the first, for the u seam) × profile rows
  const P = prof.length;
  for (let j = 0; j <= N; j++) {
    const [px, pz] = ring.pts[j % N];
    const [nx, nz] = ring.nrm[j % N];
    prof.forEach(({ phi, yc }, k) => {
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      pos.push(px + nx * e * cp, yc + e * sp, pz + nz * e * cp);
      nor.push(nx * cp, sp, nz * cp);
      uv.push(cum[j] / L, k / (P - 1));
    });
  }
  for (let j = 0; j < N; j++)
    for (let k = 0; k < P - 1; k++) {
      const a = j * P + k;
      const b = (j + 1) * P + k;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  // caps: a fan from the centre to the core ring (convex), top facing +y, bottom −y
  const cap = (y: number, up: boolean) => {
    const base = pos.length / 3;
    pos.push(0, y, 0);
    nor.push(0, up ? 1 : -1, 0);
    uv.push(0.5, 0.5);
    ring.pts.forEach(([px, pz]) => {
      pos.push(px, y, pz);
      nor.push(0, up ? 1 : -1, 0);
      uv.push(px / w + 0.5, pz / d + 0.5);
    });
    for (let j = 0; j < N; j++) {
      const a = base + 1 + j;
      const b = base + 1 + ((j + 1) % N);
      if (up) idx.push(base, b, a);
      else idx.push(base, a, b);
    }
  };
  cap(h / 2, true);
  cap(-h / 2, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
};

/** A hose, cable or winch line through world points (a smooth tube). */
export const Tube: React.FC<{ pts: V3[]; r: number; color: string; rough?: number; metal?: number; seg?: number }> = ({ pts, r, color, rough = 0.75, metal = 0, seg }) => {
  const g = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    return new THREE.TubeGeometry(curve, seg ?? Math.max(24, pts.length * 12), r, 12, false);
  }, [pts, r, seg]);
  return (
    <mesh geometry={g} castShadow>
      <meshStandardMaterial color={color} roughness={rough} metalness={metal} />
    </mesh>
  );
};
