// REAL3D SCENE KIT — reach for this BEFORE writing any set by hand (2026-12-22).
// Shorts 26–31 each rebuilt their worlds from scratch (1,300–2,350 lines of scene code a Short,
// 60–75+ minutes of build), and frame-qa's realism findings came from those rushed environments.
// The kit is those environments, parameterised, with the findings fixed once:
//
//   SKY + LIGHT   skies.tsx     SKIES noon · golden · desert · overcast · dusk · night
//                               <Outdoors sky focus span haze/> = <SkyDome/> + <Daylight/> + fog
//                               RENDER.outdoor · aerial · interior · cabin · closeup · night
//                               (spread into <StudioRender {...RENDER.cabin} />)
//   GROUND        surfaces.tsx  SURFACES lawn · concrete · asphalt · sand · terrazzo · vinyl ·
//                               carpet · block · plaster · ceiling · polished, sized in METRES:
//                               <SurfacePlane kind w d facing/>, surfaceMaterial(kind, w, d)
//                 terrain.tsx   <Ground kind size/> (large-scale mottling + a far plane to the
//                               horizon) ·
//                               <GrassBlades/> · <Runway heading length/> (FAA markings, numbers,
//                               worn paint, tyre rubber, lights) · runwayPoint() · <Pavement
//                               lines="taxi"|"road"/> · <TreeLine/> · <Mountains/> · <Scrub/>
//   ROOMS         rooms.tsx     <Room w d h floor walls lights open holes/> — walls, ceiling,
//                               troffers / strips / cans, baseboard, soft key light
//   CABIN         cabin.tsx     <CabinAisle type="narrow"|"wide"|"a380" rows/> (ends at a galley
//                               bulkhead) · cabinLayout() · <CabinSeats/> · <WindowSeat/> (the
//                               window-seat close-up set: <WindowWall/> + <SeatBackTray/>) ·
//                               <GalleyCart/> · TRAY_TABLE · WINDOW
//   GLOBE         earth.tsx     <EarthGlobe palette="day"|"night"/> · greatCircle(a, b) ·
//                               <GlobeRoute/> · <GlobeDot/> · <Stars/> · llVec()
//   AIRCRAFT      airliner.tsx  <Airliner/> (A380) and the builders for a new aircraft
//                 cessna.tsx    <Cessna/> (172, general aviation)
//                 flight.tsx    aircraft in flight over volumetric clouds (+ skyclouds.tsx)
//   HANGAR        sets.tsx      <HangarSet/> (hangar.tsx: polished concrete, cladding)
//   SHAPES        shapes.tsx    smoothSlab (tables, trays, panels: exact rounded edges) ·
//                               smoothBox · creased() · roundedRect() · <Tube/>  — never
//                               studio.tsx's roundBox for anything the camera gets close to
//   TEXTURES      texkit.ts     rng · canvasTex · cachedCanvas · wrapBlob · pixelGrain ·
//                               bumpNoise · brushedBump · weaveBump
//   RENDER/CAMERA studio.tsx    <StudioRender/> · <CamRig/> · pushCam · projectPx · KeyLight
//
// Working example of every piece: remotion/src/shots/look-lab/SceneKit.tsx
//   node scripts/frames.mjs SceneKit 30,90,150,210,270,330,390,450,510,570 --scale=0.5 --gl=angle
// A whole scene from kit parts: look-lab/KitDesertWide.tsx (short-28's wide desert shot in 41
// lines; the original set and aircraft were 665).
// A Short's own folder keeps only what is truly its own (the hero prop, the story's objects).
// Need a piece the kit lacks? Build it in the Short's folder from these parts; the coordinator
// promotes it here afterwards (CLAUDE.md, "Building shorts in parallel").
export * from './texkit';
export * from './shapes';
export * from './surfaces';
export * from './skies';
export * from './terrain';
export * from './rooms';
export * from './cabin';
export * from './earth';
export { Cessna, CESSNA, cessnaPoint } from './cessna';
export type { CessnaProps } from './cessna';
export { Airliner, A380_LEN } from './airliner';
export { CamRig, EASE_INOUT, EASE_OUT, KeyLight, prog, projectPx, pushCam, skyGradient, StudioRender, clamp01 } from './studio';
export type { Cam, V3 } from './studio';
