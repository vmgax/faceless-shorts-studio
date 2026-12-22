// LOOK LAB — a 16.5 s style prototype (not a batch Short, no voice): five places in the clay-render
// look, a HUD layer and keyword captions. The study behind it: @SizedUnderstood, 2026-12-18.
//   node scripts/frames.mjs LookLab 0,60,130,200 --scale=0.5 --gl=angle
// Caption timings are estimates (no voice was generated for this test).
import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import * as THREE from 'three';
import { Cam, CamRig, EASE_INOUT, prog, projectPx, pushCam, skyGradient, StudioRender, V3 } from '../../lib/real3d/studio';
import { bagTop, TRAY, TraySet } from '../../lib/real3d/props';
import { cloudDrift, makeCloudSky } from '../../lib/real3d/skyclouds';
import { timeWords } from '../../lib/shorts';
import { HANGAR, HANGAR_BG, HangarSet, SkySet } from '../../lib/real3d/sets';
import { CabinSet, CUTAWAY_ANCHORS, CutawaySet } from '../../lib/real3d/interiors';
import { Callout, KeyCaptions, KeyLine, Readout } from '../../lib/real3d/hud';

export const compositionConfig = {
  id: 'LookLab',
  durationInSeconds: 16.5,
  fps: 30,
  width: 1080,
  height: 1920,
};

const FPS = compositionConfig.fps;
const END = Math.round(compositionConfig.durationInSeconds * FPS);

type SetId = 'hangar' | 'sky' | 'cutaway' | 'cabin' | 'tray';
type ShotDef = { at: number; set: SetId; a: Cam; b: Cam };

const F = HANGAR.floor;
const HANGAR_PROBE: V3 = [-10, 1, 24]; // where the hangar is captured for the paint's reflections
const BAG_AT: V3 = [-0.03, TRAY.top, -0.06];
const SHOTS: ShotDef[] = [
  {
    at: 0,
    set: 'hangar',
    a: { pos: [-14, F + 1.8, -28], target: [4.5, 2.6, 30], fov: 50 },
    b: { pos: [-11.5, F + 1.7, -23], target: [4.5, 2.5, 30], fov: 50 },
  },
  {
    at: 100,
    set: 'sky',
    a: { pos: [-112, 12, -84], target: [0, -1, 34], fov: 40 },
    b: { pos: [-99, 8, -69], target: [0, -1, 34], fov: 40 },
  },
  {
    at: 200,
    set: 'cutaway',
    a: { pos: [-13, 2.5, -27], target: [0.3, -2.2, -3], fov: 44 },
    b: { pos: [-9.5, 2.0, -26.5], target: [0.3, -2.2, -3], fov: 44 },
  },
  {
    at: 300,
    set: 'cabin',
    a: { pos: [-1.35, 1.6, -1.2], target: [-1.2, 0.95, -30], fov: 62 },
    b: { pos: [-1.35, 1.58, -3.4], target: [-1.15, 0.93, -30], fov: 62 },
  },
  {
    at: 395,
    set: 'tray',
    a: { pos: [0.3, 1.1, 1.0], target: [-0.04, 0.95, -0.1], fov: 40, near: 0.02, far: 50 },
    b: { pos: [0.26, 1.06, 0.88], target: [-0.04, 0.95, -0.1], fov: 40, near: 0.02, far: 50 },
  },
];

const LINES: KeyLine[] = [
  { text: 'Every airliner is basically a balloon.', start: 0.25, end: 2.9, keys: ['balloon.'] },
  { text: 'At thirty-five thousand feet, the air is too thin to breathe.', start: 3.45, end: 6.4, keys: ['thin'] },
  { text: 'So the cabin gets pumped full of air.', start: 6.85, end: 9.6, keys: ['pumped'] },
  { text: 'Inside, it feels like eight thousand feet, at most.', start: 10.1, end: 12.9, keys: ['eight', 'thousand', 'feet,'] },
  { text: "That's why your bag of chips puffs up.", start: 13.35, end: 15.9, keys: ['puffs'] },
];

// the bag swells on the word "puffs" (brand §5: the picture does what the voice says)
const PUFF_F = Math.round((timeWords(LINES[4]).find((w) => w.w === 'puffs')?.start ?? 15) * FPS);

const shotAt = (f: number) => {
  let i = 0;
  while (i + 1 < SHOTS.length && f >= SHOTS[i + 1].at) i++;
  const s = SHOTS[i];
  const end = i + 1 < SHOTS.length ? SHOTS[i + 1].at : END;
  return { i, s, t: prog(f, s.at, end), end };
};

export const LookLab: React.FC = () => {
  const f = useCurrentFrame();
  const { s, t } = shotAt(f);
  const cam = pushCam(s.a, s.b, t);
  const bgHangar = useMemo(() => skyGradient(HANGAR_BG), []);
  const bgTray = useMemo(() => new THREE.Color('#C4CAD1'), []);
  const cloudSky = useMemo(() => makeCloudSky(), []);
  const puff = 0.12 + 0.88 * EASE_INOUT(prog(f, PUFF_F - 3, PUFF_F + 30));
  const at = (p: V3) => projectPx(cam, p);
  return (
    <AbsoluteFill style={{ background: '#CFE4F8' }}>
      <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: cam.fov, position: cam.pos, near: 0.1, far: 5000 }}>
        <CamRig cam={cam} />
        {s.set === 'hangar' ? (
          <>
            <StudioRender background={bgHangar} env={0.85} aoRadius={3} exposure={0.92} bloom={0.2} bloomThreshold={3.2} envProbe={HANGAR_PROBE} />
            <HangarSet />
          </>
        ) : s.set === 'sky' ? (
          <>
            <StudioRender backdrop={cloudSky} drift={cloudDrift(f)} env={0.75} aoRadius={6} exposure={1.0} envKind="sky" />
            <SkySet frame={f} />
          </>
        ) : s.set === 'cutaway' ? (
          <>
            <StudioRender backdrop={cloudSky} drift={cloudDrift(f, FPS, 40)} env={0.6} aoRadius={0.8} aoIntensity={1.2} exposure={1.0} envKind="sky" />
            <CutawaySet frame={f} />
          </>
        ) : s.set === 'cabin' ? (
          <>
            <StudioRender background={null} env={0.45} aoRadius={0.6} aoIntensity={1.3} exposure={0.92} />
            <CabinSet />
          </>
        ) : (
          <>
            <StudioRender background={bgTray} env={0.6} aoRadius={0.05} aoIntensity={1.2} exposure={1.0} />
            <TraySet puff={puff} bagAt={BAG_AT} />
          </>
        )}
      </ThreeCanvas>

      {/* ---- overlay layer ---- */}
      {s.set === 'hangar' ? <Callout anchor={at([-3.36, 1.2, 14])} label="Pressure hull" at={36} until={100} dx={50} dy={-300} run={40} /> : null}
      <Readout eyebrow="Cruise altitude" from={0} to={35000} unit="ft" sub="10.7 km" at={105} count={45} until={200} y={330} />
      {s.set === 'cutaway' ? (
        <>
          <Callout anchor={at(CUTAWAY_ANCHORS.upper)} label="Upper deck" at={212} until={300} dx={70} dy={-250} run={50} />
          <Callout anchor={at(CUTAWAY_ANCHORS.main)} label="Main deck" at={222} until={300} dx={-50} dy={-70} run={-40} />
          <Callout anchor={at(CUTAWAY_ANCHORS.cargo)} label="Cargo hold" at={232} until={300} dx={150} dy={30} run={40} accent />
        </>
      ) : null}
      <Readout eyebrow="Cabin feels like" from={35000} to={8000} unit="ft" sub="2.4 km, at most" at={315} count={40} until={395} y={330} tone="dark" />
      {s.set === 'tray' ? <Callout anchor={at(bagTop(BAG_AT))} label="Sealed at sea level" at={405} until={END + 30} dx={70} dy={-160} run={40} /> : null}
      <KeyCaptions lines={LINES} y={s.set === 'tray' ? 1410 : 1300} />
    </AbsoluteFill>
  );
};

export default LookLab;
