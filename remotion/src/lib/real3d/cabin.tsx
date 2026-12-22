// REAL3D SCENE KIT · cabin — the airliner cabin, parameterised (2026-12-22). From short-31's tray
// and cart and interiors.tsx's CabinSet, with frame-qa's findings fixed:
//   - the aisle ENDS AT A BULKHEAD (a galley doorway with a half-drawn curtain, the galley's carts
//     and ovens behind it), and a plain bulkhead behind the camera: no white void, no fog wall
//   - headrest covers are a clean cloth sleeve over the backrest's top (no box cutting through the
//     upholstery, no stepped edges); fabric has a weave
//   - bins, tray table, seat-back panels and the cart have smooth rounded edges (shapes.tsx), never
//     faceted bevels; bin doors have latches
//   - the light is a real cabin's: downlights over the aisles light the seats, and cove uplights
//     along the bin tops wash the ceiling, so the ceiling never blows out wherever the camera is
//
//   <CabinAisle type="narrow" rows={24} />                  3-3 single aisle (A320 / 737)
//   <CabinAisle type="wide" rows={20} />                    3-3-3 twin aisle (787 / 777)
//   <CabinAisle type="a380" />                              3-4-3 (as interiors.tsx's CabinSet)
//   <CabinSeats blocks={[{ n: 3, x: -0.98, y: 0, z: -2 }]} />   just seats, anywhere
//   <WindowSeat /> (the window-seat close-up: <WindowWall/> + <SeatBackTray/>, lit) ·
//   <GalleyCart position={[0, 0, -6]} />
//   <StudioRender {...RENDER.cabin} />      or RENDER.closeup at the tray table
//
// Cabin frame: floor at y = 0, x across (+x starboard), the cabin runs from z = 0 (the rear
// bulkhead, behind the camera) forward to z = −len (the front bulkhead); passengers face −z.
// cabinLayout() gives the aisles' x and each row's z for placing cameras and carts.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { lathe } from './airliner';
import { backZ, Instanced, LEAN, Part, seatParts, SEAT_PITCH_X, SeatBlock } from './seat';
import { KeyLight, V3 } from './studio';
import { creased, smoothBox, smoothSlab } from './shapes';
import { surfaceMaterial } from './surfaces';
import { brushedBump, bumpNoise, canvasTex, rng, weaveBump } from './texkit';

// the cove uplights are rect-area lights; their lookup tables load once
RectAreaLightUniformsLib.init();

const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)))!;
/** A vertical panel w wide, h tall, t thick (z), smooth edges. */
const panel = (w: number, h: number, t: number, corner: number, edge = t * 0.4) => smoothSlab(w, h, t, { corner, edge }).rotateX(Math.PI / 2);

// =================================================================================================
// LAYOUTS
// =================================================================================================
export type CabinType = {
  halfW: number;
  ceil: number;
  /** seat blocks across: seats and centre x */
  blocks: { n: number; x: number }[];
  aisles: number[];
  pitch: number;
  /** overhead bins: x0, x1 and the bin's underside y */
  bins: [number, number, number][];
  /** the doorway in the front bulkhead (one per aisle) */
  door: { w: number; h: number };
};

export const CABIN_TYPES: Record<'narrow' | 'wide' | 'a380', CabinType> = {
  narrow: {
    halfW: 1.85,
    ceil: 2.15,
    blocks: [
      { n: 3, x: -0.98 },
      { n: 3, x: 0.98 },
    ],
    aisles: [0],
    pitch: 0.79,
    bins: [
      [-1.85, -0.92, 1.62],
      [0.92, 1.85, 1.62],
    ],
    door: { w: 0.82, h: 1.95 },
  },
  wide: {
    halfW: 2.75,
    ceil: 2.42,
    blocks: [
      { n: 3, x: -1.92 },
      { n: 3, x: 0 },
      { n: 3, x: 1.92 },
    ],
    aisles: [-0.96, 0.96],
    pitch: 0.81,
    bins: [
      [-2.75, -1.84, 1.74],
      [-0.72, 0.72, 1.86],
      [1.84, 2.75, 1.74],
    ],
    door: { w: 0.8, h: 1.98 },
  },
  a380: {
    halfW: 3.25,
    ceil: 2.5,
    blocks: [
      { n: 3, x: -2.3 },
      { n: 4, x: 0 },
      { n: 3, x: 2.3 },
    ],
    aisles: [-1.35, 1.35],
    pitch: 0.79,
    bins: [
      [-3.25, -2.3, 1.8],
      [-0.9, 0.9, 1.9],
      [2.3, 3.25, 1.8],
    ],
    door: { w: 0.85, h: 2.0 },
  },
};

const typeOf = (t: keyof typeof CABIN_TYPES | CabinType) => (typeof t === 'string' ? CABIN_TYPES[t] : t);

/** Where things are: aisle centres, the first row's z, row i's z, the front bulkhead's z. */
export const cabinLayout = (type: keyof typeof CABIN_TYPES | CabinType, rows: number) => {
  const T = typeOf(type);
  const first = -1.4; // the last row (nearest the rear bulkhead) — rows count forward from it
  const rowZ = (i: number) => first - i * T.pitch;
  const front = rowZ(rows - 1) - 1.25;
  return { ...T, rowZ, front, len: -front };
};

/** The cabin's inside cross-section: a flat floor, walls curving in to a flat ceiling. */
const sectionShape = (T: CabinType) => {
  const s = new THREE.Shape();
  s.moveTo(-T.halfW, -0.2);
  s.lineTo(T.halfW, -0.2);
  s.bezierCurveTo(T.halfW + 0.3, 0.9, T.halfW + 0.1, 0.4 + 0.56 * T.ceil, T.halfW - 0.55, T.ceil);
  s.lineTo(-T.halfW + 0.55, T.ceil);
  s.bezierCurveTo(-T.halfW - 0.1, 0.4 + 0.56 * T.ceil, -T.halfW - 0.3, 0.9, -T.halfW, -0.2);
  return s;
};

/** The starboard wall's x and its direction (dx, dy) at height y (solves the section's curve). */
const wallAt = (T: CabinType, y: number) => {
  const P = [
    [T.halfW, -0.2],
    [T.halfW + 0.3, 0.9],
    [T.halfW + 0.1, 0.4 + 0.56 * T.ceil],
    [T.halfW - 0.55, T.ceil],
  ];
  const at = (t: number, i: 0 | 1) => (1 - t) ** 3 * P[0][i] + 3 * (1 - t) ** 2 * t * P[1][i] + 3 * (1 - t) * t * t * P[2][i] + t ** 3 * P[3][i];
  const d = (t: number, i: 0 | 1) => 3 * ((1 - t) ** 2 * (P[1][i] - P[0][i]) + 2 * (1 - t) * t * (P[2][i] - P[1][i]) + t * t * (P[3][i] - P[2][i]));
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (at(mid, 1) < y) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  return { x: at(t, 0), dx: d(t, 0), dy: d(t, 1) };
};

// =================================================================================================
// SEATS — interiors' economy seat, with a clean headrest cover and smooth plastic parts
// =================================================================================================
/** The headrest cover: a cloth sleeve over the backrest's top, proud of the upholstery and the
 *  rear shell all round, hemmed straight across the front and higher across the back. */
const coverGeometry = (W: number) => {
  const s = new THREE.Shape();
  s.moveTo(0.197, 0.962);
  s.splineThru([
    new THREE.Vector2(0.193, 1.06),
    new THREE.Vector2(0.208, 1.14),
    new THREE.Vector2(0.255, 1.175),
    new THREE.Vector2(0.33, 1.168),
    new THREE.Vector2(0.37, 1.13),
    new THREE.Vector2(0.373, 1.08),
  ]);
  s.closePath();
  const b = 0.007;
  const g = new THREE.ExtrudeGeometry(s, { depth: W - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.7, bevelSegments: 4, curveSegments: 10 });
  g.rotateY(-Math.PI / 2);
  g.translate(W / 2 - b, 0, 0);
  g.deleteAttribute('uv');
  return creased(g, 55);
};

const smoothSeatParts = () => {
  const P = seatParts();
  const W = 0.43;
  const tilt = (g: THREE.BufferGeometry, y: number, out: number) => g.rotateX(-LEAN).translate(0, y, backZ(y) + out);
  return {
    ...P,
    shell: tilt(panel(W + 0.03, 0.64, 0.02, 0.04, 0.008), 0.79, 0.034),
    tray: tilt(panel(0.36, 0.25, 0.012, 0.03, 0.005), 0.74, 0.05),
    screen: tilt(panel(0.235, 0.145, 0.01, 0.012, 0.004), 0.96, 0.048),
    cover: coverGeometry(W + 0.012),
    arm: smoothBox(0.05, 0.055, 0.42, 0.022).translate(-SEAT_PITCH_X / 2, 0.63, -0.02),
  };
};

/** Rows of seat blocks, instanced (one draw per part for a whole cabin). */
export const CabinSeats: React.FC<{ blocks: SeatBlock[]; fabric?: string; cover?: string; castShadow?: boolean }> = ({ blocks, fabric = '#2E3946', cover = '#EDEFF1', castShadow = true }) => {
  const parts = useMemo(() => {
    const P = smoothSeatParts();
    const weave = weaveBump(7, 60);
    const fine = weaveBump(9, 90);
    const M = {
      fabric: new THREE.MeshStandardMaterial({ color: fabric, roughness: 0.92, metalness: 0, bumpMap: weave, bumpScale: 0.6 }),
      shell: new THREE.MeshPhysicalMaterial({ color: '#D3D8DD', roughness: 0.45, clearcoat: 0.25, clearcoatRoughness: 0.4 }),
      tray: new THREE.MeshStandardMaterial({ color: '#C4CAD0', roughness: 0.5 }),
      screen: new THREE.MeshPhysicalMaterial({ color: '#0D1116', roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 }),
      cover: new THREE.MeshStandardMaterial({ color: cover, roughness: 0.88, bumpMap: fine, bumpScale: 0.4 }),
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
      arms.push(new THREE.Matrix4().makeTranslation(b.x + ((b.n - 1) / 2 + 1) * SEAT_PITCH_X, b.y, b.z));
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
  }, [blocks, fabric, cover]);
  return (
    <>
      {parts.map((p, i) => (
        <Instanced key={i} part={p} castShadow={castShadow && p.shadow} />
      ))}
    </>
  );
};

// =================================================================================================
// THE AISLE
// =================================================================================================
/** A curtain hanging in a doorway: `w` wide, `h` tall, gathered into soft vertical folds. */
const curtainGeometry = (w: number, h: number, folds: number) => {
  const g = new THREE.PlaneGeometry(w, h, Math.max(24, folds * 8), 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setZ(i, 0.035 * Math.sin(((x + w / 2) / w) * folds * Math.PI * 2));
  }
  g.computeVertexNormals();
  return g;
};

export type CabinAisleProps = {
  type?: keyof typeof CABIN_TYPES | CabinType;
  rows?: number;
  fabric?: string;
  cover?: string;
  /** the front bulkhead's doorway: a galley behind a half-drawn curtain ('galley'), or a plain wall */
  front?: 'galley' | 'wall';
  /** a bulkhead behind the camera (z = 0) */
  rear?: boolean;
  /** window shades part way down in some windows */
  shades?: boolean;
  /** atmospheric depth only (the far end is a real wall now): [near, far] or false */
  haze?: [number, number] | false;
  seatShadows?: boolean;
};

export const CabinAisle: React.FC<CabinAisleProps> = ({ type = 'narrow', rows = 24, fabric, cover, front = 'galley', rear = true, shades = true, haze = [10, 70], seatShadows = false }) => {
  const C = useMemo(() => cabinLayout(type, rows), [type, rows]);
  const len = C.len;
  const built = useMemo(() => {
    const sec = sectionShape(C);
    // the shell's side walls only (an ExtrudeGeometry's group 0 is its end caps: the bulkheads replace them)
    const ext = new THREE.ExtrudeGeometry(sec, { depth: len, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -len);
    const sideGroup = ext.groups[1];
    const shell = new THREE.BufferGeometry();
    for (const name of Object.keys(ext.attributes)) {
      const a = ext.getAttribute(name) as THREE.BufferAttribute;
      shell.setAttribute(name, new THREE.BufferAttribute((a.array as Float32Array).slice(sideGroup.start * a.itemSize, (sideGroup.start + sideGroup.count) * a.itemSize), a.itemSize));
    }
    // the front bulkhead, with a doorway in each aisle
    const fs = sectionShape(C);
    if (front === 'galley') {
      for (const ax of C.aisles) {
        const p = new THREE.Path();
        p.moveTo(ax - C.door.w / 2, 0);
        p.lineTo(ax - C.door.w / 2, C.door.h);
        p.lineTo(ax + C.door.w / 2, C.door.h);
        p.lineTo(ax + C.door.w / 2, 0);
        p.closePath();
        fs.holes.push(p);
      }
    }
    const frontWall = new THREE.ShapeGeometry(fs, 24).translate(0, 0, -len);
    const rearWall = new THREE.ShapeGeometry(sectionShape(C), 24).rotateY(Math.PI);
    // seats
    const seatBlocks: SeatBlock[] = [];
    for (let i = 0; i < rows; i++) for (const b of C.blocks) seatBlocks.push({ n: b.n, x: b.x, y: 0, z: C.rowZ(i) });
    // bins, in 1.6 m doors, smooth edges
    const bins: THREE.BufferGeometry[] = [];
    const handles: THREE.BufferGeometry[] = [];
    for (const [x0, x1, y0] of C.bins)
      for (let z = -0.6; z > -len + 1.4; z -= 1.62) {
        bins.push(smoothBox(x1 - x0, 0.46, 1.58, 0.06).translate((x0 + x1) / 2, y0 + 0.23, z - 0.8));
        // a latch on each door face that looks onto an aisle (not the face against the wall)
        for (const [fx, s] of [
          [x0, -1],
          [x1, 1],
        ] as const)
          if (Math.abs(fx) < C.halfW - 0.05) handles.push(smoothBox(0.014, 0.026, 0.2, 0.006).translate(fx + s * 0.004, y0 + 0.075, z - 0.8));
      }
    // cove light strips along the bins' undersides and the ceiling
    const coves: THREE.BufferGeometry[] = [];
    for (const [x0, x1, y0] of C.bins) {
      const xs = x0 < 0 && x1 > 0 ? [x0 + 0.03, x1 - 0.03] : [Math.abs(x0) < Math.abs(x1) ? x0 - 0.03 : x1 + 0.03];
      for (const cx of xs) coves.push(new THREE.BoxGeometry(0.05, 0.015, len - 2).translate(cx, y0 - 0.01, -len / 2));
    }
    for (const ax of C.aisles) coves.push(new THREE.BoxGeometry(0.18, 0.015, len - 1).translate(ax, C.ceil - 0.015, -len / 2));
    // cove uplights: a strip of light along the top of every aisle-facing bin edge, shining up,
    // so the ceiling gets the soft wash of a real cabin's indirect lighting
    const uplights: V3[] = [];
    for (const [x0, x1, y0] of C.bins)
      for (const [fx, s] of [
        [x0, -1],
        [x1, 1],
      ] as const)
        if (Math.abs(fx) < C.halfW - 0.05) uplights.push([fx + s * 0.03, y0 + 0.47, -len / 2]);
    // windows: glass (lit by the sky) in a rounded surround, some shades down
    const glass: THREE.BufferGeometry[] = [];
    const rims: THREE.BufferGeometry[] = [];
    const shadeG: THREE.BufferGeometry[] = [];
    const g0 = panel(0.25, 0.37, 0.03, 0.1, 0.01);
    const r0 = panel(0.36, 0.49, 0.03, 0.15, 0.012);
    const wy = 1.12 + 0.12 * (C.ceil - 2.15);
    const wall = wallAt(C, wy);
    let k = 0;
    for (let z = -1.0; z > -len + 0.8; z -= 0.53, k++) {
      for (const s of [-1, 1]) {
        const place = (g: THREE.BufferGeometry, inset: number) =>
          g
            .clone()
            .rotateY((s * Math.PI) / 2)
            .rotateZ(Math.atan2(-s * wall.dx, wall.dy))
            .translate(s * (wall.x - inset), wy, z);
        glass.push(place(g0, 0.03));
        rims.push(place(r0, 0.018));
        const down = shades ? [0, 0, 0.55, 0, 1, 0, 0.3, 0, 0, 0.8][(k * 3 + (s > 0 ? 5 : 0)) % 10] : 0;
        if (down > 0) {
          const hh = 0.37 * down;
          shadeG.push(
            panel(0.255, hh, 0.008, 0.02, 0.003)
              .translate(0, 0.185 - hh / 2, 0)
              .rotateY((s * Math.PI) / 2)
              .rotateZ(Math.atan2(-s * wall.dx, wall.dy))
              .translate(s * (wall.x - 0.047), wy, z),
          );
        }
      }
    }
    return {
      shell,
      frontWall,
      rearWall,
      seatBlocks,
      uplights,
      bins: merge(bins),
      handles: merge(handles),
      coves: merge(coves),
      glass: merge(glass),
      rims: merge(rims),
      shades: shadeG.length ? merge(shadeG) : null,
    };
  }, [C, len, rows, front, shades]);
  const mats = useMemo(() => {
    const grain = bumpNoise(41, 256, 20, 6);
    return {
      wall: new THREE.MeshStandardMaterial({ color: '#DADDE1', roughness: 0.85, side: THREE.BackSide, bumpMap: grain, bumpScale: 0.25 }),
      bulkhead: new THREE.MeshStandardMaterial({ color: '#D5D9DD', roughness: 0.8, bumpMap: grain, bumpScale: 0.25 }),
      carpet: surfaceMaterial('carpet', C.halfW * 2, len),
      bins: new THREE.MeshPhysicalMaterial({ color: '#E4E7EA', roughness: 0.5, clearcoat: 0.2 }),
      handle: new THREE.MeshStandardMaterial({ color: '#6A7179', roughness: 0.45, metalness: 0.3 }),
      cove: new THREE.MeshStandardMaterial({ color: '#E9EAEB', emissive: '#FFF6EA', emissiveIntensity: 0.6 }),
      glass: new THREE.MeshStandardMaterial({ color: '#CFE6FF', emissive: '#BFE0FF', emissiveIntensity: 1.1, roughness: 0.2 }),
      rim: new THREE.MeshStandardMaterial({ color: '#ECEEF0', roughness: 0.6 }),
      shade: new THREE.MeshStandardMaterial({ color: '#E8EAEC', roughness: 0.8 }),
    };
  }, [C, len]);
  // aisle downlights: warm light on the seats every 6 m, dimmer the lower the cabin. They point
  // down (spots, not point lights), so the ceiling near a lamp never blows out: it is lit by the
  // soft fill and the cove strips, as a real cabin's indirect lighting does
  const lamps: V3[] = [];
  for (let z = -4; z > -len; z -= 6) for (const ax of C.aisles) lamps.push([ax, C.ceil - 0.42, z]);
  const lampPower = 4.2 * Math.min(1, ((C.ceil - 1.1) / 1.4) ** 2);
  const coveGlow = 6;
  return (
    <>
      {haze ? <fog attach="fog" args={['#E9ECEF', haze[0], haze[1]]} /> : null}
      <KeyLight pos={[-8, 30, -10]} target={[0, 0, -len / 2]} intensity={0.0001} span={1} fill={0.9} sky="#FFFFFF" ground="#B9BEC4" />
      {lamps.map((p, i) => (
        <DownLight key={i} at={p} intensity={lampPower} />
      ))}
      {built.uplights.map((p, i) => (
        <rectAreaLight key={`u${i}`} position={p} rotation={[Math.PI / 2, 0, 0]} width={0.06} height={len - 2} intensity={coveGlow} color="#FFF4E6" />
      ))}
      <mesh geometry={built.shell} material={mats.wall} receiveShadow />
      <mesh geometry={built.frontWall} material={mats.bulkhead} receiveShadow />
      {rear ? <mesh geometry={built.rearWall} material={mats.bulkhead} /> : null}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, -len / 2]} material={mats.carpet} receiveShadow>
        <planeGeometry args={[C.halfW * 2, len]} />
      </mesh>
      <CabinSeats blocks={built.seatBlocks} fabric={fabric} cover={cover} castShadow={seatShadows} />
      <mesh geometry={built.bins} material={mats.bins} />
      <mesh geometry={built.handles} material={mats.handle} />
      <mesh geometry={built.coves} material={mats.cove} />
      <mesh geometry={built.rims} material={mats.rim} />
      <mesh geometry={built.glass} material={mats.glass} />
      {built.shades ? <mesh geometry={built.shades} material={mats.shade} /> : null}
      {front === 'galley' ? C.aisles.map((ax, i) => <GalleyDoorway key={i} x={ax} z={-len} door={C.door} flip={ax > 0 || (C.aisles.length === 1 ? false : i > 0)} />) : null}
    </>
  );
};

/** The doorway through the front bulkhead: jambs, a curtain drawn part way across, and the galley
 *  beyond it (stowed carts under a counter, ovens, warm work light). */
/** A spot light at `at` aimed straight down (its target is added to the scene with it). */
const DownLight: React.FC<{ at: V3; intensity: number; angle?: number; color?: string }> = ({ at, intensity, angle = 1.15, color = '#FFF5E8' }) => {
  const target = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(at[0], 0, at[2]);
    return o;
  }, [at[0], at[2]]);
  return (
    <>
      <primitive object={target} />
      <spotLight position={at} target={target} angle={angle} penumbra={1} intensity={intensity} decay={2} distance={0} color={color} />
    </>
  );
};

const GalleyDoorway: React.FC<{ x: number; z: number; door: { w: number; h: number }; flip?: boolean }> = ({ x, z, door, flip }) => {
  const g = useMemo(() => {
    const w = door.w;
    return {
      jamb: smoothBox(0.06, door.h + 0.06, 0.12, 0.02),
      head: smoothBox(w + 0.12, 0.06, 0.12, 0.02),
      curtain: curtainGeometry(w * 0.6, door.h - 0.06, 5),
      rail: new THREE.CylinderGeometry(0.008, 0.008, w + 0.04, 12).rotateZ(Math.PI / 2),
      cartFront: panel(0.3, 0.92, 0.02, 0.02, 0.006),
      counter: smoothSlab(2.4, 0.6, 0.04, { corner: 0.02, edge: 0.012 }),
      oven: panel(0.42, 0.36, 0.03, 0.02, 0.008),
      handle: smoothBox(0.22, 0.02, 0.025, 0.008),
    };
  }, [door]);
  const m = useMemo(() => {
    const brush = brushedBump(13, [2, 6]);
    return {
      trim: new THREE.MeshStandardMaterial({ color: '#C9CED4', roughness: 0.4, metalness: 0.3 }),
      curtain: new THREE.MeshStandardMaterial({ color: '#33415C', roughness: 0.9, side: THREE.DoubleSide, bumpMap: weaveBump(5, 24), bumpScale: 0.5 }),
      metal: new THREE.MeshStandardMaterial({ color: '#BAC0C7', roughness: 0.34, metalness: 0.85, bumpMap: brush, bumpScale: 0.25 }),
      dark: new THREE.MeshStandardMaterial({ color: '#2F3439', roughness: 0.5, metalness: 0.3 }),
      wall: new THREE.MeshStandardMaterial({ color: '#C4C9CE', roughness: 0.7 }),
      floor: new THREE.MeshStandardMaterial({ color: '#5E646B', roughness: 0.8 }),
    };
  }, []);
  const s = flip ? -1 : 1;
  const D = 1.5; // galley depth
  return (
    <group position={[x, 0, z]}>
      {[-1, 1].map((k) => (
        <mesh key={k} geometry={g.jamb} material={m.trim} position={[k * (door.w / 2 + 0.03), (door.h + 0.06) / 2, 0.02]} />
      ))}
      <mesh geometry={g.head} material={m.trim} position={[0, door.h + 0.03, 0.02]} />
      <mesh geometry={g.rail} material={m.trim} position={[0, door.h - 0.02, 0.06]} />
      {/* the curtain, drawn from one side across 60% of the opening */}
      <mesh geometry={g.curtain} material={m.curtain} position={[s * (-door.w / 2 + door.w * 0.3), (door.h - 0.06) / 2 + 0.01, 0.06]} castShadow />
      {/* the galley */}
      <group position={[0, 0, -D]}>
        <mesh position={[0, 0.002, D / 2]} rotation={[-Math.PI / 2, 0, 0]} material={m.floor}>
          <planeGeometry args={[3, D]} />
        </mesh>
        <mesh position={[0, 1.2, 0]} material={m.wall}>
          <planeGeometry args={[3, 2.4]} />
        </mesh>
        {[-0.96, -0.64, -0.32, 0, 0.32, 0.64, 0.96].map((cx, i) => (
          <mesh key={i} geometry={g.cartFront} material={m.metal} position={[cx, 0.5, 0.34]} />
        ))}
        <mesh geometry={g.counter} material={m.dark} position={[0, 1.0, 0.3]} />
        {[-0.5, 0, 0.5].map((cx, i) => (
          <group key={i} position={[cx, 1.42, 0.05]}>
            <mesh geometry={g.oven} material={m.metal} />
            <mesh geometry={g.handle} material={m.dark} position={[0, 0.12, 0.03]} />
          </group>
        ))}
        <mesh position={[0, 1.95, 0.25]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.6, 0.12]} />
          <meshBasicMaterial color={new THREE.Color(2.2, 2.0, 1.7)} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
        <pointLight position={[0, 1.9, 0.6]} intensity={2.2} decay={2} distance={0} color="#FFE9CC" />
      </group>
    </group>
  );
};

// =================================================================================================
// THE WINDOW SEAT — seat back with screen and tray table, the cabin wall with its window
// =================================================================================================
/** Tray table down: its top surface height and size (short-31's TABLE). */
export const TRAY_TABLE = { top: 0.72, width: 0.46, depth: 0.34, cz: -0.04 } as const;

/** Seat-back screen: the moving map (no words; the plane symbol on a dotted route). */
export const mapScreen = () =>
  canvasTex(880, 520, (x) => {
    const W = 880;
    const H = 520;
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0E4E9A');
    g.addColorStop(1, '#2484D4');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    x.fillStyle = '#B9C3CC';
    x.beginPath();
    x.moveTo(0, H * 0.62);
    x.bezierCurveTo(W * 0.2, H * 0.5, W * 0.3, H * 0.8, W * 0.45, H * 0.7);
    x.bezierCurveTo(W * 0.55, H * 0.64, W * 0.6, H, W * 0.6, H);
    x.lineTo(0, H);
    x.fill();
    x.strokeStyle = '#FFFFFF';
    x.lineWidth = 6;
    x.setLineDash([4, 16]);
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(W * 0.12, H * 0.78);
    x.quadraticCurveTo(W * 0.5, H * 0.18, W * 0.9, H * 0.5);
    x.stroke();
    x.setLineDash([]);
    x.fillStyle = '#FFCC00';
    x.beginPath();
    x.arc(W * 0.47, H * 0.38, 16, 0, Math.PI * 2);
    x.fill();
  });

/** The seat in front of a passenger: its back, the screen, and the tray table (down or stowed).
 *  Frame (as short-31): the passenger sits toward +z; the seat back is at z ≈ −0.28; the table's
 *  top is at y = TRAY_TABLE.top. Put your props on the table at y = TRAY_TABLE.top. */
export const SeatBackTray: React.FC<{ position?: V3; yaw?: number; tray?: 'down' | 'up'; screen?: THREE.Texture | null; color?: string; tableColor?: string }> = ({
  position = [0, 0, 0],
  yaw = 0,
  tray = 'down',
  screen,
  color = '#3E444C',
  tableColor = '#D5DADF',
}) => {
  const T = TRAY_TABLE;
  const g = useMemo(
    () => ({
      back: smoothBox(0.5, 0.9, 0.14, 0.055),
      recess: panel(0.44, 0.3, 0.008, 0.035, 0.003),
      bezel: panel(0.24, 0.15, 0.012, 0.012, 0.004),
      latch: smoothBox(0.05, 0.02, 0.02, 0.006),
      table: smoothSlab(T.width, T.depth, 0.022, { corner: 0.035, edge: 0.0095 }),
      stowed: panel(T.width - 0.03, 0.29, 0.02, 0.03, 0.008),
      arm: smoothBox(0.014, 0.03, 0.2, 0.006),
    }),
    [T],
  );
  const m = useMemo(() => {
    const grain = bumpNoise(5);
    return {
      back: new THREE.MeshStandardMaterial({ color, roughness: 0.62, bumpMap: grain, bumpScale: 0.6 }),
      recess: new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.85), roughness: 0.7, bumpMap: grain, bumpScale: 0.6 }),
      bezel: new THREE.MeshStandardMaterial({ color: '#101317', roughness: 0.15, metalness: 0.2 }),
      latch: new THREE.MeshStandardMaterial({ color: '#B9BEC4', roughness: 0.4, metalness: 0.3 }),
      table: new THREE.MeshStandardMaterial({ color: tableColor, roughness: 0.5, bumpMap: grain, bumpScale: 0.35 }),
      arm: new THREE.MeshStandardMaterial({ color: '#9CA3AB', roughness: 0.4, metalness: 0.4 }),
      screen: new THREE.MeshBasicMaterial({ map: screen ?? mapScreen(), toneMapped: false, color: '#D8D8D8' }),
    };
  }, [color, tableColor, screen]);
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh geometry={g.back} material={m.back} position={[0, 0.98, -0.28]} castShadow receiveShadow />
      {tray === 'down' ? <mesh geometry={g.recess} material={m.recess} position={[0, 0.92, -0.207]} receiveShadow /> : <mesh geometry={g.stowed} material={m.table} position={[0, 0.92, -0.2]} castShadow receiveShadow />}
      <mesh geometry={g.bezel} material={m.bezel} position={[0, 1.18, -0.205]} />
      {screen === null ? null : (
        <mesh position={[0, 1.18, -0.1985]} material={m.screen}>
          <planeGeometry args={[0.22, 0.13]} />
        </mesh>
      )}
      <mesh geometry={g.latch} material={m.latch} position={[0, 1.37, -0.205]} />
      {tray === 'down' ? (
        <>
          <mesh geometry={g.table} material={m.table} position={[0, T.top - 0.011, T.cz]} castShadow receiveShadow />
          {[-1, 1].map((k) => (
            <mesh key={k} geometry={g.arm} material={m.arm} position={[k * (T.width / 2 + 0.012), T.top - 0.02, -0.14]} castShadow />
          ))}
        </>
      ) : null}
    </group>
  );
};

/** The view outside at cruise: deep sky over haze, a cumulus deck far below. Wraps horizontally. */
export const cruiseView = () => {
  const r = rng(19);
  const W = 1024;
  const H = 512;
  return canvasTex(W, H, (x) => {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2C73C8');
    g.addColorStop(0.36, '#5E9DE0');
    g.addColorStop(0.5, '#BBD9F5');
    g.addColorStop(0.53, '#D8E8F6');
    g.addColorStop(0.6, '#9FC2E4');
    g.addColorStop(1, '#3E86CF');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    const puff = (cx: number, cy: number, rad: number, a: number) => {
      for (const off of [-W, 0, W]) {
        const rg = x.createRadialGradient(cx + off, cy, 0, cx + off, cy, rad);
        rg.addColorStop(0, `rgba(255,255,255,${a})`);
        rg.addColorStop(0.6, `rgba(244,248,252,${a * 0.6})`);
        rg.addColorStop(1, 'rgba(240,246,252,0)');
        x.fillStyle = rg;
        x.beginPath();
        x.ellipse(cx + off, cy, rad, rad * 0.42, 0, 0, Math.PI * 2);
        x.fill();
      }
    };
    for (let i = 0; i < 260; i++) {
      const v = r();
      puff(r() * W, H * (0.54 + 0.46 * v * v), 8 + 70 * v * v + r() * 10, 0.5 + 0.4 * r());
    }
  });
};

export type WindowSpec = { y: number; z: number; w: number; h: number; r: number };
/** short-31's window: centre height, z, size and corner radius (metres). */
export const WINDOW: WindowSpec = { y: 0.98, z: -0.12, w: 0.24, h: 0.34, r: 0.09 };

/** The cabin wall beside a window seat, on the passenger's left (port: the wall at x, facing +x),
 *  with the window cut out, a rounded reveal, the shade rolled up (or `shade` 0..1 drawn down),
 *  the outer pane, and the sky outside (`drift` slides the clouds, in texture widths). */
export const WindowWall: React.FC<{ x?: number; window?: WindowSpec; extent?: [number, number, number, number]; shade?: number; view?: THREE.Texture | 'cruise' | null; drift?: number; color?: string }> = ({
  x = -0.33,
  window: W = WINDOW,
  extent = [-1.2, 1.6, 0, 2.3],
  shade = 0,
  view = 'cruise',
  drift = 0,
  color = '#E4E7EA',
}) => {
  const g = useMemo(() => {
    // shape x = −world z, shape y = world y; rotateY(π/2) turns it to face +x
    const [zMin, zMax, y0, y1] = extent;
    const s = new THREE.Shape();
    s.moveTo(-zMax, y0);
    s.lineTo(-zMin, y0);
    s.lineTo(-zMin, y1);
    s.lineTo(-zMax, y1);
    s.closePath();
    const hx = -W.z;
    const hole = (grow: number) => {
      const p = new THREE.Path();
      const x0 = hx - W.w / 2 - grow;
      const x1 = hx + W.w / 2 + grow;
      const yb = W.y - W.h / 2 - grow;
      const yt = W.y + W.h / 2 + grow;
      const r = W.r + grow;
      p.moveTo(x0 + r, yb);
      p.lineTo(x1 - r, yb);
      p.absarc(x1 - r, yb + r, r, -Math.PI / 2, 0, false);
      p.lineTo(x1, yt - r);
      p.absarc(x1 - r, yt - r, r, 0, Math.PI / 2, false);
      p.lineTo(x0 + r, yt);
      p.absarc(x0 + r, yt - r, r, Math.PI / 2, Math.PI, false);
      p.lineTo(x0, yb + r);
      p.absarc(x0 + r, yb + r, r, Math.PI, (3 * Math.PI) / 2, false);
      return p;
    };
    s.holes.push(hole(0));
    const flat = new THREE.ShapeGeometry(s, 24).rotateY(Math.PI / 2);
    // the reveal: a short rounded tunnel from the wall out to the outer pane
    const ring = new THREE.Shape(hole(0.03).getPoints(48));
    ring.holes.push(hole(0));
    const reveal = creased(new THREE.ExtrudeGeometry(ring, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 5, curveSegments: 24 }), 50)
      .rotateY(Math.PI / 2)
      .translate(-0.1, 0, 0);
    return { flat, reveal };
  }, [W, extent]);
  const sky = useMemo(() => (view === 'cruise' ? cruiseView() : view), [view]);
  if (sky) sky.offset.x = drift;
  const shadeH = Math.max(0.02, W.h * shade);
  return (
    <group>
      <mesh geometry={g.flat} position={[x, 0, 0]} receiveShadow>
        <meshStandardMaterial color={color} roughness={0.82} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={g.reveal} position={[x, 0, 0]}>
        <meshStandardMaterial color="#F1F3F5" roughness={0.6} />
      </mesh>
      {/* the shade: rolled up into the reveal's top, or drawn down */}
      <mesh position={[x - 0.05, W.y + W.h / 2 - shadeH / 2, W.z]}>
        <boxGeometry args={[0.09, shadeH, W.w - 0.03]} />
        <meshStandardMaterial color="#EEF0F2" roughness={0.7} />
      </mesh>
      <mesh position={[x - 0.098, W.y, W.z]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[W.w + 0.02, W.h + 0.02]} />
        <meshPhysicalMaterial color="#DDEBF7" transparent opacity={0.1} roughness={0.05} />
      </mesh>
      {sky ? (
        <mesh position={[x - 60, -6, -10]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[220, 110]} />
          <meshBasicMaterial map={sky} toneMapped={false} fog={false} />
        </mesh>
      ) : null}
    </group>
  );
};

/** The whole window-seat close-up set (short-31's tray shot): the cabin wall and window on the
 *  left, the seat back with its tray table down, a soft window-side key light. Put the props on the
 *  table at y = TRAY_TABLE.top; pair with RENDER.closeup and a plain background colour. */
export const WindowSeat: React.FC<{ tray?: 'down' | 'up'; shade?: number; drift?: number; view?: THREE.Texture | 'cruise' | null; screen?: THREE.Texture | null; children?: React.ReactNode }> = ({
  tray = 'down',
  shade = 0,
  drift = 0,
  view = 'cruise',
  screen,
  children,
}) => (
  <>
    <KeyLight pos={[-2.0, 2.9, 0.9]} target={[0, 0.75, -0.05]} intensity={2.4} span={0.7} far={8} fill={0.75} sky="#F2F6FB" ground="#8D949C" bias={-0.0004} />
    <WindowWall shade={shade} drift={drift} view={view} />
    {/* the armrest along the wall */}
    <mesh geometry={ARMREST} position={[-0.3, 0.62, 0.2]} castShadow receiveShadow>
      <meshStandardMaterial color="#3E444C" roughness={0.6} />
    </mesh>
    <SeatBackTray tray={tray} screen={screen} />
    {children}
  </>
);
const ARMREST = smoothBox(0.05, 0.05, 0.6, 0.015);

// =================================================================================================
// THE GALLEY CART
// =================================================================================================
/** A full-size galley trolley (30 cm wide, 103 cm high, 81 cm long) in brushed aluminium, its
 *  length along z, origin on the floor under its centre. `load`: drinks on top, or bare. */
export const GalleyCart: React.FC<{ position: V3; yaw?: number; load?: 'drinks' | 'none' }> = ({ position, yaw = 0, load = 'drinks' }) => {
  const T = { w: 0.3, h: 1.03, l: 0.81 };
  const g = useMemo(
    () => ({
      body: smoothBox(T.w, T.h - 0.1, T.l, 0.02),
      top: smoothSlab(T.w + 0.02, T.l + 0.02, 0.025, { corner: 0.02, edge: 0.008 }),
      door: panel(T.w - 0.04, T.h - 0.22, 0.006, 0.012, 0.0025),
      latch: smoothBox(0.1, 0.025, 0.014, 0.006),
      caster: new THREE.CylinderGeometry(0.03, 0.03, 0.025, 20).rotateZ(Math.PI / 2),
      pedal: smoothBox(0.08, 0.015, 0.05, 0.005),
      can: lathe([[0.0, 0], [0.026, 0], [0.033, 0.008], [0.033, 0.11], [0.027, 0.12], [0.0, 0.12]], 40).rotateX(-Math.PI / 2),
      cups: lathe([[0.0, 0], [0.028, 0], [0.036, 0.16], [0.0, 0.16]], 40).rotateX(-Math.PI / 2),
    }),
    [],
  );
  const m = useMemo(() => {
    const brush = brushedBump(13, [2, 6]);
    return {
      body: new THREE.MeshStandardMaterial({ color: '#BAC0C7', roughness: 0.34, metalness: 0.85, bumpMap: brush, bumpScale: 0.25 }),
      door: new THREE.MeshStandardMaterial({ color: '#A9B0B8', roughness: 0.4, metalness: 0.8, bumpMap: brush, bumpScale: 0.25 }),
      dark: new THREE.MeshStandardMaterial({ color: '#2F3439', roughness: 0.55 }),
      rubber: new THREE.MeshStandardMaterial({ color: '#1E2124', roughness: 0.8 }),
      brake: new THREE.MeshStandardMaterial({ color: '#B3261E', roughness: 0.5 }),
      cups: new THREE.MeshPhysicalMaterial({ color: '#F6F9FC', transparent: true, opacity: 0.45, roughness: 0.1, clearcoat: 1, depthWrite: false }),
    };
  }, []);
  const canColors = ['#C9CED4', '#E9ECEF', '#C9CED4', '#2D5FA8', '#C9CED4', '#E9ECEF'];
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh geometry={g.body} material={m.body} position={[0, 0.05 + (T.h - 0.1) / 2, 0]} castShadow receiveShadow />
      {[1, -1].map((s) => (
        <group key={s}>
          <mesh geometry={g.door} material={m.door} position={[0, 0.05 + (T.h - 0.1) / 2, s * (T.l / 2 + 0.003)]} />
          <mesh geometry={g.latch} material={m.dark} position={[0, T.h - 0.17, s * (T.l / 2 + 0.01)]} castShadow />
        </group>
      ))}
      <mesh geometry={g.top} material={m.dark} position={[0, T.h - 0.04, 0]} castShadow receiveShadow />
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sz], i) => (
        <mesh key={i} geometry={g.caster} material={m.rubber} position={[sx * (T.w / 2 - 0.04), 0.03, sz * (T.l / 2 - 0.06)]} castShadow />
      ))}
      <mesh geometry={g.pedal} material={m.brake} position={[0, 0.03, T.l / 2 + 0.03]} />
      {load === 'drinks' ? (
        <>
          {canColors.map((col, i) => (
            <mesh key={i} geometry={g.can} position={[i % 2 ? 0.06 : -0.06, T.h - 0.027, -0.3 + Math.floor(i / 2) * 0.075]} castShadow receiveShadow>
              <meshStandardMaterial color={col} roughness={0.28} metalness={0.85} />
            </mesh>
          ))}
          <mesh geometry={g.cups} material={m.cups} position={[0.07, T.h - 0.027, 0.2]} castShadow />
        </>
      ) : null}
    </group>
  );
};
