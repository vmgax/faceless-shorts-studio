// REAL3D — a realistic economy seat (2026-12-18), shared by the cabin aisle and the cutaway.
// It replaces the box seats. Contoured cushion and backrest in fabric, a plastic rear shell with
// a dark seat-back screen and a stowed tray table, a white headrest cover, armrests and a metal
// frame. Drawn with instancing, so a whole cabin of seats costs one draw per part.
// Seat frame: origin on the floor under the seat's centre, the passenger faces −z.
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundBox } from './studio';

export const SEAT_PITCH_X = 0.465; // centre to centre across a block

/** A side profile in (z, y), extruded across x and smoothed (soft upholstery). */
export function upholstery(pts: [number, number][], width: number, bevel: number) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  s.splineThru(pts.slice(1).map(([z, y]) => new THREE.Vector2(z, y)));
  s.closePath();
  let g: THREE.BufferGeometry = new THREE.ExtrudeGeometry(s, {
    depth: width - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 3,
    curveSegments: 5,
  });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2 - bevel, 0, 0);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  return g;
}
const plain = (g: THREE.BufferGeometry) => {
  g.deleteAttribute('uv');
  return g;
};

// the backrest: front contour (lumbar, then the headrest), then the shell side going down
export const BACK: [number, number][] = [
  [0.17, 0.46],
  [0.165, 0.62],
  [0.18, 0.8],
  [0.205, 0.96],
  [0.2, 1.06],
  [0.215, 1.135],
  [0.255, 1.165],
  [0.305, 1.15],
  [0.318, 1.06],
  [0.3, 0.8],
  [0.283, 0.6],
  [0.27, 0.46],
];
const CUSHION: [number, number][] = [
  [-0.255, 0.375],
  [-0.275, 0.425],
  [-0.245, 0.47],
  [-0.05, 0.475],
  [0.14, 0.462],
  [0.19, 0.43],
  [0.175, 0.375],
];
// the rear shell is nearly flat between y = 0.6 and 1.06: lean of that face
export const LEAN = Math.atan2(0.318 - 0.283, 1.06 - 0.6);
export const backZ = (y: number) => 0.283 + (y - 0.6) * Math.tan(LEAN);

export function seatParts() {
  const W = 0.43;
  const fabric = upholstery(BACK, W, 0.03);
  const cushion = upholstery(CUSHION, W, 0.03);
  // rear shell: a thin moulded plate over the back face
  const shell = plain(roundBox(W + 0.03, 0.64, 0.02, 0.04))
    .rotateX(-LEAN)
    .translate(0, 0.79, backZ(0.79) + 0.034);
  // stowed tray table and its latch, the screen above it
  const tray = plain(roundBox(0.36, 0.25, 0.012, 0.03))
    .rotateX(-LEAN)
    .translate(0, 0.74, backZ(0.74) + 0.05);
  const screen = plain(roundBox(0.235, 0.145, 0.01, 0.012))
    .rotateX(-LEAN)
    .translate(0, 0.96, backZ(0.96) + 0.048);
  // headrest cover: wraps the top of the backrest
  const cover = plain(roundBox(0.38, 0.17, 0.165, 0.05))
    .rotateX(-0.2)
    .translate(0, 1.08, 0.252);
  // armrest (one per seat, on its −x side; the block adds one at its +x end)
  const arm = plain(roundBox(0.05, 0.055, 0.42, 0.022)).translate(-SEAT_PITCH_X / 2, 0.63, -0.02);
  const armPost = plain(new THREE.BoxGeometry(0.03, 0.2, 0.05)).translate(-SEAT_PITCH_X / 2, 0.52, 0.12);
  // frame: two cross tubes and the baggage bar, one seat wide
  const tube = (y: number, z: number, r: number) =>
    plain(new THREE.CylinderGeometry(r, r, SEAT_PITCH_X, 10).rotateZ(Math.PI / 2).translate(0, y, z));
  const frame = [tube(0.33, -0.14, 0.022), tube(0.33, 0.13, 0.022), tube(0.11, -0.24, 0.012)];
  // a leg: a trapezoid plate from the floor track up to the tubes
  const legShape = new THREE.Shape();
  legShape.moveTo(-0.27, 0);
  legShape.lineTo(0.22, 0);
  legShape.lineTo(0.16, 0.06);
  legShape.lineTo(0.15, 0.34);
  legShape.lineTo(-0.17, 0.34);
  legShape.lineTo(-0.2, 0.06);
  legShape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.13, 0.08);
  hole.lineTo(0.1, 0.08);
  hole.lineTo(0.1, 0.28);
  hole.lineTo(-0.12, 0.28);
  hole.closePath();
  legShape.holes.push(hole);
  const leg = plain(new THREE.ExtrudeGeometry(legShape, { depth: 0.025, bevelEnabled: false }))
    .rotateY(-Math.PI / 2)
    .translate(0.0125, 0, 0);
  return { fabric, cushion, shell, tray, screen, cover, arm, armPost, frame, leg };
}

export type SeatBlock = { n: number; x: number; y: number; z: number };

export type Part = { geo: THREE.BufferGeometry; mat: THREE.Material; at: THREE.Matrix4[]; shadow: boolean };

/** Rows of seat blocks, all instanced. `tone` picks the upholstery. */
export const SeatRows: React.FC<{ blocks: SeatBlock[]; fabric?: string; castShadow?: boolean }> = ({ blocks, fabric = '#2E3946', castShadow = true }) => {
  const parts = useMemo(() => {
    const P = seatParts();
    const M = {
      fabric: new THREE.MeshStandardMaterial({ color: fabric, roughness: 0.92, metalness: 0 }),
      shell: new THREE.MeshPhysicalMaterial({ color: '#D3D8DD', roughness: 0.45, clearcoat: 0.25, clearcoatRoughness: 0.4 }),
      tray: new THREE.MeshStandardMaterial({ color: '#C4CAD0', roughness: 0.5 }),
      screen: new THREE.MeshPhysicalMaterial({ color: '#0D1116', roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 }),
      cover: new THREE.MeshStandardMaterial({ color: '#EDEFF1', roughness: 0.85 }),
      arm: new THREE.MeshStandardMaterial({ color: '#AEB5BC', roughness: 0.45, metalness: 0.1 }),
      metal: new THREE.MeshStandardMaterial({ color: '#7D848C', roughness: 0.35, metalness: 0.8 }),
    };
    const seats: THREE.Matrix4[] = [];
    const arms: THREE.Matrix4[] = [];
    const legs: THREE.Matrix4[] = [];
    for (const b of blocks) {
      for (let i = 0; i < b.n; i++) {
        const sx = b.x + (i - (b.n - 1) / 2) * SEAT_PITCH_X;
        seats.push(new THREE.Matrix4().makeTranslation(sx, b.y, b.z));
        arms.push(new THREE.Matrix4().makeTranslation(sx, b.y, b.z));
      }
      // the +x end armrest
      arms.push(new THREE.Matrix4().makeTranslation(b.x + ((b.n - 1) / 2 + 1) * SEAT_PITCH_X, b.y, b.z));
      // legs: near both ends of the block (and the middle of a wide one)
      const xs = [b.x - ((b.n - 1) / 2) * SEAT_PITCH_X + 0.12, b.x + ((b.n - 1) / 2) * SEAT_PITCH_X - 0.12];
      if (b.n >= 4) xs.push(b.x);
      for (const lx of xs) legs.push(new THREE.Matrix4().makeTranslation(lx, b.y, b.z));
    }
    const list: Part[] = [
      { geo: P.fabric, mat: M.fabric, at: seats, shadow: true },
      { geo: P.cushion, mat: M.fabric, at: seats, shadow: true },
      { geo: P.shell, mat: M.shell, at: seats, shadow: false },
      { geo: P.tray, mat: M.tray, at: seats, shadow: false },
      { geo: P.screen, mat: M.screen, at: seats, shadow: false },
      { geo: P.cover, mat: M.cover, at: seats, shadow: true },
      { geo: P.arm, mat: M.arm, at: arms, shadow: true },
      { geo: P.armPost, mat: M.metal, at: arms, shadow: false },
      ...P.frame.map((g) => ({ geo: g, mat: M.metal, at: seats, shadow: false })),
      { geo: P.leg, mat: M.metal, at: legs, shadow: false },
    ];
    return list;
  }, [blocks, fabric]);
  return (
    <>
      {parts.map((p, i) => (
        <Instanced key={i} part={p} castShadow={castShadow && p.shadow} />
      ))}
    </>
  );
};

export const Instanced: React.FC<{ part: Part; castShadow: boolean }> = ({ part, castShadow }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    part.at.forEach((mx, i) => m.setMatrixAt(i, mx));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [part]);
  return <instancedMesh ref={ref} args={[part.geo, part.mat, part.at.length]} castShadow={castShadow} receiveShadow frustumCulled={false} />;
};
