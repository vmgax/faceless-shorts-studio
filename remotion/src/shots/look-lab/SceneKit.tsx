// SCENE KIT — a 20 s tour of lib/real3d/scenekit.ts (not a batch Short, no voice): every kit set,
// built from kit parts only, so build workers (and frame-qa) can see what each looks like before
// reaching for it. Each shot's label names the parts it uses.
//   node scripts/frames.mjs SceneKit 30,90,150,210,270,330,390,450,510,570 --scale=0.5 --gl=angle
import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import * as THREE from 'three';
import {
  Cam,
  CamRig,
  CabinAisle,
  cabinLayout,
  Cessna,
  EarthGlobe,
  GalleyCart,
  GlobeDot,
  GlobeRoute,
  GrassBlades,
  greatCircle,
  Ground,
  LL,
  Mountains,
  Outdoors,
  Pavement,
  prog,
  pushCam,
  RENDER,
  Room,
  Runway,
  runwayPoint,
  Scrub,
  Stars,
  StudioRender,
  TRAY_TABLE,
  TreeLine,
  V3,
  WindowSeat,
  smoothSlab,
  smoothBox,
} from '../../lib/real3d/scenekit';
import { FONT_MONO } from '../../fonts';

export const compositionConfig = {
  id: 'SceneKit',
  durationInSeconds: 20,
  fps: 30,
  width: 1080,
  height: 1920,
};

const SHOT = 60;
type SetId = 'runway' | 'aerial' | 'night' | 'desert' | 'narrow' | 'wide' | 'seat' | 'room' | 'hall' | 'globe';
const ORDER: SetId[] = ['runway', 'aerial', 'night', 'desert', 'narrow', 'wide', 'seat', 'room', 'hall', 'globe'];
const LABEL: Record<SetId, string> = {
  runway: 'Outdoors golden · Ground lawn · GrassBlades · Runway 27 · Pavement taxi · TreeLine',
  aerial: 'Outdoors noon · Runway markings from 180 m · RENDER.aerial',
  night: 'Outdoors night · Runway lights="on" · RENDER.night',
  desert: 'Outdoors desert · Ground sand · Pavement road · Scrub · Mountains · Cessna',
  narrow: 'CabinAisle narrow (3-3) · galley bulkhead · CabinSeats',
  wide: 'CabinAisle wide (3-3-3) · GalleyCart',
  seat: 'WindowSeat · SeatBackTray (smoothSlab table) · WindowWall',
  room: 'Room vinyl / block / troffer · smoothSlab desks',
  hall: 'Room terrazzo / plaster / strip lights',
  globe: 'EarthGlobe day · greatCircle JFK → LHR · GlobeRoute · Stars',
};

// ---- the airfield ------------------------------------------------------------------------------
const RW = { at: [0, 0] as [number, number], heading: 270, length: 2400, width: 45 };
const offRunway = (_x: number, z: number) => Math.abs(z) > 23.2;
const LOW_A: Cam = { pos: runwayPoint(RW, 20, -29, 2.2), target: runwayPoint(RW, 110, -6, 0), fov: 52 };
const LOW_B: Cam = { pos: runwayPoint(RW, 28, -29, 2.1), target: runwayPoint(RW, 118, -6, 0), fov: 52 };
const AIR_A: Cam = { pos: runwayPoint(RW, -260, 0, 170), target: runwayPoint(RW, 260, 0, 0), fov: 45 };
const AIR_B: Cam = { pos: runwayPoint(RW, -230, 0, 160), target: runwayPoint(RW, 260, 0, 0), fov: 45 };
const NIGHT_A: Cam = { pos: runwayPoint(RW, -30, -6, 3.2), target: runwayPoint(RW, 900, 0, 0), fov: 46 };
const NIGHT_B: Cam = { pos: runwayPoint(RW, -10, -6, 3.1), target: runwayPoint(RW, 900, 0, 0), fov: 46 };
const GRASS_AT: V3 = [LOW_A.pos[0] - 9, 0, LOW_A.pos[2]];

// ---- the desert road: the Cessna flies up the road toward the camera's left
const planeAt = (t: number): V3 => [0, 14 - 4 * t, 40 - 70 * t];

// ---- the cabins ----------------------------------------------------------------------------------
const NARROW = cabinLayout('narrow', 22);
const WIDE = cabinLayout('wide', 18);

// ---- the globe -----------------------------------------------------------------------------------
const JFK: LL = [-73.78, 40.64];
const LHR: LL = [-0.46, 51.48];

const camFor = (set: SetId, t: number, f: number): Cam => {
  switch (set) {
    case 'runway':
      return pushCam(LOW_A, LOW_B, t);
    case 'aerial':
      return pushCam(AIR_A, AIR_B, t);
    case 'night':
      return pushCam(NIGHT_A, NIGHT_B, t);
    case 'desert': {
      const p = planeAt(t);
      return { pos: [11, 1.7, 26], target: [p[0] * 0.5, p[1] * 0.55, p[2] * 0.7], fov: 50 };
    }
    case 'narrow':
      return pushCam({ pos: [0, 1.62, -0.6], target: [0.02, 1.0, -NARROW.len], fov: 58 }, { pos: [0, 1.6, -1.6], target: [0.02, 1.0, -NARROW.len], fov: 58 }, t);
    case 'wide':
      return pushCam({ pos: [-0.96, 1.6, -0.6], target: [-0.9, 1.0, -WIDE.len], fov: 56 }, { pos: [-0.96, 1.58, -1.4], target: [-0.9, 1.0, -WIDE.len], fov: 56 }, t);
    case 'seat':
      return pushCam({ pos: [0.6, 1.23, 0.235], target: [-0.05, 0.78, -0.04], fov: 52, near: 0.02 }, { pos: [0.55, 1.2, 0.2], target: [-0.05, 0.78, -0.04], fov: 52, near: 0.02 }, t);
    case 'room':
      return pushCam({ pos: [1.2, 1.65, 4.2], target: [-0.4, 1.0, -3.5], fov: 54 }, { pos: [0.9, 1.6, 3.4], target: [-0.4, 1.0, -3.5], fov: 54 }, t);
    case 'hall':
      return pushCam({ pos: [-2, 1.7, 6.5], target: [0.5, 3.4, -6], fov: 58 }, { pos: [-1.6, 1.7, 5.5], target: [0.5, 3.4, -6], fov: 58 }, t);
    case 'globe': {
      const route = greatCircle(JFK, LHR);
      const mid = route.at(0.5);
      const eye = mid.clone().normalize().multiplyScalar(3.6 - 0.25 * t).add(new THREE.Vector3(0, -0.5, 0));
      return { pos: [eye.x, eye.y, eye.z], target: [mid.x * 0.35, mid.y * 0.35, mid.z * 0.35], fov: 40, near: 0.01, far: 300 };
    }
  }
};

const Desk: React.FC<{ position: V3; yaw?: number }> = ({ position, yaw = 0 }) => {
  const g = useMemo(() => ({ top: smoothSlab(1.5, 0.75, 0.035, { corner: 0.02, edge: 0.01 }), leg: smoothBox(0.05, 0.72, 0.05, 0.01), modesty: smoothBox(1.4, 0.4, 0.02, 0.006) }), []);
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh geometry={g.top} position={[0, 0.74, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#8C6F52" roughness={0.55} />
      </mesh>
      {[
        [-0.7, -0.33],
        [0.7, -0.33],
        [-0.7, 0.33],
        [0.7, 0.33],
      ].map(([x, z], i) => (
        <mesh key={i} geometry={g.leg} position={[x, 0.36, z]} castShadow>
          <meshStandardMaterial color="#3A3F44" roughness={0.4} metalness={0.6} />
        </mesh>
      ))}
      <mesh geometry={g.modesty} position={[0, 0.5, -0.33]} castShadow>
        <meshStandardMaterial color="#3A3F44" roughness={0.5} metalness={0.4} />
      </mesh>
    </group>
  );
};

export const SceneKit: React.FC = () => {
  const f = useCurrentFrame();
  const k = Math.min(ORDER.length - 1, Math.floor(f / SHOT));
  const set = ORDER[k];
  const t = prog(f, k * SHOT, (k + 1) * SHOT);
  const cam = camFor(set, t, f);
  const route = useMemo(() => greatCircle(JFK, LHR), []);
  const bgSeat = useMemo(() => new THREE.Color('#BFC5CC'), []);
  const bgDark = useMemo(() => new THREE.Color('#1C2023'), []);
  const bgSpace = useMemo(() => new THREE.Color('#02040A'), []);
  return (
    <AbsoluteFill style={{ background: '#111' }}>
      <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: cam.fov, position: cam.pos, near: 0.1, far: 5000 }}>
        <CamRig cam={cam} />
        {set === 'runway' ? (
          <>
            <StudioRender {...RENDER.outdoor} />
            <Outdoors sky="golden" focus={[GRASS_AT[0] - 20, 0, GRASS_AT[2] - 15]} span={60} ground="#8E9A6A" haze={[200, 3200]} />
            <Ground kind="lawn" size={[5000, 3000]} />
            <GrassBlades center={GRASS_AT} radius={14} count={70000} height={0.12} frame={f} keep={offRunway} />
            <Runway {...RW} />
            <Pavement from={[-1150, -190]} to={[1150, -190]} width={23} lines="taxi" />
            <Pavement from={[1100, -24]} to={[1100, -178]} width={23} lines="taxi" />
            <TreeLine from={[-2300, -1100]} to={[-2300, 1100]} count={260} depth={60} />
            <TreeLine from={[-2200, -700]} to={[1600, -700]} count={260} depth={50} />
          </>
        ) : set === 'aerial' ? (
          <>
            <StudioRender {...RENDER.aerial} aoRadius={4} />
            <Outdoors sky="noon" focus={runwayPoint(RW, 260, 0, 0)} span={420} far={2400} ground="#8E9A6A" haze={[800, 6500]} />
            <Ground kind="lawn" size={[5000, 3000]} />
            <Runway {...RW} />
            <Pavement from={[-1150, -190]} to={[1150, -190]} width={23} lines="taxi" />
            <Pavement from={[1100, -24]} to={[1100, -178]} width={23} lines="taxi" />
            <TreeLine from={[-2300, -1100]} to={[-2300, 1100]} count={260} depth={60} />
            <TreeLine from={[-2200, -700]} to={[1600, -700]} count={260} depth={50} />
          </>
        ) : set === 'night' ? (
          <>
            <StudioRender {...RENDER.night} background={null} />
            <Outdoors sky="night" focus={runwayPoint(RW, 120, 0, 0)} span={160} ground="#2A3328" haze={[300, 3500]} />
            <Ground kind="lawn" size={[5000, 3000]} tint="#9AA0A8" />
            <Runway {...RW} lights="on" />
            <Stars radius={4000} />
          </>
        ) : set === 'desert' ? (
          <>
            <StudioRender {...RENDER.outdoor} />
            <Outdoors sky="desert" focus={[0, 10, 20]} span={60} ground="#C9AE86" haze={[500, 4500]} />
            <Ground kind="sand" size={3000} />
            <Pavement from={[0, 1500]} to={[0, -1500]} width={7} lines="road" />
            <Scrub area={[-300, 300, -900, 300]} count={700} keep={(x) => Math.abs(x) > 5.5} />
            <Mountains radius={3000} />
            <Cessna position={planeAt(t)} propAngle={f * 1.7} bank={0.05} />
          </>
        ) : set === 'narrow' ? (
          <>
            <StudioRender {...RENDER.cabin} background={null} />
            <CabinAisle type="narrow" rows={22} />
          </>
        ) : set === 'wide' ? (
          <>
            <StudioRender {...RENDER.cabin} background={null} />
            <CabinAisle type="wide" rows={18} fabric="#4A2E3A" />
            <GalleyCart position={[-0.96, 0, WIDE.rowZ(7)]} />
          </>
        ) : set === 'seat' ? (
          <>
            <StudioRender {...RENDER.closeup} background={bgSeat} />
            <WindowSeat drift={f * 0.0004}>
              <mesh position={[0.12, TRAY_TABLE.top + 0.046, 0.02]} castShadow>
                <cylinderGeometry args={[0.035, 0.026, 0.092, 48]} />
                <meshPhysicalMaterial color="#F6F9FC" transparent opacity={0.5} roughness={0.08} clearcoat={1} />
              </mesh>
            </WindowSeat>
          </>
        ) : set === 'room' ? (
          <>
            <StudioRender {...RENDER.interior} background={bgDark} />
            <Room w={11} d={10} h={3.4} floor="vinyl" walls="block" wallTint="#A9B4A9" backTint="#55615C" lights="troffer" grid={[3, 3]} open={['front']}>
              <Desk position={[-2.2, 0, -1.6]} yaw={0.08} />
              <Desk position={[1.6, 0, -2.4]} yaw={-0.12} />
              <Desk position={[-0.6, 0, 1.0]} yaw={0.04} />
            </Room>
          </>
        ) : set === 'hall' ? (
          <>
            <StudioRender {...RENDER.interior} background={bgDark} />
            <Room w={15} d={15} h={6.2} floor="terrazzo" walls="plaster" ceiling="#E4E3DE" lights="strip" grid={[3, 3]} glow={2.4} open={['front']} holes={[{ wall: 'back', x: 0, y: 0, w: 2.4, h: 2.6 }]} />
            <mesh position={[0, 1.3, -9]}>
              <planeGeometry args={[4, 3]} />
              <meshBasicMaterial color="#050506" />
            </mesh>
          </>
        ) : (
          <>
            <StudioRender envKind="room" env={0.3} exposure={1.0} ao={false} bloom={0.4} bloomThreshold={1.2} background={bgSpace} />
            <EarthGlobe palette="day">
              <GlobeRoute route={route} drawn={0.15 + 0.85 * t} />
              <GlobeDot at={JFK} />
              <GlobeDot at={LHR} />
            </EarthGlobe>
            <Stars />
          </>
        )}
      </ThreeCanvas>
      <div style={{ position: 'absolute', left: 48, right: 48, top: 120, color: '#FFFFFF', fontFamily: FONT_MONO, fontSize: 30, lineHeight: 1.35, textShadow: '0 2px 8px rgba(0,0,0,0.8)' }}>
        <div style={{ color: '#FFCC00', fontSize: 34, marginBottom: 8 }}>{`scenekit · ${set}`}</div>
        {LABEL[set]}
      </div>
    </AbsoluteFill>
  );
};

export default SceneKit;
