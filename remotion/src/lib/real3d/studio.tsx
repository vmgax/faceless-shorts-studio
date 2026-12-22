// REAL3D — the realistic 3D look, the channel's house look since 2026-12-18 (the owner found the
// Clear Day models "too cartoony"; style study of @SizedUnderstood). This file is the renderer;
// the rest of lib/real3d/ is the content:
//   flight.tsx     aircraft in flight: cloud sky + sun + the shot kit's cameras (start here)
//   skyclouds.tsx  the volumetric cloud sky (a full-screen ray-march shader)
//   airliner.tsx   the realistic A380 (house livery) and the builders for any new aircraft
//   gear.tsx       its landing gear; ground.tsx  tow tractor, traffic cones, wheels
//   sets.tsx       the hangar set; hangar.tsx  concrete, cladding, the floor reflection
//   interiors.tsx  the A380 cutaway and the economy cabin; seat.tsx  instanced airline seats
//   props.tsx      the seat-back tray close-up (chip bag); hud.tsx  Readout, Callout, KeyCaptions
//   scenekit.ts    THE SCENE KIT: skies, ground, runway, rooms, cabin, window seat, globe, Cessna
//                  (2026-12-22). Build every set from it; its header is the catalog.
// Working examples: remotion/src/shots/look-lab/ (FlightDemo, LookLab, AirlinerCheck, SceneKit).
// Everything here is three.js core + its bundled examples: no new packages, no paid APIs.
//
// What makes a three.js frame read as a real object instead of a diagram:
//   1. Image-based light (an open sky in flight, a neutral room or the set itself indoors): soft
//      reflections and fill from every side, so white reads as white and nothing goes flat.
//   2. Neutral tone mapping: brand colours stay true, highlights roll off softly.
//   3. Ambient occlusion (GTAO): contact darkening where parts meet, which sells "solid object".
//   4. One soft key light with soft shadows.
//   5. A perspective camera that's always gently moving (shots3d's push, or CamRig + pushCam).
//
// Mount <StudioRender/> once inside a ThreeCanvas (render with --gl=angle). It takes over
// rendering (useFrame priority 1), so the post-processing runs every frame.
import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Easing } from 'remotion';

export type V3 = [number, number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const prog = (f: number, a: number, b: number) => (b <= a ? (f >= b ? 1 : 0) : clamp01((f - a) / (b - a)));
export const EASE_INOUT = Easing.bezier(0.37, 0, 0.63, 1);
export const EASE_OUT = Easing.bezier(0.33, 1, 0.68, 1);

// -----------------------------------------------------------------------------
// RENDER
// -----------------------------------------------------------------------------
export const StudioRender: React.FC<{
  /** overall brightness (tone-mapping exposure) */
  exposure?: number;
  /** strength of the room light (image-based fill + reflections) */
  env?: number;
  /** ambient occlusion on/off and its strength */
  ao?: boolean;
  aoIntensity?: number;
  /** AO reach in metres: small for props and interiors, large for a whole aircraft */
  aoRadius?: number;
  /** scene background: a colour or a texture (skyGradient) */
  background?: THREE.Color | THREE.Texture | null;
  /** what shiny paint reflects: a neutral room (indoors) or open sky over cloud (in flight) */
  envKind?: 'room' | 'sky';
  /** a full-screen shader drawn behind the scene (makeCloudSky) and its cloud drift in metres */
  backdrop?: THREE.ShaderMaterial | null;
  drift?: number;
  /** look at the backdrop through this camera instead of the scene's: flight.tsx's skyView gives
   *  the straight-down telephoto a wider lens on the clouds, so they don't fill the frame as one blob */
  backdropView?: { pos: V3; target: V3; up: V3; fov: number } | null;
  /** glow around light sources brighter than `threshold` (linear HDR); 0 = off */
  bloom?: number;
  bloomThreshold?: number;
  /** reflect the set itself: capture the scene from this point once, as the light probe (objects
   *  with userData.envHide, such as the hero aircraft, are left out of the capture) */
  envProbe?: V3;
}> = ({ exposure = 1, env = 0.55, ao = true, aoIntensity = 1, aoRadius = 2, background = null, envKind = 'room', backdrop = null, drift = 0, bloom = 0, bloomThreshold = 1.5, envProbe, backdropView = null }) => {
  const { gl, scene, camera, size } = useThree();
  const envTex = useMemo(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const t = pmrem.fromScene(envKind === 'sky' ? skyEnvironment() : new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return t;
  }, [gl, envKind]);
  scene.environment = envTex;
  scene.environmentIntensity = env;
  scene.background = background;
  gl.toneMapping = THREE.NeutralToneMapping;
  gl.toneMappingExposure = exposure;
  gl.localClippingEnabled = true;

  // an optional full-screen backdrop (skyclouds.tsx), drawn first, under everything
  const bg = useMemo(() => {
    if (!backdrop) return null;
    const s = new THREE.Scene();
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdrop);
    m.frustumCulled = false;
    s.add(m);
    return { s, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
  }, [backdrop]);

  const composer = useMemo(() => {
    if (!ao && !bg && !bloom) return null;
    const c = new EffectComposer(gl);
    c.setPixelRatio(gl.getPixelRatio());
    c.setSize(size.width, size.height);
    if (bg) c.addPass(new RenderPass(bg.s, bg.cam));
    const main = new RenderPass(scene, camera);
    if (bg) main.clear = false;
    c.addPass(main);
    let g: GTAOPass | null = null;
    if (ao) {
      g = new GTAOPass(scene, camera, size.width, size.height);
      g.output = GTAOPass.OUTPUT.Default;
      c.addPass(g);
    }
    if (bloom > 0) c.addPass(new UnrealBloomPass(new THREE.Vector2(size.width, size.height), bloom, 0.3, bloomThreshold));
    c.addPass(new OutputPass());
    return { c, g };
  }, [ao, bg, bloom, bloomThreshold, gl, scene, camera, size.width, size.height]);

  if (composer?.g) {
    composer.g.blendIntensity = aoIntensity;
    composer.g.updateGtaoMaterial({ radius: aoRadius, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 16, distanceFallOff: 1 });
    composer.g.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  }

  const probe = useRef<{ key: string; tex: THREE.Texture } | null>(null);
  useFrame(() => {
    if (envProbe) {
      const key = envProbe.join(',');
      if (!probe.current || probe.current.key !== key) {
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.envHide && o.visible) {
            o.visible = false;
            hidden.push(o);
          }
        });
        const pm = new THREE.PMREMGenerator(gl);
        const tex = pm.fromScene(scene, 0.015, 0.1, 3000, { position: new THREE.Vector3(...envProbe) }).texture;
        pm.dispose();
        hidden.forEach((o) => (o.visible = true));
        probe.current = { key, tex };
      }
      scene.environment = probe.current.tex;
    }
    if (backdrop) {
      camera.updateMatrixWorld();
      let view: THREE.Camera = camera;
      if (backdropView) {
        const v = skyCam;
        v.aspect = size.width / size.height;
        v.fov = backdropView.fov;
        v.near = 0.5;
        v.far = 100000;
        v.up.set(...backdropView.up);
        v.position.set(...backdropView.pos);
        v.lookAt(...backdropView.target);
        v.updateProjectionMatrix();
        v.updateMatrixWorld();
        view = v;
      }
      const u = backdrop.uniforms;
      u.uCamWorld.value.copy(view.matrixWorld);
      u.uProjInv.value.copy(view.projectionMatrixInverse);
      u.uCamPos.value.setFromMatrixPosition(view.matrixWorld);
      if (u.uDrift) u.uDrift.value = drift;
    }
    if (composer) composer.c.render();
    else gl.render(scene, camera);
  }, 1);
  return null;
};

const skyCam = new THREE.PerspectiveCamera();

/** An outdoor light probe: deep blue overhead, pale at the horizon, bright cloud below, one sun.
 *  Painted aircraft then show blue on top and white cloud light underneath, as in flight. */
function skyEnvironment() {
  const s = new THREE.Scene();
  const g = new THREE.SphereGeometry(100, 64, 32);
  const pos = g.getAttribute('position');
  const col: number[] = [];
  const zen = new THREE.Color('#2C6FC4');
  const hor = new THREE.Color('#DCE9F6');
  const cloud = new THREE.Color('#F3F5F8');
  const deep = new THREE.Color('#A9BACB');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 100;
    if (h >= 0) c.copy(hor).lerp(zen, Math.pow(h, 0.55));
    else c.copy(cloud).lerp(deep, Math.pow(-h, 1.4));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.97, 0.9).multiplyScalar(40) }));
  sun.position.set(-55, 70, -45);
  s.add(sun);
  return s;
}

/** A vertical gradient (top → bottom) as a texture, for scene.background. */
export const skyGradient = (stops: [number, string][]) => {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  stops.forEach(([o, col]) => g.addColorStop(o, col));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** One sun (soft shadows) plus a sky/ground fill. Mount once per set. */
export const KeyLight: React.FC<{
  pos: V3;
  target?: V3;
  intensity?: number;
  color?: string;
  span?: number; // half-size of the shadow box, metres
  far?: number;
  fill?: number;
  sky?: string;
  ground?: string;
  bias?: number;
}> = ({ pos, target = [0, 0, 0], intensity = 2.2, color = '#FFF6EA', span = 60, far = 600, fill = 0.6, sky = '#DCEBFF', ground = '#8A8F96', bias = -0.0003 }) => {
  const light = useMemo(() => new THREE.DirectionalLight(), []);
  light.color.set(color);
  light.intensity = intensity;
  light.position.set(...pos);
  light.target.position.set(...target);
  light.target.updateMatrixWorld();
  light.castShadow = true;
  light.shadow.mapSize.set(4096, 4096);
  const sc = light.shadow.camera as THREE.OrthographicCamera;
  sc.left = -span;
  sc.right = span;
  sc.top = span;
  sc.bottom = -span;
  sc.near = 1;
  sc.far = far;
  sc.updateProjectionMatrix();
  light.shadow.bias = bias;
  light.shadow.normalBias = 0.04;
  light.shadow.radius = 4;
  return (
    <>
      <hemisphereLight args={[sky, ground, fill]} />
      <primitive object={light} />
      <primitive object={light.target} />
    </>
  );
};

// -----------------------------------------------------------------------------
// CAMERA — explicit poses per shot, with an eased push between a start and an end pose.
// -----------------------------------------------------------------------------
export type Cam = { pos: V3; target: V3; fov: number; up?: V3; near?: number; far?: number };

const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** The camera `t` (0..1, eased in-out) of the way from pose a to pose b. */
export const pushCam = (a: Cam, b: Cam, t: number): Cam => {
  const k = EASE_INOUT(clamp01(t));
  return {
    pos: mix3(a.pos, b.pos, k),
    target: mix3(a.target, b.target, k),
    fov: lerp(a.fov, b.fov, k),
    up: a.up,
    near: a.near,
    far: a.far,
  };
};

/** Points the canvas camera (deterministic; mount inside ThreeCanvas). */
export const CamRig: React.FC<{ cam: Cam }> = ({ cam }) => {
  const camera = useThree((s) => s.camera);
  camera.up.set(...(cam.up ?? [0, 1, 0]));
  camera.position.set(...cam.pos);
  camera.lookAt(...cam.target);
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.fov = cam.fov;
    camera.near = cam.near ?? 0.1;
    camera.far = cam.far ?? 5000;
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return null;
};

const projector = new THREE.PerspectiveCamera();
const tmp = new THREE.Vector3();
/** Where a world point lands on the 1080×1920 frame, for 2D callouts drawn over the 3D. */
export const projectPx = (cam: Cam, p: V3, W = 1080, H = 1920): { x: number; y: number; visible: boolean } => {
  projector.fov = cam.fov;
  projector.aspect = W / H;
  projector.near = cam.near ?? 0.1;
  projector.far = cam.far ?? 5000;
  projector.up.set(...(cam.up ?? [0, 1, 0]));
  projector.position.set(...cam.pos);
  projector.lookAt(...cam.target);
  projector.updateProjectionMatrix();
  projector.updateMatrixWorld();
  tmp.set(...p).project(projector);
  return { x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H, visible: tmp.z < 1 && tmp.z > -1 };
};

// -----------------------------------------------------------------------------
// SHAPES
// -----------------------------------------------------------------------------
/** A box placed by its min/max corners (metres). */
export const boxAt = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
  const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
};

/** A rounded box (bevelled): soft edges catch the light. */
export const roundBox = (w: number, h: number, d: number, r = 0.08) => {
  const rr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001);
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  const b = Math.min(rr, d / 4);
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.9, bevelSegments: 3, curveSegments: 6 });
  g.translate(0, 0, -(d - 2 * b) / 2);
  g.computeVertexNormals();
  return g;
};
