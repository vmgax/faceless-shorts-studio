// KIT REBUILD · short-28's wide shot ("alone and tiny over the desert", frames 71–173 of
// Short28Cessna) rebuilt from lib/real3d/scenekit.ts parts only: the measurement for the scene
// kit (2026-12-22). Same camera, timing, sun and haze as the original; compare with
//   node scripts/frames.mjs KitDesertWide 10,50,95 --scale=0.5 --gl=angle
//   node scripts/frames.mjs Short28Cessna 81,121,166 --scale=0.5 --gl=angle
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { CamRig, Cessna, Ground, Mountains, Outdoors, Pavement, prog, pushCam, RENDER, Scrub, StudioRender, SurfacePlane, V3 } from '../../lib/real3d/scenekit';

export const compositionConfig = { id: 'KitDesertWide', durationInSeconds: 3.5, fps: 30, width: 1080, height: 1920 };

const A = { pos: [70, 92, 150] as V3, target: [0, 34, -60] as V3, fov: 40, near: 2, far: 6000 };
const B = { pos: [64, 86, 138] as V3, target: [0, 34, -60] as V3, fov: 40, near: 2, far: 6000 };
const offRoad = (x: number) => Math.abs(x) > 6;

export const KitDesertWide: React.FC = () => {
  const f = useCurrentFrame();
  const at = f + 71; // the original's frame number (bob and prop phase)
  const plane: V3 = [0, 34 + Math.sin(at * 0.11) * 0.05 + Math.sin(at * 0.047 + 1) * 0.04, -60];
  const cam = pushCam(A, B, prog(f, 0, 103));
  return (
    <AbsoluteFill>
      <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: 40, position: A.pos, near: 2, far: 6000 }}>
        <CamRig cam={cam} />
        <StudioRender {...RENDER.outdoor} aoRadius={0.9} bloom={0.2} bloomThreshold={2.2} env={0.62} />
        <Outdoors sky="desert" focus={plane} span={13} far={700} ground="#C9AE86" haze={[500, 6500]} />
        <group position={[0, 0, f * 1.2]}>
          <Ground kind="sand" size={6000} />
          <SurfacePlane kind="sand" w={9.8} d={6000} position={[0, 0.004, 0]} tint="#D9C29C" />
          <Pavement from={[0, 3000]} to={[0, -3000]} width={6.8} lines="road" />
          <Scrub area={[-400, 400, -2400, 600]} count={9000} keep={offRoad} />
        </group>
        <Mountains radius={3600} />
        <Cessna position={plane} propAngle={at * 2.1} propBlur={1} />
      </ThreeCanvas>
    </AbsoluteFill>
  );
};

export default KitDesertWide;
