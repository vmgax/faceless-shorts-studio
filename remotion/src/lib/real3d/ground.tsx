// REAL3D — realistic ground equipment for the hangar and apron (2026-12-18): a conventional
// tow tractor with a towbar, and traffic cones. They replace the rounded "toy" tug and cones,
// which looked cartoony beside the realistic A380 (airliner.tsx).
// Metres. Tractor origin: on the ground at its centre; it is 6.9 m long along z, and its hitch
// end (+z) faces the aircraft's nose gear.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DAY } from '../../brand';
import { roundBox, V3 } from './studio';

const paint = (color: string, rough = 0.42) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3 });
const std = (color: string, metalness: number, roughness: number) => new THREE.MeshStandardMaterial({ color, metalness, roughness });

/** Black-and-yellow hazard chevrons, for bumpers. */
function hazardTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = DAY.yellow;
  x.fillRect(0, 0, 512, 64);
  x.fillStyle = DAY.black;
  for (let i = -2; i < 18; i++) {
    x.beginPath();
    x.moveTo(i * 40, 64);
    x.lineTo(i * 40 + 20, 64);
    x.lineTo(i * 40 + 20 + 40, 0);
    x.lineTo(i * 40 + 40, 0);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A tyre with rounded shoulders, a metal rim and hub; axle along x. */
export function wheelParts(r: number, w: number) {
  const hw = w / 2;
  const prof: [number, number][] = [
    [r * 0.62, -hw * 0.92],
    [r * 0.9, -hw],
    [r * 0.97, -hw * 0.9],
    [r, -hw * 0.6],
    [r, hw * 0.6],
    [r * 0.97, hw * 0.9],
    [r * 0.9, hw],
    [r * 0.62, hw * 0.92],
  ];
  const tyre = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)), 40).rotateZ(Math.PI / 2);
  // a dished wheel: flange lip at the tyre bead, a recessed web, a raised hub boss, both faces
  const half: [number, number][] = [
    [0, 0.31],
    [0.2, 0.31],
    [0.24, 0.25],
    [0.42, 0.2],
    [0.56, 0.3],
    [0.635, 0.42],
  ];
  const rimProf = [...half.map(([a, b]) => [a, -b] as [number, number]), ...half.slice().reverse().map(([a, b]) => [a, b] as [number, number])];
  const rim = new THREE.LatheGeometry(rimProf.map(([a, b]) => new THREE.Vector2(a * r, b * w)), 48).rotateZ(Math.PI / 2);
  // wheel bolts on both faces, and the hub cap
  const bolts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(r * 0.12, r * 0.14, w * 0.68, 20).rotateZ(Math.PI / 2)];
  for (let i = 0; i < 10; i++) {
    const t = (i / 10) * Math.PI * 2;
    for (const s of [-1, 1])
      bolts.push(new THREE.CylinderGeometry(r * 0.022, r * 0.022, w * 0.06, 8).rotateZ(Math.PI / 2).translate(s * w * 0.25, Math.cos(t) * r * 0.32, Math.sin(t) * r * 0.32));
  }
  const hub = mergeGeometries(bolts.map((g) => g.toNonIndexed()))!;
  return { tyre, rim, hub };
}

/** A side profile (z, y) extruded across x, centred, with small crisp bevels. */
function profileSlab(pts: [number, number][], width: number, bevel = 0.04) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2 });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2 - bevel, 0, 0);
  g.computeVertexNormals();
  return g;
}

export const TowTractor: React.FC<{ position: V3; towTo?: number }> = ({ position, towTo }) => {
  const P = useMemo(() => {
    const hazard = hazardTexture();
    return {
      body: profileSlab([[-3.3, 0.42], [3.3, 0.42], [3.3, 1.12], [3.0, 1.42], [-2.95, 1.42], [-3.3, 1.08]], 2.3),
      cabLower: roundBox(1.8, 0.36, 1.55, 0.04),
      roof: roundBox(1.98, 0.09, 1.72, 0.035),
      pillar: new THREE.BoxGeometry(0.08, 1.0, 0.08),
      glassFront: new THREE.PlaneGeometry(1.62, 0.92),
      glassSide: new THREE.PlaneGeometry(1.38, 0.92),
      bumper: new THREE.BoxGeometry(2.5, 0.34, 0.26),
      fender: roundBox(0.6, 0.08, 1.55, 0.025),
      strip: new THREE.BoxGeometry(0.03, 0.09, 6.2),
      lamp: roundBox(0.26, 0.15, 0.05, 0.02),
      beacon: new THREE.SphereGeometry(0.1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      beaconBase: new THREE.CylinderGeometry(0.1, 0.11, 0.06, 20),
      exhaust: new THREE.CylinderGeometry(0.045, 0.045, 1.1, 12),
      hitch: new THREE.BoxGeometry(0.4, 0.22, 0.35),
      wheel: wheelParts(0.62, 0.5),
      towWheel: wheelParts(0.2, 0.14),
      mats: {
        yellow: paint(DAY.yellow),
        black: std('#1E2124', 0.1, 0.75),
        rubber: std('#202225', 0, 0.92),
        rim: std('#B4BAC1', 0.8, 0.32),
        hub: std('#5E646B', 0.7, 0.4),
        glass: new THREE.MeshPhysicalMaterial({ color: '#1A2026', roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide }),
        hazard: new THREE.MeshStandardMaterial({ map: hazard, roughness: 0.55 }),
        lamp: new THREE.MeshStandardMaterial({ color: '#FFF7E6', emissive: '#FFF3D9', emissiveIntensity: 1.6 }),
        amber: new THREE.MeshStandardMaterial({ color: '#FFB000', emissive: '#FFA000', emissiveIntensity: 1.4, roughness: 0.3 }),
        steel: std('#41464C', 0.7, 0.4),
      },
    };
  }, []);
  const M = P.mats;
  const cast = { castShadow: true, receiveShadow: true };
  const [px, py, pz] = position;
  // the cab sits on the deck at the far (−z) end, offset to port
  const cab = { x: -0.25, y: 1.42, z: -2.25 };
  const gy = cab.y + 0.36;
  const wheels: [number, number][] = [-1.42, 1.42].flatMap((wx) => [-2.15, 2.15].map((wz) => [wx, wz] as [number, number]));
  // the towbar: an A-frame from the hitch to the nose-gear fitting
  const barEnd = towTo === undefined ? 7.4 : towTo - pz;
  const barStart = 3.5;
  const barLen = Math.hypot(barEnd - barStart, 0.35);
  const barYaw = Math.atan2(0.35, barEnd - barStart);
  return (
    <group position={[px, py, pz]}>
      <mesh geometry={P.body} material={M.yellow} {...cast} />
      {/* rubbing strips and fenders */}
      {[-1.16, 1.16].map((sx) => (
        <mesh key={`s${sx}`} geometry={P.strip} material={M.black} position={[sx, 0.88, 0]} {...cast} />
      ))}
      {wheels.map(([wx, wz]) => (
        <group key={`w${wx}${wz}`} position={[wx, 0.62, wz]}>
          <mesh geometry={P.wheel.tyre} material={M.rubber} {...cast} />
          <mesh geometry={P.wheel.rim} material={M.rim} {...cast} />
          <mesh geometry={P.wheel.hub} material={M.hub} />
          <mesh geometry={P.fender} material={M.black} position={[0, 0.72, 0]} {...cast} />
        </group>
      ))}
      {/* bumpers with hazard chevrons, headlamps, the hitch */}
      <mesh geometry={P.bumper} material={M.hazard} position={[0, 0.62, -3.44]} {...cast} />
      <mesh geometry={P.bumper} material={M.hazard} position={[0, 0.62, 3.44]} {...cast} />
      {[-0.8, 0.8].map((lx) => (
        <mesh key={`l${lx}`} geometry={P.lamp} material={M.lamp} position={[lx, 1.05, -3.31]} />
      ))}
      <mesh geometry={P.hitch} material={M.steel} position={[0, 0.55, 3.6]} {...cast} />
      {/* the cab */}
      <group position={[cab.x, 0, cab.z]}>
        <mesh geometry={P.cabLower} material={M.yellow} position={[0, cab.y + 0.18, 0]} {...cast} />
        {[-0.86, 0.86].flatMap((sx) =>
          [-0.73, 0.73].map((sz) => <mesh key={`p${sx}${sz}`} geometry={P.pillar} material={M.yellow} position={[sx, gy + 0.5, sz]} {...cast} />),
        )}
        <mesh geometry={P.roof} material={M.yellow} position={[0, gy + 1.04, 0]} {...cast} />
        <mesh geometry={P.glassFront} material={M.glass} position={[0, gy + 0.5, -0.74]} rotation={[0, Math.PI, 0]} />
        <mesh geometry={P.glassFront} material={M.glass} position={[0, gy + 0.5, 0.74]} />
        <mesh geometry={P.glassSide} material={M.glass} position={[-0.87, gy + 0.5, 0]} rotation={[0, -Math.PI / 2, 0]} />
        <mesh geometry={P.glassSide} material={M.glass} position={[0.87, gy + 0.5, 0]} rotation={[0, Math.PI / 2, 0]} />
        <mesh geometry={P.beaconBase} material={M.black} position={[0.55, gy + 1.11, 0.5]} />
        <mesh geometry={P.beacon} material={M.amber} position={[0.55, gy + 1.14, 0.5]} />
        <mesh geometry={P.exhaust} material={M.steel} position={[0.98, gy + 0.35, 0.72]} {...cast} />
      </group>
      {/* towbar */}
      {[-1, 1].map((side) => (
        <mesh
          key={`b${side}`}
          position={[side * 0.175, 0.56, (barStart + barEnd) / 2]}
          rotation={[Math.PI / 2, 0, side * barYaw]}
          material={M.steel}
          {...cast}
        >
          <cylinderGeometry args={[0.055, 0.055, barLen, 12]} />
        </mesh>
      ))}
      {[-0.24, 0.24].map((wx) => (
        <group key={`tw${wx}`} position={[wx, 0.2, barStart + 0.9]}>
          <mesh geometry={P.towWheel.tyre} material={M.rubber} castShadow />
          <mesh geometry={P.towWheel.rim} material={M.rim} />
        </group>
      ))}
    </group>
  );
};

/** A road traffic cone: orange, two retro-reflective bands, square black base. */
export const TrafficCone: React.FC<{ position: V3; scale?: number }> = ({ position, scale = 1 }) => {
  const P = useMemo(() => {
    const seg = (r0: number, r1: number, y0: number, y1: number) => new THREE.LatheGeometry([new THREE.Vector2(r0, y0), new THREE.Vector2(r1, y1)], 32);
    const r = (y: number) => 0.155 - (y - 0.04) * 0.17; // radius at height y
    const ys = [0.04, 0.3, 0.38, 0.5, 0.56, 0.72];
    return {
      base: roundBox(0.38, 0.04, 0.38, 0.015),
      parts: ys.slice(0, -1).map((y, i) => ({ g: seg(r(y), r(ys[i + 1]), y, ys[i + 1]), white: i === 1 || i === 3 })),
      orange: new THREE.MeshPhysicalMaterial({ color: '#EE5A1C', roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4 }),
      band: new THREE.MeshStandardMaterial({ color: '#EEF1F3', roughness: 0.3, metalness: 0.25 }),
      rubber: new THREE.MeshStandardMaterial({ color: '#202225', roughness: 0.9 }),
    };
  }, []);
  return (
    <group position={position} scale={scale}>
      <mesh geometry={P.base} material={P.rubber} position={[0, 0.02, 0]} castShadow receiveShadow />
      {P.parts.map((p, i) => (
        <mesh key={i} geometry={p.g} material={p.white ? P.band : P.orange} castShadow receiveShadow />
      ))}
    </group>
  );
};
