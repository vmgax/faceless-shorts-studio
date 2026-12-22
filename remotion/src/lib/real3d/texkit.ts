// REAL3D SCENE KIT · texkit — the canvas-texture helpers every realistic set needs (2026-12-22).
// Shorts 26–31 each re-wrote these (a seeded random, a canvas → texture, seamless blobs, grain);
// import them instead. Everything is deterministic: same seed, same pixels, every frame.
import * as THREE from 'three';

/** A seeded random generator in [0, 1) (mulberry32): identical on every render. */
export const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** A stateless hash in [0, 1): the same (i, k) always gives the same number. */
export const hash01 = (i: number, k: number) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export const makeCanvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

export type TexOpts = {
  /** repeat count (also turns on wrapping) */
  repeat?: [number, number];
  /** false for data maps (bump, roughness, alpha): they must not be colour-managed */
  srgb?: boolean;
  anisotropy?: number;
};

/** A texture over an existing canvas (several textures may share one canvas, each with its own repeat). */
export const texOf = (c: HTMLCanvasElement, o: TexOpts = {}) => {
  const t = new THREE.CanvasTexture(c);
  if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = o.anisotropy ?? 16;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (o.repeat) t.repeat.set(o.repeat[0], o.repeat[1]);
  return t;
};

/** Draw a w×h canvas and return it as a texture. */
export const canvasTex = (w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, o: TexOpts = {}) => {
  const c = makeCanvas(w, h);
  draw(c.getContext('2d')!);
  return texOf(c, o);
};

const CANVASES = new Map<string, HTMLCanvasElement>();
/** A canvas drawn once per key for the whole render (big tiles are slow to draw: draw them once). */
export const cachedCanvas = (key: string, w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) => {
  let c = CANVASES.get(key);
  if (!c) {
    c = makeCanvas(w, h);
    draw(c.getContext('2d')!);
    CANVASES.set(key, c);
  }
  return c;
};

/** A soft radial blob drawn 9 times across the wrap, so a tile repeats without seams. */
export const wrapBlob = (x: CanvasRenderingContext2D, S: number, cx: number, cy: number, rad: number, col: string) => {
  for (const dx of [-S, 0, S])
    for (const dy of [-S, 0, S]) {
      if (cx + dx + rad < 0 || cx + dx - rad > S || cy + dy + rad < 0 || cy + dy - rad > S) continue;
      const g = x.createRadialGradient(cx + dx, cy + dy, 0, cx + dx, cy + dy, rad);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.fillRect(cx + dx - rad, cy + dy - rad, rad * 2, rad * 2);
    }
};

/** Per-pixel grain over the whole canvas: `amount` levels of noise, plus rare darker or lighter
 *  `speckle` (aggregate, grit). This is what keeps a surface from reading as a flat CG colour. */
export const pixelGrain = (x: CanvasRenderingContext2D, w: number, h: number, r: () => number, amount = 26, speckle = 0.02, speckleAmount = 70) => {
  const img = x.getImageData(0, 0, w, h);
  const p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const n = (r() - 0.5) * amount + (r() < speckle ? (r() - 0.6) * speckleAmount : 0);
    p[i] = Math.max(0, Math.min(255, p[i] + n));
    p[i + 1] = Math.max(0, Math.min(255, p[i + 1] + n));
    p[i + 2] = Math.max(0, Math.min(255, p[i + 2] + n * 0.95));
  }
  x.putImageData(img, 0, 0);
};

/** Fine noise as a bump map (moulded plastic grain, fabric, paint): mid-grey ± amp. */
export const bumpNoise = (seed: number, size = 256, amp = 32, repeat = 3) => {
  const r = rng(seed);
  const t = canvasTex(
    size,
    size,
    (x) => {
      x.fillStyle = '#808080';
      x.fillRect(0, 0, size, size);
      pixelGrain(x, size, size, r, amp, 0);
    },
    { srgb: false, repeat: [repeat, repeat] },
  );
  return t;
};

/** Brushed metal: fine horizontal streaks, as a bump map. */
export const brushedBump = (seed = 13, repeat: [number, number] = [2, 6]) => {
  const r = rng(seed);
  return canvasTex(
    256,
    256,
    (x) => {
      x.fillStyle = '#808080';
      x.fillRect(0, 0, 256, 256);
      x.lineWidth = 1;
      for (let i = 0; i < 900; i++) {
        x.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
        const y = r() * 256;
        x.beginPath();
        x.moveTo(r() * 256 - 128, y);
        x.lineTo(r() * 256 + 128, y);
        x.stroke();
      }
    },
    { srgb: false, repeat },
  );
};

/** Woven fabric (seat upholstery, curtains): a fine crosshatch with slub noise, as a bump map. */
export const weaveBump = (seed = 7, repeat = 40) => {
  const r = rng(seed);
  return canvasTex(
    128,
    128,
    (x) => {
      x.fillStyle = '#808080';
      x.fillRect(0, 0, 128, 128);
      for (let y = 0; y < 128; y += 2) {
        x.fillStyle = `rgba(255,255,255,${0.08 + r() * 0.06})`;
        x.fillRect(0, y, 128, 1);
      }
      for (let xx = 0; xx < 128; xx += 2) {
        x.fillStyle = `rgba(0,0,0,${0.06 + r() * 0.06})`;
        x.fillRect(xx, 0, 1, 128);
      }
      pixelGrain(x, 128, 128, r, 18, 0);
    },
    { srgb: false, repeat: [repeat, repeat] },
  );
};

/** The average colour of a canvas (for a far plane that matches a tiled texture's distant look). */
const AVERAGES = new WeakMap<HTMLCanvasElement, string>();
export const averageColor = (c: HTMLCanvasElement) => {
  const hit = AVERAGES.get(c);
  if (hit) return hit;
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  // every 7th pixel is plenty (and avoids beating against a texture's own repeat)
  for (let i = 0; i < d.length; i += 28) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
    n++;
  }
  const out = `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})`;
  AVERAGES.set(c, out);
  return out;
};
