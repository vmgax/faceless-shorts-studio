// Working example of lib/shots3d.tsx (2026-12-17): one aircraft, six shots in ten seconds, with
// hard cuts, glides, a slow push inside each held shot, and a speed boost that makes the deck
// rush and streak. Not a Short: no VO, no captions. Copy the pattern, not the timings.
//
//   node scripts/frames.mjs ShotsDemo 0,45,75,100,140,170,215,260,299 --scale=0.5 --gl=angle
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { A380Mesh, A380_CENTER_Z, CloudDeck, SkyLights, engineMounts } from '../../lib/aero3d';
import { A380 } from '../../lib/aero';
import { DepthForeground } from '../../lib/depth';
import { CLEAR_DAY, SignTitle } from '../../lib/look';
import { Boost, DeckStreaks, Shot, ShotFog, ShotRig, deckDepth, deckTravel, shadowFor, shotCamera, streakStrength } from '../../lib/shots3d';
import { ProgressBar } from '../../lib/shorts';
import { DAY } from '../../brand';

export const compositionConfig = {
  id: 'ShotsDemo',
  durationInSeconds: 10,
  fps: 30,
  width: 1080,
  height: 1920,
};

const END = compositionConfig.durationInSeconds * compositionConfig.fps;
const NOSE_Z = -A380_CENTER_Z; // the mesh's nose sits here, so its middle is on the origin
const SUBJECT = { center: [0, 0, 0] as [number, number, number], lengthM: A380.lengthM, spanM: A380.spanM };
const ENGINE = engineMounts()[2]; // outboard starboard engine, in the mesh's own frame

const SHOTS: Shot[] = [
  { at: 0, view: 'top', push: 0.05 },
  { at: 60, view: 'chase' }, // cut
  { at: 120, view: 'side', move: 'glide', glide: 24 },
  { at: 180, view: 'front' }, // cut
  { at: 210, view: 'close', focus: [ENGINE.x, ENGINE.y, NOSE_Z + ENGINE.exitZ] }, // cut to the engine
  { at: 250, view: 'top', move: 'glide', glide: 30 }, // back to straight down for the loop
];
// "it goes fast": the deck rushes 5x during the chase and side shots
const BOOSTS: Boost[] = [{ from: 70, to: 175, x: 5 }];
const SIGNS: [number, string][] = [
  [0, 'top'],
  [60, 'chase · cut'],
  [120, 'side · glide'],
  [180, 'front · cut'],
  [210, 'close · cut'],
  [250, 'top · glide'],
];

export const ShotsDemo: React.FC = () => {
  const f = useCurrentFrame();
  const cam = shotCamera(f, SHOTS, SUBJECT, END);
  const depth = deckDepth(cam);
  const travel = deckTravel(f, END, BOOSTS);
  const label = [...SIGNS].reverse().find(([at]) => f >= at)![1];
  const L = CLEAR_DAY.light;
  const D = CLEAR_DAY.deck;
  return (
    <AbsoluteFill style={{ background: CLEAR_DAY.bg }}>
      <ThreeCanvas width={1080} height={1920} flat shadows="variance" camera={{ fov: cam.fov, position: cam.pos, near: 1, far: 9000 }}>
        <ShotRig cam={cam} />
        <ShotFog cam={cam} />
        <SkyLights keyColor={L.key} keyIntensity={L.intensity} keyPos={L.pos} sky={L.sky} ground={L.ground} fill={L.fill} shadowIntensity={shadowFor(cam)} />
        <CloudDeck depth={depth} sizeM={3200} offsetZ={travel} gap={D.gap} top={D.top} coverage={D.coverage} tint={D.tint} floor={D.floor} floorIntensity={D.floorIntensity} />
        <DeckStreaks depth={depth} offsetZ={travel * 1.0} opacity={streakStrength(f, BOOSTS)} />
        <A380Mesh position={[0, 0, NOSE_Z]} livery={CLEAR_DAY.livery} />
      </ThreeCanvas>
      <DepthForeground frame={f} vignette={`${DAY.deep}70`} wisps={0} />
      <SignTitle lines={['Shot kit demo', label]} fit />
      <ProgressBar color={DAY.yellow} />
    </AbsoluteFill>
  );
};

export default ShotsDemo;
