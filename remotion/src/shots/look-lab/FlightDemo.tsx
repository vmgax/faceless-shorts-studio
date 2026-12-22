// FLIGHT DEMO — the working example of lib/real3d/flight.tsx (the realistic house look, 2026-12-18):
// the shot kit's six views, cuts, glides, a slow push in each held shot and a speed boost, with the
// realistic A380 over volumetric clouds. Not a Short: no VO, no captions. Copy the pattern, not
// the timings. The last frame matches frame 0 (the clouds travel a whole number of tiles).
//
//   node scripts/frames.mjs FlightDemo 0,45,75,100,140,170,215,260,299 --scale=0.5 --gl=angle
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { SignTitle } from '../../lib/look';
import { Boost, Shot, ShotRig, shotCamera } from '../../lib/shots3d';
import { ProgressBar } from '../../lib/shorts';
import { A380_LEN, a380Engines, Airliner } from '../../lib/real3d/airliner';
import { cloudTravel, FlightLight, FlightRender, useCloudSky } from '../../lib/real3d/flight';
import { DAY } from '../../brand';

export const compositionConfig = {
  id: 'FlightDemo',
  durationInSeconds: 10,
  fps: 30,
  width: 1080,
  height: 1920,
};

const END = compositionConfig.durationInSeconds * compositionConfig.fps;
const NOSE_Z = -A380_LEN / 2; // the model's nose tip is at z = 0; this centres it on the origin
const SPAN = 79.8;
const SUBJECT = { center: [0, 0, 0] as [number, number, number], lengthM: A380_LEN, spanM: SPAN };
const ENGINE = a380Engines()[1]; // outboard starboard engine, in the model's own frame

const SHOTS: Shot[] = [
  { at: 0, view: 'top', push: 0.05 },
  { at: 60, view: 'chase' }, // cut
  { at: 120, view: 'side', move: 'glide', glide: 24 },
  { at: 180, view: 'front' }, // cut
  { at: 210, view: 'close', focus: [ENGINE.x, ENGINE.axisY, NOSE_Z + ENGINE.exitZ - 3] }, // cut to the engine
  { at: 250, view: 'top', move: 'glide', glide: 30 }, // back to straight down for the loop
];
// "it goes fast": the clouds rush 5x during the chase and side shots
const BOOSTS: Boost[] = [{ from: 70, to: 175, x: 5 }];
const SIGNS: [number, string][] = [
  [0, 'top'],
  [60, 'chase · cut'],
  [120, 'side · glide'],
  [180, 'front · cut'],
  [210, 'close · cut'],
  [250, 'top · glide'],
];

export const FlightDemo: React.FC = () => {
  const f = useCurrentFrame();
  const cam = shotCamera(f, SHOTS, SUBJECT, END);
  const sky = useCloudSky();
  const label = [...SIGNS].reverse().find(([at]) => f >= at)![1];
  return (
    <AbsoluteFill style={{ background: '#8FB8E4' }}>
      <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: cam.fov, position: cam.pos, near: 1, far: 20000 }}>
        <ShotRig cam={cam} />
        <FlightRender cam={cam} sky={sky} travel={cloudTravel(f, END, BOOSTS)} />
        <FlightLight size={SPAN} />
        <Airliner position={[0, 0, NOSE_Z]} />
      </ThreeCanvas>
      <SignTitle lines={['Flight demo', label]} fit />
      <ProgressBar color={DAY.yellow} />
    </AbsoluteFill>
  );
};

export default FlightDemo;
