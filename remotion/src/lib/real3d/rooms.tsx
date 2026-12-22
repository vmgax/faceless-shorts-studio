// REAL3D SCENE KIT · rooms — an interior shell in one component (2026-12-22): floor, four walls
// (any left open for the camera, any with door or window openings), a ceiling with real light
// fittings, a baseboard and a soft key light. Shorts 26 (ops room), 28 (terminal ceiling), 29
// (baggage hall) and 31 (test lab) each built this by hand.
//
//   <Room w={11} d={10} h={3.5} floor="vinyl" walls="block" wallTint="#A9B3A9" lights="troffer"
//         open={['front']} holes={[{ wall: 'back', x: 0, y: 0, w: 1.6, h: 1.6 }]}>
//     ...the furniture...
//   </Room>
//   <StudioRender {...RENDER.interior} background={new THREE.Color('#1C2023')} />
//
// Frame: floor at y = 0, centred on `center` (x, z); the back wall at z = −d/2, the front wall at
// +d/2 (where the camera usually stands: leave it open). Light fittings are HDR emissive (they
// bloom with RENDER.interior) and the key light casts the soft shadows.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { KeyLight, V3 } from './studio';
import { SurfaceKind, surfaceMaterial } from './surfaces';
import { smoothSlab } from './shapes';

export type Wall = 'back' | 'front' | 'left' | 'right';
/** An opening in a wall: `x` from the wall's centre, left to right as seen from inside the room;
 *  `y` its sill (0 for a door), `w` × `h` its size. */
export type Hole = { wall: Wall; x: number; y: number; w: number; h: number };

export type RoomProps = {
  w: number;
  d: number;
  h: number;
  center?: [number, number];
  floor?: SurfaceKind;
  walls?: SurfaceKind;
  /** 'ceiling' (suspended tiles), 'plaster', or a plain colour */
  ceiling?: SurfaceKind | string;
  floorTint?: string;
  wallTint?: string;
  /** a different paint on the back wall (the one the camera faces) */
  backTint?: string;
  open?: (Wall | 'ceiling')[];
  holes?: Hole[];
  /** ceiling light fittings: 'troffer' 0.6 × 1.2 m panels, 'strip' long linear lights, 'can' round downlights */
  lights?: 'troffer' | 'strip' | 'can' | 'none';
  /** fittings across (x) and along (z) */
  grid?: [number, number];
  /** HDR brightness of the fittings */
  glow?: number;
  /** the ceiling's fake bounce light (0 = only what the lights give it) */
  bounce?: number;
  baseboard?: string | false;
  /** the shadow-casting key light; defaults to above the room's centre, a little toward the front */
  keyLight?: { pos?: V3; target?: V3; span?: number; intensity?: number; color?: string; fill?: number } | false;
  children?: React.ReactNode;
};

const WALL_ROT: Record<Wall, number> = { back: 0, front: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 };

/** A wall as a shape with its openings cut out; UVs in metres (so a material made with
 *  surfaceMaterial(kind, 1, 1) tiles at true scale). Lies in x–y facing +z, base at y = 0. */
const wallGeometry = (len: number, h: number, holes: Hole[]) => {
  const s = new THREE.Shape();
  s.moveTo(-len / 2, 0);
  s.lineTo(len / 2, 0);
  s.lineTo(len / 2, h);
  s.lineTo(-len / 2, h);
  s.closePath();
  for (const o of holes) {
    const p = new THREE.Path();
    const y0 = Math.max(0.001, o.y);
    p.moveTo(o.x - o.w / 2, y0);
    p.lineTo(o.x - o.w / 2, o.y + o.h);
    p.lineTo(o.x + o.w / 2, o.y + o.h);
    p.lineTo(o.x + o.w / 2, y0);
    p.closePath();
    s.holes.push(p);
  }
  return new THREE.ShapeGeometry(s);
};

export const Room: React.FC<RoomProps> = ({
  w,
  d,
  h,
  center = [0, 0],
  floor = 'vinyl',
  walls = 'plaster',
  ceiling = 'ceiling',
  floorTint,
  wallTint,
  backTint,
  open = [],
  holes = [],
  lights = 'troffer',
  grid,
  glow = 2.3,
  bounce = 0.28,
  baseboard = '#2E3330',
  keyLight,
  children,
}) => {
  const [cx, cz] = center;
  const wallDefs = useMemo(() => {
    const out: { wall: Wall; len: number; pos: V3; geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    (['back', 'front', 'left', 'right'] as Wall[]).forEach((wall) => {
      if (open.includes(wall)) return;
      const len = wall === 'back' || wall === 'front' ? w : d;
      const pos: V3 =
        wall === 'back' ? [cx, 0, cz - d / 2] : wall === 'front' ? [cx, 0, cz + d / 2] : wall === 'left' ? [cx - w / 2, 0, cz] : [cx + w / 2, 0, cz];
      const tint = wall === 'back' ? backTint ?? wallTint : wallTint;
      out.push({ wall, len, pos, geo: wallGeometry(len, h, holes.filter((o) => o.wall === wall)), mat: surfaceMaterial(walls, 1, 1, { tint }) });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, d, h, cx, cz, walls, wallTint, backTint, open.join(), JSON.stringify(holes)]);
  const floorMat = useMemo(() => surfaceMaterial(floor, w, d, { tint: floorTint }), [floor, w, d, floorTint]);
  const ceilMat = useMemo(() => {
    const kinds = ['lawn', 'concrete', 'asphalt', 'sand', 'terrazzo', 'vinyl', 'carpet', 'block', 'plaster', 'ceiling', 'polished'];
    // the ceiling only sees light bounced up off the floor and walls: fake that bounce with a
    // little self-light, or it renders as a dark grey lid
    if (kinds.includes(ceiling)) {
      const m = surfaceMaterial(ceiling as SurfaceKind, w, d);
      m.emissive.set('#FFFFFF');
      m.emissiveMap = m.map;
      m.emissiveIntensity = bounce;
      return m;
    }
    return new THREE.MeshStandardMaterial({ color: ceiling, roughness: 0.9, emissive: ceiling, emissiveIntensity: bounce });
  }, [ceiling, w, d, bounce]);
  // light fittings on a grid
  const [nx, nz] = grid ?? [Math.max(1, Math.round(w / 3)), Math.max(1, Math.round(d / 3))];
  const fittings = useMemo(() => {
    const out: V3[] = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push([cx - w / 2 + ((i + 0.5) * w) / nx, h, cz - d / 2 + ((j + 0.5) * d) / nz]);
    return out;
  }, [nx, nz, w, d, h, cx, cz]);
  const fit = useMemo(() => {
    // th: how far the trim hangs below the ceiling; the lens sits just under it
    if (lights === 'troffer') return { th: 0.03, lens: new THREE.PlaneGeometry(0.56, 1.16), trim: smoothSlab(0.62, 1.22, 0.03, { corner: 0.012, edge: 0.006 }) };
    if (lights === 'strip') return { th: 0.04, lens: new THREE.PlaneGeometry(0.14, Math.min(3.2, (d / nz) * 0.8)), trim: smoothSlab(0.2, Math.min(3.2, (d / nz) * 0.8) + 0.06, 0.04, { corner: 0.02, edge: 0.01 }) };
    if (lights === 'can') return { th: 0.024, lens: new THREE.CircleGeometry(0.09, 32), trim: new THREE.TorusGeometry(0.1, 0.012, 8, 32).rotateX(Math.PI / 2) };
    return null;
  }, [lights, d, nz]);
  const lensMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1.01, 1.03).multiplyScalar(glow), toneMapped: false, side: THREE.DoubleSide }), [glow]);
  const trimMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ECECEA', roughness: 0.45, metalness: 0.1 }), []);
  const k = keyLight === false ? null : keyLight ?? {};
  return (
    <>
      {k ? (
        <KeyLight
          pos={k.pos ?? [cx - w * 0.18, h * 1.4, cz + d * 0.3]}
          target={k.target ?? [cx, 0, cz - d * 0.1]}
          intensity={k.intensity ?? 1.3}
          color={k.color ?? '#FFF4E4'}
          span={k.span ?? Math.max(w, d) * 0.6}
          far={h * 6 + d}
          fill={k.fill ?? 0.42}
          sky="#EEF1F2"
          ground="#8E8B84"
          bias={-0.0002}
        />
      ) : null}
      <mesh position={[cx, 0, cz]} rotation={[-Math.PI / 2, 0, 0]} material={floorMat} receiveShadow>
        <planeGeometry args={[w, d]} />
      </mesh>
      {wallDefs.map((wd) => (
        <mesh key={wd.wall} geometry={wd.geo} material={wd.mat} position={wd.pos} rotation={[0, WALL_ROT[wd.wall], 0]} receiveShadow />
      ))}
      {baseboard
        ? wallDefs.map((wd) => (
            <group key={`b-${wd.wall}`} position={wd.pos} rotation={[0, WALL_ROT[wd.wall], 0]}>
              <mesh position={[0, 0.05, 0.008]}>
                <boxGeometry args={[wd.len, 0.1, 0.016]} />
                <meshStandardMaterial color={baseboard} roughness={0.55} />
              </mesh>
            </group>
          ))
        : null}
      {open.includes('ceiling') ? null : (
        <mesh position={[cx, h, cz]} rotation={[Math.PI / 2, 0, 0]} material={ceilMat}>
          <planeGeometry args={[w, d]} />
        </mesh>
      )}
      {fit && !open.includes('ceiling')
        ? fittings.map((p, i) => (
            <group key={i} position={p}>
              <mesh geometry={fit.trim} material={trimMat} position={[0, -fit.th / 2, 0]} />
              <mesh geometry={fit.lens} material={lensMat} position={[0, -fit.th - 0.002, 0]} rotation={[Math.PI / 2, 0, 0]} />
            </group>
          ))
        : null}
      {children}
    </>
  );
};
