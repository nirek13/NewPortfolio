/**
 * Natural texture for the ASCII scenes: one tiling noise field that water,
 * leaves, stone and clouds all sample, and soft clouds lit from the upper left.
 */

const N = 256;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, v: number) => {
  const k = clamp01((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

/** Fractal noise, 256 × 256, tiling, centred on 0 and mostly within ±1. Index with (y & 255) << 8 | (x & 255). */
export const NOISE: Float32Array = (() => {
  const out = new Float32Array(N * N);
  let seed = 90210;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let amp = 1;
  for (let cells = 8; cells <= 128; cells *= 2) {
    const grid = new Float32Array(cells * cells).map(() => rnd() * 2 - 1);
    const step = N / cells;
    for (let y = 0; y < N; y++) {
      const gy = Math.floor(y / step);
      const fy = y / step - gy;
      const v = fy * fy * (3 - 2 * fy);
      const r0 = gy * cells;
      const r1 = ((gy + 1) % cells) * cells;
      for (let x = 0; x < N; x++) {
        const gx = Math.floor(x / step);
        const fx = x / step - gx;
        const u = fx * fx * (3 - 2 * fx);
        const g1 = (gx + 1) % cells;
        const a = grid[r0 + gx] + (grid[r0 + g1] - grid[r0 + gx]) * u;
        const b = grid[r1 + gx] + (grid[r1 + g1] - grid[r1 + gx]) * u;
        out[y * N + x] += (a + (b - a) * v) * amp;
      }
    }
    amp *= 0.6;
  }
  // keep it inside ±1, so nothing built on it can overshoot
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i] / 1.4));
  return out;
})();

/** The noise between its grid points, for shapes drawn larger than the tile. */
function noise(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = x - x0;
  const v = y - y0;
  const at = (a: number, b: number) => NOISE[((b & 255) << 8) | (a & 255)];
  const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * u;
  const low = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * u;
  return top + (low - top) * v;
}

type RGB = readonly [number, number, number];
export type CloudKind = 'cumulus' | 'stratus' | 'cirrus';
/** A cloud ready to draw: its colour, and its weight + material, each with a soft edge. */
export type CloudArt = readonly [colour: HTMLCanvasElement, density: HTMLCanvasElement];

const ART_W = 288;
const ART_H = 128;
const cache = new Map<string, CloudArt>();

/**
 * A cloud built from noise: puffs heaped on a flat base (or a long deck, or
 * wisps), each point shaded by how much cloud stands between it and the sun.
 * `grey` runs 0 (fair weather) to 4 (storm). `material` is the green channel.
 */
export function cloudArt(kind: CloudKind, variant: number, grey: number, night: boolean, material: number): CloudArt {
  const key = `${kind}${variant}${grey}${night}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const g = grey / 4;
  const mix = (a: RGB, b: RGB, k: number) => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k);
  const lit = night ? mix([58, 61, 76], [44, 46, 56], g) : mix([255, 255, 255], [214, 219, 226], g);
  const shade = night ? mix([24, 26, 36], [20, 21, 28], g) : mix([170, 184, 204], [122, 131, 146], g);
  let seed = variant * 7919 + 31;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5; i++) rnd();
  const puffs: [number, number, number][] = [];
  const count = 6 + Math.floor(rnd() * 3);
  for (let i = 0; i < count; i++) {
    const u = (i / (count - 1)) * 2 - 1;
    const r = (0.26 + rnd() * 0.2) * (1 - Math.abs(u) * 0.45);
    puffs.push([u * 0.68 + (rnd() - 0.5) * 0.12, 0.42 - r * (0.5 + rnd() * 0.75), r]);
  }
  const off = variant * 57;
  const field = new Float32Array(ART_W * ART_H);
  for (let y = 0; y < ART_H; y++) {
    const v = (y / ART_H) * 2 - 1;
    for (let x = 0; x < ART_W; x++) {
      const u = (x / ART_W) * 2 - 1;
      let f: number;
      if (kind === 'cumulus') {
        let e = -1;
        for (const [px, py, r] of puffs) {
          const dx = ((u - px) * ART_W) / ART_H / 1.5;
          const dy = v - py;
          e = Math.max(e, 1 - (dx * dx + dy * dy) / (r * r * 1.5));
        }
        f = e * 0.8 + noise(x * 0.62 + off, y * 0.62) * 0.36 + noise(x * 2.1, y * 2.1 + off) * 0.09;
        f -= smoothstep(0.3, 0.62, v) * 1.5; // the flat base
      } else if (kind === 'stratus') {
        f = 1 - Math.pow(Math.abs(u), 2.2) * 1.5 - Math.pow(Math.abs(v), 1.6) * 1.7 + noise(x * 0.34 + off, y * 1.1) * 0.5;
      } else {
        f = 0.75 - u * u * 0.95 - v * v * 1.4 + noise(x * 0.22 + y * 0.12 + off, y * 1.9 - x * 0.08) * 0.7;
      }
      f *= smoothstep(1, 0.86, Math.abs(u)) * smoothstep(1, 0.86, Math.abs(v));
      field[y * ART_W + x] = f;
    }
  }
  const make = () => {
    const c = document.createElement('canvas');
    c.width = ART_W;
    c.height = ART_H;
    const ctx = c.getContext('2d')!;
    return [c, ctx, ctx.createImageData(ART_W, ART_H)] as const;
  };
  const [c0, x0, colour] = make();
  const [c1, x1, density] = make();
  const most = kind === 'cirrus' ? (night ? 0.3 : 0.5) : night ? 0.8 : 0.96;
  for (let y = 0; y < ART_H; y++) {
    for (let x = 0; x < ART_W; x++) {
      const i = y * ART_W + x;
      const f = field[i];
      const o = smoothstep(0.02, kind === 'cumulus' ? 0.34 : 0.75, f) * most;
      if (o <= 0.004) continue;
      // cloud between here and the sun, at two reaches: the heap's own form, then its billows
      const far = y >= 14 && x >= 10 ? field[i - 14 * ART_W - 10] : 0;
      const near = y >= 4 && x >= 3 ? field[i - 4 * ART_W - 3] : 0;
      const k = clamp01(0.62 + (f - far) * 0.5 + (f - near) * 1.3 - (y / ART_H - 0.45) * 0.95);
      const rgb = mix(shade as unknown as RGB, lit as unknown as RGB, k);
      // after dark the city lights the undersides a little
      const warm = night ? (1 - k) * (y / ART_H) * 0.5 : 0;
      colour.data[i * 4] = rgb[0] + warm * 44;
      colour.data[i * 4 + 1] = rgb[1] + warm * 26;
      colour.data[i * 4 + 2] = rgb[2] + warm * 14;
      colour.data[i * 4 + 3] = o * 255;
      density.data[i * 4] = 255;
      density.data[i * 4 + 1] = material * 8;
      density.data[i * 4 + 3] = o * 255;
    }
  }
  x0.putImageData(colour, 0, 0);
  x1.putImageData(density, 0, 0);
  const art = [c0, c1] as const;
  cache.set(key, art);
  return art;
}
