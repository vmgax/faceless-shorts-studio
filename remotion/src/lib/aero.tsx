// Aviation kit — house-livery aircraft drawn to TRUE SCALE from real dimensions (metres), plus
// blueprint dimension lines and the channel's sky backdrop. See brand.md §2–§5.
//
// One rule makes comparisons honest: every aircraft takes the same `ppm` (pixels per metre), so
// two things drawn with one ppm are on screen at their real relative size. Never scale one
// aircraft by eye to "look right".
//
// Liveries: house livery only (white fuselage, navy tail, one amber line). No logos, no real
// registrations, no airline colours.
import React from 'react';
import { AbsoluteFill } from 'remotion';
import { SKY, SKY_GRADIENT } from '../brand';
import { FONT_BODY, FONT_MONO } from '../fonts';

export type Pt = [number, number];

export const FT = 0.3048; // metres per foot
export const ftToM = (ft: number) => ft * FT;

const poly = (pts: Pt[]) => 'M ' + pts.map(([x, y]) => `${x} ${y}`).join(' L ') + ' Z';
const mirror = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [-x, y] as Pt);

// =============================================================================
// JUMBO (747-400 proportions) — TOP VIEW. Metres; origin = nose tip; x = starboard; y = aft.
// Overall: length 70.6 m, span 64.4 m (incl. winglets), fuselage width 6.5 m,
// tailplane span 22.2 m, leading-edge sweep ~40°.
// =============================================================================
export const JUMBO = { lengthM: 70.6, spanM: 64.4, tipLeY: 50.0 } as const;

const J_FUSE_R: Pt[] = [
  [0, 0], [0.55, 0.12], [1.1, 0.45], [1.6, 0.95], [2.05, 1.65], [2.45, 2.55], [2.75, 3.6],
  [2.98, 4.8], [3.13, 6.1], [3.22, 7.5], [3.25, 9], [3.25, 55], [3.15, 58], [2.85, 61],
  [2.4, 64], [1.8, 66.8], [1.1, 69], [0.45, 70.3], [0, 70.6],
];
const J_FUSE: Pt[] = [...J_FUSE_R, ...mirror(J_FUSE_R).reverse().slice(1)];
const J_WING_R: Pt[] = [
  [3.25, 26], [31.35, 50.0], [31.95, 50.6], [32.2, 52.6], [31.9, 53.7], [31.2, 53.8],
  [11.5, 41.4], [3.25, 40.2],
];
const J_TAIL_R: Pt[] = [[2.95, 59.2], [11.08, 66.3], [11.08, 68.2], [10.6, 68.6], [1.6, 66.9]];
const J_FIN: Pt[] = [[0, 55.5], [0.45, 58], [0.5, 68], [0.3, 70.2], [-0.3, 70.2], [-0.5, 68], [-0.45, 58]];
// leading-edge y at spanwise x (straight LE from root to tip)
const leY = (x: number) => 26 + ((x - 3.25) * (50.0 - 26)) / (31.35 - 3.25);
const J_ENGINES_X = [11.9, 21.2];

export const JumboTop: React.FC<{
  cx: number; // screen x of the centreline
  noseY: number; // screen y of the nose tip
  ppm: number; // pixels per metre
  rotate?: number; // degrees about the nose (90 = nose pointing right)
  opacity?: number;
  stroke?: number; // px, non-scaling
}> = ({ cx, noseY, ppm, rotate = 0, opacity = 1, stroke = 2 }) => {
  if (opacity <= 0.001) return null;
  const line = { vectorEffect: 'non-scaling-stroke' as const, strokeLinejoin: 'round' as const };
  return (
    <g opacity={opacity} transform={`translate(${cx} ${noseY}) rotate(${rotate}) scale(${ppm})`}>
      {/* engines first: the wing covers the part of each pod that sits under it */}
      {J_ENGINES_X.flatMap((x) => [x, -x]).map((x, i) => {
        const y = leY(Math.abs(x));
        return (
          <g key={i}>
            <rect x={x - 1.35} y={y - 4.7} width={2.7} height={7.2} rx={1.1} fill={SKY.navy3} stroke={SKY.cloud} strokeWidth={stroke * 0.8} {...line} />
            <line x1={x - 1.0} y1={y - 4.2} x2={x + 1.0} y2={y - 4.2} stroke={SKY.cloud} strokeWidth={stroke * 0.6} {...line} />
          </g>
        );
      })}
      {[J_WING_R, mirror(J_WING_R), J_TAIL_R, mirror(J_TAIL_R)].map((p, i) => (
        <path key={i} d={poly(p)} fill={SKY.navy2} stroke={SKY.cloud} strokeWidth={stroke} {...line} />
      ))}
      <path d={poly(J_FUSE)} fill={SKY.cloud} stroke={SKY.white} strokeWidth={stroke * 0.75} {...line} />
      {/* house livery: navy fin, amber line */}
      <path d={poly(J_FIN)} fill={SKY.navy} stroke={SKY.white} strokeWidth={stroke * 0.6} {...line} />
      <line x1={0} y1={56.6} x2={0} y2={69.6} stroke={SKY.accent} strokeWidth={stroke * 0.9} {...line} />
    </g>
  );
};

// =============================================================================
// A380-800 — TOP VIEW. Same frame as JUMBO (metres; origin = nose tip; x = starboard; y = aft).
// Overall dimensions are Airbus's (A380 Facts & Figures, Jan 2022): length 72.7 m, span 79.8 m,
// fuselage diameter 7.1 m, tailplane span 30.4 m, wing sweep 33.5°. The planform between those
// extremes (chords, engine stations) is a house-style silhouette, not a certified drawing — the
// overall span and length are what the shorts measure, and those are exact.
// =============================================================================
export const A380 = { lengthM: 72.7, spanM: 79.8, tipX: 39.9, tipLeY: 54.4, tipTeY: 57.6 } as const;

const A_FUSE_R: Pt[] = [
  [0, 0], [0.7, 0.1], [1.45, 0.42], [2.1, 0.95], [2.65, 1.7], [3.05, 2.65], [3.32, 3.8], [3.48, 5.1],
  [3.55, 6.6], [3.55, 52.5], [3.48, 55.5], [3.25, 58.6], [2.85, 61.8], [2.3, 64.8], [1.7, 67.6],
  [1.1, 69.9], [0.55, 71.6], [0, 72.7],
];
const A_FUSE: Pt[] = [...A_FUSE_R, ...mirror(A_FUSE_R).reverse().slice(1)];
// leading edge root (3.55, 28.6) -> tip (39.75, 53.9): ~35° LE sweep (33.5° at quarter chord)
const A_WING_R: Pt[] = [
  [3.55, 28.6], [39.75, 53.9], [39.9, 54.4], [39.9, 57.2], [39.6, 57.6], [13.8, 46.2], [3.55, 46.6],
];
const A_TAIL_R: Pt[] = [[3.0, 59.5], [15.2, 67.6], [15.2, 69.4], [14.8, 70.1], [1.5, 68.9]];
const A_FIN: Pt[] = [[0, 54.5], [0.45, 57], [0.5, 70], [0.3, 72.3], [-0.3, 72.3], [-0.5, 70], [-0.45, 57]];
const aLeY = (x: number) => 28.6 + ((x - 3.55) * (53.9 - 28.6)) / (39.75 - 3.55);
const A_ENGINES_X = [14.6, 25.9];

export const A380Top: React.FC<{
  cx: number; // screen x of the centreline
  noseY: number; // screen y of the nose tip
  ppm: number; // pixels per metre
  rotate?: number;
  opacity?: number;
  stroke?: number; // px, non-scaling
  ghost?: boolean; // outline only, slate: "the other one" / a what-if
  outline?: boolean; // linework only, no fills or livery: drawn over a lit 3D model (aero3d.tsx)
  edgeColor?: string; // linework colour (default cloud/white)
}> = ({ cx, noseY, ppm, rotate = 0, opacity = 1, stroke = 2, ghost = false, outline = false, edgeColor }) => {
  if (opacity <= 0.001) return null;
  const line = { vectorEffect: 'non-scaling-stroke' as const, strokeLinejoin: 'round' as const };
  const edge = ghost ? SKY.slate : edgeColor ?? SKY.cloud;
  const fill = (c: string) => (ghost || outline ? 'none' : c);
  const dash = ghost ? '10 8' : undefined;
  return (
    <g opacity={opacity} transform={`translate(${cx} ${noseY}) rotate(${rotate}) scale(${ppm})`}>
      {/* (outline mode skips the pods: their full outline would cross the wing) */}
      {(outline ? [] : A_ENGINES_X).flatMap((x) => [x, -x]).map((x, i) => {
        const y = aLeY(Math.abs(x));
        return (
          <g key={i}>
            <rect x={x - 1.75} y={y - 5.0} width={3.5} height={7.6} rx={1.4} fill={fill(SKY.navy3)} stroke={edge} strokeWidth={stroke * 0.8} strokeDasharray={dash} {...line} />
            {ghost ? null : <line x1={x - 1.35} y1={y - 4.5} x2={x + 1.35} y2={y - 4.5} stroke={SKY.cloud} strokeWidth={stroke * 0.6} {...line} />}
          </g>
        );
      })}
      {[A_WING_R, mirror(A_WING_R), A_TAIL_R, mirror(A_TAIL_R)].map((p, i) => (
        <path key={i} d={poly(p)} fill={fill(SKY.navy2)} stroke={edge} strokeWidth={stroke} strokeDasharray={dash} {...line} />
      ))}
      <path d={poly(A_FUSE)} fill={fill(SKY.cloud)} stroke={ghost ? SKY.slate : edgeColor ?? SKY.white} strokeWidth={stroke * 0.75} strokeDasharray={dash} {...line} />
      {ghost || outline ? null : (
        <>
          {/* double deck: a faint second window line, then the house livery (navy fin, amber line) */}
          <line x1={0} y1={8} x2={0} y2={50} stroke={SKY.slate} strokeWidth={stroke * 0.5} opacity={0.35} {...line} />
          <path d={poly(A_FIN)} fill={SKY.navy} stroke={SKY.white} strokeWidth={stroke * 0.6} {...line} />
          <line x1={0} y1={56.2} x2={0} y2={71.4} stroke={SKY.accent} strokeWidth={stroke * 0.9} {...line} />
        </>
      )}
    </g>
  );
};

// The raw A380 planform, for kits that draw the same aircraft another way (lib/aero3d.tsx).
export const A380_GEOM = {
  FUSE: A_FUSE,
  FUSE_R: A_FUSE_R, // half-width profile, nose to tail (for a lathe)
  WING_R: A_WING_R,
  TAIL_R: A_TAIL_R,
  FIN: A_FIN,
  ENGINES_X: A_ENGINES_X,
  leY: aLeY,
  halfWidth: 3.55,
} as const;
export { mirror };

// =============================================================================
// 1903 WRIGHT FLYER — SIDE VIEW icon, heading +x (right). Metres; origin = ground under the
// centre of the wings; y UP. Length 6.4 m, height ~2.8 m, wing gap 1.83 m, chord 1.98 m.
// (A biplane is unreadable from above, so the Flyer is always drawn side-on.)
// =============================================================================
export const FLYER = { lengthM: 6.4, noseX: 3.2, tailX: -3.2 } as const;

export const FlyerSide: React.FC<{
  x: number; // screen x of the origin
  y: number; // screen y of the ground line (skids)
  ppm: number;
  opacity?: number;
  stroke?: number;
  color?: string;
  lift?: number; // metres above the ground (in flight)
}> = ({ x, y, ppm, opacity = 1, stroke = 2.2, color = SKY.white, lift = 0 }) => {
  if (opacity <= 0.001) return null;
  const s = { stroke: color, strokeWidth: stroke, fill: 'none', vectorEffect: 'non-scaling-stroke' as const, strokeLinecap: 'round' as const };
  return (
    <g opacity={opacity} transform={`translate(${x} ${y - lift * ppm}) scale(${ppm} ${-ppm})`}>
      {/* propeller blur (pusher, behind the wings) */}
      <ellipse cx={-1.35} cy={1.48} rx={0.13} ry={1.3} fill={color} opacity={0.18} />
      {/* wings, gently cambered */}
      <path d="M -1 0.55 Q 0 0.74 1 0.6" {...s} strokeWidth={stroke * 1.4} />
      <path d="M -1 2.38 Q 0 2.57 1 2.43" {...s} strokeWidth={stroke * 1.4} />
      {[-0.9, -0.2, 0.55].map((sx) => (
        <line key={sx} x1={sx} y1={0.6} x2={sx} y2={2.42} {...s} strokeWidth={stroke * 0.6} />
      ))}
      {/* canard elevator (forward) + its outriggers */}
      <path d="M 2.35 0.95 Q 2.8 1.05 3.2 0.97" {...s} />
      <path d="M 2.35 1.55 Q 2.8 1.65 3.2 1.57" {...s} />
      <line x1={2.75} y1={0.98} x2={2.75} y2={1.58} {...s} strokeWidth={stroke * 0.6} />
      <line x1={1} y1={0.6} x2={2.35} y2={0.95} {...s} strokeWidth={stroke * 0.6} />
      <line x1={1} y1={2.43} x2={2.35} y2={1.55} {...s} strokeWidth={stroke * 0.6} />
      {/* twin rudders (aft) + booms */}
      <rect x={-3.2} y={0.75} width={0.45} height={1.55} {...s} />
      <line x1={-1} y1={0.55} x2={-2.75} y2={1.0} {...s} strokeWidth={stroke * 0.6} />
      <line x1={-1} y1={2.38} x2={-2.75} y2={2.1} {...s} strokeWidth={stroke * 0.6} />
      {/* skids, curling up toward the elevator */}
      <path d="M -1.2 0 L 2.1 0 Q 2.9 0 3.05 0.55" {...s} />
      <line x1={-0.6} y1={0} x2={-0.6} y2={0.55} {...s} strokeWidth={stroke * 0.6} />
      <line x1={0.6} y1={0} x2={0.6} y2={0.6} {...s} strokeWidth={stroke * 0.6} />
      {/* the pilot, lying prone on the lower wing */}
      <ellipse cx={0.25} cy={0.8} rx={0.72} ry={0.15} fill={color} />
    </g>
  );
};

// =============================================================================
// DIMENSION LINE — blueprint style: a line drawn from x1 toward x2 (t = 0..1) with end ticks.
// =============================================================================
export const DimLine: React.FC<{
  x1: number;
  x2: number;
  y: number;
  t?: number;
  color?: string;
  stroke?: number;
  tick?: number;
  dash?: string;
  glow?: number; // 0..1 soft glow under the line
  opacity?: number;
}> = ({ x1, x2, y, t = 1, color = SKY.white, stroke = 3, tick = 26, dash, glow = 0, opacity = 1 }) => {
  if (opacity <= 0.001 || t <= 0.001) return null;
  const xe = x1 + (x2 - x1) * t;
  return (
    <g opacity={opacity}>
      {glow > 0 ? (
        <line x1={x1} y1={y} x2={xe} y2={y} stroke={color} strokeWidth={stroke * 5} strokeLinecap="round" opacity={0.22 * glow} />
      ) : null}
      <line x1={x1} y1={y} x2={xe} y2={y} stroke={color} strokeWidth={stroke} strokeDasharray={dash} strokeLinecap="round" />
      <line x1={x1} y1={y - tick / 2} x2={x1} y2={y + tick / 2} stroke={color} strokeWidth={stroke} strokeLinecap="round" />
      <line x1={xe} y1={y - tick / 2} x2={xe} y2={y + tick / 2} stroke={color} strokeWidth={stroke} strokeLinecap="round" />
    </g>
  );
};

// The same, vertical: drawn from y1 toward y2 at x. Implemented as DimLine rotated 90°, so ticks,
// dashes and glow behave identically.
export const DimLineV: React.FC<{
  x: number;
  y1: number;
  y2: number;
  t?: number;
  color?: string;
  stroke?: number;
  tick?: number;
  dash?: string;
  glow?: number;
  opacity?: number;
}> = ({ x, y1, y2, ...rest }) => (
  <g transform={`translate(${x} 0) rotate(90)`}>
    <DimLine x1={y1} x2={y2} y={0} {...rest} />
  </g>
);

// Thin dotted extension line (from a dimension line down to the feature it measures).
export const ExtLine: React.FC<{ x: number; y1: number; y2: number; opacity?: number; color?: string }> = ({
  x,
  y1,
  y2,
  opacity = 1,
  color = SKY.slate,
}) =>
  opacity <= 0.001 ? null : (
    <line x1={x} y1={y1} x2={x} y2={y2} stroke={color} strokeWidth={2} strokeDasharray="2 10" strokeLinecap="round" opacity={0.55 * opacity} />
  );

// =============================================================================
// MONO PILL — instrument-style readout label (SVG). Mono => width is predictable from length.
// =============================================================================
export const MonoPill: React.FC<{
  cx: number;
  cy: number;
  text: string;
  size?: number;
  color?: string; // text colour
  bg?: string;
  border?: string;
  opacity?: number;
  scale?: number;
}> = ({ cx, cy, text, size = 30, color = SKY.white, bg = SKY.navy2, border = SKY.navy3, opacity = 1, scale = 1 }) => {
  if (opacity <= 0.001) return null;
  const w = text.length * size * 0.6 + size * 1.2;
  const h = size * 1.55;
  return (
    <g opacity={opacity} transform={`translate(${cx} ${cy}) scale(${scale})`}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} fill={bg} stroke={border} strokeWidth={2} />
      <text x={0} y={size * 0.36} textAnchor="middle" fontFamily={FONT_MONO} fontWeight={700} fontSize={size} fill={color}>
        {text}
      </text>
    </g>
  );
};

// Small uppercase placard label (SVG), wide-tracked like a cockpit placard.
export const Placard: React.FC<{
  x: number;
  y: number;
  text: string;
  size?: number;
  color?: string;
  anchor?: 'start' | 'middle' | 'end';
  opacity?: number;
}> = ({ x, y, text, size = 22, color = SKY.slate, anchor = 'start', opacity = 1 }) =>
  opacity <= 0.001 ? null : (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontFamily={FONT_BODY}
      fontWeight={600}
      fontSize={size}
      letterSpacing={size * 0.2}
      fill={color}
      opacity={opacity}
    >
      {text.toUpperCase()}
    </text>
  );

// =============================================================================
// SKY BACKDROP — the horizon gradient, a faint chart grid, and soft cloud banks seen from
// above, drifting DOWN the frame (the aircraft flies up the screen). Drift is periodic over
// `loopFrames`, so the last frame matches frame 0.
// =============================================================================
const CLOUDS: { x: number; y: number; rx: number; ry: number; a: number; band: number }[] = [
  { x: 180, y: 240, rx: 260, ry: 90, a: 0.06, band: 1 },
  { x: 820, y: 520, rx: 300, ry: 110, a: 0.05, band: 2 },
  { x: 300, y: 980, rx: 340, ry: 120, a: 0.06, band: 1 },
  { x: 900, y: 1320, rx: 260, ry: 95, a: 0.05, band: 2 },
  { x: 140, y: 1640, rx: 300, ry: 100, a: 0.06, band: 1 },
  { x: 620, y: 1820, rx: 240, ry: 80, a: 0.04, band: 2 },
];

export const SkyBackdrop: React.FC<{ frame: number; loopFrames: number }> = ({ frame, loopFrames }) => {
  const H = 1920;
  const phase = (frame % loopFrames) / loopFrames;
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: SKY_GRADIENT }} />
      <svg width={1080} height={1920} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <pattern id="skygrid" width={60} height={60} patternUnits="userSpaceOnUse">
            <path d="M 60 0 L 0 0 0 60" fill="none" stroke={SKY.white} strokeWidth={1} opacity={0.05} />
          </pattern>
          <radialGradient id="cloud">
            <stop offset="0%" stopColor={SKY.cloud} stopOpacity={1} />
            <stop offset="100%" stopColor={SKY.cloud} stopOpacity={0} />
          </radialGradient>
        </defs>
        <rect width={1080} height={1920} fill="url(#skygrid)" />
        {CLOUDS.flatMap((c, i) => {
          const dy = (phase * H * c.band) % H; // band 2 drifts twice as fast; both wrap at loop
          return [c.y + dy, c.y + dy - H].map((cy, k) => (
            <ellipse key={`${i}-${k}`} cx={c.x} cy={cy} rx={c.rx} ry={c.ry} fill="url(#cloud)" opacity={c.a} />
          ));
        })}
      </svg>
      {/* horizon glow: faint amber at the bottom edge */}
      <AbsoluteFill
        style={{ background: `radial-gradient(ellipse 90% 18% at 50% 100%, ${SKY.accent}1f 0%, transparent 100%)` }}
      />
      {/* vignette toward night */}
      <AbsoluteFill
        style={{ background: `radial-gradient(ellipse 120% 85% at 50% 48%, transparent 58%, ${SKY.night}d9 100%)` }}
      />
    </AbsoluteFill>
  );
};

// =============================================================================
// HEADWIND — slate streaks blowing right → left across a band. Periodic, frame-driven.
// =============================================================================
const STREAKS = Array.from({ length: 9 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin((i + 1) * n * 9999) * 10000;
    return x - Math.floor(x);
  };
  return { y: r(1.3), len: 90 + r(2.7) * 140, speed: 18 + r(3.1) * 14, off: r(4.9) };
});

export const Headwind: React.FC<{ frame: number; y1: number; y2: number; opacity?: number }> = ({
  frame,
  y1,
  y2,
  opacity = 1,
}) =>
  opacity <= 0.001 ? null : (
    <g opacity={opacity}>
      {STREAKS.map((s, i) => {
        const span = 1080 + s.len * 2;
        const x = 1080 + s.len - ((frame * s.speed + s.off * span) % span);
        const y = y1 + s.y * (y2 - y1);
        return (
          <line key={i} x1={x} y1={y} x2={x + s.len} y2={y} stroke={SKY.slate} strokeWidth={3} strokeLinecap="round" opacity={0.45} />
        );
      })}
    </g>
  );
