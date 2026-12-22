// REAL3D SCENE KIT · earth — the 3D globe for route and map shots (2026-12-22), generalised from
// short-30's night globe: real Natural Earth coastlines (lib/geo/world), a day or night palette,
// a faint graticule, an atmosphere rim, stars, and great-circle routes between any two airports.
//
//   const JFK: LL = [-73.78, 40.64]; const LHR: LL = [-0.46, 51.48];
//   const route = useMemo(() => greatCircle(JFK, LHR), []);
//   <EarthGlobe palette="day" />                          unit sphere at the origin
//   <GlobeRoute route={route} drawn={0.6} />              bright up to 60 %, dim beyond
//   <GlobeDot at={JFK} /> · <Stars />
//   route.at(0.5) → the midpoint (Vector3 on the unit sphere); route.dir(t) → direction of travel
//
// Axes: unit sphere, y = north pole, lon 0 on +x, east toward −z (so the camera at +z looks at
// lon −90°, the Americas; turn the globe or the camera to frame a route).
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { WORLD } from '../geo/world';
import { hash01 } from './texkit';

const D2R = Math.PI / 180;
export type LL = [number, number]; // [lon, lat] degrees

/** lon/lat → unit vector (y = north; lon 0 on +x; east toward −z). */
export const llVec = ([lon, lat]: LL, r = 1): THREE.Vector3 =>
  new THREE.Vector3(Math.cos(lat * D2R) * Math.cos(lon * D2R), Math.sin(lat * D2R), -Math.cos(lat * D2R) * Math.sin(lon * D2R)).multiplyScalar(r);

/** The great circle from a to b. at(t): t = 0 at a, 1 at b (any t carries on round the circle);
 *  `cross` moves sideways (radians, + to the left of travel), `alt` lifts off the surface. */
export const greatCircle = (a: LL, b: LL) => {
  const A = llVec(a);
  const B = llVec(b);
  const omega = Math.acos(THREE.MathUtils.clamp(A.dot(B), -1, 1));
  const E = B.clone().addScaledVector(A, -Math.cos(omega)).normalize();
  const pole = new THREE.Vector3().crossVectors(A, E).normalize();
  const at = (t: number, cross = 0, alt = 0, out = new THREE.Vector3()) => {
    const th = t * omega;
    out.copy(A).multiplyScalar(Math.cos(th)).addScaledVector(E, Math.sin(th));
    if (cross) out.multiplyScalar(Math.cos(cross)).addScaledVector(pole, Math.sin(cross));
    return out.normalize().multiplyScalar(1 + alt);
  };
  const dir = (t: number, out = new THREE.Vector3()) => {
    const th = t * omega;
    return out.copy(A).multiplyScalar(-Math.sin(th)).addScaledVector(E, Math.cos(th)).normalize();
  };
  return { a, b, omega, km: omega * 6371, at, dir, pole };
};
export type Route = ReturnType<typeof greatCircle>;

// ---- textures ------------------------------------------------------------------------------------
const PALETTES = {
  night: { oceanTop: '#10345E', oceanMid: '#0C2A50', land: () => '#3B4B4A', coast: 'rgba(176,206,214,0.55)', grid: 'rgba(190,220,255,0.10)', ice: null as string | null },
  day: {
    oceanTop: '#1E5C9E',
    oceanMid: '#2B73BC',
    land: (cont: string) =>
      ({ Africa: '#B9A46F', Asia: '#9EAA6B', Europe: '#8DA763', 'North America': '#8BA561', 'South America': '#6E9A52', Oceania: '#C4A873' } as Record<string, string>)[cont] ?? '#94A566',
    coast: 'rgba(235,240,230,0.45)',
    grid: 'rgba(255,255,255,0.10)',
    ice: '#EEF2F5' as string | null,
  },
};
export type GlobePalette = keyof typeof PALETTES;

const TEX: Record<string, THREE.Texture> = {};
const earthTexture = (palette: GlobePalette, graticule: boolean) => {
  const key = palette + (graticule ? '+g' : '');
  if (TEX[key]) return TEX[key];
  const P = PALETTES[palette];
  const TW = 4096;
  const TH = 2048;
  const c = document.createElement('canvas');
  c.width = TW;
  c.height = TH;
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 0, TH);
  g.addColorStop(0, P.oceanTop);
  g.addColorStop(0.5, P.oceanMid);
  g.addColorStop(1, P.oceanTop);
  x.fillStyle = g;
  x.fillRect(0, 0, TW, TH);
  if (graticule) {
    x.strokeStyle = P.grid;
    x.lineWidth = 2;
    for (let lon = -180; lon <= 180; lon += 15) {
      x.beginPath();
      x.moveTo(((lon + 180) / 360) * TW, 0);
      x.lineTo(((lon + 180) / 360) * TW, TH);
      x.stroke();
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      x.beginPath();
      x.moveTo(0, ((90 - lat) / 180) * TH);
      x.lineTo(TW, ((90 - lat) / 180) * TH);
      x.stroke();
    }
  }
  const px = (lon: number, lat: number, dl: number): [number, number] => [((lon + dl + 180) / 360) * TW, ((90 - lat) / 180) * TH];
  x.lineJoin = 'round';
  for (const country of WORLD) {
    const ant = country.cont === 'Antarctica';
    if (ant && !P.ice) continue;
    for (const ring of country.rings) {
      const pts: LL[] = [];
      let prev = ring[0][0];
      let shift = 0;
      for (const [lon, lat] of ring) {
        if (lon - prev > 180) shift -= 360;
        if (lon - prev < -180) shift += 360;
        prev = lon;
        pts.push([lon + shift, lat]);
      }
      for (const dl of [-360, 0, 360]) {
        x.beginPath();
        pts.forEach(([lon, lat], i) => {
          const [X, Y] = px(lon, lat, dl);
          if (i === 0) x.moveTo(X, Y);
          else x.lineTo(X, Y);
        });
        x.closePath();
        x.fillStyle = ant ? P.ice! : P.land(country.cont);
        x.fill();
        x.strokeStyle = P.coast;
        x.lineWidth = 2.5;
        x.stroke();
      }
    }
  }
  if (P.ice) {
    // the Arctic pack ice
    const ig = x.createLinearGradient(0, 0, 0, TH * 0.08);
    ig.addColorStop(0, P.ice);
    ig.addColorStop(1, 'rgba(238,242,245,0)');
    x.fillStyle = ig;
    x.fillRect(0, 0, TW, TH * 0.08);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  TEX[key] = t;
  return t;
};

/** A sphere whose UVs are plain lon/lat, so the canvas maps exactly (and matches llVec). */
const earthGeometry = (nLon = 256, nLat = 128) => {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nLat; j++) {
    const lat = -90 + (180 * j) / nLat;
    for (let i = 0; i <= nLon; i++) {
      const lon = -180 + (360 * i) / nLon;
      const v = llVec([lon, lat]);
      pos.push(v.x, v.y, v.z);
      uv.push(i / nLon, j / nLat);
    }
  }
  const row = nLon + 1;
  for (let j = 0; j < nLat; j++)
    for (let i = 0; i < nLon; i++) {
      const a = j * row + i;
      idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
};

// ---- parts ---------------------------------------------------------------------------------------
/** The rim of air: a back-face shell that brightens toward the limb. */
export const Atmosphere: React.FC<{ color?: string; strength?: number }> = ({ color = '#4D8FFF', strength = 0.9 }) => {
  const mat = useMemo(() => {
    const c = new THREE.Color(color);
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: { uColor: { value: new THREE.Vector3(c.r, c.g, c.b) }, uK: { value: strength } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uK; varying vec3 vN; varying vec3 vV;
        void main(){ float rim = pow(clamp(1.0 - abs(dot(vN, vV)) * 2.6, 0.0, 1.0), 2.2); gl_FragColor = vec4(uColor * rim * uK, rim); }`,
    });
  }, [color, strength]);
  return (
    <mesh material={mat}>
      <sphereGeometry args={[1.045, 96, 48]} />
    </mesh>
  );
};

/** The Earth as a unit sphere with its own light: `palette` 'day' (sunlit from the upper left) or
 *  'night' (moonlit, the night side never black). Drop `light={false}` to light it yourself. */
export const EarthGlobe: React.FC<{ palette?: GlobePalette; graticule?: boolean; atmosphere?: boolean; light?: boolean; children?: React.ReactNode }> = ({
  palette = 'day',
  graticule = true,
  atmosphere = true,
  light = true,
  children,
}) => {
  const geo = useMemo(() => earthGeometry(), []);
  const tex = useMemo(() => earthTexture(palette, graticule), [palette, graticule]);
  const day = palette === 'day';
  return (
    <group>
      {light ? (
        <>
          <directionalLight position={[-2.2, 3.2, 2.4]} intensity={day ? 3.0 : 2.6} color={day ? '#FFF6EA' : '#CFE0FF'} />
          <hemisphereLight args={[day ? '#BFD6F5' : '#6F8FC0', day ? '#2A3A55' : '#1A2740', day ? 0.7 : 0.9]} />
        </>
      ) : null}
      <mesh geometry={geo}>
        <meshStandardMaterial map={tex} roughness={day ? 0.7 : 0.78} metalness={0} />
      </mesh>
      {atmosphere ? <Atmosphere color={day ? '#5A9BFF' : '#4D8FFF'} strength={day ? 1.0 : 0.9} /> : null}
      {children}
    </group>
  );
};

/** A route on the globe: a thin tube along the great circle; `drawn` (0..1) of it is bright. */
export const GlobeRoute: React.FC<{ route: Route; drawn?: number; color?: string; dim?: string; width?: number; alt?: number; from?: number; to?: number }> = ({
  route,
  drawn = 1,
  color = '#FFCC00',
  dim = '#8FA3B8',
  width = 0.0035,
  alt = 0.004,
  from = 0,
  to = 1,
}) => {
  const N = 160;
  const pts = useMemo(() => Array.from({ length: N + 1 }, (_, i) => route.at(from + ((to - from) * i) / N, 0, alt)), [route, from, to, alt]);
  const k = Math.max(1, Math.min(N, Math.round(drawn * N)));
  const bright = useMemo(() => (drawn > 0 ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(0, k + 1)), k * 2, width, 8, false) : null), [pts, k, width, drawn]);
  const rest = useMemo(() => (k < N ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(k)), (N - k) * 2, width * 0.6, 6, false) : null), [pts, k, width]);
  return (
    <>
      {bright ? (
        <mesh geometry={bright}>
          <meshBasicMaterial color={new THREE.Color(color).multiplyScalar(1.4)} toneMapped={false} />
        </mesh>
      ) : null}
      {rest ? (
        <mesh geometry={rest}>
          <meshBasicMaterial color={dim} transparent opacity={0.6} />
        </mesh>
      ) : null}
    </>
  );
};

/** A glowing dot on the surface (an airport, a city). */
export const GlobeDot: React.FC<{ at: LL; size?: number; color?: string }> = ({ at, size = 0.012, color = '#FFFFFF' }) => {
  const p = useMemo(() => llVec(at, 1.003), [at[0], at[1]]);
  return (
    <mesh position={p}>
      <sphereGeometry args={[size, 16, 12]} />
      <meshBasicMaterial color={new THREE.Color(color).multiplyScalar(1.6)} toneMapped={false} />
    </mesh>
  );
};

/** Stars: small unlit discs on a far sphere (behind a globe, out a cockpit window). */
export const Stars: React.FC<{ count?: number; radius?: number; scale?: number; visible?: boolean }> = ({ count = 900, radius = 90, scale = 1, visible = true }) => {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10), new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, fog: false }), count);
    m.frustumCulled = false;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const y = hash01(i, 11) * 2 - 1;
      const a = hash01(i, 12) * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      o.position.set(Math.cos(a) * r * radius, y * radius, Math.sin(a) * r * radius);
      o.lookAt(0, 0, 0);
      const big = Math.pow(hash01(i, 13), 6);
      o.scale.setScalar((0.045 + 0.11 * big) * scale * (radius / 90));
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      const b = 0.55 + 0.9 * hash01(i, 14) + big;
      c.setRGB(b, b, b * (0.92 + 0.2 * hash01(i, 15)));
      m.setColorAt(i, c);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  }, [count, radius, scale]);
  return <primitive object={mesh} visible={visible} />;
};
