// REAL3D — realistic A380 landing gear (2026-12-18), replacing the cylinder-and-disc gear.
// Twin-wheel nose gear, two four-wheel wing gears and two six-wheel body gears, each with a
// painted main fitting, a chromed oleo slider, torque links, side and drag stays, a bogie beam,
// brakes and real tyres. In the airliner's frame (airliner.tsx): X starboard, Y up, nose at z = 0.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { wheelParts } from './ground';
import { fuseAt, wingY } from './airliner';

type G = THREE.BufferGeometry;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const flat = (g: G) => (g.index ? g.toNonIndexed() : g);
const merge = (gs: G[]) => {
  const m = mergeGeometries(gs.map(flat));
  if (!m) throw new Error('gear: merge failed');
  return m;
};

/** A round bar from a to b. */
const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 14) => {
  const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()));
  const m = a.clone().add(b).multiplyScalar(0.5);
  return g.translate(m.x, m.y, m.z);
};
/** A flat link (w wide across x, t thick) from a to b, in a plane of constant x. */
const link = (a: THREE.Vector3, b: THREE.Vector3, w: number, t: number) => {
  const g = new THREE.BoxGeometry(t, a.distanceTo(b) + w, w);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()));
  const m = a.clone().add(b).multiplyScalar(0.5);
  return g.translate(m.x, m.y, m.z);
};
const xCyl = (x0: number, x1: number, y: number, z: number, r: number, seg = 20) =>
  new THREE.CylinderGeometry(r, r, Math.abs(x1 - x0), seg).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y, z);
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

type Parts = { paint: G[]; chrome: G[]; dark: G[]; door: G[]; tyres: G[]; rims: G[]; hubs: G[]; lamps: G[] };

function addWheel(P: Parts, wheel: ReturnType<typeof wheelParts>, x: number, y: number, z: number, brake: number, side: number) {
  P.tyres.push(wheel.tyre.clone().translate(x, y, z));
  P.rims.push(wheel.rim.clone().translate(x, y, z));
  P.hubs.push(wheel.hub.clone().translate(x, y, z));
  // the brake pack sits inside the rim, on the beam side
  if (brake > 0) P.dark.push(xCyl(x - side * 0.05, x - side * 0.3, y, z, brake, 24));
}

/** A main gear: fitting from yTop, oleo, a bogie of `axles` axles, wheels either side. */
function mainGear(P: Parts, gx: number, gz: number, yTop: number, floor: number, axles: number, pitch: number, door: boolean) {
  const R = 0.71; // 1400×530R23 tyres
  const W = 0.53;
  const wheel = wheelParts(R, W);
  const ay = floor + R - 0.015; // a little tyre squash under load
  const side = Math.sign(gx) || 1; // outboard direction
  const yP = ay + 0.22; // bogie pivot
  const yS = ay + 1.25; // bottom of the main fitting, top of the chromed slider
  // main fitting, collar, slider, pivot
  P.paint.push(tube(V(gx, yTop, gz), V(gx, yS, gz), 0.27, 24));
  P.paint.push(tube(V(gx, yS + 0.08, gz), V(gx, yS - 0.06, gz), 0.32, 24));
  P.chrome.push(tube(V(gx, yS, gz), V(gx, yP + 0.1, gz), 0.175, 24));
  P.paint.push(xCyl(gx - 0.2, gx + 0.2, yP, gz, 0.2));
  // torque links, a V on the forward face
  const apex = V(gx, (yS + yP) / 2 + 0.05, gz - 0.6);
  P.paint.push(link(V(gx, yS - 0.02, gz - 0.24), apex, 0.12, 0.07));
  P.paint.push(link(apex, V(gx, yP + 0.16, gz - 0.18), 0.12, 0.07));
  P.dark.push(xCyl(gx - 0.07, gx + 0.07, apex.y, apex.z, 0.06));
  // bogie beam and axles
  const z0 = gz - ((axles - 1) / 2) * pitch;
  const z1 = gz + ((axles - 1) / 2) * pitch;
  P.paint.push(box(gx - 0.13, ay - 0.05, z0 - 0.3, gx + 0.13, ay + 0.24, z1 + 0.3));
  for (let a = 0; a < axles; a++) {
    const az = z0 + a * pitch;
    P.dark.push(xCyl(gx - 0.86, gx + 0.86, ay, az, 0.11));
    for (const s of [-1, 1]) addWheel(P, wheel, gx + s * 0.6, ay, az, 0.48, s);
  }
  // pitch trimmer: a slim actuator from the slider to the beam's front end
  P.dark.push(tube(V(gx, yS - 0.35, gz + 0.22), V(gx, ay + 0.24, z1 - 0.1), 0.06));
  // side stay (folding, two bars meeting at a knee) inboard and up into the structure
  const knee = V(gx - side * 1.15, yTop - 0.75, gz + 0.25);
  P.paint.push(tube(V(gx, yTop - 1.25, gz), knee, 0.1));
  P.paint.push(tube(knee, V(gx - side * 2.1, yTop + 0.3, gz + 0.35), 0.1));
  P.dark.push(tube(V(gx, yTop - 0.8, gz - 0.22), V(gx - side * 1.6, yTop + 0.2, gz - 0.3), 0.06));
  // drag stay, forward and up
  P.paint.push(tube(V(gx, yTop - 1.05, gz - 0.2), V(gx, yTop + 0.3, gz - 2.2), 0.12));
  // hydraulic and brake lines down the leg
  for (const dx of [0.24, 0.3]) P.dark.push(tube(V(gx + side * dx, yTop, gz + 0.12), V(gx + side * dx, yP + 0.1, gz + 0.12), 0.022, 6));
  // the leg door, outboard of the leg
  if (door) P.door.push(box(gx + side * 0.42, yS + 0.35, gz - 0.65, gx + side * 0.46, yTop, gz + 0.65));
}

function noseGear(P: Parts, floor: number) {
  const gz = 6.5;
  const R = 0.635; // 1270×455R22
  const wheel = wheelParts(R, 0.455);
  const ay = floor + R - 0.012;
  const yTop = fuseAt(gz).bot + 0.4;
  const yS = ay + 1.05;
  const yF = ay + 0.12;
  P.paint.push(tube(V(0, yTop, gz), V(0, yS, gz), 0.2, 24));
  P.dark.push(tube(V(0, yTop - 0.55, gz), V(0, yTop - 0.8, gz), 0.26, 24)); // steering collar
  P.paint.push(tube(V(0, yS + 0.06, gz), V(0, yS - 0.05, gz), 0.24, 24));
  P.chrome.push(tube(V(0, yS, gz), V(0, yF + 0.1, gz), 0.13, 24));
  P.paint.push(box(-0.16, yF - 0.18, gz - 0.16, 0.16, yF + 0.14, gz + 0.16)); // axle fitting
  P.dark.push(xCyl(-0.55, 0.55, ay, gz, 0.085));
  for (const s of [-1, 1]) addWheel(P, wheel, s * 0.33, ay, gz, 0, s);
  // torque links on the front
  const apex = V(0, (yS + yF) / 2, gz - 0.45);
  P.paint.push(link(V(0, yS - 0.02, gz - 0.17), apex, 0.1, 0.06));
  P.paint.push(link(apex, V(0, yF + 0.14, gz - 0.14), 0.1, 0.06));
  // drag brace forward into the nose, and its lock link
  P.paint.push(tube(V(0, yTop - 1.1, gz - 0.12), V(0, yTop + 0.2, gz - 2.0), 0.1));
  P.dark.push(tube(V(0.1, yTop - 0.7, gz - 0.15), V(0.1, yTop + 0.1, gz - 1.0), 0.045));
  // taxi and turn-off lights on a bracket on the leg
  P.dark.push(box(-0.32, yTop - 1.45, gz - 0.34, 0.32, yTop - 1.33, gz - 0.2));
  for (const lx of [-0.2, 0, 0.2]) {
    P.dark.push(new THREE.CylinderGeometry(0.08, 0.07, 0.1, 18).rotateX(Math.PI / 2).translate(lx, yTop - 1.39, gz - 0.36));
    P.lamps.push(new THREE.CircleGeometry(0.062, 18).rotateY(Math.PI).translate(lx, yTop - 1.39, gz - 0.412));
  }
  // the aft doors stand open, hanging either side of the bay
  const doorTop = fuseAt(gz + 1.6).bot + 0.05;
  for (const s of [-1, 1]) P.door.push(box(s * 0.6 - 0.02, doorTop - 1.15, gz + 0.55, s * 0.6 + 0.02, doorTop, gz + 2.7));
}

function buildGear(floor: number) {
  const P: Parts = { paint: [], chrome: [], dark: [], door: [], tyres: [], rims: [], hubs: [], lamps: [] };
  noseGear(P, floor);
  for (const s of [-1, 1]) {
    mainGear(P, s * 6.05, 36, wingY(6.05) - 0.35, floor, 2, 1.7, true); // wing gear, 4 wheels
    mainGear(P, s * 2.3, 39.6, -3.7, floor, 3, 1.6, false); // body gear, 6 wheels
  }
  const geo = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, merge(v as G[])])) as Record<keyof Parts, G>;
  const mats: Record<keyof Parts, THREE.Material> = {
    paint: new THREE.MeshPhysicalMaterial({ color: '#D5DADF', roughness: 0.38, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.3 }),
    door: new THREE.MeshPhysicalMaterial({ color: '#EEF1F3', roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.15 }),
    chrome: new THREE.MeshStandardMaterial({ color: '#EEF1F4', metalness: 1, roughness: 0.08 }),
    dark: new THREE.MeshStandardMaterial({ color: '#3A3F45', metalness: 0.55, roughness: 0.45 }),
    tyres: new THREE.MeshStandardMaterial({ color: '#1C1E21', metalness: 0, roughness: 0.88 }),
    rims: new THREE.MeshStandardMaterial({ color: '#C3C9CF', metalness: 0.85, roughness: 0.28 }),
    hubs: new THREE.MeshStandardMaterial({ color: '#656B72', metalness: 0.7, roughness: 0.4 }),
    lamps: new THREE.MeshStandardMaterial({ color: '#9AA3AC', emissive: '#FFF3DE', emissiveIntensity: 0.12, metalness: 0.9, roughness: 0.06 }),
  };
  return { geo, mats };
}

export const A380GearReal: React.FC<{ floor: number }> = ({ floor }) => {
  const { geo, mats } = useMemo(() => buildGear(floor), [floor]);
  return (
    <group>
      {(Object.keys(geo) as (keyof Parts)[]).map((k) => (
        <mesh key={k} geometry={geo[k]} material={mats[k]} castShadow={k !== 'lamps'} receiveShadow />
      ))}
    </group>
  );
};
