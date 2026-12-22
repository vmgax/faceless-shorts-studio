// REAL3D FLIGHT — aircraft in flight in the house look (realistic, the owner's pick 2026-12-18):
// the realistic render (studio.tsx) + volumetric clouds (skyclouds.tsx) + the shot kit's cameras
// (lib/shots3d.tsx), so a Short keeps the shot plan, cuts, glides, true-scale top view and speed
// boosts it had in the Clear Day look, with real-looking pixels.
//
//   const SHOTS: Shot[] = [...];                                   // exactly as in shots3d
//   const cam = shotCamera(f, SHOTS, SUBJECT, END);
//   const sky = useCloudSky();                                     // CRUISE_CLOUDS, or your CloudLook
//   <ThreeCanvas width={1080} height={1920} shadows="soft" camera={{ fov: cam.fov, position: cam.pos, near: 1, far: 20000 }}>
//     <ShotRig cam={cam} />
//     <FlightRender cam={cam} sky={sky} travel={cloudTravel(f, END, BOOSTS)} />
//     <FlightLight size={A380_SPAN} />
//     <Airliner position={[0, 0, -A380_LEN / 2]} />                 // centred on the origin
//   </ThreeCanvas>
//
// Not `flat`: the realistic look tone-maps (StudioRender sets NeutralToneMapping). Leave out
// ShotFog, CloudDeck, DeckStreaks and SkyLights from the Clear Day kit: the sky shader brings its
// own haze, clouds and sea, FlightLight is the sun, and speed shows as the clouds rushing past.
// Render with --gl=angle. Working example: remotion/src/shots/look-lab/FlightDemo.tsx.
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { Boost, deckTravel, ShotCam } from '../shots3d';
import { KeyLight, StudioRender, V3 } from './studio';
import { cloudTileM, CloudLook, CRUISE_CLOUDS, makeCloudSky } from './skyclouds';

/** The sun, from the upper left as seen from above (the same direction the clouds are lit from). */
export const SUN_DIR: V3 = CRUISE_CLOUDS.sun;

/**
 * Fair-weather cumulus well below a cruising aircraft. More cover than the look lab's sky shot,
 * so the straight-down view shows broken cloud under the aircraft, not open sea; the shift puts
 * a gap under it at frame 0 (white on white is 1:1). A Short may pick another `shift`.
 */
export const FLIGHT_CLOUDS: CloudLook = { ...CRUISE_CLOUDS, cover: 0.66, shift: [3000, 4000] };

/** The cloud sky's shader, made once per composition. */
export const useCloudSky = (look: CloudLook = FLIGHT_CLOUDS) => useMemo(() => makeCloudSky(look), [look]);

/**
 * Cloud travel in metres at frame f: cruise `mps` metres a second times the boosts (lib/shots3d
 * Boost: the VO's speed words), rounded so the whole video moves a whole number of cloud tiles.
 * The last frame's clouds then match frame 0's (the loop).
 */
export const cloudTravel = (f: number, endFrame: number, boosts: Boost[] = [], mps = 250, fps = 30, look: CloudLook = FLIGHT_CLOUDS) =>
  deckTravel(f, endFrame, boosts, mps / fps, cloudTileM(look));

/**
 * The camera the clouds are seen through. Straight down, the shot kit uses a fov-3° telephoto
 * (true scale for measurements). Through that lens the clouds, 1.4–3.3 km below, fill the frame as
 * one white blob or one patch of sea. So the sky is drawn through a lens at least `minFov` wide, aimed at the same
 * point and framing the same height there. Angled views (fov 24–36°) are unchanged.
 */
export const skyView = (cam: ShotCam, minFov = 45) => {
  if (cam.fov >= minFov) return { pos: cam.pos, target: cam.target, up: cam.up, fov: cam.fov };
  const h = 2 * cam.R * Math.tan((cam.fov * Math.PI) / 360);
  const Rv = h / (2 * Math.tan((minFov * Math.PI) / 360));
  const k = Rv / cam.R;
  const pos: V3 = [0, 1, 2].map((i) => cam.target[i] + (cam.pos[i] - cam.target[i]) * k) as V3;
  return { pos, target: cam.target, up: cam.up, fov: minFov };
};

/**
 * The renderer for a flight shot: sky and clouds behind, image-based light from an open sky,
 * ambient occlusion (aoRadius ≈ a tenth of the aircraft's length), neutral tone mapping.
 */
export const FlightRender: React.FC<{
  cam: ShotCam;
  sky: THREE.ShaderMaterial;
  /** cloudTravel(f, END, BOOSTS) */
  travel: number;
  exposure?: number;
  aoRadius?: number;
  /** the widest lens the clouds are seen through when the camera is a telephoto (skyView) */
  skyMinFov?: number;
}> = ({ cam, sky, travel, exposure = 1, aoRadius = 6, skyMinFov = 45 }) => (
  <StudioRender backdrop={sky} drift={travel} backdropView={skyView(cam, skyMinFov)} env={0.75} aoRadius={aoRadius} exposure={exposure} envKind="sky" />
);

/**
 * The sun and the sky fill for a flight shot. `size` is the aircraft's largest dimension in
 * metres (span or length): it sizes the soft-shadow box. `center` is where the aircraft is.
 */
export const FlightLight: React.FC<{ size: number; center?: V3; intensity?: number }> = ({ size, center = [0, 0, 0], intensity = 2.6 }) => {
  const d = size * 2 + 120;
  const pos: V3 = [center[0] + SUN_DIR[0] * d, center[1] + SUN_DIR[1] * d, center[2] + SUN_DIR[2] * d];
  return <KeyLight pos={pos} target={center} intensity={intensity} span={size * 0.8 + 4} far={d * 2} fill={0.7} sky="#D8E9FF" ground="#9FB6CC" />;
};
