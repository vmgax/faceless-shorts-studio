// REAL3D SCENE KIT · skies — outdoor sky, sun and haze as named presets, plus StudioRender presets
// for each kind of set (2026-12-22). Values are the ones shorts 26–31 converged on after frame-qa.
//
//   <StudioRender {...RENDER.outdoor} />                    renderer settings for the set
//   <Outdoors sky="golden" focus={[0, 0, 0]} span={40} ground="#8E9A6A" haze={[150, 2400]} />
//       = <SkyDome/> (gradient dome + sun disc) + <Daylight/> (sun with soft shadows + sky/ground
//         fill) + fog in the sky's haze colour. Everything inside the camera's far plane (5000 m).
//
// Sun directions point FROM the scene TOWARD the sun; world frame y up, north −z, east +x.
// The house sun (brand.md) is upper left from above: 'noon'.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { KeyLight, V3 } from './studio';

export type Sky = {
  /** dome colours: zenith, 25° up, horizon */
  top: string;
  mid: string;
  horizon: string;
  /** toward the sun (any length) */
  sun: V3;
  sunColor: string;
  sunIntensity: number;
  /** draw the sun's disc in the dome (off when it would be in shot behind a subject) */
  disc: boolean;
  /** hemisphere fill: strength and its sky colour */
  fill: number;
  fillSky: string;
  /** fog colour (matches the horizon so far things melt into it) */
  haze: string;
  /** exposure for StudioRender */
  exposure: number;
};

export type SkyName = 'noon' | 'golden' | 'desert' | 'overcast' | 'dusk' | 'night';
export const SKIES: Record<SkyName, Sky> = {
  /** clear midday, the house sun upper left from above (short-29's airfield) */
  noon: { top: '#2F6EC2', mid: '#86B7EA', horizon: '#D9E8F5', sun: [-0.5, 0.78, 0.42], sunColor: '#FFF4E2', sunIntensity: 2.7, disc: true, fill: 0.75, fillSky: '#D6E8FF', haze: '#CFE0EE', exposure: 1.0 },
  /** an hour after sunrise / before sunset: long warm shadows */
  golden: { top: '#4F86C8', mid: '#A3C3E4', horizon: '#F3D7B2', sun: [-0.62, 0.26, 0.5], sunColor: '#FFDDAE', sunIntensity: 2.9, disc: true, fill: 0.7, fillSky: '#C9DBF2', haze: '#E8D7C2', exposure: 1.0 },
  /** dry desert air: pale warm horizon, deep blue zenith, a low sun ahead (short-28) */
  desert: { top: '#4C8BD8', mid: '#9CC3EC', horizon: '#F0DCC0', sun: [0.45, 0.3, -0.84], sunColor: '#FFE3BC', sunIntensity: 3.0, disc: true, fill: 0.85, fillSky: '#BFD9F7', haze: '#EAD9C0', exposure: 1.0 },
  /** flat grey overcast: no hard shadows, soft even light */
  overcast: { top: '#9EA7B1', mid: '#BFC6CD', horizon: '#D6DADE', sun: [-0.3, 0.9, 0.3], sunColor: '#F2F4F6', sunIntensity: 0.9, disc: false, fill: 1.25, fillSky: '#E4E8EC', haze: '#CDD2D6', exposure: 1.05 },
  /** just after sunset: orange horizon, violet sky, the last light raking in */
  dusk: { top: '#24365E', mid: '#7D7EA6', horizon: '#F0A574', sun: [0.7, 0.07, -0.7], sunColor: '#FFB47C', sunIntensity: 1.7, disc: true, fill: 0.55, fillSky: '#8E92BE', haze: '#B9A3A4', exposure: 1.05 },
  /** moonlit night: a little blue key, deep sky (pair with runway lights and bloom) */
  night: { top: '#03060D', mid: '#0A1426', horizon: '#18253D', sun: [-0.4, 0.6, 0.5], sunColor: '#BFD3FF', sunIntensity: 0.55, disc: false, fill: 0.35, fillSky: '#3A4E78', haze: '#0E1828', exposure: 1.0 },
};
const skyOf = (s: SkyName | Sky): Sky => (typeof s === 'string' ? SKIES[s] : s);

/** StudioRender settings per kind of set (spread them, then override what the shot needs). */
export const RENDER = {
  /** outdoors near the ground (an airfield, a road): sky reflections, AO at prop scale */
  outdoor: { envKind: 'sky' as const, env: 0.55, exposure: 1.0, aoRadius: 1.4, aoIntensity: 1, background: null },
  /** outdoors seen from high up (a whole airport, farm country): AO at building scale, softer */
  aerial: { envKind: 'sky' as const, env: 0.55, exposure: 1.0, aoRadius: 14, aoIntensity: 0.6, background: null },
  /** a room (a hall, an office, a hangar): room reflections, a touch of glow on the lights */
  interior: { envKind: 'room' as const, env: 0.5, exposure: 1.0, aoRadius: 0.5, aoIntensity: 1.1, bloom: 0.25, bloomThreshold: 1.7 },
  /** the airliner cabin aisle (short-31) */
  cabin: { envKind: 'room' as const, env: 0.45, exposure: 0.92, aoRadius: 0.6, aoIntensity: 1.3, bloom: 0.15, bloomThreshold: 2.0 },
  /** a tabletop close-up (props a few cm across): tight AO, soft highlight glow (short-31's tray) */
  closeup: { envKind: 'room' as const, env: 0.6, exposure: 1.0, aoRadius: 0.05, aoIntensity: 1.15, bloom: 0.18, bloomThreshold: 2.2 },
  /** night: little fill, lights bloom */
  night: { envKind: 'room' as const, env: 0.22, exposure: 1.0, aoRadius: 0.8, aoIntensity: 1, bloom: 0.5, bloomThreshold: 1.1 },
};

/** A gradient dome with a soft glow round the sun and (optionally) its disc. Unlit and unfogged.
 *  Keep `radius` inside the camera's far plane (CamRig's default far is 5000). */
export const SkyDome: React.FC<{ sky?: SkyName | Sky; radius?: number; center?: V3; disc?: boolean }> = ({ sky = 'noon', radius = 4600, center = [0, 0, 0], disc }) => {
  const S = skyOf(sky);
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(radius, 64, 32);
    const p = g.getAttribute('position');
    const sun = new THREE.Vector3(...S.sun).normalize();
    const hor = new THREE.Color(S.horizon);
    const mid = new THREE.Color(S.mid);
    const top = new THREE.Color(S.top);
    const glow = new THREE.Color(S.sunColor);
    const c = new THREE.Color();
    const v = new THREE.Vector3();
    const col: number[] = [];
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i), p.getY(i), p.getZ(i)).normalize();
      const h = Math.max(0, v.y);
      if (h < 0.25) c.copy(hor).lerp(mid, Math.pow(h / 0.25, 0.7));
      else c.copy(mid).lerp(top, Math.min(1, (h - 0.25) / 0.6));
      // the bright air round the sun
      const k = Math.max(0, v.dot(sun));
      c.lerp(glow, 0.45 * Math.pow(k, 10) + 0.12 * Math.pow(k, 3));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [radius, S]);
  const sunPos = useMemo(() => {
    const d = new THREE.Vector3(...S.sun).normalize().multiplyScalar(radius * 0.9);
    return [d.x, d.y, d.z] as V3;
  }, [S, radius]);
  return (
    <group position={center}>
      <mesh geometry={geo} renderOrder={-10}>
        <meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} depthWrite={false} />
      </mesh>
      {disc ?? S.disc ? (
        <mesh position={sunPos} renderOrder={-9}>
          <sphereGeometry args={[radius * 0.017, 24, 16]} />
          <meshBasicMaterial color={new THREE.Color(S.sunColor).multiplyScalar(9)} fog={false} toneMapped={false} depthWrite={false} />
        </mesh>
      ) : null}
    </group>
  );
};

/** The sun (one soft-shadow key light along the sky's sun direction, aimed at `focus`) plus the
 *  sky/ground fill. `span` is the half-size of the sharp-shadow box: just big enough for the shot. */
export const Daylight: React.FC<{ sky?: SkyName | Sky; focus?: V3; span?: number; far?: number; ground?: string; intensity?: number }> = ({
  sky = 'noon',
  focus = [0, 0, 0],
  span = 40,
  far = 900,
  ground = '#8E9A6A',
  intensity,
}) => {
  const S = skyOf(sky);
  const d = new THREE.Vector3(...S.sun).normalize().multiplyScalar(far * 0.5);
  return (
    <KeyLight
      pos={[focus[0] + d.x, focus[1] + d.y, focus[2] + d.z]}
      target={focus}
      intensity={intensity ?? S.sunIntensity}
      color={S.sunColor}
      span={span}
      far={far}
      fill={S.fill}
      sky={S.fillSky}
      ground={ground}
      bias={-0.0004}
    />
  );
};

/** Sky + sun + haze in one: the whole outdoor light rig. `haze` is the fog's [near, far] in metres
 *  (false for a view from straight above, where fog would grey the ground). */
export const Outdoors: React.FC<{
  sky?: SkyName | Sky;
  focus?: V3;
  span?: number;
  far?: number;
  /** the ground's colour for the bounce fill: lawn '#8E9A6A', sand '#C9AE86', concrete '#A19E96' */
  ground?: string;
  haze?: [number, number] | false;
  dome?: boolean;
  disc?: boolean;
}> = ({ sky = 'noon', focus = [0, 0, 0], span = 40, far = 900, ground, haze = [150, 2600], dome = true, disc }) => {
  const S = skyOf(sky);
  return (
    <>
      {haze ? <fog attach="fog" args={[S.haze, haze[0], haze[1]]} /> : null}
      {dome ? <SkyDome sky={S} center={[focus[0], 0, focus[2]]} disc={disc} /> : null}
      <Daylight sky={S} focus={focus} span={span} far={far} ground={ground} />
    </>
  );
};
