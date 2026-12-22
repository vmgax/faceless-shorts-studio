// REAL3D interiors: a fuselage CUTAWAY floating in the sky (the "X-ray" shot) and the CABIN
// AISLE seen from eye height.
// 2026-12-18 realism pass: the cutaway is now a slice of the realistic A380 (airliner.tsx): its
// real cross-section and skin (windows, panel lines), the cut showing skin, frame, insulation and
// lining, floor beams, A380 seating (3-4-3 main deck, 2-4-2 upper deck), curved overhead bins,
// cove lighting and LD3 containers in the hold. Both sets use the realistic seat (seat.tsx).
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxAt, KeyLight, roundBox, V3 } from './studio';
import { SKY_FOG } from './sets';
import { A380_DOORS, A380_LEN, A380_WINDOWS, fusePoint, skinTexture } from './airliner';
import { SeatBlock, SeatRows } from './seat';

const mat = (color: string, roughness = 0.75, metalness = 0) => ({ color, roughness, metalness });
const flat = (g: THREE.BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  if (n.getAttribute('uv')) n.deleteAttribute('uv');
  return n;
};
const merge = (gs: THREE.BufferGeometry[]) => {
  const out = mergeGeometries(gs.map(flat));
  if (!out) throw new Error('mergeGeometries failed (attribute mismatch)');
  return out;
};

// -----------------------------------------------------------------------------
// SECTION — a slice of the A380 barrel between the doors, centred on station Z0.
// -----------------------------------------------------------------------------
const Z0 = 41.2; // real fuselage station at the slice's centre (clear of every door)
export const SECTION = {
  len: 8.4,
  lining: 0.2, // skin to interior lining, m (frames and insulation live in between)
  upper: 1.45, // upper-deck floor (top), m: its windows sit at +2.5 as on the aircraft
  main: -1.45, // main-deck floor: windows at −0.4
  mainCeil: 0.98,
  holdCeil: -1.84,
  cargo: -3.5, // cargo floor
} as const;
const SEG = 192;

/** The barrel's cross-section: outer points and outward normals; th runs from the crown. */
const profile = (() => {
  const pts: THREE.Vector2[] = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= SEG; j++) {
    fusePoint(Z0, (j / SEG) * Math.PI * 2, p);
    pts.push(new THREE.Vector2(p.x, p.y));
  }
  const nor = pts.map((_, j) => {
    const a = pts[(j + SEG - 1) % SEG];
    const b = pts[(j + 1) % SEG];
    return new THREE.Vector2(b.y - a.y, -(b.x - a.x)).normalize(); // outward (th runs clockwise seen from −z)
  });
  return { pts, nor };
})();
const inset = (d: number) => profile.pts.map((p, j) => p.clone().addScaledVector(profile.nor[j], -d));

/** Half-width inside the lining at height y. */
const innerHalf = (y: number) => {
  const q = inset(SECTION.lining);
  let best = 0;
  for (let j = 0; j < SEG / 2; j++) {
    const a = q[j];
    const b = q[j + 1];
    if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) best = Math.max(best, a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  return best;
};

/** A loft of the section ring along z, normals out (sign +1) or in (−1), with skin UVs. */
function ringLoft(pts: THREE.Vector2[], sign: number, z0: number, z1: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const z of [z0, z1]) {
    pts.forEach((p, j) => {
      pos.push(p.x, p.y, z);
      const n = profile.nor[j];
      nor.push(n.x * sign, n.y * sign, 0);
      uv.push((z + Z0) / A380_LEN, j / SEG);
    });
  }
  const R = pts.length;
  for (let j = 0; j < R - 1; j++) {
    if (sign > 0) idx.push(j, j + 1, R + j, j + 1, R + j + 1, R + j);
    else idx.push(j, R + j, j + 1, j + 1, R + j, R + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** A flat ring between two insets of the section at z, for the cut faces. */
function ringCap(dOut: number, dIn: number, z: number) {
  const outer = inset(dOut);
  const inner = inset(dIn);
  const pos: number[] = [];
  const idx: number[] = [];
  outer.forEach((p) => pos.push(p.x, p.y, z));
  inner.forEach((p) => pos.push(p.x, p.y, z));
  const R = outer.length;
  for (let j = 0; j < R - 1; j++) idx.push(j, j + 1, R + j, j + 1, R + j + 1, R + j);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A run of overhead bins: a profile (x, y) extruded along z. */
function binRun(shape: [number, number][], z0: number, z1: number) {
  const s = new THREE.Shape(shape.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: z1 - z0, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, z0);
  return g;
}

/** LD3 container skin: aluminium panels, stiffening ribs, rivet lines. One tile = 2 m. */
function ld3Texture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const x = c.getContext('2d')!;
  x.fillStyle = '#C3C8CD';
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8; i++) {
    const o = i * 64 + 30;
    x.fillStyle = '#D6DADE';
    x.fillRect(o, 0, 5, 512);
    x.fillStyle = '#9EA5AC';
    x.fillRect(o + 5, 0, 4, 512);
  }
  x.fillStyle = 'rgba(90,96,104,0.5)';
  for (let yv = 0; yv < 512; yv += 128) for (let xv = 0; xv < 512; xv += 9) x.fillRect(xv, yv + 2, 2, 2);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.5, 0.5);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const CUTAWAY_ANCHORS: Record<'upper' | 'main' | 'cargo' | 'hull', V3> = {
  upper: [1.6, SECTION.upper + 0.95, -SECTION.len / 2 + 0.75],
  main: [-2.2, SECTION.main + 0.85, -SECTION.len / 2 + 0.75],
  cargo: [-1.1, SECTION.cargo + 0.9, -SECTION.len / 2 + 0.3],
  hull: [-3.4, 1.6, -SECTION.len / 2],
};

export const CutawaySet: React.FC<{ frame: number; spin?: number }> = ({ spin = 0 }) => {
  const S = SECTION;
  const zA = -S.len / 2;
  const zB = S.len / 2;
  const G = useMemo(() => {
    const L = S.lining;
    const skin = ringLoft(profile.pts, 1, zA, zB);
    const lining = ringLoft(inset(L), -1, zA, zB);
    // the cut, outside in: skin, frame, lining; the insulation blanket set back in the frame bay
    const caps = {
      skin: merge([ringCap(0, 0.025, zA), ringCap(0, 0.025, zB)]),
      frame: merge([ringCap(0.025, L - 0.02, zA + 0.012), ringCap(0.025, L - 0.02, zB - 0.012)]),
      lining: merge([ringCap(L - 0.02, L + 0.012, zA), ringCap(L - 0.02, L + 0.012, zB)]),
    };
    const insulation = merge([ringCap(0.03, L - 0.03, zA + 0.09), ringCap(0.03, L - 0.03, zB - 0.09)]);

    // floors: panels, a beam under them at every frame (0.53 m), ceiling linings under the beams
    const floors: THREE.BufferGeometry[] = [];
    const carpet: THREE.BufferGeometry[] = [];
    const beams: THREE.BufferGeometry[] = [];
    const ceilings: THREE.BufferGeometry[] = [];
    const deck = (y: number, beamD: number, ceilY: number | null, carpeted: boolean) => {
      const w = innerHalf(y) + 0.02;
      (carpeted ? carpet : floors).push(boxAt(-w, y - 0.025, zA, w, y, zB));
      for (let z = zA + 0.06; z < zB; z += 0.53) {
        const wb = Math.min(innerHalf(y - 0.025), innerHalf(y - beamD)) + 0.05;
        beams.push(boxAt(-wb, y - 0.025 - beamD, z - 0.04, wb, y - 0.025, z + 0.04));
      }
      if (ceilY !== null) {
        const wc = innerHalf(ceilY) + 0.02;
        ceilings.push(boxAt(-wc, ceilY - 0.02, zA, wc, ceilY, zB));
      }
    };
    deck(S.upper, 0.32, S.mainCeil, true);
    deck(S.main, 0.34, S.holdCeil, true);
    deck(S.cargo, 0.22, null, false);
    beams.push(boxAt(-0.15, S.cargo - 0.6, zA, 0.15, S.cargo - 0.22, zB)); // keel beam

    // overhead bins: main deck outboard and centre, upper deck outboard; cove lights on top
    const bins: THREE.BufferGeometry[] = [];
    const cove: THREE.BufferGeometry[] = [];
    const seams: THREE.BufferGeometry[] = [];
    const z0 = zA + 0.03;
    const z1 = zB - 0.03;
    const mt = innerHalf(0.86);
    const mb = innerHalf(0.4);
    const ut = innerHalf(3.3);
    const ub = innerHalf(2.85);
    for (const s of [-1, 1]) {
      const side = (pts: [number, number][]) => pts.map(([x, y]) => [s * x, y] as [number, number]);
      bins.push(binRun(side([[mt - 0.04, 0.86], [mt - 0.66, 0.86], [mt - 0.7, 0.62], [mb - 0.62, 0.4], [mb - 0.04, 0.4]]), z0, z1));
      cove.push(boxAt(s * (mt - 0.72), 0.89, z0, s * (mt - 0.62), 0.92, z1));
      bins.push(binRun(side([[ut - 0.04, 3.3], [ut - 0.58, 3.3], [ub - 0.58, 2.85], [ub - 0.04, 2.85]]), z0, z1));
      cove.push(boxAt(s * (ut - 0.62), 3.33, z0, s * (ut - 0.52), 3.36, z1));
    }
    bins.push(binRun([[-0.82, 0.92], [0.82, 0.92], [0.86, 0.58], [0.7, 0.42], [-0.7, 0.42], [-0.86, 0.58]], z0, z1));
    for (let z = zA + 1.2; z < zB - 0.2; z += 1.6) {
      for (const s of [-1, 1]) {
        seams.push(boxAt(s * (mt - 0.74), 0.42, z - 0.006, s * (mb - 0.6), 0.84, z + 0.006));
        seams.push(boxAt(s * (ut - 0.6), 2.87, z - 0.006, s * (ub - 0.56), 3.28, z + 0.006));
      }
      seams.push(boxAt(-0.88, 0.44, z - 0.006, 0.88, 0.9, z + 0.006));
    }

    // window reveals on the lining, where the skin texture has windows
    const reveals: THREE.BufferGeometry[] = [];
    const W = A380_WINDOWS;
    const clear = (z: number, doors: number[]) => doors.every((d) => Math.abs(z - d) > 0.95);
    const q = inset(L + 0.004);
    const revealAt = (zr: number, y: number) => {
      const zl = zr - Z0;
      if (zl < zA + 0.15 || zl > zB - 0.15) return;
      for (const s of [-1, 1]) {
        let j = 0;
        let best = 1e9;
        q.forEach((p, k) => {
          if (Math.sign(p.x) === s && Math.abs(p.y - y) < best) {
            best = Math.abs(p.y - y);
            j = k;
          }
        });
        const n = profile.nor[j];
        const g = roundBox(0.22, 0.32, 0.01, 0.1);
        g.lookAt(new THREE.Vector3(-n.x, -n.y, 0));
        g.translate(q[j].x, q[j].y, zl);
        reveals.push(g);
      }
    };
    for (let z = 7.7; z <= 63; z += W.pitch) if (clear(z, A380_DOORS.main)) revealAt(z, W.mainY);
    for (let z = 13.2; z <= 57.5; z += W.pitch) if (clear(z, A380_DOORS.upper)) revealAt(z, W.upperY);

    // LD3 containers, two across, contoured side outboard
    const ld3: THREE.BufferGeometry[] = [];
    for (let z = zA + 0.12; z + 1.53 < zB; z += 1.6) {
      for (const s of [-1, 1]) {
        const xi = s * 0.03;
        const sh = new THREE.Shape(
          ([[xi, 0], [xi + s * 1.56, 0], [xi + s * 2.0, 0.55], [xi + s * 2.0, 1.62], [xi, 1.62]] as [number, number][]).map(([a, b]) => new THREE.Vector2(a, b)),
        );
        const g = new THREE.ExtrudeGeometry(sh, { depth: 1.53, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1 });
        g.translate(0, S.cargo + 0.02, z);
        ld3.push(g);
      }
    }
    return {
      skin,
      lining,
      caps,
      insulation,
      floors: merge(floors),
      carpet: merge(carpet),
      beams: merge(beams),
      ceilings: merge(ceilings),
      bins: merge(bins),
      seams: merge(seams),
      cove: merge(cove),
      reveals: merge(reveals),
      ld3: mergeGeometries(ld3)!,
    };
  }, [S, zA, zB]);

  const tex = useMemo(() => ({ skin: skinTexture(), ld3: ld3Texture() }), []);
  const seatBlocks = useMemo(() => {
    const out: SeatBlock[] = [];
    for (let z = zA + 0.55; z < zB - 0.35; z += 0.79) {
      out.push({ n: 3, x: -2.25, y: S.main, z }, { n: 4, x: 0, y: S.main, z }, { n: 3, x: 2.25, y: S.main, z });
      out.push({ n: 2, x: -2.12, y: S.upper, z }, { n: 4, x: 0, y: S.upper, z }, { n: 2, x: 2.12, y: S.upper, z });
    }
    return out;
  }, [S, zA, zB]);

  return (
    <>
      <fog attach="fog" args={[SKY_FOG, 120, 700]} />
      <KeyLight pos={[-40, 70, -60]} target={[0, 0, 0]} intensity={2.4} span={20} far={200} fill={0.75} sky="#E1EEFF" ground="#4C88CC" bias={-0.0002} />
      <group rotation={[0, spin, 0]}>
        {/* cabin and hold lights */}
        <pointLight position={[0, 0.6, -1.5]} intensity={7} decay={2} distance={0} color="#FFF4E4" />
        <pointLight position={[0, 3.4, -1.5]} intensity={6} decay={2} distance={0} color="#FFF4E4" />
        <pointLight position={[0, -2.1, -1.2]} intensity={4} decay={2} distance={0} color="#F4F1EA" />
        <mesh geometry={G.skin} castShadow receiveShadow>
          <meshPhysicalMaterial map={tex.skin} color="#FFFFFF" roughness={0.34} clearcoat={0.55} clearcoatRoughness={0.14} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.lining} receiveShadow>
          <meshStandardMaterial {...mat('#E9EBED', 0.7)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.caps.skin}>
          <meshStandardMaterial {...mat('#D9DEE3', 0.3, 0.8)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.caps.frame}>
          <meshStandardMaterial {...mat('#A7B39C', 0.55, 0.3)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.caps.lining}>
          <meshStandardMaterial {...mat('#F3F4F5', 0.6)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.insulation}>
          <meshStandardMaterial {...mat('#D4C9AE', 0.9)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.carpet} castShadow receiveShadow>
          <meshStandardMaterial {...mat('#4D5866', 0.95)} />
        </mesh>
        <mesh geometry={G.floors} castShadow receiveShadow>
          <meshStandardMaterial {...mat('#7E858D', 0.7, 0.3)} />
        </mesh>
        <mesh geometry={G.beams} castShadow receiveShadow>
          <meshStandardMaterial {...mat('#B8BEC5', 0.4, 0.7)} />
        </mesh>
        <mesh geometry={G.ceilings} receiveShadow>
          <meshStandardMaterial {...mat('#F1F2F3', 0.7)} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={G.bins} castShadow receiveShadow>
          <meshPhysicalMaterial {...mat('#EEF0F2', 0.45)} clearcoat={0.2} />
        </mesh>
        <mesh geometry={G.seams}>
          <meshStandardMaterial {...mat('#9AA1A8', 0.6)} />
        </mesh>
        <mesh geometry={G.cove}>
          <meshStandardMaterial color="#FFFFFF" emissive="#FFF3DF" emissiveIntensity={2.2} />
        </mesh>
        <mesh geometry={G.reveals}>
          <meshStandardMaterial color="#DDEBFA" emissive="#D2E6FB" emissiveIntensity={1.1} />
        </mesh>
        <mesh geometry={G.ld3} castShadow receiveShadow>
          <meshStandardMaterial map={tex.ld3} color="#FFFFFF" roughness={0.42} metalness={0.55} />
        </mesh>
        <SeatRows blocks={seatBlocks} />
      </group>
    </>
  );
};

// -----------------------------------------------------------------------------
// CABIN AISLE — eye height in the left aisle of a 3-4-3 main deck, looking forward.
// Local frame: floor at y = 0, x across, the cabin runs from z = 0 (behind the camera) to −LEN.
// -----------------------------------------------------------------------------
export const CABIN = { len: 46, halfW: 3.25, ceil: 2.5, aisleX: -1.35 } as const;

const cabinShell = () => {
  const C = CABIN;
  // interior cross-section: flat floor, walls curving in to a flat ceiling
  const s = new THREE.Shape();
  s.moveTo(-C.halfW, -0.2);
  s.lineTo(C.halfW, -0.2);
  s.bezierCurveTo(C.halfW + 0.3, 0.9, C.halfW + 0.1, 1.8, C.halfW - 0.55, C.ceil);
  s.lineTo(-C.halfW + 0.55, C.ceil);
  s.bezierCurveTo(-C.halfW - 0.1, 1.8, -C.halfW - 0.3, 0.9, -C.halfW, -0.2);
  const g = new THREE.ExtrudeGeometry(s, { depth: C.len, bevelEnabled: false, curveSegments: 24 });
  g.translate(0, 0, -C.len);
  return g;
};

/** Carpet: a dark blue-grey weave with a faint repeat pattern. One tile = 1 m. */
const carpetTexture = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  x.fillStyle = '#4A5563';
  x.fillRect(0, 0, 128, 128);
  let seed = 3;
  const r = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 2400; i++) {
    x.fillStyle = r() < 0.5 ? 'rgba(30,36,44,0.35)' : 'rgba(110,120,134,0.25)';
    x.fillRect(r() * 128, r() * 128, 1, 1);
  }
  x.strokeStyle = 'rgba(120,132,148,0.12)';
  x.lineWidth = 2;
  for (let k = 0; k < 4; k++) {
    x.beginPath();
    x.arc(k * 32 + 16, 64, 9, 0, Math.PI * 2);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
};

export const CabinSet: React.FC = () => {
  const C = CABIN;
  const shell = useMemo(cabinShell, []);
  const seatBlocks = useMemo(() => {
    const out: SeatBlock[] = [];
    for (let z = -3.6; z > -C.len + 2; z -= 0.79) {
      out.push({ n: 3, x: -2.3, y: 0, z }, { n: 4, x: 0, y: 0, z }, { n: 3, x: 2.3, y: 0, z });
    }
    return out;
  }, [C]);
  const bins = useMemo(() => {
    const out: THREE.BufferGeometry[] = [];
    const run = (x0: number, x1: number, y0: number) => {
      for (let z = -1; z > -C.len + 1; z -= 1.62) out.push(roundBox(x1 - x0, 0.46, 1.58, 0.07).translate((x0 + x1) / 2, y0 + 0.23, z - 0.8));
    };
    run(-3.2, -2.3, 1.8); // over the left block, against the wall
    run(-0.9, 0.9, 1.9); // centre block
    run(2.3, 3.2, 1.8); // right
    return merge(out);
  }, [C]);
  const lightStrips = useMemo(
    () => merge([boxAt(-1.45, C.ceil - 0.04, -C.len, -1.25, C.ceil - 0.02, 0), boxAt(1.25, C.ceil - 0.04, -C.len, 1.45, C.ceil - 0.02, 0)]),
    [C],
  );
  const windows = useMemo(() => {
    const glass: THREE.BufferGeometry[] = [];
    const shades: THREE.BufferGeometry[] = [];
    const base = roundBox(0.26, 0.38, 0.04, 0.1);
    let k = 0;
    for (let z = -2; z > -C.len + 1; z -= 0.53, k++) {
      for (const s of [-1, 1]) {
        const g = base.clone();
        g.rotateY((s * Math.PI) / 2);
        g.rotateZ(s * -0.18);
        g.translate(s * (C.halfW + 0.02), 1.4, z);
        glass.push(g);
        // some window shades pulled part way down
        const down = [0, 0, 0.55, 0, 1, 0, 0.3, 0, 0, 0.8][(k * 3 + (s > 0 ? 5 : 0)) % 10];
        if (down > 0) {
          const h = 0.38 * down;
          const sh = new THREE.BoxGeometry(0.27, h, 0.01);
          sh.rotateY((s * Math.PI) / 2);
          sh.rotateZ(s * -0.18);
          sh.translate(s * (C.halfW - 0.012), 1.4 + 0.19 - h / 2, z);
          shades.push(sh);
        }
      }
    }
    return { glass: merge(glass), shades: merge(shades) };
  }, [C]);
  const carpet = useMemo(() => {
    const t = carpetTexture();
    t.repeat.set(C.halfW * 2, C.len);
    return t;
  }, [C]);
  const lamps: [number, number, number][] = [];
  for (let z = -3; z > -C.len; z -= 7) for (const x of [-1.35, 1.35]) lamps.push([x, C.ceil - 0.3, z]);
  return (
    <>
      <fog attach="fog" args={['#E9ECEF', 8, 58]} />
      <KeyLight pos={[-8, 30, -10]} target={[0, 0, -20]} intensity={0.0001} span={1} fill={0.9} sky="#FFFFFF" ground="#B9BEC4" />
      {lamps.map((p, i) => (
        <pointLight key={i} position={p} intensity={5} decay={2} distance={0} color="#FFF5E8" />
      ))}
      <mesh geometry={shell} receiveShadow>
        <meshStandardMaterial {...mat('#DADDE1', 0.85)} side={THREE.BackSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, -C.len / 2]} receiveShadow>
        <planeGeometry args={[C.halfW * 2, C.len]} />
        <meshStandardMaterial map={carpet} color="#FFFFFF" roughness={0.95} />
      </mesh>
      <SeatRows blocks={seatBlocks} castShadow={false} />
      <mesh geometry={bins}>
        <meshPhysicalMaterial {...mat('#E4E7EA', 0.5)} clearcoat={0.2} />
      </mesh>
      <mesh geometry={lightStrips}>
        <meshStandardMaterial color="#E9EAEB" emissive="#FFF6EA" emissiveIntensity={0.6} />
      </mesh>
      {/* window glass: bright sky; a few shades part way down */}
      <mesh geometry={windows.glass}>
        <meshStandardMaterial color="#CFE6FF" emissive="#BFE0FF" emissiveIntensity={1.1} />
      </mesh>
      <mesh geometry={windows.shades}>
        <meshStandardMaterial {...mat('#E8EAEC', 0.8)} />
      </mesh>
    </>
  );
};
