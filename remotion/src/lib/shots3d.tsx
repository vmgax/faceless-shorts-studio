// Shot kit for the 3D aviation Shorts (brand.md §4–§5, the owner's 2026-12-17 animation rules).
//
// Before this kit every Short held one straight-down camera for 85–100% of its runtime, and a
// single camera move cost ~100 lines of custom maths (short-21's swing). Here a Short lists its
// shots and gets a camera for every frame:
//
//   const SHOTS: Shot[] = [
//     { at: 0, view: 'top' },                                  // frame 0: the surprise, pushed in
//     { at: ws(1, 'built'), view: 'chase' },                   // hard cut on a sentence break
//     { at: ws(2, 'accelerate'), view: 'side', move: 'glide' },// eased move into the next shot
//     { at: ls(4) - 6, view: 'top' },                          // straight down before a measurement
//   ];
//   const cam = shotCamera(f, SHOTS, SUBJECT, END);
//   <ThreeCanvas width={1080} height={1920} flat shadows="variance" camera={{ fov: 3, position: cam.pos }}>
//     <ShotRig cam={cam} />
//     <ShotFog cam={cam} />
//     <CloudDeck depth={deckDepth(cam)} offsetZ={travel(f)} ... />
//     <DeckStreaks depth={deckDepth(cam)} offsetZ={travel(f)} opacity={boost(f)} />
//     <YourMesh ... />
//   </ThreeCanvas>
//
// One PERSPECTIVE camera does every view. Straight down it is a long telephoto (fov 3°, a few km
// up), which is orthographic to within ~0.1% across an airliner, so the true-scale 2D overlays
// still line up (short-21 measured this). Use `topPxPerM(cam)` to place them.
//
// World frame as in aero3d.tsx: metres, X starboard, Y up, Z aft (the aircraft flies toward −Z).
import React, { useMemo } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { Easing } from 'remotion';
import { CLEAR_DAY_3D, V3 } from './aero3d';

const EASE_INOUT = Easing.bezier(0.37, 0, 0.63, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const prog = (f: number, a: number, b: number) => (b <= a ? (f >= b ? 1 : 0) : clamp01((f - a) / (b - a)));
const nrm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * The views, all looking at the subject (or `focus`):
 * - top:   straight down, nose up the screen. The only view for frames that MEASURE (scale brackets).
 * - chase: behind and above, a little to one side. The default "it's flying" view.
 * - side:  profile, the length across the frame. Shows shape (a Beluga's bulge, an SR-71's chines).
 * - front: head-on, slightly above. Shows span, engines, the nose coming at you.
 * - close: a tight chase view on `focus` (an engine, the cockpit, a cargo door). Set `focus`.
 * - wide:  high and far: the aircraft small over a lot of cloud. Scale, distance, "alone up there".
 */
export type ShotView = 'top' | 'chase' | 'side' | 'front' | 'close' | 'wide';

export type Shot = {
  /** frame the shot starts (from voCues: `ws(line, 'word') - 2`, `ls(line)`) */
  at: number;
  view: ShotView;
  /** how the camera gets here: a hard cut (default) or an eased glide from the previous shot */
  move?: 'cut' | 'glide';
  /** glide length in frames (default 18, 0.6 s) */
  glide?: number;
  /** world point to centre on; default the subject's centre */
  focus?: V3;
  /** metres of world that fill the frame's HEIGHT at the focus; default per view (see FRAMING) */
  size?: number;
  /** slow push-in over the shot: 0.05 = the framing tightens 5% by the next shot (default 0.04).
   *  Negative pulls back. Keeps a held shot alive without a cut. */
  push?: number;
  /** which side for chase / side / front: 1 = starboard (default), −1 = port */
  side?: 1 | -1;
};

/** What the camera frames: the aircraft's centre (world) and its true size. */
export type Subject = { center: V3; lengthM: number; spanM: number };

export type ShotCam = {
  pos: V3;
  target: V3;
  up: V3;
  fov: number;
  /** camera distance to target, metres */
  R: number;
  /** 0 = straight down (top), 1 = fully angled: use it to blend fog, deck depth, shadows */
  angled: number;
  /** the shot in force (the one being glided INTO during a glide) */
  index: number;
};

type Pose = { dir: V3; up: V3; fov: number; h: number; target: V3; angled: number };

const FOV_TOP = 3;
// frame height in metres at the focus, as a multiple of the subject. Portrait frame: 1080 wide
// = 0.5625 × the height, so a view that shows the length or span ACROSS the frame needs about
// 1 / 0.5625 ≈ 1.8 × that length in height to fit, plus margin for the action rail.
const FRAMING: Record<ShotView, (s: Subject) => number> = {
  top: (s) => s.lengthM / 0.55, // the aircraft's length fills ~55% of the height
  chase: (s) => Math.max(s.lengthM, s.spanM) * 1.7, // the span must clear the frame's width
  side: (s) => s.lengthM * 2.05,
  front: (s) => s.spanM * 1.95,
  close: () => 16,
  wide: (s) => Math.max(s.lengthM, s.spanM) * 5,
};

const pose = (shot: Shot, s: Subject): Pose => {
  const side = shot.side ?? 1;
  const target = shot.focus ?? s.center;
  const h = shot.size ?? FRAMING[shot.view](s);
  switch (shot.view) {
    case 'top':
      return { dir: [0, 1, 0], up: [0, 0, -1], fov: FOV_TOP, h, target, angled: 0 };
    case 'chase':
      return { dir: nrm([0.32 * side, 0.5, 1]), up: [0, 1, 0], fov: 30, h, target, angled: 1 };
    case 'side':
      return { dir: nrm([side, 0.16, 0.1]), up: [0, 1, 0], fov: 24, h, target, angled: 1 };
    case 'front':
      return { dir: nrm([0.22 * side, 0.2, -1]), up: [0, 1, 0], fov: 28, h, target, angled: 1 };
    case 'close':
      return { dir: nrm([0.55 * side, 0.15, 1]), up: [0, 1, 0], fov: 34, h, target, angled: 1 }; // low, so parts under a wing show
    case 'wide':
      return { dir: nrm([-0.35 * side, 0.9, 0.75]), up: [0, 1, 0], fov: 36, h, target, angled: 1 };
  }
};

// On a glide into or out of the straight-down telephoto, visible change per step goes as 1/R and
// piles up at the angled end (short-21's final frame QA). This evens it out (short-21's swingU).
const evenOut = (t: number, k = 6) => Math.log1p(k * t) / Math.log1p(k);

const blend = (a: Pose, b: Pose, t: number): Pose => {
  const topA = a.angled === 0;
  const topB = b.angled === 0;
  // u runs 0→1 from a to b; when one end is the telephoto, even the speed out per 1/R
  const u = topA && !topB ? evenOut(t) : !topA && topB ? 1 - evenOut(1 - t) : t;
  return {
    dir: nrm(mix3(a.dir, b.dir, u)),
    up: nrm(mix3(a.up, b.up, u)),
    fov: Math.exp(lerp(Math.log(a.fov), Math.log(b.fov), u)),
    h: Math.exp(lerp(Math.log(a.h), Math.log(b.h), u)),
    target: mix3(a.target, b.target, u),
    angled: lerp(a.angled, b.angled, u),
  };
};

const pushed = (p: Pose, push: number, t: number): Pose => ({ ...p, h: p.h * (1 - push * EASE_INOUT(t)) });

/** The camera at frame `f` for a list of shots (sorted by `at`; the first must start at 0). */
export const shotCamera = (f: number, shots: Shot[], subject: Subject, endFrame: number): ShotCam => {
  if (!shots.length || shots[0].at > 0) throw new Error('shotCamera: the first shot must start at frame 0');
  for (let i = 1; i < shots.length; i++) {
    if (shots[i].at <= shots[i - 1].at) throw new Error(`shotCamera: shot ${i} (frame ${shots[i].at}) must start after shot ${i - 1}`);
  }
  let i = 0;
  while (i + 1 < shots.length && f >= shots[i + 1].at) i++;
  const span = (k: number) => [shots[k].at, k + 1 < shots.length ? shots[k + 1].at : endFrame] as const;
  const held = (k: number, frame: number) => {
    const [a, b] = span(k);
    return pushed(pose(shots[k], subject), shots[k].push ?? 0.04, prog(frame, a, b));
  };
  let p = held(i, f);
  const sh = shots[i];
  if (i > 0 && sh.move === 'glide') {
    const g = sh.glide ?? 18;
    const t = prog(f, sh.at, sh.at + g);
    if (t < 1) p = blend(held(i - 1, f), p, EASE_INOUT(t));
  }
  const R = p.h / 2 / Math.tan((p.fov * Math.PI) / 360);
  const pos: V3 = [p.target[0] + p.dir[0] * R, p.target[1] + p.dir[1] * R, p.target[2] + p.dir[2] * R];
  return { pos, target: p.target, up: p.up, fov: p.fov, R, angled: p.angled, index: i };
};

/** Pixels per metre at the focus in a straight-down shot (for the 2D measurement overlays). */
export const topPxPerM = (cam: ShotCam, heightPx = 1920) => heightPx / (2 * cam.R * Math.tan((cam.fov * Math.PI) / 360));

/** Points the canvas camera every frame (deterministic; mount inside ThreeCanvas). */
export const ShotRig: React.FC<{ cam: ShotCam }> = ({ cam }) => {
  const camera = useThree((st) => st.camera);
  camera.up.set(...cam.up);
  camera.position.set(...cam.pos);
  camera.lookAt(...cam.target);
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.fov = cam.fov;
    camera.near = Math.max(0.5, cam.R * 0.2);
    camera.far = cam.R + 4000;
  }
  camera.updateProjectionMatrix();
  return null;
};

/** Distance haze, only as the camera leaves straight down (none in the top view). */
export const ShotFog: React.FC<{ cam: ShotCam; color?: string }> = ({ cam, color = CLEAR_DAY_3D.fog[0] }) => (
  <fog attach="fog" args={[color, cam.R + lerp(6000, 240, cam.angled), cam.R + lerp(9000, 900, cam.angled)]} />
);

/** Shadow strength for SkyLights: full straight down, softer when angled. A full-strength shadow
 *  read as a dark second aircraft in short-21's angled view. */
export const shadowFor = (cam: ShotCam) => lerp(1, 0.4, cam.angled);

/** Cloud-deck depth below the aircraft: the kit's top depth straight down, deeper when angled. */
export const deckDepth = (cam: ShotCam) => lerp(CLEAR_DAY_3D.deck.depthTop, CLEAR_DAY_3D.deck.depthAngle, cam.angled);

// =============================================================================
// SPEED — "fast", "accelerate", "Mach 3" must LOOK fast (brand.md §5, "The picture does what the
// voice says"). The deck rushes past and streaks appear on it. Travel stays loop-exact: the total
// over the video is rounded to whole deck tiles, so the last frame's clouds match frame 0's.
// =============================================================================

/** A stretch where the deck moves `x` times faster than cruise. Ramps ease over `ramp` frames. */
export type Boost = { from: number; to: number; x: number; ramp?: number };

/** How much faster than cruise the deck moves at frame f (1 = cruise). */
export const boostAt = (f: number, boosts: Boost[]) =>
  boosts.reduce((m, b) => {
    const r = b.ramp ?? 12;
    const k = EASE_INOUT(prog(f, b.from, b.from + r)) * (1 - EASE_INOUT(prog(f, b.to - r, b.to)));
    return m * lerp(1, b.x, k);
  }, 1);

/**
 * Deck travel in metres at frame f: cruise `perFrame` m/frame times the boosts, scaled so the
 * whole video travels a whole number of `tileM` tiles (the loop's last frame matches frame 0).
 */
export const deckTravel = (f: number, endFrame: number, boosts: Boost[] = [], perFrame = 0.15, tileM = 160) => {
  const raw = (n: number) => {
    let d = 0;
    for (let k = 0; k < n; k++) d += perFrame * boostAt(k + 0.5, boosts);
    return d;
  };
  const total = raw(endFrame);
  const tiles = Math.max(1, Math.round(total / tileM));
  return raw(Math.floor(f)) * ((tiles * tileM) / total);
};

/** 0..1: how strongly to show speed streaks at frame f (0 at cruise, 1 at a full boost). */
export const streakStrength = (f: number, boosts: Boost[]) => {
  const peak = Math.max(1, ...boosts.map((b) => b.x));
  return peak <= 1 ? 0 : clamp01((boostAt(f, boosts) - 1) / (peak - 1));
};

/**
 * Speed streaks lying on the cloud tops, in the world: long thin white strokes that rush past
 * with the deck, so they read as speed from ANY camera and always pass under the aircraft (never
 * over it or the text, brand.md §4 layers). Fade them with `opacity` (streakStrength).
 */
export const DeckStreaks: React.FC<{ depth: number; offsetZ: number; opacity: number; count?: number; areaM?: number; lengthM?: number; seed?: number }> = ({
  depth,
  offsetZ,
  opacity,
  count = 70,
  areaM = 240,
  lengthM = 46,
  seed = 7,
}) => {
  const lanes = useMemo(() => {
    let s = seed;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    return Array.from({ length: count }, () => ({ x: (rnd() - 0.5) * areaM, z: rnd() * areaM, w: 0.35 + rnd() * 0.5, l: lengthM * (0.6 + rnd() * 0.8) }));
  }, [count, areaM, lengthM, seed]);
  if (opacity <= 0.001) return null;
  return (
    <group position={[0, -depth + 0.6, 0]}>
      {lanes.map((ln, i) => {
        // world-fixed lanes that slide aft with the deck, wrapping every areaM
        const z = ((((ln.z + offsetZ) % areaM) + areaM) % areaM) - areaM / 2;
        return (
          <mesh key={i} position={[ln.x, 0, z]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[ln.w, ln.l]} />
            <meshBasicMaterial color="#FFFFFF" transparent opacity={opacity * 0.55} depthWrite={false} fog />
          </mesh>
        );
      })}
    </group>
  );
};
