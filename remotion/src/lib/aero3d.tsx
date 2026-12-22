// 3D aviation kit (brand.md §4, since 2026-12-13). three.js meshes built from the SAME planform as
// aero.tsx, so a top-down orthographic camera shows the aircraft at exact true scale.
//
// World frame: metres. X = starboard, Y = up, Z = aft (the aircraft flies toward −Z).
// Seen from above with camera.up = (0, 0, −1), screen right = +X and screen down = +Z, the same
// as the 2D kit's top view.
//
// House-style, not measured (the shorts never quote these): fuselage height (taller than wide),
// wing dihedral, fin profile, engine pod taper. Planform, span and length are aero.tsx's, exact.
// Dihedral is applied as a SHEAR (Y only), so the top-view span is unchanged.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { A380, A380_GEOM, mirror, Pt } from './aero';
import { useThree } from '@react-three/fiber';
import { DAY } from '../brand';

const DIHEDRAL = Math.tan((5 * Math.PI) / 180);
const FUSE_TALL = 1.15;
const WING_TOP = -1.6; // low wing: top surface at the root, metres below the fuselage axis
const WING_THICK = 0.7;
const TAIL_TOP = 0.7;
const TAIL_THICK = 0.45;

// A flat outline (kit frame: x starboard, y aft) extruded into a slab lying flat. The bevel is
// inset (bevelOffset = −size) so the outline, and therefore the span, stays exact.
export function slab(pts: Pt[], thick: number, top: number, dihedralFromX: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const b = thick * 0.3;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thick - 2 * b,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 2,
    steps: 1,
  });
  g.rotateX(Math.PI / 2); // shape y → +Z (aft); extrusion → −Y (down)
  g.translate(0, top - b, 0);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(pos.getX(i));
    if (ax > dihedralFromX) pos.setY(i, pos.getY(i) + (ax - dihedralFromX) * DIHEDRAL);
  }
  g.computeVertexNormals();
  return g;
}

// A side outline (z aft, y up) extruded sideways, centred on X = 0 (the fin and its stripe).
export function fin(pts: [number, number][], thick: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
  g.rotateY(-Math.PI / 2); // shape x → +Z, shape y → +Y, extrusion → −X
  g.translate(thick / 2, 0, 0);
  return g;
}

export type Livery = { fuselage: string; wing: string; nacelle: string; tail: string; accent: string; glow?: number };
export type V3 = [number, number, number];
export type DeckLook = {
  gap: string; // colour between the clouds
  top: string; // cloud tops
  coverage: [number, number]; // noise thresholds: lower = more cloud
  tint: string;
  floor: string; // emissive floor so the gaps never go muddy
  floorIntensity: number;
  depthTop: number; // metres below the aircraft, straight-down camera
  depthAngle: number; // metres below the aircraft, angled camera
};
export type LightLook = { key: string; intensity: number; pos: V3; sky: string; ground: string; fill: number };

// CLEAR DAY (brand.md §2/§4) — the kit's defaults. A high sun from the upper left as seen from
// above (−X, −Z), so shadows land down-right on the deck at depth × (0.2, 0.4).
export const CLEAR_DAY_3D = {
  livery: { fuselage: DAY.white, wing: DAY.wing, nacelle: DAY.pod, tail: DAY.black, accent: DAY.yellow } as Livery,
  deck: { gap: DAY.sea, top: DAY.white, coverage: [0.5, 0.72], tint: '#FFFFFF', floor: DAY.deep, floorIntensity: 0.35, depthTop: 12, depthAngle: 40 } as DeckLook,
  light: { key: '#FFF7EC', intensity: 3.0, pos: [-30, 150, -60], sky: '#CFE6FF', ground: '#1F6FC4', fill: 1.6 } as LightLook,
  fog: [DAY.haze, 260, 820] as [string, number, number],
};
export const HOUSE_LIVERY: Livery = CLEAR_DAY_3D.livery;

export const materials = (l: Livery) =>
  ({
    white: { color: l.fuselage, roughness: 0.34, metalness: 0.05 },
    wing: { color: l.wing, roughness: 0.5, metalness: 0.25 },
    nacelle: { color: l.nacelle, roughness: 0.38, metalness: 0.3 },
    tail: { color: l.tail, roughness: 0.45, metalness: 0.2 },
    dark: { color: DAY.black, roughness: 0.9, metalness: 0 },
    amber: { color: l.accent, roughness: 0.4, metalness: 0, emissive: l.accent, emissiveIntensity: l.glow ?? 0.25 },
  }) as const;

// Engine pods in the mesh's own frame (nose at z = 0, +z aft). exitZ is the nozzle: contrails and
// exhaust effects start behind it.
export const engineMounts = (G: typeof A380_GEOM = A380_GEOM) =>
  G.ENGINES_X.flatMap((x) => [x, -x]).map((x) => {
    const ax = Math.abs(x);
    const wingY = WING_TOP - WING_THICK / 2 + (ax - G.halfWidth) * DIHEDRAL;
    const z = G.leY(ax) - 1.2;
    return { x, y: wingY - 2.05, z, wingY, exitZ: z + 3.8 };
  });

export const A380Mesh: React.FC<{ position?: [number, number, number]; rotationY?: number; livery?: Livery }> = ({
  position = [0, 0, 0],
  rotationY = 0,
  livery = HOUSE_LIVERY,
}) => {
  const MAT = materials(livery);
  const G = A380_GEOM;
  const geo = useMemo(() => {
    // roots pushed inside the fuselage so no gap shows from an angle (hidden from above)
    const wingR: Pt[] = G.WING_R.map(([x, y]) => [x <= G.halfWidth + 0.01 ? 1.0 : x, y] as Pt);
    const tailR: Pt[] = G.TAIL_R.map(([x, y], i) => [i === 0 || i === G.TAIL_R.length - 1 ? 0.5 : x, y] as Pt);
    const fuse = new THREE.LatheGeometry(
      G.FUSE_R.map(([x, y]) => new THREE.Vector2(x, y)),
      72,
    );
    fuse.rotateX(Math.PI / 2); // lathe axis Y → Z
    return {
      fuse,
      wingR: slab(wingR, WING_THICK, WING_TOP, G.halfWidth),
      wingL: slab(mirror(wingR), WING_THICK, WING_TOP, G.halfWidth),
      tailR: slab(tailR, TAIL_THICK, TAIL_TOP, 99),
      tailL: slab(mirror(tailR), TAIL_THICK, TAIL_TOP, 99),
      fin: fin([[55.0, 2.2], [66.8, 15.0], [71.2, 15.0], [72.5, 0.4]], 0.9),
      // the house livery's amber line: up the fin's leading edge and along its top
      stripe: fin([[56.4, 3.7], [66.8, 15.08], [71.2, 15.08], [71.2, 14.45], [67.1, 14.45], [57.2, 3.7]], 1.0),
      nacelle: new THREE.CylinderGeometry(1.3, 1.75, 7.6, 40).rotateX(Math.PI / 2), // wide end forward (−Z)
      intake: new THREE.CircleGeometry(1.5, 40).rotateY(Math.PI),
      pylon: new THREE.BoxGeometry(0.45, 2.0, 5.2),
      visor: new THREE.CylinderGeometry(3.42, 3.42, 0.6, 28, 1, true, -0.95, 1.9).rotateX(Math.PI / 2).rotateZ(Math.PI),
    };
  }, [G]);

  const engines = engineMounts(G);

  const m = (k: keyof ReturnType<typeof materials>) => <meshStandardMaterial {...MAT[k]} />;
  const cast = { castShadow: true, receiveShadow: true };

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <group scale={[1, FUSE_TALL, 1]}>
        <mesh geometry={geo.fuse} {...cast}>{m('white')}</mesh>
        {/* windshield: a dark band near the nose, on the upper surface */}
        <mesh geometry={geo.visor} position={[0, 0, 3.7]}>{m('dark')}</mesh>
      </group>
      <mesh geometry={geo.wingR} {...cast}>{m('wing')}</mesh>
      <mesh geometry={geo.wingL} {...cast}>{m('wing')}</mesh>
      <mesh geometry={geo.tailR} {...cast}>{m('wing')}</mesh>
      <mesh geometry={geo.tailL} {...cast}>{m('wing')}</mesh>
      <mesh geometry={geo.fin} {...cast}>{m('tail')}</mesh>
      <mesh geometry={geo.stripe} castShadow>{m('amber')}</mesh>
      {engines.map((e, i) => (
        <group key={i}>
          <mesh geometry={geo.nacelle} position={[e.x, e.y, e.z]} {...cast}>{m('nacelle')}</mesh>
          <mesh geometry={geo.intake} position={[e.x, e.y, e.z - 3.81]}>{m('dark')}</mesh>
          <mesh geometry={geo.pylon} position={[e.x, (e.y + e.wingY) / 2, e.z + 1.0]} {...cast}>{m('tail')}</mesh>
        </group>
      ))}
    </group>
  );
};

// =============================================================================
// CLOUD DECK — a plane far below, textured with tileable fractal noise (computed once, in JS,
// deterministic), lit by the scene's lights and receiving the aircraft's shadow. The texture
// tiles, so drifting it by whole tiles loops cleanly.
// =============================================================================
function hash(x: number, y: number, s: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, px: number, py: number, s: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wx = (i: number) => ((i % px) + px) % px;
  const wy = (i: number) => ((i % py) + py) % py;
  const a = hash(wx(x0), wy(y0), s);
  const b = hash(wx(x0 + 1), wy(y0), s);
  const c = hash(wx(x0), wy(y0 + 1), s);
  const d = hash(wx(x0 + 1), wy(y0 + 1), s);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const smooth = (a: number, b: number, t: number) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

function makeDeck(size: number, seed: number, gapHex: string, topHex: string, cov0: number, cov1: number) {
  const color = new Uint8Array(size * size * 4);
  const bump = new Uint8Array(size * size * 4);
  const gap = new THREE.Color(gapHex);
  const top = new THREE.Color(topHex);
  const c = new THREE.Color();
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let n = 0;
      let amp = 0.5;
      let tot = 0;
      for (let o = 0; o < 6; o++) {
        const fx = 3 << o;
        const fy = 5 << o;
        n += amp * vnoise((i / size) * fx, (j / size) * fy, fx, fy, seed + o);
        tot += amp;
        amp *= 0.5;
      }
      n /= tot;
      const cov = smooth(cov0, cov1, n);
      c.copy(gap).lerp(top, cov);
      const k = (j * size + i) * 4;
      color[k] = Math.round(c.r * 255);
      color[k + 1] = Math.round(c.g * 255);
      color[k + 2] = Math.round(c.b * 255);
      color[k + 3] = 255;
      const h = Math.round(255 * cov * smooth(0.4, 0.85, n));
      bump[k] = bump[k + 1] = bump[k + 2] = h;
      bump[k + 3] = 255;
    }
  }
  const tex = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(color, true), bump: tex(bump, false) };
}

export const CloudDeck: React.FC<{
  depth: number; // metres below the aircraft axis
  tileM?: number; // metres per texture tile
  sizeM?: number;
  offsetZ?: number; // drift, metres (whole tiles = no visible change)
  tint?: string;
  gap?: string; // colour between the clouds
  top?: string; // colour of the cloud tops
  coverage?: [number, number]; // noise thresholds: lower = more cloud
  floor?: string; // emissive floor so the gaps never go muddy
  floorIntensity?: number;
}> = ({
  depth,
  tileM = 160,
  sizeM = 2400,
  offsetZ = 0,
  tint = CLEAR_DAY_3D.deck.tint,
  gap = CLEAR_DAY_3D.deck.gap,
  top = CLEAR_DAY_3D.deck.top,
  coverage = CLEAR_DAY_3D.deck.coverage,
  floor = CLEAR_DAY_3D.deck.floor,
  floorIntensity = CLEAR_DAY_3D.deck.floorIntensity,
}) => {
  const [c0, c1] = coverage;
  const deck = useMemo(() => makeDeck(1024, 11, gap, top, c0, c1), [gap, top, c0, c1]);
  const reps = sizeM / tileM;
  deck.map.repeat.set(reps, reps);
  deck.bump.repeat.set(reps, reps);
  const off = (offsetZ / tileM) % 1;
  deck.map.offset.set(0, off);
  deck.bump.offset.set(0, off);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -depth, 0]} receiveShadow>
      <planeGeometry args={[sizeM, sizeM]} />
      {/* an emissive floor, so the gaps between clouds never go muddy */}
      <meshStandardMaterial map={deck.map} bumpMap={deck.bump} bumpScale={3} color={tint} roughness={1} metalness={0} emissive={floor} emissiveIntensity={floorIntensity} />
    </mesh>
  );
};

// =============================================================================
// LIGHTS — one sun and a sky fill (brand.md §4). The sun's direction sets where shadows land on
// the deck: offset = deck depth × (−pos.x, −pos.z) / pos.y, toward +X, +Z (down-right on screen).
// =============================================================================

export const SkyLights: React.FC<{
  keyIntensity?: number;
  keyColor?: string;
  keyPos?: [number, number, number]; // direction TO the sun; lower Y = lower sun = longer shadows
  fill?: number;
  sky?: string;
  ground?: string;
  shadowSpan?: number;
  shadowIntensity?: number; // 0..1, three.js LightShadow.intensity (fade the shadow in angled views)
}> = ({
  keyIntensity = CLEAR_DAY_3D.light.intensity,
  keyColor = CLEAR_DAY_3D.light.key,
  keyPos = CLEAR_DAY_3D.light.pos,
  fill = CLEAR_DAY_3D.light.fill,
  sky = CLEAR_DAY_3D.light.sky,
  ground = CLEAR_DAY_3D.light.ground,
  shadowSpan = 90,
  shadowIntensity = 1,
}) => (
  <>
    <hemisphereLight args={[sky, ground, fill]} />
    <directionalLight
      color={keyColor}
      intensity={keyIntensity}
      position={keyPos}
      castShadow
      shadow-intensity={shadowIntensity}
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-shadowSpan}
      shadow-camera-right={shadowSpan}
      shadow-camera-top={shadowSpan}
      shadow-camera-bottom={-shadowSpan}
      shadow-camera-near={10}
      shadow-camera-far={400}
      shadow-bias={-0.0004}
      shadow-normalBias={0.03}
      shadow-radius={5}
      shadow-blurSamples={16}
    />
  </>
);

export const A380_CENTER_Z = A380.lengthM / 2;

// =============================================================================
// CAMERA RIG — points the canvas's camera on every render (frame-driven, deterministic). For the
// straight-down measuring camera: ThreeCanvas `orthographic`, up = [0, 0, −1], zoom = px per metre.
// =============================================================================
export const CameraRig: React.FC<{ pos: V3; target: V3; up: V3; zoom?: number; fov?: number }> = ({ pos, target, up, zoom, fov }) => {
  const camera = useThree((st) => st.camera);
  camera.up.set(...up);
  camera.position.set(...pos);
  camera.lookAt(...target);
  if (zoom !== undefined && camera instanceof THREE.OrthographicCamera) camera.zoom = zoom;
  if (fov !== undefined && camera instanceof THREE.PerspectiveCamera) camera.fov = fov;
  camera.updateProjectionMatrix();
  return null;
};
