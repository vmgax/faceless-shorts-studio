// LOOK LAB QA — the realistic A380 (airliner.tsx) from fixed angles, one per frame, for checking
// its shape against photos. Not a Short.
//   node scripts/frames.mjs AirlinerCheck 0,1,2,3,4,5 --scale=0.5 --gl=angle
import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { Cam, CamRig, KeyLight, skyGradient, StudioRender } from '../../lib/real3d/studio';
import { Airliner } from '../../lib/real3d/airliner';
import { A380GearReal } from '../../lib/real3d/gear';
import { SKY_BG } from '../../lib/real3d/sets';

export const compositionConfig = {
  id: 'AirlinerCheck',
  durationInSeconds: 1,
  fps: 30,
  width: 1080,
  height: 1920,
};

const VIEWS: Cam[] = [
  { pos: [260, -2, 36], target: [0, 1, 36], fov: 18 }, // side, starboard
  { pos: [-78, 10, -62], target: [0, 0, 26], fov: 40 }, // front three-quarter, port bow
  { pos: [70, 46, 160], target: [0, 0, 36], fov: 40 }, // rear three-quarter, from above
  { pos: [-16, 2.4, -13], target: [0, 0.4, 4], fov: 34 }, // nose close-up
  { pos: [-30, -14, 10], target: [-14, -3, 34], fov: 42 }, // under the port wing, engines
  { pos: [-28, 12, 84], target: [0, 6, 64], fov: 42 }, // tail
  // 6–8: gear down on the ground
  { pos: [-5.5, -5.6, 1.5], target: [0, -5.0, 6.8], fov: 40 }, // nose gear
  { pos: [-13, -5.9, 25], target: [-4, -5.0, 38], fov: 44 }, // main gears from the front
  { pos: [-4.5, -6.0, 32.5], target: [-6.05, -5.4, 36.5], fov: 46 }, // wing gear close-up
];

export const AirlinerCheck: React.FC = () => {
  const f = useCurrentFrame();
  const cam = VIEWS[Math.min(f, VIEWS.length - 1)];
  const bg = useMemo(() => skyGradient(SKY_BG), []);
  return (
    <AbsoluteFill style={{ background: '#CFE4F8' }}>
      <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: cam.fov, position: cam.pos, near: 0.1, far: 5000 }}>
        <CamRig cam={cam} />
        <StudioRender background={bg} env={0.75} aoRadius={4} envKind="sky" />
        <KeyLight pos={[-160, 240, -120]} target={[0, 0, 36]} intensity={2.6} span={120} far={900} fill={0.7} sky="#D8E9FF" ground="#3C7FC8" />
        <Airliner />
        {f >= 6 ? (
          <>
            <A380GearReal floor={-6.9} />
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -6.9, 30]} receiveShadow>
              <planeGeometry args={[400, 400]} />
              <meshStandardMaterial color="#9AA2AB" roughness={0.8} />
            </mesh>
          </>
        ) : null}
      </ThreeCanvas>
    </AbsoluteFill>
  );
};

export default AirlinerCheck;
