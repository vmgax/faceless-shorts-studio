// The channel look (brand.md §2–§4): CLEAR DAY, the owner's pick on 2026-12-13. White cloud over
// deep-blue sea under a high sun, a 3D aircraft in the house livery, and airport-sign black and
// yellow for every word on screen. A 3D shot builds from this:
//
//   <AbsoluteFill style={{ background: look.bg }}>
//     <ThreeCanvas ... flat shadows="variance">   ← render with --gl=angle
//       <CameraRig ... />  <LookWorld view="top" frame={f} />  <A380Mesh ... />
//     </ThreeCanvas>
//     <svg> measurements (look.measures) </svg>
//     <DepthForeground frame={f} vignette={look.vignette} wisps={look.wisps} />
//     <SignTitle lines={[...]} />  <Captions accent={look.caption} plate />  <ProgressBar ... />
//   </AbsoluteFill>
import React from 'react';
import { DAY } from '../brand';
import { useVideoConfig } from 'remotion';
import { FONT_DISPLAY } from '../fonts';
import { SAFE } from './shorts';
import { centredSafeWidth, fitSignSize } from './textfit';
import { CLEAR_DAY_3D, CloudDeck, DeckLook, LightLook, Livery, SkyLights } from './aero3d';

// Colours for 2D measurements drawn over the 3D scene.
export type MeasureTheme = {
  line: string; // dimension line + ticks
  label: string; // placard text
  ext: string; // dotted extension lines
  accent: string; // the payoff measurement + its label
  pillBg: string;
  pillBorder: string;
  pillText: string;
  spanPillBg: string; // the payoff readout
  spanPillText: string;
};

export type SignStyle = { color: string; plate: string };

export type Look = {
  bg: string; // CSS behind the canvas (shows only where the deck fades out)
  fog: [string, number, number]; // colour, near, far (angled shots)
  deck: DeckLook;
  light: LightLook;
  livery: Livery;
  outline: { color: string; opacity: number }; // linework traced over the 3D model
  title: { font: string; first: SignStyle; payoff: SignStyle };
  measures: MeasureTheme;
  caption: string; // caption highlight + progress bar
  vignette: string;
  wisps: number; // edge-wisp opacity
};

export const CLEAR_DAY: Look = {
  bg: `linear-gradient(180deg, ${DAY.sky} 0%, ${DAY.skyPale} 100%)`,
  fog: CLEAR_DAY_3D.fog,
  deck: CLEAR_DAY_3D.deck,
  light: CLEAR_DAY_3D.light,
  livery: CLEAR_DAY_3D.livery,
  outline: { color: DAY.black, opacity: 0.35 },
  title: {
    font: FONT_DISPLAY,
    first: { color: DAY.yellow, plate: DAY.black },
    payoff: { color: DAY.black, plate: DAY.yellow },
  },
  measures: {
    line: DAY.white,
    label: DAY.white,
    ext: DAY.white,
    accent: DAY.yellow,
    pillBg: DAY.black,
    pillBorder: DAY.black,
    pillText: DAY.yellow,
    spanPillBg: DAY.yellow,
    spanPillText: DAY.black,
  },
  caption: DAY.yellow,
  vignette: `${DAY.deep}70`,
  wisps: 0.35,
};

// The hook title as airport signs (brand.md §3): the LAST line is the payoff (black on yellow),
// every line before it is yellow on black. Fully composed at frame 0 (the thumbnail).
// `lineIn` (optional, 0..1 per line) reveals a line late, e.g. the yellow payoff plate on its key
// word; a line at 0 is invisible but keeps its space, so the plates above it never move.
// fit: shrink the whole sign (one size for every line) just enough that each plate stays
// inside the safe band, clear of YouTube's action rail. Long lines still read better short:
// aim for <= ~20 characters a line.
export const SignTitle: React.FC<{ lines: string[]; look?: Look; top?: number; size?: number; lineIn?: number[]; fit?: boolean }> = ({
  lines,
  look = CLEAR_DAY,
  top = 150,
  size: wanted = 64,
  lineIn,
  fit = false,
}) => {
  const { width } = useVideoConfig();
  const size = fit ? fitSignSize(lines, wanted, centredSafeWidth(width, SAFE.left, SAFE.right)) : wanted;
  return (
  <div style={{ position: 'absolute', top, left: 40, right: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: size * 0.16 }}>
    {lines.map((text, i) => {
      const st = i === lines.length - 1 ? look.title.payoff : look.title.first;
      const k = lineIn?.[i] ?? 1;
      return (
        <div
          key={i}
          style={{
            fontFamily: look.title.font,
            fontWeight: 700,
            fontSize: size,
            lineHeight: 1.06,
            textTransform: 'uppercase',
            letterSpacing: 1,
            color: st.color,
            background: st.plate,
            padding: `${size * 0.125}px ${size * 0.34}px ${size * 0.095}px`,
            borderRadius: 10,
            boxShadow: '0 12px 32px rgba(0,0,0,0.35)',
            opacity: k,
            transform: k < 1 ? `translateY(${(1 - k) * 18}px)` : undefined,
          }}
        >
          {text}
        </div>
      );
    })}
  </div>
  );
};

// The world under a 3D shot, from a look: the sun + sky fill, the cloud deck, and (angled shots)
// distance fog. Mount inside a ThreeCanvas. `drift` is metres per frame toward the tail.
// (Not yet loop-exact: brand.md §5 wants a whole number of tiles per loop.)
export const LookWorld: React.FC<{ view: 'top' | 'angle'; frame: number; look?: Look; drift?: number; shadowSpan?: number }> = ({
  view,
  frame,
  look = CLEAR_DAY,
  drift = 0.15,
  shadowSpan = 110,
}) => {
  const L = look.light;
  const D = look.deck;
  return (
    <>
      {view === 'angle' ? <fog attach="fog" args={look.fog} /> : null}
      <SkyLights keyColor={L.key} keyIntensity={L.intensity} keyPos={L.pos} sky={L.sky} ground={L.ground} fill={L.fill} shadowSpan={shadowSpan} />
      <CloudDeck
        depth={view === 'top' ? D.depthTop : D.depthAngle}
        offsetZ={frame * drift}
        gap={D.gap}
        top={D.top}
        coverage={D.coverage}
        tint={D.tint}
        floor={D.floor}
        floorIntensity={D.floorIntensity}
      />
    </>
  );
};
