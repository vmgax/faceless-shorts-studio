// REAL3D sets — places, not diagrams. Each set is a self-contained world in metres, built from
// three.js primitives in the clay look (matte, soft-edged, one accent). World frame as in
// lib/aero3d.tsx: X starboard, Y up, Z aft; the A380 mesh has its nose at z = 0.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { engineMounts } from '../../lib/aero3d';
import { DAY } from '../../brand';
import { boxAt, KeyLight } from './studio';
import { Airliner } from './airliner';
import { TowTractor, TrafficCone } from './ground';
import { A380GearReal } from './gear';
import { claddingTexture, concreteTextures, FloorReflection } from './hangar';

// Clay palette: near-white, three greys, the sign black, the one accent.
export const CLAY = {
  white: '#F4F5F7',
  light: '#D9DDE2',
  mid: '#A9B0B8',
  dark: '#5D646C',
  ink: DAY.black,
  accent: DAY.yellow,
  rubber: '#26292D',
  concrete: '#C9CDD1',
  apron: '#9EA5AD',
} as const;

const mat = (color: string, roughness = 0.75, metalness = 0) => ({ color, roughness, metalness });

// -----------------------------------------------------------------------------
// GROUND LEVEL under the A380 with its gear down (airliner frame, nose at z = 0).
// -----------------------------------------------------------------------------
export const A380_FLOOR = -6.9; // ground under the A380 with its gear down, metres

// The gear itself is gear.tsx (realistic, 2026-12-18); the tow tractor and cones are ground.tsx.

// -----------------------------------------------------------------------------
// SKY — the aircraft among puffy clay clouds, a textured deck far below.
// -----------------------------------------------------------------------------
export const SKY_BG: [number, string][] = [
  [0, '#2F78D0'],
  [0.55, '#6FAAEA'],
  [1, '#CFE4F8'],
];
export const SKY_FOG = '#C4DDF6';

export const SkySet: React.FC<{ frame: number }> = () => (
  // the sky and the clouds are StudioRender's backdrop (skyclouds.tsx); here, the light and the aircraft
  <>
    <KeyLight pos={[-160, 240, -120]} target={[0, 0, 36]} intensity={2.6} span={120} far={900} fill={0.7} sky="#D8E9FF" ground="#9FB6CC" />
    <Airliner />
  </>
);

// -----------------------------------------------------------------------------
// HANGAR — the aircraft inside under a truss roof, nose toward the camera; the doors behind its
// tail stand open onto a bright apron.
// -----------------------------------------------------------------------------
export const HANGAR = {
  floor: A380_FLOOR,
  doorZ: 94, // the door line, behind the tail (z = 72.7)
  halfW: 64,
  backZ: -70,
  doorTop: A380_FLOOR + 26,
  roof: A380_FLOOR + 31,
} as const;
export const HANGAR_BG: [number, string][] = [
  [0, '#7DB3EA'],
  [0.6, '#B6D6F5'],
  [1, '#E3EEF8'],
];
export const HANGAR_FOG = '#DCE8F4';

const trussGeometry = () => {
  const H = HANGAR;
  const parts: THREE.BufferGeometry[] = [];
  const bot = H.roof - 3.2;
  for (let z = H.backZ + 6; z < H.doorZ - 3; z += 9) {
    parts.push(boxAt(-H.halfW, H.roof - 0.5, z - 0.3, H.halfW, H.roof, z + 0.3)); // top chord
    parts.push(boxAt(-H.halfW, bot, z - 0.3, H.halfW, bot + 0.5, z + 0.3)); // bottom chord
    for (let x = -H.halfW; x < H.halfW; x += 4) {
      // diagonal between the chords (a Warren truss)
      const d = new THREE.BoxGeometry(0.22, Math.hypot(4, H.roof - bot), 0.22);
      const up = ((x / 4) & 1) === 0 ? 1 : -1;
      d.rotateZ(up * Math.atan2(4, H.roof - bot));
      d.translate(x + 2, (H.roof + bot) / 2, z);
      parts.push(d);
    }
  }
  // steel columns along both walls, one under each truss
  for (let z = H.backZ + 6; z < H.doorZ - 3; z += 9) {
    parts.push(boxAt(-H.halfW, H.floor, z - 0.35, -H.halfW + 0.9, bot + 0.5, z + 0.35));
    parts.push(boxAt(H.halfW - 0.9, H.floor, z - 0.35, H.halfW, bot + 0.5, z + 0.35));
  }
  // purlins running fore-aft between the trusses
  for (let x = -H.halfW; x <= H.halfW; x += 8) parts.push(boxAt(x - 0.15, H.roof - 0.35, H.backZ, x + 0.15, H.roof, H.doorZ - 3));
  return mergeGeometries(parts);
};

const lightGeometry = () => {
  const H = HANGAR;
  const parts: THREE.BufferGeometry[] = [];
  for (let z = H.backZ + 10.5; z < H.doorZ - 4; z += 9) {
    for (let x = -48; x <= 48; x += 24) parts.push(boxAt(x - 3, H.roof - 3.75, z - 0.6, x + 3, H.roof - 3.45, z + 0.6));
  }
  return mergeGeometries(parts);
};

const lightHousingGeometry = () => {
  const H = HANGAR;
  const parts: THREE.BufferGeometry[] = [];
  for (let z = H.backZ + 10.5; z < H.doorZ - 4; z += 9) {
    for (let x = -48; x <= 48; x += 24) parts.push(boxAt(x - 3.15, H.roof - 3.72, z - 0.75, x + 3.15, H.roof - 3.25, z + 0.75));
  }
  return mergeGeometries(parts);
};

// daylight: a translucent band high on the walls, and skylights in the roof between the purlins
const daylightGeometry = () => {
  const H = HANGAR;
  const parts: THREE.BufferGeometry[] = [];
  const y0 = H.roof - 8;
  const y1 = H.roof - 5.2;
  parts.push(boxAt(-H.halfW + 0.02, y0, H.backZ, -H.halfW + 0.06, y1, H.doorZ - 4));
  parts.push(boxAt(H.halfW - 0.06, y0, H.backZ, H.halfW - 0.02, y1, H.doorZ - 4));
  parts.push(boxAt(-H.halfW, y0, H.backZ + 0.02, H.halfW, y1, H.backZ + 0.06));
  for (let z = H.backZ + 10.5; z < H.doorZ - 8; z += 18) {
    for (const x of [-28, 4, 36]) parts.push(boxAt(x - 2.6, H.roof - 0.06, z - 3.6, x + 2.6, H.roof - 0.02, z + 3.6));
  }
  return mergeGeometries(parts);
};

const buildingsGeometry = () => {
  const parts: THREE.BufferGeometry[] = [];
  const add = (x: number, z: number, w: number, d: number, h: number) => {
    parts.push(boxAt(x - w / 2, A380_FLOOR, z - d / 2, x + w / 2, A380_FLOOR + h, z + d / 2));
    const vault = new THREE.CylinderGeometry(w / 2, w / 2, d, 40, 1, false, 0, Math.PI);
    vault.rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    vault.scale(1, 0.32, 1);
    vault.translate(x, A380_FLOOR + h, z);
    parts.push(vault);
  };
  add(-150, 430, 90, 70, 16);
  add(-30, 520, 120, 80, 20);
  add(130, 460, 100, 60, 14);
  add(240, 400, 70, 50, 12);
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
};

// black and yellow hazard stripes across the door threshold
const hazardGeometry = (color: 0 | 1) => {
  const H = HANGAR;
  const parts: THREE.BufferGeometry[] = [];
  const w = 1.2;
  let k = 0;
  for (let x = -H.halfW; x < H.halfW; x += w, k++) {
    if (k % 2 !== color) continue;
    const g = new THREE.PlaneGeometry(w, 1.6);
    g.rotateX(-Math.PI / 2);
    g.translate(x + w / 2, H.floor + 0.02, H.doorZ - 1.2);
    parts.push(g);
  }
  return mergeGeometries(parts);
};

export const HangarSet: React.FC = () => {
  const H = HANGAR;
  const truss = useMemo(trussGeometry, []);
  const lights = useMemo(lightGeometry, []);
  const buildings = useMemo(buildingsGeometry, []);
  const hazY = useMemo(() => hazardGeometry(0), []);
  const hazK = useMemo(() => hazardGeometry(1), []);
  const walls = useMemo(
    () =>
      mergeGeometries([
        boxAt(-H.halfW - 1, H.floor, H.backZ, -H.halfW, H.roof + 1, H.doorZ), // port wall
        boxAt(H.halfW, H.floor, H.backZ, H.halfW + 1, H.roof + 1, H.doorZ), // starboard wall
        boxAt(-H.halfW - 1, H.roof, H.backZ, H.halfW + 1, H.roof + 0.6, H.doorZ), // roof skin (also the walls' colour)
        boxAt(-H.halfW - 1, H.floor, H.backZ - 1, H.halfW + 1, H.roof + 1, H.backZ), // back wall
      ]),
    [H],
  );
  const header = useMemo(() => boxAt(-H.halfW - 1, H.doorTop, H.doorZ - 4, H.halfW + 1, H.roof + 1, H.doorZ), [H]);
  // door leaves slid open, stacked at each side of the opening
  const leaves = useMemo(
    () =>
      mergeGeometries(
        [-1, 1].flatMap((s) =>
          [0, 1, 2].map((k) => {
            const x0 = s * (H.halfW - 0.5 - k * 1.2);
            return boxAt(Math.min(x0, x0 - s * 10), H.floor, H.doorZ - 3.4 + k * 1.1, Math.max(x0, x0 - s * 10), H.doorTop, H.doorZ - 2.8 + k * 1.1);
          }),
        ),
      ),
    [H],
  );
  const cones: [number, number, number][] = [
    [9.5, H.floor, -12],
    [26, H.floor, 20],
  ];
  const housings = useMemo(lightHousingGeometry, []);
  const daylight = useMemo(daylightGeometry, []);
  const floorW = H.halfW * 2 + 2;
  const floorD = H.doorZ - H.backZ;
  const concrete = useMemo(() => {
    const c = concreteTextures();
    c.color.repeat.set(floorW / c.tile, floorD / c.tile);
    return c;
  }, [floorW, floorD]);
  const cladding = useMemo(() => {
    const t = claddingTexture();
    t.repeat.set(150, 1);
    return t;
  }, []);
  const lamps: [number, number, number][] = [
    [-24, H.roof - 5, 2],
    [24, H.roof - 5, 2],
    [-24, H.roof - 5, 44],
    [24, H.roof - 5, 44],
  ];
  return (
    <>
      <fog attach="fog" args={[HANGAR_FOG, 220, 1100]} />
      {/* the sun is outside, high behind the doors: it lights the apron and spills in a little */}
      <KeyLight pos={[60, 240, 420]} target={[0, H.floor, 60]} intensity={1.9} span={220} far={1000} fill={0.75} sky="#EEF4FB" ground="#8E959D" />
      {lamps.map((p, i) => (
        <pointLight key={i} position={p} intensity={500} decay={2} distance={0} color="#FFF8EE" />
      ))}
      {/* floors: polished concrete inside, apron outside */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, H.floor, (H.backZ + H.doorZ) / 2]} receiveShadow>
        <planeGeometry args={[floorW, floorD]} />
        <meshStandardMaterial color="#FFFFFF" roughness={0.6} metalness={0} map={concrete.color} />
      </mesh>
      <FloorReflection y={H.floor} w={floorW} d={floorD} cz={(H.backZ + H.doorZ) / 2} gloss={concrete.gloss} tile={concrete.tile} strength={0.22} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, H.floor - 0.01, H.doorZ + 800]} receiveShadow>
        <planeGeometry args={[3000, 1600]} />
        <meshStandardMaterial {...mat(CLAY.apron, 0.9)} />
      </mesh>
      {/* the yellow lead-in line under the nose wheel, out through the doors */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, H.floor + 0.015, 160]}>
        <planeGeometry args={[0.75, 460]} />
        <meshStandardMaterial {...mat(CLAY.ink, 0.7)} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, H.floor + 0.02, 160]}>
        <planeGeometry args={[0.45, 460]} />
        <meshStandardMaterial {...mat(CLAY.accent, 0.5)} />
      </mesh>
      {/* a white stop bar in front of the nose wheel */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, H.floor + 0.02, 2.5]}>
        <planeGeometry args={[6, 0.4]} />
        <meshStandardMaterial {...mat(CLAY.white, 0.6)} />
      </mesh>
      <mesh geometry={hazY}>
        <meshStandardMaterial {...mat(CLAY.accent, 0.6)} />
      </mesh>
      <mesh geometry={hazK}>
        <meshStandardMaterial {...mat(CLAY.ink, 0.7)} />
      </mesh>
      <mesh geometry={walls} castShadow receiveShadow>
        <meshStandardMaterial color="#FFFFFF" roughness={0.6} metalness={0.2} map={cladding} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={daylight}>
        <meshStandardMaterial color="#EAF1F8" emissive="#EEF4FA" emissiveIntensity={0.85} />
      </mesh>
      <mesh geometry={housings} castShadow>
        <meshStandardMaterial {...mat('#3E444B', 0.5, 0.4)} />
      </mesh>
      <mesh geometry={header} castShadow receiveShadow>
        <meshStandardMaterial {...mat(CLAY.mid, 0.8)} />
      </mesh>
      <mesh geometry={leaves} castShadow receiveShadow>
        <meshStandardMaterial {...mat(CLAY.white, 0.7)} />
      </mesh>
      <mesh geometry={truss} castShadow receiveShadow>
        <meshStandardMaterial {...mat(CLAY.dark, 0.6, 0.3)} />
      </mesh>
      <mesh geometry={lights}>
        <meshStandardMaterial color="#FFFFFF" emissive="#FFF9F0" emissiveIntensity={5} />
      </mesh>
      <mesh geometry={buildings} castShadow receiveShadow>
        <meshStandardMaterial {...mat('#C3CCD6', 0.85)} />
      </mesh>
      <group userData={{ envHide: true }}>
        <Airliner />
      </group>
      <group userData={{ envHide: true }}>
        <A380GearReal floor={A380_FLOOR} />
      </group>
      <TowTractor position={[0, H.floor, -0.5]} towTo={6.5} />
      {cones.map((p, i) => (
        <TrafficCone key={i} position={p} />
      ))}
    </>
  );
};

// Nacelle bottoms, for checking ground clearance in QA.
export const lowestEngineY = () => Math.min(...engineMounts().map((e) => e.y - 1.75));
