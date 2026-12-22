// REAL3D props — the everyday-object shot (the study's analogy trick): a bag of chips on a
// seat-back tray table. Metres, life size: floor at y = 0, the passenger sits toward +z, the seat
// back in front of them faces +z at z ≈ −0.2. The bag swells with `puff` (0..1).
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { DAY } from '../../brand';
import { KeyLight, roundBox, V3 } from './studio';

const mat = (color: string, roughness = 0.75, metalness = 0) => ({ color, roughness, metalness });

export const TRAY = { top: 0.72, depth: 0.32, width: 0.44 } as const;

// -----------------------------------------------------------------------------
// CHIP BAG — a pillow: front and back sheets that meet at the edges, crimped seals top and
// bottom, the middle bulging by `depth` metres. Fictional label in the house colours.
// -----------------------------------------------------------------------------
const BAG = { w: 0.17, h: 0.25, seal: 0.13 } as const; // seal = share of the height at each end

const bulge = (u: number, v: number) => {
  const au = Math.abs(u);
  const av = Math.abs(v);
  const lim = 1 - BAG.seal;
  if (av >= lim) return 0;
  const bu = Math.pow(Math.max(0, 1 - Math.pow(au, 2.4)), 0.65);
  const bv = Math.pow(Math.max(0, 1 - Math.pow(av / lim, 4)), 0.55);
  return bu * bv;
};

const pillow = (depth: number, swell: number, seg = 56) => {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const n = seg + 1;
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const u = (i / seg) * 2 - 1;
        const v = (j / seg) * 2 - 1;
        const b = bulge(u, v);
        // the film gets pulled in at the sides as it swells
        const x = (u * BAG.w) / 2 * (1 - 0.18 * swell * Math.pow(Math.max(0, 1 - Math.abs(v) / (1 - BAG.seal)), 0.5));
        const y = (v * BAG.h) / 2;
        // crimp ridges across the seals
        const crimp = Math.abs(v) > 1 - BAG.seal ? 0.0012 * Math.sin(u * 70) : 0;
        pos.push(x, y, side * (depth * b) + crimp);
        uv.push(side > 0 ? (u + 1) / 2 : 1 - (u + 1) / 2, (v + 1) / 2);
      }
    }
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        if (side > 0) idx.push(a, b, d, a, d, c);
        else idx.push(a, d, b, a, c, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
};

const bagLabel = () => {
  const W = 512;
  const H = 768;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = DAY.yellow;
  x.fillRect(0, 0, W, H);
  // seals: a slightly deeper yellow
  x.fillStyle = '#E8B800';
  x.fillRect(0, 0, W, H * BAG.seal * 0.5);
  x.fillRect(0, H * (1 - BAG.seal * 0.5), W, H * BAG.seal * 0.5);
  // black band with the name
  x.fillStyle = DAY.black;
  const by = H * 0.4;
  x.beginPath();
  x.roundRect(W * 0.08, by, W * 0.84, H * 0.2, 26);
  x.fill();
  x.fillStyle = '#FFFFFF';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = 'bold 120px Helvetica, Arial, sans-serif';
  x.fillText('CHIPS', W / 2, by + H * 0.1 + 4);
  x.fillStyle = DAY.black;
  x.font = 'bold 44px Helvetica, Arial, sans-serif';
  x.fillText('SEA SALT', W / 2, H * 0.31);
  // a few chips, drawn as tilted ovals
  const chip = (cx: number, cy: number, r: number, a: number) => {
    x.save();
    x.translate(cx, cy);
    x.rotate(a);
    x.fillStyle = '#F6E3A1';
    x.strokeStyle = '#C99A2E';
    x.lineWidth = 5;
    x.beginPath();
    x.ellipse(0, 0, r, r * 0.72, 0, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    x.restore();
  };
  chip(W * 0.36, H * 0.72, 62, 0.4);
  chip(W * 0.6, H * 0.75, 70, -0.3);
  chip(W * 0.48, H * 0.82, 58, 0.9);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

export const ChipBag: React.FC<{ puff: number; position: V3; lean?: number; yaw?: number }> = ({ puff, position, lean = 0.2, yaw = 0 }) => {
  const label = useMemo(bagLabel, []);
  const depth = 0.008 + 0.046 * puff; // half-thickness at the middle, metres
  const geo = useMemo(() => pillow(depth, puff), [depth, puff]);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ map: label, roughness: 0.32, metalness: 0.12, side: THREE.DoubleSide }),
    [label],
  );
  // stand it on its bottom seal, leaning back against nothing (it's a prop)
  return (
    <group position={position} rotation={[-lean, yaw, 0]}>
      <mesh geometry={geo} material={material} position={[0, BAG.h / 2, 0]} castShadow receiveShadow />
    </group>
  );
};

/** The top seal's centre in world space, for a callout (matches ChipBag's placement). */
export const bagTop = (position: V3, lean = 0.2): V3 => {
  const h = BAG.h * (1 - BAG.seal * 0.5);
  return [position[0], position[1] + h * Math.cos(lean), position[2] - h * Math.sin(lean)];
};

// -----------------------------------------------------------------------------
// TRAY-TABLE SET — seat back with a screen, the tray down, a paper cup, a window to the left.
// -----------------------------------------------------------------------------
const cupGeometry = () => {
  const pts = [
    [0, 0],
    [0.025, 0],
    [0.027, 0.004],
    [0.036, 0.088],
    [0.034, 0.09],
    [0.0, 0.09],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 48);
};

const movingMap = () => {
  const W = 880;
  const H = 520;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0E4E9A');
  g.addColorStop(1, '#2484D4');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  // a coastline
  x.fillStyle = '#5FA36A';
  x.beginPath();
  x.moveTo(0, H * 0.62);
  x.bezierCurveTo(W * 0.2, H * 0.5, W * 0.3, H * 0.8, W * 0.45, H * 0.7);
  x.bezierCurveTo(W * 0.55, H * 0.64, W * 0.6, H, W * 0.6, H);
  x.lineTo(0, H);
  x.fill();
  // the route, dotted, with the plane on it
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
  // readout strip
  x.fillStyle = 'rgba(21,24,28,0.82)';
  x.fillRect(0, 0, W, 110);
  x.fillStyle = '#FFFFFF';
  x.font = '600 40px Helvetica, Arial, sans-serif';
  x.textBaseline = 'middle';
  x.fillText('ALTITUDE', 36, 56);
  x.font = 'bold 64px Helvetica, Arial, sans-serif';
  x.textAlign = 'right';
  x.fillText('35,000 ft', W - 36, 58);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

/** Fine moulded-plastic grain, as a bump map (seat backs, tray tables). */
const grainTexture = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  const img = x.createImageData(256, 256);
  let seed = 5;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = 128 + ((seed % 64) - 32);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
};

export const TraySet: React.FC<{ puff: number; bagAt: V3 }> = ({ puff, bagAt }) => {
  const T = TRAY;
  const tray = useMemo(() => roundBox(T.width, 0.022, T.depth, 0.012), [T]);
  const seatBack = useMemo(() => roundBox(0.5, 0.9, 0.14, 0.06), []);
  const screen = useMemo(() => roundBox(0.24, 0.15, 0.012, 0.012), []);
  const pocket = useMemo(() => roundBox(0.4, 0.2, 0.03, 0.02), []);
  const cup = useMemo(cupGeometry, []);
  const mapScreen = useMemo(movingMap, []);
  const bezel = useMemo(() => roundBox(0.3, 0.42, 0.04, 0.12), []);
  const glass = useMemo(() => roundBox(0.22, 0.33, 0.02, 0.1), []);
  const grain = useMemo(grainTexture, []);
  const recess = useMemo(() => roundBox(0.44, 0.3, 0.008, 0.035), []);
  return (
    <>
      <KeyLight pos={[-2.2, 2.6, 1.4]} target={[0, 0.75, 0]} intensity={2.3} span={0.8} far={8} fill={0.7} sky="#F2F6FB" ground="#8D949C" bias={-0.0004} />
      {/* the seat in front: its back faces the passenger */}
      <mesh geometry={seatBack} position={[0, 0.98, -0.28]} castShadow receiveShadow>
        <meshStandardMaterial {...mat('#3E444C', 0.62)} bumpMap={grain} bumpScale={0.6} />
      </mesh>
      {/* where the tray table stows: a shallow moulded recess, and a USB port under the screen */}
      <mesh geometry={recess} position={[0, 0.92, -0.207]} receiveShadow>
        <meshStandardMaterial {...mat('#353A41', 0.7)} bumpMap={grain} bumpScale={0.6} />
      </mesh>
      <mesh position={[0.09, 1.075, -0.205]}>
        <boxGeometry args={[0.018, 0.008, 0.006]} />
        <meshStandardMaterial {...mat('#0C0E10', 0.4, 0.3)} />
      </mesh>
      <mesh position={[0.09, 1.075, -0.2065]}>
        <boxGeometry args={[0.026, 0.014, 0.004]} />
        <meshStandardMaterial {...mat('#8D949B', 0.35, 0.6)} />
      </mesh>
      <mesh geometry={screen} position={[0, 1.18, -0.205]}>
        <meshStandardMaterial {...mat('#101317', 0.15, 0.2)} />
      </mesh>
      {/* the seat-back moving map: the altitude the bag is feeling */}
      <mesh position={[0, 1.18, -0.198]}>
        <planeGeometry args={[0.22, 0.13]} />
        <meshBasicMaterial map={mapScreen} toneMapped={false} />
      </mesh>
      <mesh geometry={pocket} position={[0, 0.58, -0.2]} castShadow receiveShadow>
        <meshStandardMaterial {...mat('#33383F', 0.9)} />
      </mesh>
      {/* tray latch */}
      <mesh position={[0, 1.37, -0.205]}>
        <boxGeometry args={[0.05, 0.02, 0.02]} />
        <meshStandardMaterial {...mat('#B9BEC4', 0.4, 0.3)} />
      </mesh>
      {/* the tray and its two arms */}
      <mesh geometry={tray} position={[0, T.top - 0.011, -0.03]} castShadow receiveShadow>
        <meshStandardMaterial {...mat('#D5DADF', 0.5)} bumpMap={grain} bumpScale={0.35} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (T.width / 2 + 0.012), T.top - 0.02, -0.12]} castShadow>
          <boxGeometry args={[0.014, 0.03, 0.2]} />
          <meshStandardMaterial {...mat('#9CA3AB', 0.4, 0.4)} />
        </mesh>
      ))}
      {/* cup-holder ring */}
      <mesh position={[0.13, T.top + 0.001, 0.06]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.03, 0.036, 40]} />
        <meshStandardMaterial {...mat('#B7BDC4', 0.5)} />
      </mesh>
      <mesh geometry={cup} position={[0.13, T.top, 0.06]} castShadow receiveShadow>
        <meshStandardMaterial {...mat('#F7F7F5', 0.6)} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0.13, T.top + 0.093, 0.06]} castShadow>
        <cylinderGeometry args={[0.037, 0.037, 0.008, 40]} />
        <meshStandardMaterial {...mat(DAY.black, 0.5)} />
      </mesh>
      {/* the cabin wall and window, off to the left */}
      <mesh position={[-0.42, 1.0, -0.1]} rotation={[0, Math.PI / 2, 0]} receiveShadow>
        <planeGeometry args={[2.4, 1.6]} />
        <meshStandardMaterial {...mat('#E3E6EA', 0.85)} />
      </mesh>
      <mesh geometry={bezel} position={[-0.415, 1.08, -0.02]} rotation={[0, Math.PI / 2, 0]}>
        <meshStandardMaterial {...mat('#F2F4F6', 0.6)} />
      </mesh>
      <mesh geometry={glass} position={[-0.4, 1.08, -0.02]} rotation={[0, Math.PI / 2, 0]}>
        <meshStandardMaterial color="#CFE6FF" emissive="#BFE0FF" emissiveIntensity={1.4} />
      </mesh>
      <ChipBag puff={puff} position={bagAt} />
    </>
  );
};
