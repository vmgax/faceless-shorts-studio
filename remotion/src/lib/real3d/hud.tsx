// REAL3D overlay layer — quiet, thin, Apple-keynote-like 2D over the 3D (the study's point 4–5):
//   <Readout>      a small caps eyebrow over one big counting number and its unit
//   <Callout>      a dot on the part, a thin leader line, a label
//   <KeyCaptions>  sentence case, 1–4 words at a time, ONE keyword on a sign-yellow block
import React from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { DAY } from '../../brand';
import { FONT_BODY, FONT_DISPLAY } from '../../fonts';
import { phraseChunks, SAFE, timeWords, TimedWord, VoLine } from '../../lib/shorts';
import { captionWidthPx, centredSafeWidth } from '../../lib/textfit';
import { clamp01, EASE_OUT, prog } from './studio';

type Tone = 'light' | 'dark'; // light = white text (for darker scenes), dark = ink (for bright scenes)
const ink = (tone: Tone) => (tone === 'light' ? '#FFFFFF' : DAY.black);
const shade = (tone: Tone) => (tone === 'light' ? '0 2px 18px rgba(10,20,35,0.45), 0 1px 3px rgba(10,20,35,0.35)' : 'none');

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

// -----------------------------------------------------------------------------
// READOUT
// -----------------------------------------------------------------------------
export const Readout: React.FC<{
  eyebrow: string;
  from?: number;
  to: number;
  unit: string;
  sub?: string; // the metric line, e.g. "10.7 km"
  at: number; // frame it appears
  count?: number; // frames the number takes to count from → to
  until?: number; // frame it leaves
  x?: number;
  y?: number;
  tone?: Tone;
}> = ({ eyebrow, from, to, unit, sub, at, count = 36, until, x = SAFE.left + 40, y = 300, tone = 'light' }) => {
  const f = useCurrentFrame();
  if (f < at || (until !== undefined && f >= until)) return null;
  const inK = EASE_OUT(prog(f, at, at + 9));
  const outK = until !== undefined ? 1 - prog(f, until - 6, until) : 1;
  const k = inK * outK;
  const n = from === undefined ? to : from + (to - from) * EASE_OUT(prog(f, at + 4, at + 4 + count));
  const c = ink(tone);
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: k, transform: `translateY(${(1 - inK) * 14}px)`, display: 'flex', gap: 18 }}>
      <div style={{ width: 4, borderRadius: 2, background: DAY.yellow, transform: `scaleY(${inK})`, transformOrigin: 'top' }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ fontFamily: FONT_BODY, fontWeight: 600, fontSize: 26, letterSpacing: 3.2, textTransform: 'uppercase', color: c, opacity: 0.86, textShadow: shade(tone) }}>{eyebrow}</div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, color: c, textShadow: shade(tone) }}>
          <span style={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 104, lineHeight: 1, fontVariantNumeric: 'tabular-nums', letterSpacing: -1 }}>{fmt(n)}</span>
          <span style={{ fontFamily: FONT_BODY, fontWeight: 600, fontSize: 40 }}>{unit}</span>
        </div>
        {sub ? <div style={{ fontFamily: FONT_BODY, fontWeight: 500, fontSize: 28, color: c, opacity: 0.78, textShadow: shade(tone) }}>{sub}</div> : null}
      </div>
    </div>
  );
};

// -----------------------------------------------------------------------------
// CALLOUT — anchor (where the part is on screen) → elbow → label. Draws on over ~10 frames.
// -----------------------------------------------------------------------------
export const Callout: React.FC<{
  anchor: { x: number; y: number };
  label: string;
  at: number;
  until?: number;
  dx?: number; // elbow offset from the anchor
  dy?: number;
  run?: number; // horizontal run after the elbow (sign sets the side)
  tone?: Tone;
  accent?: boolean; // the payoff callout: yellow dot and line
}> = ({ anchor, label, at, until, dx = 70, dy = -90, run = 90, tone = 'light', accent = false }) => {
  const f = useCurrentFrame();
  if (f < at || (until !== undefined && f >= until)) return null;
  const outK = until !== undefined ? 1 - prog(f, until - 6, until) : 1;
  const t1 = EASE_OUT(prog(f, at, at + 6)); // dot + first leg
  const t2 = EASE_OUT(prog(f, at + 5, at + 11)); // second leg
  const t3 = EASE_OUT(prog(f, at + 9, at + 16)); // label
  const c = accent ? DAY.yellow : ink(tone);
  const ex = anchor.x + dx * t1;
  const ey = anchor.y + dy * t1;
  const lx = anchor.x + dx + run * t2;
  const ly = anchor.y + dy;
  const right = run >= 0;
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: outK }}>
      <svg width={1080} height={1920} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <defs>
          <filter id="cs" x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="1" stdDeviation="2.5" floodColor="#0A1423" floodOpacity={tone === 'light' ? 0.45 : 0} />
          </filter>
        </defs>
        <g filter="url(#cs)">
          <circle cx={anchor.x} cy={anchor.y} r={14 * t1} fill="none" stroke={c} strokeWidth={2.5} opacity={0.7} />
          <circle cx={anchor.x} cy={anchor.y} r={6.5 * t1} fill={c} />
          <polyline points={`${anchor.x},${anchor.y} ${ex},${ey}${t2 > 0 ? ` ${lx},${ly}` : ''}`} fill="none" stroke={c} strokeWidth={3} strokeLinejoin="round" />
        </g>
      </svg>
      <div
        style={{
          position: 'absolute',
          top: ly - 28,
          ...(right ? { left: lx + 14 } : { right: 1080 - lx + 14 }),
          fontFamily: FONT_BODY,
          fontWeight: 600,
          fontSize: 34,
          lineHeight: 1,
          color: accent ? DAY.black : '#FFFFFF',
          background: accent ? DAY.yellow : DAY.black,
          padding: '10px 16px 11px',
          borderRadius: 10,
          boxShadow: '0 6px 20px rgba(10,20,35,0.28)',
          whiteSpace: 'nowrap',
          opacity: t3,
          transform: `translateX(${(1 - t3) * (right ? -10 : 10)}px)`,
        }}
      >
        {label}
      </div>
    </div>
  );
};

// -----------------------------------------------------------------------------
// KEY CAPTIONS — sentence case; spoken words go bold; keywords (marked per line) sit on a
// sign-yellow block. Adjacent keywords share one block ("eight thousand feet").
// -----------------------------------------------------------------------------
const bare = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');

export type KeyLine = VoLine & { keys?: string[] };

export const KeyCaptions: React.FC<{ lines: KeyLine[]; y?: number; size?: number; maxWords?: number }> = ({ lines, y = 1250, size = 62, maxWords = 4 }) => {
  const f = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const t = f / fps;
  const textW = centredSafeWidth(width, SAFE.left, SAFE.right) - 40 - size * 0.68;
  // which timed words are keywords: by line, then by bare text
  const keySet = new Set<TimedWord>();
  const timed: KeyLine[] = lines.map((l) => {
    const ws = timeWords(l);
    const keys = new Set((l.keys ?? []).map(bare));
    ws.forEach((w) => keys.has(bare(w.w)) && keySet.add(w));
    return { ...l, words: ws };
  });
  const chunks = phraseChunks(timed, maxWords, (ws) => captionWidthPx(ws, size) <= textW);
  const active = chunks.find((c) => t >= c.start && t < c.hold);
  if (!active) return null;
  const enter = EASE_OUT(prog(t, active.start, active.start + 0.12));
  // group consecutive keywords into runs
  type Run = { words: TimedWord[]; key: boolean };
  const runs: Run[] = [];
  active.words.forEach((w) => {
    const key = keySet.has(w);
    const last = runs[runs.length - 1];
    if (last && last.key && key) last.words.push(w);
    else runs.push({ words: [w], key });
  });
  // a chunk that can't be split ("thirty-five thousand feet,") shrinks to one line, never below 75%
  const fs = Math.max(size * 0.75, Math.min(size, (size * textW) / captionWidthPx(active.words, size)));
  const word = (w: TimedWord, onBlock: boolean, i: number) => {
    const spoken = t >= w.start;
    return (
      <span
        key={i}
        style={{
          fontFamily: FONT_DISPLAY,
          fontWeight: spoken ? 700 : 500,
          fontSize: fs,
          lineHeight: 1.1,
          color: onBlock ? DAY.black : '#FFFFFF',
          opacity: onBlock || spoken ? 1 : 0.62,
        }}
      >
        {w.w}
      </span>
    );
  };
  return (
    <div
      style={{
        position: 'absolute',
        left: 40,
        right: 40,
        top: y,
        display: 'flex',
        justifyContent: 'center',
        opacity: enter,
        transform: `translateY(${(1 - enter) * 10 - 50}%)`,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          columnGap: size * 0.26,
          rowGap: size * 0.12,
          maxWidth: textW,
          background: 'rgba(21,24,28,0.74)',
          borderRadius: size * 0.26,
          padding: `${size * 0.2}px ${size * 0.34}px ${size * 0.22}px`,
          boxShadow: '0 10px 30px rgba(10,20,35,0.22)',
        }}
      >
        {runs.map((r, i) => {
          if (!r.key) return r.words.map((w, k) => word(w, false, i * 10 + k));
          const on = clamp01((t - r.words[0].start) / 0.12);
          return (
            <span key={`k${i}`} style={{ position: 'relative', display: 'inline-flex', gap: size * 0.26, padding: `0 ${size * 0.16}px` }}>
              <span
                style={{
                  position: 'absolute',
                  inset: `${size * 0.02}px 0 ${-size * 0.04}px 0`,
                  background: DAY.yellow,
                  borderRadius: size * 0.12,
                  transform: `scaleX(${EASE_OUT(on)})`,
                  transformOrigin: 'left',
                }}
              />
              <span style={{ position: 'relative', display: 'inline-flex', gap: size * 0.26 }}>{r.words.map((w, k) => word(w, on > 0.5, i * 10 + k))}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
};
