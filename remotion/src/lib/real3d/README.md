# Realistic 3D kit (optional)

Built for an aviation channel. Use it when your niche suits realistic 3D scenes, or as a
worked example of building a kit for your own niche. `look-lab/` has runnable demos.

- **Aviation: the hero aircraft is a realistic 3D model** (the realistic look, `brand.md` §1–§4,
  the owner's pick on 2026-12-18; it replaced Clear Day as "too cartoony"). Build from
  `remotion/src/lib/real3d/` (its files are listed in `studio.tsx`'s header): `flight.tsx` for
  anything in flight (a skeleton is in its header), `airliner.tsx` for the A380 (`gear.tsx` for
  its gear), and `sets.tsx` / `interiors.tsx` / `props.tsx` for the hangar, the cutaway, the
  cabin and the seat-back tray. Working examples: `remotion/src/shots/look-lab/FlightDemo.tsx`
  (every shot view, a speed boost, the loop) and `LookLab.tsx` (the sets). **The owner's
  reference for how a finished Short looks and moves is NORAD B**,
  (not included in this repo) (brand.md §1, 2026-12-19): one real set,
  real objects in close-up, cuts every few seconds, the subject shown as the record has it.
  - **Sets come from the scene kit, `lib/real3d/scenekit.ts`** (2026-12-22). Import the set
    instead of writing it: `Outdoors` (sky, sun and haze presets: noon, golden, desert,
    overcast, dusk, night) with `RENDER` (StudioRender presets per kind of set), `Ground`
    (lawn, sand, concrete, asphalt: true-scale texture, large-scale mottling, a far plane to the
    horizon), `GrassBlades`, `Runway` (FAA markings, numbers and lights from its heading;
    `runwayPoint` places things on it), `Pavement`, `TreeLine`, `Mountains`, `Scrub`, `Room`
    (floor, walls with openings, ceiling, light fittings), `CabinAisle` (narrow, wide, A380;
    ends at a galley bulkhead), `WindowSeat` (window wall, seat back, tray table), `GalleyCart`,
    `EarthGlobe` with `greatCircle` routes, the `Cessna`, and `smoothSlab` / `smoothBox` for a
    new prop's rounded parts. The file's header is the catalog. `look-lab/SceneKit.tsx` shows
    every set (`node scripts/frames.mjs SceneKit 30,90,150,210,270,330,390,450,510,570
    --scale=0.5 --gl=angle`). Write bespoke code only for what the Short is about: its subject
    and props. A set the kit lacks is built in the Short's folder, and the coordinator adds it
    to the kit. Short-28's wide desert shot is 41 lines from the kit against 665 bespoke
    (`look-lab/KitDesertWide.tsx`).
  - `ThreeCanvas` from `@remotion/three`: `width={1080} height={1920} shadows="soft"`, NOT
    `flat`: the realistic render tone-maps (`StudioRender` sets it).
  - **Cameras come from `remotion/src/lib/shots3d.tsx`**: turn the `shots` plan into a `Shot[]`
    (`at` from `voCues`: `ws(line, 'word') - 2`, `ls(line)`), then
    `const cam = shotCamera(f, SHOTS, SUBJECT, END)` and mount `<ShotRig cam={cam} />`,
    `<FlightRender cam={cam} sky={useCloudSky()} travel={cloudTravel(f, END, BOOSTS)} />` and
    `<FlightLight size={spanOrLength} />`. One perspective camera does every view; straight
    down is a fov-3° telephoto, true scale to ~0.1%, and `topPxPerM(cam)` gives the px per
    metre for the 2D measurements. Leave out the Clear Day pieces (`CloudDeck`, `SkyLights`,
    `ShotFog`, `DeckStreaks`, `LookWorld`, `DepthForeground`).
  - **Speed you can see:** `Boost` stretches on the VO's speed words go into
    `cloudTravel(f, END, BOOSTS)`: the clouds rush past, and the loop stays exact.
  - **Frame 0 straight down:** a gap of sea under the aircraft, not white cloud (white on white
    is 1:1). Pick it with the cloud field's `shift` (`{ ...FLIGHT_CLOUDS, shift: [x, z] }`).
  - Frames that measure: the `top` view, back before the first bracket or ghost appears (§4).
  - Measurements, signs, captions and the progress bar stay 2D on top. Every word sits on a sign
    plate (`brand.md` §4): `SignTitle` from `lib/look.tsx`, fully composed at frame 0.
    `real3d/hud.tsx` (Readout, Callout, KeyCaptions) is from the look study and is NOT the house
    style yet: no bare text over the 3D.
  - **Only the A380 is built.** Any other aircraft is built to the same standard BEFORE the
    Short's scenes: true-scale outline and profiles traced from side and top views, a lofted
    fuselage, NACA-section wings and tails (`liftingSurface`), lathed engines, spinners or
    props (`lathe`), a canvas skin texture with windows, doors and panel lines, and real
    materials (`paint`, `std`). `airliner.tsx`'s header lists the builders. Never a primitive
    stand-in (a cylinder body, box wings, flat one-colour parts). Check it from every side, as
    `look-lab/AirlinerCheck.tsx` does, before using it. Build it in the Short's own folder; the
    coordinator moves it to `lib/real3d/`.
  - Render cost: about 4 s per second of video with `--gl=angle` (the cloud sky is
    ray-marched), so about 2 min for a 30 s Short.
  - Shorts whose pictures were built before 2026-12-18 keep Clear Day (`lib/look.tsx`,
    `lib/aero3d.tsx`, `shots-demo/ShotsDemo.tsx`). Don't convert them.
  - `@react-three/fiber` stays on 8.x: v9 needs React 19 and this repo is on React 18.

