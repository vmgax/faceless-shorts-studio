// REAL3D SCENE KIT · cessna — the general-aviation hero aircraft (2026-12-22: promoted from
// short-28, which keeps its own copy so its render can't change). A 1950s Cessna 172 (the
// straight-tail, fastback model of the 1958–59 record flight),
// built the real3d way (lib/real3d/airliner.tsx's header): a lofted fuselage from traced top, keel
// and half-width profiles, NACA-section wing, tailplane and fin, lathed spinner and belly tank,
// spring-steel main gear, a canvas skin with the glass, the doors and the panel lines.
// House livery (brand §4): white fuselage, black fin with the yellow stripe, light grey wings,
// dark glass. No registration, no logos, nobody visible inside.
//
// Model frame: metres, spinner tip at z = 0, +z aft, +x starboard, y up, y = 0 on the thrust line.
// The tyres touch the ground at y = CESSNA.ground. Published figures for the 1956–59 Cessna 172:
// length 26 ft 11 in (8.2 m), span 36 ft (10.97 m), height 8 ft 6 in (2.6 m). In-between shapes are
// traced by eye from side and top views: close, not certified.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { curve, lathe, liftingSurface, mirrorX, paint, Sec, std } from './airliner';
import { wheelParts } from './ground';
import { roundBox, V3 } from './studio';
import { DAY } from '../../brand';

export const CESSNA = {
  len: 8.2,
  span: 10.97,
  ground: -1.2,
  /** the starboard door's sill, where the winch line and the hose come up (model frame) */
  door: [0.56, -0.38, 2.5] as V3,
  /** where the hose plugs in: the belly tank's starboard side */
  fill: [0.36, -0.62, 2.55] as V3,
  /** the winch arm's tip above the door */
  winch: [0.74, 0.5, 2.5] as V3,
  mainWheel: [1.14, -1.0, 2.72] as V3,
  noseWheel: [0, -1.03, 0.98] as V3,
  /** cable pick-up points for the museum shot: the wing roots and the tail */
  hang: [[-1.6, 1.2, 2.7], [1.6, 1.2, 2.7], [0, 0.42, 7.0]] as V3[],
} as const;

// ---- fuselage profiles -------------------------------------------------------------------------
const TOP = curve([[0.2, 0.24], [0.4, 0.31], [1.25, 0.42], [1.45, 0.46], [2.12, 1.0], [2.3, 1.03], [3.55, 1.02], [4.1, 0.9], [4.9, 0.7], [6.5, 0.47], [8.0, 0.32]]);
const KEEL = curve([[0.2, -0.26], [0.4, -0.38], [1.25, -0.52], [2.2, -0.56], [3.4, -0.56], [4.6, -0.45], [6.5, -0.15], [8.0, 0.1]]);
const HALF = curve([[0.2, 0.3], [0.4, 0.41], [1.25, 0.5], [2.2, 0.54], [3.4, 0.53], [4.6, 0.38], [6.5, 0.17], [8.0, 0.04]]);
/** how square the section is: the cowl is rounded, the cabin boxy, the tailcone an oval */
const SQUARE = curve([[0.2, 0.55], [1.25, 0.5], [2.3, 0.36], [3.6, 0.38], [5.0, 0.55], [8.0, 0.8]]);

const SEG = 48;
const SKIN = { y0: -0.75, y1: 1.3 };
const skinUV = (z: number, y: number): [number, number] => [z / CESSNA.len, (y - SKIN.y0) / (SKIN.y1 - SKIN.y0)];

function fuselage() {
  const zs: number[] = [];
  for (let z = 0.2; z < 8.0; z += z < 2.4 ? 0.05 : 0.1) zs.push(z);
  zs.push(8.0);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const sgnpow = (v: number, e: number) => Math.sign(v) * Math.pow(Math.abs(v), e);
  zs.forEach((z) => {
    const top = TOP(z);
    const keel = KEEL(z);
    const cy = (top + keel) / 2;
    const hh = (top - keel) / 2;
    const hw = HALF(z);
    const e = SQUARE(z);
    for (let j = 0; j <= SEG; j++) {
      const th = (j / SEG) * Math.PI * 2;
      const x = hw * sgnpow(Math.cos(th), e);
      const y = cy + hh * sgnpow(Math.sin(th), e);
      pos.push(x, y, z);
      uv.push(...skinUV(z, y));
    }
  });
  const R = SEG + 1;
  for (let k = 0; k < zs.length - 1; k++)
    for (let j = 0; j < SEG; j++) {
      const A = k * R + j;
      const B = (k + 1) * R + j;
      idx.push(A, A + 1, B, B, A + 1, B + 1);
    }
  // close the nose (behind the spinner) and the tail
  const cap = (k: number, z: number, flip: boolean) => {
    const c = pos.length / 3;
    pos.push(0, (TOP(z) + KEEL(z)) / 2, z);
    uv.push(...skinUV(z, 0));
    for (let j = 0; j < SEG; j++) {
      if (flip) idx.push(c, k * R + j, k * R + j + 1);
      else idx.push(c, k * R + j + 1, k * R + j);
    }
  };
  cap(0, 0.2, false);
  cap(zs.length - 1, 8.0, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The skin, drawn as a side view (z across, y up): white paint, dark glass, doors, panel lines. */
function skinTexture() {
  const W = 2048;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const px = (z: number) => (z / CESSNA.len) * W;
  const py = (y: number) => (1 - (y - SKIN.y0) / (SKIN.y1 - SKIN.y0)) * H;
  const poly = (pts: [number, number][]) => {
    x.beginPath();
    pts.forEach(([z, y], i) => (i ? x.lineTo(px(z), py(y)) : x.moveTo(px(z), py(y))));
    x.closePath();
  };
  x.fillStyle = '#F3F4F2';
  x.fillRect(0, 0, W, H);
  // a faint weathering gradient along the belly
  const g = x.createLinearGradient(0, py(-0.2), 0, py(-0.6));
  g.addColorStop(0, 'rgba(120,124,128,0)');
  g.addColorStop(1, 'rgba(120,124,128,0.16)');
  x.fillStyle = g;
  x.fillRect(0, py(-0.2), W, H);
  // glass: the windshield (it wraps over the top), the door window, the rear side window
  x.fillStyle = '#14181D';
  poly([[1.5, 0.5], [2.1, 1.3], [2.16, 1.3], [2.16, 0.5]]);
  x.fill();
  poly([[2.24, 0.47], [2.24, 0.93], [3.02, 0.93], [3.02, 0.47]]);
  x.fill();
  poly([[3.1, 0.47], [3.1, 0.92], [3.6, 0.9], [3.95, 0.72], [3.95, 0.5]]);
  x.fill();
  // glass highlights
  x.fillStyle = 'rgba(150,180,210,0.16)';
  poly([[2.3, 0.75], [2.3, 0.9], [2.96, 0.9], [2.96, 0.82]]);
  x.fill();
  // the window frames
  x.strokeStyle = '#B9BEC4';
  x.lineWidth = 5;
  poly([[2.24, 0.47], [2.24, 0.93], [3.02, 0.93], [3.02, 0.47]]);
  x.stroke();
  poly([[3.1, 0.47], [3.1, 0.92], [3.6, 0.9], [3.95, 0.72], [3.95, 0.5]]);
  x.stroke();
  // door, cowl and skin panel lines
  x.strokeStyle = 'rgba(70,76,84,0.55)';
  x.lineWidth = 2.5;
  poly([[2.2, -0.46], [2.2, 0.98], [3.06, 0.98], [3.06, -0.46]]);
  x.stroke();
  const line = (z0: number, y0: number, z1: number, y1: number) => {
    x.beginPath();
    x.moveTo(px(z0), py(y0));
    x.lineTo(px(z1), py(y1));
    x.stroke();
  };
  x.strokeStyle = 'rgba(70,76,84,0.38)';
  x.lineWidth = 2;
  line(1.27, -0.6, 1.27, 0.5); // firewall
  line(0.4, 0.05, 1.27, 0.05); // cowl split
  [4.2, 4.9, 5.6, 6.3, 7.0].forEach((z) => line(z, -0.6, z, 1.0)); // tailcone frames
  line(4.0, 0.2, 7.9, 0.22); // a stringer
  // rivet rows on the cowl
  x.fillStyle = 'rgba(70,76,84,0.4)';
  for (let z = 0.45; z < 1.25; z += 0.06) {
    x.fillRect(px(z), py(0.07), 2, 2);
    x.fillRect(px(z), py(-0.3), 2, 2);
  }
  // exhaust stain
  const st = x.createLinearGradient(px(1.0), 0, px(2.6), 0);
  st.addColorStop(0, 'rgba(60,60,60,0.3)');
  st.addColorStop(1, 'rgba(60,60,60,0)');
  x.fillStyle = st;
  x.fillRect(px(1.0), py(-0.42), px(1.6), py(-0.6) - py(-0.42));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The fin's side view: black, with the yellow stripe up its leading edge and along its top. */
function finTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = DAY.black;
  x.fillRect(0, 0, 256, 256);
  x.fillStyle = DAY.yellow;
  x.fillRect(0, 0, 34, 256); // u = chord: the leading edge
  x.fillRect(0, 0, 256, 30); // v = height: the top
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---- wing, tail -----------------------------------------------------------------------------------
const WING_Y = 1.04;
const DIH = Math.tan((1.73 * Math.PI) / 180);
const wingSecs = (): Sec[] => {
  const s: Sec[] = [];
  const st = (span: number, le: number, chord: number, t = 0.12): Sec => ({ span, le, chord, base: WING_Y + span * DIH, t, m: 0.02, twist: (0.026 * (1 - span / 5.485)) });
  s.push(st(0, 1.93, 1.63), st(0.55, 1.93, 1.63), st(2.55, 1.93, 1.63));
  for (let k = 1; k <= 6; k++) {
    const u = k / 6;
    s.push(st(2.55 + u * 2.83, 1.93 + u * 0.12, 1.63 - u * 0.5));
  }
  // a rounded tip
  s.push(st(5.44, 2.1, 1.02, 0.1), st(5.485, 2.22, 0.78, 0.07));
  return s;
};
const tailSecs = (): Sec[] => [
  { span: 0, le: 6.82, chord: 1.32, base: 0.3, t: 0.09, m: 0, twist: 0 },
  { span: 0.3, le: 6.86, chord: 1.28, base: 0.3, t: 0.09, m: 0, twist: 0 },
  { span: 1.6, le: 7.14, chord: 0.86, base: 0.3, t: 0.08, m: 0, twist: 0 },
  { span: 1.72, le: 7.24, chord: 0.68, base: 0.3, t: 0.06, m: 0, twist: 0 },
];
// the early straight fin: nearly upright leading edge, a squared top with a rounded corner
const FIN_BASE = 0.3;
const FIN_TOP = 1.5;
const finSecs = (): Sec[] => [
  { span: FIN_BASE, le: 6.55, chord: 1.6, base: 0, t: 0.07, m: 0, twist: 0 },
  { span: 0.6, le: 6.78, chord: 1.38, base: 0, t: 0.08, m: 0, twist: 0 },
  { span: 1.2, le: 7.0, chord: 1.14, base: 0, t: 0.08, m: 0, twist: 0 },
  { span: 1.34, le: 7.06, chord: 1.06, base: 0, t: 0.07, m: 0, twist: 0 },
  { span: FIN_TOP, le: 7.16, chord: 0.9, base: 0, t: 0.05, m: 0, twist: 0 },
];

/** a streamlined strut or gear leg between two points */
const strut = (a: V3, b: V3, w: number, tk: number) => {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(0.5, 0.5, len, 20, 1);
  g.scale(tk, 1, w); // thin across, long along the airflow (z)
  const dir = B.clone().sub(A).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  g.applyQuaternion(q);
  const m = A.clone().add(B).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
};

function build() {
  const wing = liftingSurface(wingSecs(), false, (S, c) => [c, S.span / 5.5]);
  const tail = liftingSurface(tailSecs(), false, (S, c) => [c, S.span / 1.8]);
  const fin = liftingSurface(finSecs(), true, (S, c) => [c, (S.span - FIN_BASE) / (FIN_TOP - FIN_BASE)]);
  const blade = (() => {
    // one propeller blade: a twisted, tapered slab, root at the hub
    const g = new THREE.BoxGeometry(0.15, 0.92, 0.022, 1, 10, 1);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 0.46; // 0 at the root
      const u = y / 0.92;
      const wide = 0.55 + 0.75 * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.08)) * (1 - 0.45 * u);
      const tw = 0.95 - 0.7 * u; // pitch washes out toward the tip
      const x = p.getX(i) * wide;
      const z = p.getZ(i) * (1.6 - u);
      p.setXYZ(i, x * Math.cos(tw) - z * Math.sin(tw), y + 0.05, x * Math.sin(tw) + z * Math.cos(tw));
    }
    g.computeVertexNormals();
    return g;
  })();
  const main = wheelParts(0.2, 0.15);
  const nose = wheelParts(0.17, 0.13);
  return {
    fuse: fuselage(),
    wing,
    wingP: { surface: mirrorX(wing.surface), cap: mirrorX(wing.cap) },
    tail,
    tailP: { surface: mirrorX(tail.surface), cap: mirrorX(tail.cap) },
    fin,
    spinner: lathe([[0.001, 0], [0.06, 0.03], [0.11, 0.09], [0.145, 0.17], [0.16, 0.25], [0.16, 0.29]], 40),
    backplate: lathe([[0.16, 0.29], [0.17, 0.3], [0.17, 0.33], [0.001, 0.33]], 40),
    blade,
    disc: new THREE.CircleGeometry(0.97, 64),
    // cooling inlets either side of the spinner, and the lower air scoop
    inlet: roundBox(0.2, 0.15, 0.06, 0.05),
    scoop: roundBox(0.2, 0.09, 0.06, 0.03),
    exhaust: new THREE.CylinderGeometry(0.032, 0.032, 0.26, 16).rotateX(1.1),
    strutS: strut([0.5, -0.42, 2.62], [2.6, WING_Y + 2.6 * DIH - 0.07, 2.62], 0.17, 0.055),
    legS: strut([0.3, -0.5, 2.74], [1.07, -0.99, 2.72], 0.15, 0.04),
    axle: new THREE.CylinderGeometry(0.03, 0.03, 0.16, 12).rotateZ(Math.PI / 2),
    noseLeg: new THREE.CylinderGeometry(0.035, 0.035, 0.62, 16),
    noseFork: roundBox(0.05, 0.3, 0.07, 0.02),
    main,
    nose,
    // the belly tank the record flight carried: a long pod under the cabin
    tank: lathe([[0.001, 0], [0.12, 0.04], [0.2, 0.16], [0.235, 0.4], [0.24, 1.3], [0.22, 1.6], [0.14, 1.82], [0.001, 1.9]], 40),
    doorHole: roundBox(0.84, 1.36, 0.02, 0.05),
    sill: roundBox(0.07, 0.04, 0.86, 0.015),
    winchArm: strut([0.5, 0.72, 2.5], [0.76, 0.52, 2.5], 0.05, 0.05),
    winchDrum: new THREE.CylinderGeometry(0.05, 0.05, 0.09, 20).rotateX(Math.PI / 2),
    beacon: new THREE.SphereGeometry(0.035, 16, 12),
  };
}

export type CessnaProps = {
  position?: V3;
  /** pitch (nose up, radians), bank (right wing down), yaw */
  pitch?: number;
  bank?: number;
  yaw?: number;
  /** propeller angle in radians and how blurred it reads: 1 = a disc at cruise rpm, 0 = two blades */
  propAngle?: number;
  propBlur?: number;
  /** wheel rotation, radians */
  wheelSpin?: number;
  /** the starboard door: 0 shut, 1 swung open */
  door?: number;
  /** the winch arm above the door (the refuelling shots) */
  winch?: boolean;
  /** 0 = the nose wheel off the ground (the oleo hangs), 1 = on it */
  shadows?: boolean;
};

export const Cessna: React.FC<CessnaProps> = ({ position = [0, 0, 0], pitch = 0, bank = 0, yaw = 0, propAngle = 0, propBlur = 1, wheelSpin = 0, door = 0, winch = false, shadows = true }) => {
  const G = useMemo(build, []);
  const M = useMemo(() => {
    const skin = skinTexture();
    return {
      skin: paint('#FFFFFF', skin, 0.36),
      wing: paint('#D9DEE4', undefined, 0.4),
      fin: paint('#FFFFFF', finTexture(), 0.36),
      black: paint(DAY.black, undefined, 0.36),
      white: paint('#F3F4F2', undefined, 0.36),
      metal: std('#C9CED4', 0.9, 0.32),
      steel: std('#8E959D', 0.85, 0.42),
      rubber: std('#1B1C1E', 0, 0.9),
      dark: std('#0E1114', 0, 0.6),
      glass: std('#14181D', 0.2, 0.12),
      blade: std('#2A2D31', 0.5, 0.45),
      disc: new THREE.MeshBasicMaterial({ color: '#C8CCD2', transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
      red: new THREE.MeshStandardMaterial({ color: '#B3261E', emissive: '#B3261E', emissiveIntensity: 0.6, roughness: 0.4 }),
    };
  }, []);
  M.disc.opacity = 0.11 * propBlur;
  const sh = { castShadow: shadows, receiveShadow: shadows };
  const wheel = (parts: ReturnType<typeof wheelParts>, p: V3, key: string) => (
    <group key={key} position={p} rotation={[wheelSpin, 0, 0]}>
      <mesh geometry={parts.tyre} material={M.rubber} {...sh} />
      <mesh geometry={parts.rim} material={M.metal} {...sh} />
      <mesh geometry={parts.hub} material={M.steel} {...sh} />
    </group>
  );
  const mw = CESSNA.mainWheel;
  const nw = CESSNA.noseWheel;
  const bladeOpacity = 1 - 0.8 * propBlur;
  return (
    <group position={position} rotation={[pitch, yaw, -bank]} userData={{ envHide: true }}>
      <mesh geometry={G.fuse} material={M.skin} {...sh} />
      {[G.wing, G.wingP].map((w, i) => (
        <group key={i}>
          <mesh geometry={w.surface} material={M.wing} {...sh} />
          <mesh geometry={w.cap} material={M.wing} {...sh} />
        </group>
      ))}
      {[G.tail, G.tailP].map((w, i) => (
        <group key={i}>
          <mesh geometry={w.surface} material={M.wing} {...sh} />
          <mesh geometry={w.cap} material={M.wing} {...sh} />
        </group>
      ))}
      <mesh geometry={G.fin.surface} material={M.fin} {...sh} />
      <mesh geometry={G.fin.cap} material={M.black} {...sh} />
      <mesh geometry={G.beacon} material={M.red} position={[0, FIN_TOP + 0.03, 7.6]} />

      {/* the nose: spinner, propeller, cooling inlets, exhaust */}
      <mesh geometry={G.spinner} material={M.metal} {...sh} />
      <mesh geometry={G.backplate} material={M.metal} {...sh} />
      <group position={[0, 0, 0.2]} rotation={[0, 0, propAngle]}>
        {[0, Math.PI].map((a) => (
          <mesh key={a} geometry={G.blade} rotation={[0, 0, a]} castShadow={shadows && propBlur < 0.5}>
            <meshStandardMaterial color="#2A2D31" metalness={0.5} roughness={0.45} transparent={bladeOpacity < 1} opacity={bladeOpacity} />
          </mesh>
        ))}
      </group>
      {propBlur > 0.02 ? <mesh geometry={G.disc} material={M.disc} position={[0, 0, 0.2]} /> : null}
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={G.inlet} material={M.dark} position={[s * 0.2, 0.06, 0.2]} />
      ))}
      <mesh geometry={G.scoop} material={M.dark} position={[0, -0.2, 0.2]} />
      <mesh geometry={G.exhaust} material={M.steel} position={[0.2, -0.55, 1.05]} {...sh} />

      {/* wing struts, the gear */}
      {[1, -1].map((s) => (
        <group key={s} scale={[s, 1, 1]}>
          <mesh geometry={G.strutS} material={M.white} {...sh} />
          <mesh geometry={G.legS} material={M.white} {...sh} />
          <mesh geometry={G.axle} material={M.steel} position={[mw[0] - 0.06, mw[1], mw[2]]} {...sh} />
        </group>
      ))}
      {wheel(G.main, [mw[0], mw[1], mw[2]], 'mr')}
      {wheel(G.main, [-mw[0], mw[1], mw[2]], 'ml')}
      <mesh geometry={G.noseLeg} material={M.metal} position={[0, -0.72, 1.02]} rotation={[0.12, 0, 0]} {...sh} />
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={G.noseFork} material={M.white} position={[s * 0.09, -0.92, 0.99]} {...sh} />
      ))}
      {wheel(G.nose, [nw[0], nw[1], nw[2]], 'n')}

      {/* the belly tank */}
      <mesh geometry={G.tank} material={M.white} position={[0, -0.72, 1.75]} scale={[1.5, 1, 1]} {...sh} />

      {/* the starboard door: a dark doorway and the door swung forward on its hinge */}
      {door > 0.02 ? (
        <>
          <mesh geometry={G.doorHole} material={M.dark} position={[0.538, 0.25, 2.63]} rotation={[0, Math.PI / 2, 0]} />
          {/* the door itself is off, as on the record airplane (a folding door took its place): a sill plate */}
          <mesh geometry={G.sill} material={M.steel} position={[0.56, -0.44, 2.63]} {...sh} />
        </>
      ) : null}
      {winch ? (
        <>
          <mesh geometry={G.winchArm} material={M.steel} {...sh} />
          <mesh geometry={G.winchDrum} material={M.steel} position={[CESSNA.winch[0], CESSNA.winch[1], CESSNA.winch[2]]} {...sh} />
        </>
      ) : null}
    </group>
  );
};

/** A model-frame point in the world, for a Cessna at `pos` flying level toward −z. */
export const cessnaPoint = (pos: V3, p: V3): V3 => [pos[0] + p[0], pos[1] + p[1], pos[2] + p[2]];
