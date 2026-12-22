// REAL3D SCENE KIT · surfaces — real-world floor, ground and wall materials, sized in METRES
// (2026-12-22). Each is one seamless canvas tile drawn once per render, with the realism frame-qa
// asked for baked in: per-pixel grain, soft blotches and wear instead of flat colour or blocky
// squares. Pass a plane's size and the tile repeats at its true scale, so grass blades, concrete
// aggregate and floor tiles are the right size whatever the plane's size.
//
//   kind        tile   what it is
//   lawn         4 m   mown grass: tufts of light and dark blades, lusher and drier patches (short-29)
//   concrete   7.5 m   runway / apron slab, ~7 mm a texel: aggregate grain, curing blotches, a
//                      hairline crack, slab joints (short-29)
//   asphalt      6 m   dark road / taxiway blacktop: aggregate, oil stains, crack-sealant lines
//   sand        60 m   desert hardpan: tonal patches, gravel (short-28)
//   terrazzo     2 m   terminal floor: stone chips in cement, brass divider strips (short-29)
//   vinyl      2.4 m   office floor: 0.3 m tiles, faint lot-to-lot shade (short-26)
//   carpet       1 m   cabin / office carpet: a fine weave and a faint pattern
//   block      1.6 m   painted concrete block wall, 0.4 × 0.2 m courses (short-26); tint = paint
//   plaster      3 m   smooth wall panels with joints (short-29's hall)
//   ceiling    2.4 m   suspended ceiling: 0.6 m mineral tiles in a T-bar grid
//   polished    24 m   hangar polished concrete (hangar.tsx's texture)
//
//   <SurfacePlane kind="lawn" w={120} d={80} />                       a floor (faces up)
//   <SurfacePlane kind="block" w={11} d={3.5} facing="+z" position={[0, 1.75, -6]} tint="#9AA59A" />
//   surfaceMaterial('concrete', 45, 3000)                             for your own geometry
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { concreteTextures } from './hangar';
import type { V3 } from './studio';
import { averageColor, cachedCanvas, pixelGrain, rng, texOf, wrapBlob } from './texkit';

export type SurfaceKind = 'lawn' | 'concrete' | 'asphalt' | 'sand' | 'terrazzo' | 'vinyl' | 'carpet' | 'block' | 'plaster' | 'ceiling' | 'polished';

type Def = { tile: number; rough: number; metal?: number; bump?: number; canvas: () => HTMLCanvasElement };

// ---- the tiles --------------------------------------------------------------------------------
const S = 1024;

const lawn = () =>
  cachedCanvas('lawn', S, S, (x) => {
    const r = rng(77);
    x.fillStyle = '#3F5A26';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) wrapBlob(x, S, r() * S, r() * S, 80 + r() * 200, r() < 0.5 ? 'rgba(150,160,70,0.28)' : 'rgba(20,45,12,0.3)');
    // tufts: each a cluster of blades sharing one tone, light or dark
    x.lineCap = 'round';
    for (let i = 0; i < 9000; i++) {
      const cx = r() * S;
      const cy = r() * S;
      const h = 0.22 + r() * 0.07;
      const l = 0.16 + Math.pow(r(), 0.8) * 0.36;
      const s = 0.35 + r() * 0.25;
      const n = 5 + Math.floor(r() * 7);
      for (let k = 0; k < n; k++) {
        const px = cx + (r() - 0.5) * 9;
        const py = cy + (r() - 0.5) * 9;
        const lk = Math.min(0.62, Math.max(0.1, l + (r() - 0.5) * 0.1));
        x.strokeStyle = `hsl(${Math.round(h * 360)},${Math.round(s * 100)}%,${Math.round(lk * 100)}%)`;
        x.lineWidth = 1.2 + r() * 1.4;
        x.beginPath();
        x.moveTo(px, py);
        x.lineTo(px + (r() - 0.5) * 7, py - 5 - r() * 10);
        x.stroke();
      }
    }
  });

const concrete = () =>
  cachedCanvas('concrete', S, S, (x) => {
    const r = rng(303);
    x.fillStyle = '#C6C3BA';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 40; i++) wrapBlob(x, S, r() * S, r() * S, 40 + r() * 220, r() < 0.5 ? 'rgba(120,116,104,0.12)' : 'rgba(240,238,230,0.12)');
    pixelGrain(x, S, S, r, 26, 0.02, 70);
    // a hairline crack
    x.strokeStyle = 'rgba(60,58,52,0.45)';
    x.lineWidth = 1.2;
    x.beginPath();
    let px = S * 0.2;
    let py = S * 0.62;
    x.moveTo(px, py);
    for (let k = 0; k < 40; k++) {
      px += 6 + r() * 8;
      py += (r() - 0.5) * 10;
      x.lineTo(px, py);
    }
    x.stroke();
    // slab joints: one slab per tile, a centre joint
    x.strokeStyle = 'rgba(70,68,62,0.75)';
    x.lineWidth = 6;
    x.strokeRect(0, 0, S, S);
    x.lineWidth = 4;
    x.beginPath();
    x.moveTo(0, S / 2);
    x.lineTo(S, S / 2);
    x.stroke();
  });

const asphalt = () =>
  cachedCanvas('asphalt', S, S, (x) => {
    const r = rng(404);
    x.fillStyle = '#4C4E51';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 46; i++) wrapBlob(x, S, r() * S, r() * S, 50 + r() * 240, r() < 0.55 ? 'rgba(20,20,22,0.16)' : 'rgba(150,148,142,0.10)');
    // oil drips and stains
    for (let i = 0; i < 7; i++) wrapBlob(x, S, r() * S, r() * S, 14 + r() * 40, 'rgba(10,10,12,0.28)');
    pixelGrain(x, S, S, r, 34, 0.05, 90);
    // crack sealant: dark wandering tar lines
    x.strokeStyle = 'rgba(18,18,20,0.7)';
    x.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      x.lineWidth = 3 + r() * 3;
      let px = r() * S;
      let py = r() * S;
      x.beginPath();
      x.moveTo(px, py);
      const a = r() * Math.PI * 2;
      for (let s = 0; s < 30; s++) {
        px += Math.cos(a) * 10 + (r() - 0.5) * 9;
        py += Math.sin(a) * 10 + (r() - 0.5) * 9;
        x.lineTo(px, py);
      }
      x.stroke();
    }
  });

const sand = () =>
  cachedCanvas('sand', S, S, (x) => {
    const r = rng(11);
    x.fillStyle = '#C9AE86';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) {
      const dark = r() < 0.5;
      wrapBlob(x, S, r() * S, r() * S, 30 + r() * 120, dark ? 'rgba(150,120,84,0.22)' : 'rgba(226,204,166,0.22)');
    }
    pixelGrain(x, S, S, r, 14, 0, 0);
    for (let i = 0; i < 14000; i++) {
      x.fillStyle = r() < 0.5 ? 'rgba(110,88,62,0.35)' : 'rgba(236,220,190,0.4)';
      x.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
    }
  });

const terrazzo = () =>
  cachedCanvas('terrazzo', S, S, (x) => {
    const r = rng(11);
    x.fillStyle = '#C6C2B8';
    x.fillRect(0, 0, S, S);
    const chips = ['#8E8A80', '#E4E0D6', '#A39C8C', '#6F6B64', '#D6CDB8', '#B9A98C'];
    for (let i = 0; i < 5200; i++) {
      x.fillStyle = chips[Math.floor(r() * chips.length)];
      x.globalAlpha = 0.45 + r() * 0.5;
      const cx = r() * S;
      const cy = r() * S;
      const s = 1.5 + r() * 5;
      x.beginPath();
      const n = 4 + Math.floor(r() * 3);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.8;
        const d = s * (0.6 + r() * 0.6);
        if (k) x.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
        else x.moveTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      }
      x.closePath();
      x.fill();
    }
    x.globalAlpha = 1;
    x.strokeStyle = 'rgba(120,104,70,0.55)';
    x.lineWidth = 3;
    x.strokeRect(0, 0, S, S);
  });

const vinyl = () =>
  cachedCanvas('vinyl', S, S, (x) => {
    const r = rng(11);
    const n = 8;
    const s = S / n;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        // tile to tile: a little lot-to-lot shade, a faint two-tone (never a checkerboard)
        const k = 0.95 + r() * 0.07;
        const base = (i + j) % 2 ? [97, 102, 98] : [103, 108, 103];
        x.fillStyle = `rgb(${base[0] * k},${base[1] * k},${base[2] * k})`;
        x.fillRect(i * s, j * s, s, s);
      }
    for (let i = 0; i < 9000; i++) {
      x.fillStyle = `rgba(${r() > 0.5 ? 255 : 0},${r() > 0.5 ? 255 : 0},${r() > 0.5 ? 255 : 0},0.035)`;
      x.fillRect(r() * S, r() * S, 2 + r() * 3, 2 + r() * 3);
    }
    pixelGrain(x, S, S, r, 8, 0, 0);
    x.strokeStyle = 'rgba(30,32,32,0.35)';
    x.lineWidth = 2;
    x.beginPath();
    for (let i = 0; i <= n; i++) {
      x.moveTo(i * s, 0);
      x.lineTo(i * s, S);
      x.moveTo(0, i * s);
      x.lineTo(S, i * s);
    }
    x.stroke();
  });

const carpet = () =>
  cachedCanvas('carpet', 512, 512, (x) => {
    const r = rng(3);
    x.fillStyle = '#4A5563';
    x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 18; i++) wrapBlob(x, 512, r() * 512, r() * 512, 40 + r() * 120, r() < 0.5 ? 'rgba(20,26,34,0.10)' : 'rgba(150,160,176,0.07)');
    pixelGrain(x, 512, 512, r, 30, 0.03, 40);
    // a faint repeating motif: small rings on a 12.5 cm grid
    x.strokeStyle = 'rgba(120,132,148,0.16)';
    x.lineWidth = 3;
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        x.beginPath();
        x.arc(i * 64 + 32 + (j % 2) * 32, j * 64 + 32, 9, 0, Math.PI * 2);
        x.stroke();
      }
  });

const block = () =>
  cachedCanvas('block', S, S, (x) => {
    const r = rng(17);
    x.fillStyle = 'rgb(214,216,212)';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 14000; i++) {
      const v = r() > 0.5 ? 255 : 0;
      x.fillStyle = `rgba(${v},${v},${v},0.03)`;
      x.fillRect(r() * S, r() * S, 2 + r() * 4, 2 + r() * 4);
    }
    pixelGrain(x, S, S, r, 7, 0.01, 30);
    const rows = 8;
    const h = S / rows;
    x.strokeStyle = 'rgba(40,46,42,0.28)';
    x.lineWidth = 5;
    x.beginPath();
    for (let k = 0; k <= rows; k++) {
      x.moveTo(0, k * h);
      x.lineTo(S, k * h);
    }
    for (let k = 0; k < rows; k++) {
      const off = k % 2 ? 0 : 128;
      for (let c = -1; c <= 4; c++) {
        x.moveTo(off + c * 256, k * h);
        x.lineTo(off + c * 256, (k + 1) * h);
      }
    }
    x.stroke();
  });

const plaster = () =>
  cachedCanvas('plaster', S, S, (x) => {
    const r = rng(5);
    x.fillStyle = '#D9D6CF';
    x.fillRect(0, 0, S, S);
    for (let i = 0; i < 2600; i++) {
      x.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(60,58,52,0.04)';
      x.fillRect(r() * S, r() * S, 2 + r() * 26, 1 + r() * 3);
    }
    pixelGrain(x, S, S, r, 5, 0, 0);
    // panel joints: hairlines, read as a wall built of panels, not a tiled grid
    x.strokeStyle = 'rgba(70,68,62,0.2)';
    x.lineWidth = 2;
    x.beginPath();
    for (const p of [0, S / 2]) {
      x.moveTo(p + 2, 0);
      x.lineTo(p + 2, S);
      x.moveTo(0, p + 2);
      x.lineTo(S, p + 2);
    }
    x.stroke();
  });

const ceiling = () =>
  cachedCanvas('ceiling', S, S, (x) => {
    const r = rng(23);
    x.fillStyle = '#E6E5E0';
    x.fillRect(0, 0, S, S);
    // mineral fibre: fine dark fissures and pits
    for (let i = 0; i < 16000; i++) {
      x.fillStyle = `rgba(90,88,80,${0.06 + r() * 0.12})`;
      const w = 1 + r() * 3;
      x.fillRect(r() * S, r() * S, w, w > 3 ? 1 : w);
    }
    pixelGrain(x, S, S, r, 6, 0, 0);
    // the T-bar grid (0.6 m), its painted metal a little whiter than the tiles, with a thin shadow line
    const n = 4;
    const s = S / n;
    for (let i = 0; i <= n; i++) {
      x.fillStyle = 'rgba(120,118,110,0.35)';
      x.fillRect(i * s - 7, 0, 14, S);
      x.fillRect(0, i * s - 7, S, 14);
      x.fillStyle = '#F2F1EE';
      x.fillRect(i * s - 5, 0, 10, S);
      x.fillRect(0, i * s - 5, S, 10);
    }
  });

let POLISHED: HTMLCanvasElement | null = null;
const polished = () => {
  if (!POLISHED) POLISHED = concreteTextures().color.image as HTMLCanvasElement;
  return POLISHED;
};

export const SURFACES: Record<SurfaceKind, Def> = {
  lawn: { tile: 4, rough: 0.95, canvas: lawn },
  concrete: { tile: 7.5, rough: 0.9, bump: 0.6, canvas: concrete },
  asphalt: { tile: 6, rough: 0.88, bump: 0.8, canvas: asphalt },
  sand: { tile: 60, rough: 1, bump: 0.5, canvas: sand },
  terrazzo: { tile: 2, rough: 0.28, metal: 0.05, canvas: terrazzo },
  vinyl: { tile: 2.4, rough: 0.4, canvas: vinyl },
  carpet: { tile: 1, rough: 0.95, bump: 1, canvas: carpet },
  block: { tile: 1.6, rough: 0.88, bump: 0.4, canvas: block },
  plaster: { tile: 3, rough: 0.8, canvas: plaster },
  ceiling: { tile: 2.4, rough: 0.92, canvas: ceiling },
  polished: { tile: 24, rough: 0.35, canvas: polished },
};

/** The surface's colour map, repeated to its true scale over a w × d metre plane. */
export const surfaceTex = (kind: SurfaceKind, w: number, d: number, tile?: number) => {
  const D = SURFACES[kind];
  const t = tile ?? D.tile;
  return texOf(D.canvas(), { repeat: [w / t, d / t] });
};

/** The surface's average colour at a distance (for a far plane that meets the tiled one without a seam). */
export const surfaceFar = (kind: SurfaceKind) => averageColor(SURFACES[kind].canvas());

export type SurfaceOpts = { tint?: string; tile?: number; rough?: number; bump?: number; polygonOffset?: number };

/** A MeshStandardMaterial for a w × d metre face of this surface. `tint` multiplies the colour
 *  (paint colour on block, a different pour of concrete); `bump` scales the relief (0 = none). */
export const surfaceMaterial = (kind: SurfaceKind, w: number, d: number, o: SurfaceOpts = {}) => {
  const D = SURFACES[kind];
  const map = surfaceTex(kind, w, d, o.tile);
  const bump = o.bump ?? D.bump ?? 0;
  const m = new THREE.MeshStandardMaterial({
    map,
    color: o.tint ?? '#FFFFFF',
    roughness: o.rough ?? D.rough,
    metalness: D.metal ?? 0,
    bumpMap: bump > 0 ? map : null,
    bumpScale: bump,
  });
  if (o.polygonOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -o.polygonOffset;
    m.polygonOffsetUnits = -o.polygonOffset;
  }
  return m;
};

export type Facing = 'up' | 'down' | '+x' | '-x' | '+z' | '-z';
/** Euler rotation that turns a PlaneGeometry (facing +z) to face this way. */
export const FACING: Record<Facing, V3> = {
  up: [-Math.PI / 2, 0, 0],
  down: [Math.PI / 2, 0, 0],
  '+z': [0, 0, 0],
  '-z': [0, Math.PI, 0],
  '+x': [0, Math.PI / 2, 0],
  '-x': [0, -Math.PI / 2, 0],
};

/** A flat rectangle of a surface: w × d metres (a wall: w wide, d tall), facing one way. Floors
 *  face 'up' (the default); a wall faces into the room ('+z' for the back wall of a room that
 *  runs toward +z). */
export const SurfacePlane: React.FC<{
  kind: SurfaceKind;
  w: number;
  d: number;
  position?: V3;
  facing?: Facing;
  receiveShadow?: boolean;
  castShadow?: boolean;
} & SurfaceOpts> = ({ kind, w, d, position = [0, 0, 0], facing = 'up', receiveShadow = true, castShadow = false, tint, tile, rough, bump, polygonOffset }) => {
  const m = useMemo(() => surfaceMaterial(kind, w, d, { tint, tile, rough, bump, polygonOffset }), [kind, w, d, tint, tile, rough, bump, polygonOffset]);
  return (
    <mesh position={position} rotation={FACING[facing]} material={m} receiveShadow={receiveShadow} castShadow={castShadow}>
      <planeGeometry args={[w, d]} />
    </mesh>
  );
};
