// Video brand tokens (see /brand.md). Import these in every shot
// so all videos stay consistent; change a value here and every shot updates.
import { Easing } from 'remotion';

export const COLORS = {
  // roles
  accent: '#6366F1', // indigo — primary
  accent2: '#9b7cc4', // violet — secondary
  signal: '#4db8a8', // teal — success / "free"
  signalAlt: '#4ecdc4', // teal-green companion
  warn: '#f5d76e', // yellow — attention
  danger: '#e8879f', // pink — contrast / error
  ink: '#1a1a2e', // primary text on light
  muted: '#6b6b7b', // secondary text
  paper: '#fffef7', // light surface / bg
  cream: '#faf8f5', // alt light band
  line: '#e7e3da', // 1px borders on light
  // dark UI / terminal scale (GitHub-ink)
  d900: '#0d1117',
  d800: '#161b22',
  d600: '#30363d',
  d400: '#8b949e',
  d300: '#c9d1d9',
} as const;

// Aviation channel palette (brand.md §2), CLEAR DAY since 2026-12-13: sea blue and white cloud,
// airport-sign black and ONE yellow accent. The full look (light, deck, livery, signs) built from
// these is CLEAR_DAY in lib/look.tsx.
export const DAY = {
  yellow: '#FFCC00', // sign yellow — the only accent
  black: '#15181C', // sign black: plates, text on yellow, the tail
  white: '#FFFFFF', // fuselage, cloud tops, dimension lines
  sea: '#2484D4', // the gaps between clouds (most of the frame)
  deep: '#0E4E9A', // cloud-deck floor, vignette
  haze: '#B9DBFA', // distance fog (angled shots)
  sky: '#5FA8F0', // behind the deck, top
  skyPale: '#A9D4FF', // behind the deck, bottom
  wing: '#B9C4D0', // wings and tailplane
  pod: '#DDE3EA', // engine pods
} as const;

// The OLD navy / amber palette. Kept only for shorts 13 and 14 until they're redone; new shots
// use DAY. Separate from COLORS so the example shorts' UI kits keep their look.
export const SKY = {
  accent: '#FFB23E', // beacon amber — the only accent
  white: '#FFFFFF', // primary text / aircraft linework
  cloud: '#E8EEF6', // soft white: clouds, light surfaces
  slate: '#8FA3BF', // muted text, "the other one" in a comparison
  navy: '#0B1D36', // base background
  navy2: '#132B4D', // raised surface: cards, panels, chips
  navy3: '#1E3D66', // lines, dividers, horizon glow
  night: '#07111F', // deepest: vignette edges
} as const;

// signature horizon: night -> navy -> navy-3, top to bottom
export const SKY_GRADIENT = `linear-gradient(180deg, ${SKY.night} 0%, ${SKY.navy} 55%, ${SKY.navy3} 100%)`;

// signature gradient: indigo -> violet -> teal
export const GRADIENT = `linear-gradient(120deg, ${COLORS.accent}, ${COLORS.accent2}, ${COLORS.signal})`;

export const RADIUS = { card: 16, panel: 14, window: 10, pill: 999 } as const;

export const SHADOW = {
  soft: '0 8px 32px rgba(26,26,46,0.10)',
  card: '0 10px 40px rgba(26,26,46,0.08)',
} as const;

// Calm, premium easings (confirmed brand motion). Use these — never Easing.out(...) wrappers.
export const EASINGS = {
  easeOut: Easing.bezier(0.33, 1, 0.68, 1),
  easeIn: Easing.bezier(0.32, 0, 0.67, 0),
  easeInOut: Easing.bezier(0.37, 0, 0.63, 1),
  overshoot: Easing.bezier(0.34, 1.4, 0.64, 1), // gentle, no cartoon bounce
} as const;
