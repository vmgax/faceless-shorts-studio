// Depth kit — the 2D layers that sit with the 3D scene (lib/aero3d.tsx): the shared light
// colours, a soft drop-shadow filter for screen-space UI, and the foreground (out-of-focus edge
// wisps + vignette). The 2.5D aircraft and sky that used to live here were replaced by the 3D
// kit on 2026-12-13 (owner's call: 3D renders ~4x faster on the M2 GPU).
import React from 'react';
import { AbsoluteFill } from 'remotion';
import { SKY } from '../brand';

export const LIGHT = {
  key: '#FFE2B8', // warm key light (the 3D kit whitens it; a look can override it)
  fill: '#DCE6F5', // cool sky fill
  shadowInk: '#020812', // UI drop shadows
} as const;

// =============================================================================
// DEPTH DEFS — soft drop-shadow filters for screen-space UI (pills, labels, lines).
// Mount once inside each <svg> that uses filter="url(#lift)" / "url(#lift-sm)".
// =============================================================================
export const DepthDefs: React.FC = () => (
  <defs>
    <filter id="lift" x="-30%" y="-60%" width="160%" height="260%">
      <feDropShadow dx={4} dy={10} stdDeviation={9} floodColor={LIGHT.shadowInk} floodOpacity={0.6} />
    </filter>
    <filter id="lift-sm" x="-10%" y="-40%" width="120%" height="200%">
      <feDropShadow dx={2} dy={4} stdDeviation={3} floodColor={LIGHT.shadowInk} floodOpacity={0.65} />
    </filter>
  </defs>
);

// =============================================================================
// FOREGROUND — out-of-focus wisps between the camera and the aircraft (depth of field), and
// the vignette. Mount ABOVE the aircraft and BELOW the UI (title, captions).
// =============================================================================
export const DepthForeground: React.FC<{ frame: number; drift?: number; vignette?: string; wisps?: number }> = ({
  frame,
  drift = 2.2,
  vignette = `${SKY.night}e0`,
  wisps = 0.3,
}) => {
  const W = 1080;
  const H = 1920;
  const dy = frame * drift; // nearer layers move faster: parallax against the deck
  return (
    <AbsoluteFill>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <filter id="wisp" filterUnits="userSpaceOnUse" x={-200} y={-400} width={W + 400} height={H + 800} colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.0022 0.0036" numOctaves={3} seed={4} result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.91  0 0 0 0 0.93  0 0 0 0 0.97  3.0 0 0 0 -1.62" result="w" />
            <feGaussianBlur in="w" stdDeviation={22} />
          </filter>
          {/* wisps only near the left and right edges, never over the aircraft */}
          <linearGradient id="wisp-mask-g" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity={1} />
            <stop offset="0.22" stopColor="#fff" stopOpacity={0} />
            <stop offset="0.8" stopColor="#fff" stopOpacity={0} />
            <stop offset="1" stopColor="#fff" stopOpacity={1} />
          </linearGradient>
          <mask id="wisp-mask" maskUnits="userSpaceOnUse" x={0} y={0} width={W} height={H}>
            <rect width={W} height={H} fill="url(#wisp-mask-g)" />
          </mask>
        </defs>
        <g mask="url(#wisp-mask)">
          <g transform={`translate(0 ${dy})`}>
            <rect x={-200} y={-400} width={W + 400} height={H + 800} fill="#fff" filter="url(#wisp)" opacity={wisps} />
          </g>
        </g>
      </svg>
      <AbsoluteFill
        style={{ background: `radial-gradient(ellipse 115% 82% at 50% 46%, transparent 55%, ${vignette} 100%)` }}
      />
    </AbsoluteFill>
  );
};
