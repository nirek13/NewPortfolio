'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';

/**
 * The intro's backdrop: a downtown seen from straight above, set in coloured
 * type. A street grid with one long diagonal avenue cutting across it,
 * rooftops in glass, brick and stone, a park or two, and a lakeshore along
 * the bottom with boats on it. Car lights stream along the streets, a few
 * windows flicker, the tallest towers blink red. By day (light theme) it is
 * bright and clear; at night (dark theme) the streets are lines of light.
 *
 * It is a different picture from the page's own scene (the two skylines
 * from the side) but the same hand: same type, same palette family.
 *
 * The type thins and dims toward the middle so the signature stays the
 * clearest thing on screen, with no box behind it; the edges carry the life.
 *
 * Cheap by design: the city is laid out once on a cell grid, revealed over a
 * few frames from the edges inward, and after that only the cells that move
 * (cars, flickers, ripples) are redrawn, at about 20fps. On leave the city
 * drains away from the top down, a share of its characters falling like the
 * signature's, while the overlay clears to the page's scene underneath.
 */

export type IntroSceneHandle = { leave: () => void };

type RGB = readonly [number, number, number];

// ------------------------------------------------------------------ utils --

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, v: number) => {
  const k = clamp01((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

function hash(a: number, b: number) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function seeded(seed: number) {
  seed = (((Math.floor(seed) % 2147483646) + 2147483646) % 2147483646) + 1;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

// ---------------------------------------------------------------- palette --

type Pal = {
  roofs: RGB[]; //  low and mid roofs
  glass: RGB[]; //  towers
  roofA: [number, number, number, number]; // alpha by tier: low, mid, high, tower
  edgeA: number; // extra ink on a roof's outline
  lit: RGB[]; //    lit windows / skylights (night)
  litRate: number;
  park: RGB;
  tree: RGB;
  parkA: number;
  water: RGB;
  waterHi: RGB;
  waterA: number;
  road: RGB; //     lane fill (night) — by day lanes are left blank
  roadA: number;
  avenueA: number;
  lamp: RGB;
  lampA: number;
  marker: RGB;
  markerA: number;
  shade: RGB | null; // cast shadows on the street (day)
  shadeA: number;
  path: RGB;
  pathA: number;
  pier: RGB;
  head: RGB;
  tail: RGB;
  cars: RGB[];
  carA: number;
  boat: RGB;
  wake: RGB;
  avi: RGB;
};

/** Daylight: clear, confident colour on the off-white page. */
const DAY: Pal = {
  roofs: [
    [168, 84, 62], //   brick
    [150, 112, 76], //  warm stone
    [96, 104, 120], //  slate
    [128, 124, 116], // concrete
    [182, 104, 70], //  terracotta
  ],
  glass: [
    [30, 108, 138], //  teal glass
    [40, 90, 150], //   blue glass
    [24, 122, 128], //  green-teal
  ],
  roofA: [0.62, 0.72, 0.82, 0.92],
  edgeA: 0.16,
  lit: [],
  litRate: 0,
  park: [64, 138, 78],
  tree: [40, 110, 60],
  parkA: 0.7,
  water: [40, 108, 178],
  waterHi: [24, 84, 160],
  waterA: 0.62,
  road: [0, 0, 0],
  roadA: 0,
  avenueA: 0,
  lamp: [0, 0, 0],
  lampA: 0,
  marker: [206, 150, 40],
  markerA: 0.7,
  shade: [92, 100, 124],
  shadeA: 0.3,
  path: [186, 148, 92],
  pathA: 0.7,
  pier: [116, 112, 104],
  head: [0, 0, 0],
  tail: [0, 0, 0],
  cars: [
    [196, 60, 48],
    [36, 90, 168],
    [222, 164, 30],
    [52, 54, 64],
    [30, 120, 110],
  ],
  carA: 0.95,
  boat: [34, 52, 84],
  wake: [90, 150, 210],
  avi: [214, 58, 46],
};

/** Night: dark roofs, streets drawn in lamp light, cars as streams of white and red. */
const NIGHT: Pal = {
  roofs: [
    [62, 70, 118],
    [78, 70, 112],
    [56, 78, 112],
    [70, 74, 100],
  ],
  glass: [
    [86, 110, 170],
    [70, 120, 160],
    [96, 100, 164],
  ],
  roofA: [0.34, 0.42, 0.5, 0.62],
  edgeA: 0.14,
  lit: [
    [240, 184, 100],
    [244, 200, 128],
    [206, 216, 236],
  ],
  litRate: 0.16,
  park: [44, 84, 66],
  tree: [56, 104, 78],
  parkA: 0.55,
  water: [64, 88, 158],
  waterHi: [160, 178, 232],
  waterA: 0.6,
  road: [214, 150, 72],
  roadA: 0.26,
  avenueA: 0.4,
  lamp: [246, 196, 112],
  lampA: 0.8,
  marker: [190, 140, 80],
  markerA: 0.3,
  shade: null,
  shadeA: 0,
  path: [234, 178, 96],
  pathA: 0.6,
  pier: [86, 90, 118],
  head: [252, 242, 214],
  tail: [232, 70, 58],
  cars: [],
  carA: 1,
  boat: [244, 220, 170],
  wake: [120, 140, 200],
  avi: [236, 70, 58],
};

// ------------------------------------------------------------------ scene --

const EMPTY = 0;
const ROAD = 1;
const LOT = 2;
const WATER = 3;
const SHORE = 4;
const PIER = 5;

type Lane = { path: Int32Array; cars: { p: number; v: number; c: number }[]; axis: 0 | 1 | 2; back: boolean };

type Scene = {
  cols: number;
  rows: number;
  cw: number;
  chh: number;
  baseCh: Uint16Array;
  baseKey: Uint16Array;
  calm: Float32Array; // 0 behind the signature … 1 at the edges
  reveal: Int32Array[]; // cells by reveal bucket
  drain: Int32Array[]; // cells by leave bucket
  lanes: Lane[];
  flick: Int32Array;
  avi: Int32Array;
  water: Int32Array;
  boats: { y: number; x: number; v: number }[];
  waterRows: [number, number];
  styles: string[];
  colour: (c: RGB, a: number) => number;
  P: Pal;
  night: boolean;
};

const REVEAL_BUCKETS = 18;
const REVEAL_MS = 700;
const DRAIN_BUCKETS = 20;
const DRAIN_MS = 480;

const C = (s: string) => s.charCodeAt(0);
const SP = 32;
const HEAVY = new Set([C('#'), C('='), C('%'), C('@'), C('8')]);

function buildScene(W: number, H: number, cw: number, chh: number, night: boolean): Scene {
  const P = night ? NIGHT : DAY;
  const cols = Math.ceil(W / cw);
  const rows = Math.ceil(H / chh);
  const n = cols * rows;
  const rnd = seeded(97 + cols * 31 + rows * 7);

  // colours: an index per RGB, 16 alpha levels each
  const styles: string[] = [];
  const ids = new Map<RGB, number>();
  const rgbOf: string[] = [];
  const colour = (c: RGB, a: number) => {
    const lvl = Math.max(0, Math.min(15, Math.round(a * 15)));
    if (lvl === 0) return 0;
    let ci = ids.get(c);
    if (ci === undefined) {
      ci = ids.size + 1;
      ids.set(c, ci);
      rgbOf[ci] = c.join(',');
    }
    const key = ci * 16 + lvl;
    if (!styles[key]) styles[key] = `rgba(${rgbOf[ci]},${(lvl / 15).toFixed(3)})`;
    return key;
  };

  // the signature's box, in px (matches .sig-loader-mark)
  const sigW = Math.min(W * 0.8, 520);
  const sigH = (sigW * 319) / 800;
  const rx = sigW * 0.66;
  const ry = Math.max(sigH * 1.0, 150);

  const calm = new Float32Array(n);
  const ell = new Float32Array(n);
  for (let y = 0; y < rows; y++) {
    const dy = (y * chh + chh / 2 - H / 2) / ry;
    for (let x = 0; x < cols; x++) {
      const dx = (x * cw + cw / 2 - W / 2) / rx;
      const d = Math.sqrt(dx * dx + dy * dy);
      ell[y * cols + x] = d;
      calm[y * cols + x] = smoothstep(0.3, 1.45, d);
    }
  }

  // ---- the plan ----
  const phone = cols < 150;
  const shoreY = (x: number) => rows * (phone ? 0.85 : 0.83) + Math.sin(x / 23) * 1.6 + Math.sin(x / 7.3 + 1) * 0.7;
  const colStreet = new Int16Array(cols).fill(-1); // offset into the street
  const colAv = new Uint8Array(cols);
  const rowStreet = new Int16Array(rows).fill(-1);
  const rowAv = new Uint8Array(rows);
  const vStreets: { x: number; w: number; av: boolean }[] = [];
  const hStreets: { y: number; h: number; av: boolean }[] = [];

  for (let x = -Math.floor(rnd() * 8), k = 0; x < cols; k++) {
    x += phone ? 9 + Math.floor(rnd() * 5) : 11 + Math.floor(rnd() * 7);
    const av = k % 4 === 2;
    const w = av ? 3 : 2;
    vStreets.push({ x, w, av });
    for (let i = 0; i < w; i++) if (x + i >= 0 && x + i < cols) {
      colStreet[x + i] = i;
      colAv[x + i] = av ? 1 : 0;
    }
    x += w;
  }
  for (let y = -Math.floor(rnd() * 4), k = 0; y < rows; k++) {
    y += 5 + Math.floor(rnd() * 3);
    const av = k % 3 === 1;
    const h = av ? 3 : 1;
    hStreets.push({ y, h, av });
    for (let i = 0; i < h; i++) if (y + i >= 0 && y + i < rows) {
      rowStreet[y + i] = i;
      rowAv[y + i] = av ? 1 : 0;
    }
    y += h;
  }

  // the diagonal avenue, about 45° on screen, passing low-left of centre
  const slope = chh / cw;
  const d0 = cols * (phone ? 0.18 : 0.27) - (rows / 2) * slope;
  const diagX = (y: number) => d0 + y * slope;
  const inDiag = (x: number, y: number) => Math.abs(x - diagX(y)) < 1.6;

  const kind = new Uint8Array(n);
  const lotId = new Int32Array(n).fill(-1);
  const isDiag = new Uint8Array(n);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const s = shoreY(x);
      if (y > s) kind[i] = WATER;
      else if (y > s - 1) kind[i] = SHORE;
      else if (colStreet[x] >= 0 || rowStreet[y] >= 0) kind[i] = ROAD;
      else if (inDiag(x, y)) {
        kind[i] = ROAD;
        isDiag[i] = 1;
      } else kind[i] = LOT;
    }
  }

  // piers out into the lake
  for (let x = 6 + Math.floor(rnd() * 20); x < cols - 3; x += 34 + Math.floor(rnd() * 26)) {
    const len = 3 + Math.floor(rnd() * 4);
    for (let dx = 0; dx < 3; dx++) {
      const s = Math.ceil(shoreY(x + dx));
      for (let y = s; y < Math.min(rows, s + len); y++) kind[y * cols + x + dx] = PIER;
    }
  }

  // blocks → lots
  type Lot = { h: number; mat: RGB; tex: string; park: boolean; tower: boolean; cx: number; cy: number };
  const TEX = ['=', ':', '-', '.', ';'];
  const lots: Lot[] = [];
  const xs = [{ x: -100, w: 100, av: false }, ...vStreets];
  const ys = [{ y: -100, h: 100, av: false }, ...hStreets];
  const core = (nx: number, ny: number) =>
    Math.max(
      Math.exp(-((nx - 0.15) ** 2 / 0.018 + (ny - 0.3) ** 2 / 0.05)),
      Math.exp(-((nx - 0.85) ** 2 / 0.02 + (ny - 0.36) ** 2 / 0.05)),
      0.55 * Math.exp(-((nx - 0.55) ** 2 / 0.01 + (ny - 0.12) ** 2 / 0.01)),
    );
  for (let bi = 0; bi < xs.length; bi++) {
    const xa = Math.max(0, xs[bi].x + xs[bi].w);
    const xb = Math.min(cols, bi + 1 < xs.length ? xs[bi + 1].x : cols);
    if (xb <= xa) continue;
    for (let bj = 0; bj < ys.length; bj++) {
      const ya = Math.max(0, ys[bj].y + ys[bj].h);
      const yb = Math.min(rows, bj + 1 < ys.length ? ys[bj + 1].y : rows);
      if (yb <= ya) continue;
      const park = rnd() < 0.07;
      const split = !park && yb - ya >= 6 && rnd() < 0.55 ? ya + Math.floor((yb - ya) / 2) : -1;
      for (let cx = xa; cx < xb; ) {
        let lw = park ? xb - xa : 4 + Math.floor(rnd() * 8);
        if (xb - (cx + lw) < 4) lw = xb - cx;
        const bands = split > 0 ? [[ya, split], [split, yb]] : [[ya, yb]];
        for (const [y0, y1] of bands) {
          const nx = (cx + lw / 2) / cols;
          const ny = (y0 + y1) / 2 / rows;
          const h = clamp01(0.1 + 0.8 * core(nx, ny) + rnd() * 0.32);
          const tower = !park && h > 0.74;
          const m = Math.floor(rnd() * (tower ? P.glass.length : P.roofs.length));
          const mat = tower ? P.glass[m] : P.roofs[m];
          const tex = tower ? '#' : TEX[m % TEX.length];
          const id = lots.length;
          lots.push({ h, mat, tex, park, tower, cx: cx + Math.floor(lw / 2), cy: Math.floor((y0 + y1 - 1) / 2) });
          for (let y = y0; y < y1; y++)
            for (let x = cx; x < cx + lw; x++) {
              const i = y * cols + x;
              if (kind[i] === LOT) lotId[i] = id;
            }
        }
        cx += lw;
      }
    }
  }

  // ---- base glyphs ----
  const baseCh = new Uint16Array(n).fill(SP);
  const baseKey = new Uint16Array(n);
  const lit: number[] = [];
  const set = (i: number, ch: string, c: RGB, a: number) => {
    baseCh[i] = C(ch);
    baseKey[i] = colour(c, a);
  };
  const lotAt = (x: number, y: number) => (x < 0 || y < 0 || x >= cols || y >= rows ? -2 : lotId[y * cols + x]);

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const r = hash(x, y);
      const k = kind[i];
      if (k === LOT) {
        const id = lotId[i];
        if (id < 0) continue;
        const L = lots[id];
        if (L.park) {
          if (r < 0.14) set(i, hash(y, x) < 0.5 ? '*' : 'o', P.tree, P.parkA + 0.1);
          else if (r < 0.36) set(i, '"', P.park, P.parkA);
          else if (r < 0.56) set(i, ',', P.park, P.parkA * 0.85);
          continue;
        }
        const tier = L.tower ? 3 : L.h > 0.58 ? 2 : L.h > 0.34 ? 1 : 0;
        const a = P.roofA[tier];
        // roofs are told apart by a narrow gap where one lot meets the next, not by outlines
        const lw = lotAt(x - 1, y);
        const lu = lotAt(x, y - 1);
        if ((lw >= 0 && lw !== id) || (lu >= 0 && lu !== id && hash(id, 1) < 0.6)) continue;
        const nearDiag = (x > 0 && isDiag[i - 1]) || (x < cols - 1 && isDiag[i + 1]);
        if (nearDiag) set(i, '\\', L.mat, a + P.edgeA);
        else if (night && tier >= 1 && r < P.litRate * (tier === 3 ? 1.5 : 1)) {
          set(i, '·', P.lit[Math.floor(hash(y, x + 9) * P.lit.length)], 0.85);
          lit.push(i);
        } else if (tier === 3) set(i, x === L.cx && y === L.cy ? '@' : '#', L.mat, a);
        else if (tier >= 1 && r < 0.05) set(i, 'o', L.mat, a + P.edgeA);
        else if (L.tex === '.' ? r < 0.8 : true) set(i, L.tex, L.mat, a + (L.tex === '.' ? P.edgeA : 0));
      } else if (k === ROAD) {
        const vs = colStreet[x] >= 0;
        const hs = rowStreet[y] >= 0;
        const av = (vs && colAv[x]) || (hs && rowAv[y]);
        // day: shadows the towers cast down and to the right
        if (P.shade) {
          let shaded = false;
          for (let s = 1; s <= 6 && !shaded; s++) {
            const id = lotAt(x - s, y - Math.round(s * 0.5));
            if (id >= 0 && !lots[id].park && lots[id].h * 6.5 >= s && lots[id].h > 0.6) shaded = true;
          }
          if (shaded) {
            set(i, '/', P.shade, P.shadeA);
            continue;
          }
        }
        if (vs && hs) {
          if (night && (colStreet[x] === 0 && rowStreet[y] === 0)) set(i, '+', P.lamp, P.lampA);
          else if (night) set(i, '+', P.road, P.roadA * 0.7);
          continue;
        }
        const mid = (hs && rowAv[y] && rowStreet[y] === 1) || (vs && colAv[x] && colStreet[x] === 1);
        if (mid) {
          if (hs ? x % 4 < 2 : y % 3 < 2) set(i, hs ? '-' : '|', P.marker, P.markerA);
          continue;
        }
        // night: every street a line of lamp light
        if (night && r > 0.18) set(i, isDiag[i] ? '\\' : hs ? '-' : '|', P.road, av || isDiag[i] ? P.avenueA : P.roadA);
      } else if (k === WATER) {
        const depth = clamp01((y - shoreY(x)) / 10);
        const a = P.waterA * (1 - depth * 0.35);
        if (r < 0.38) set(i, '~', P.water, a);
        else if (r < 0.54) set(i, '-', P.water, a * 0.8);
      } else if (k === SHORE) {
        if (night ? x % 3 === 0 : r < 0.7) set(i, night ? '·' : '.', P.path, P.pathA);
      } else if (k === PIER) {
        const left = x > 0 && kind[i - 1] !== PIER;
        const right = x < cols - 1 && kind[i + 1] !== PIER;
        set(i, left || right ? '|' : '=', P.pier, night ? 0.5 : 0.75);
      }
    }
  }

  // ---- calm in the middle: dimmer, thinner, lighter glyphs ----
  for (let i = 0; i < n; i++) {
    if (baseCh[i] === SP) continue;
    const c = calm[i];
    if (c >= 0.999) continue;
    if (hash(i, 77) > c * 1.15 + 0.25) {
      baseCh[i] = SP;
      baseKey[i] = 0;
      continue;
    }
    if (c < 0.5 && HEAVY.has(baseCh[i])) baseCh[i] = C(':');
    const key = baseKey[i];
    const lvl = key & 15;
    const nl = Math.max(1, Math.round(lvl * (0.1 + 0.9 * Math.pow(c, 1.25))));
    baseKey[i] = (key & ~15) | nl;
    const ci = key >> 4;
    if (!styles[baseKey[i]]) styles[baseKey[i]] = `rgba(${rgbOf[ci]},${(nl / 15).toFixed(3)})`;
  }

  // ---- reveal order: the edges first, closing in on the signature ----
  const revealLists: number[][] = Array.from({ length: REVEAL_BUCKETS }, () => []);
  const drainLists: number[][] = Array.from({ length: DRAIN_BUCKETS }, () => []);
  for (let i = 0; i < n; i++) {
    const y = Math.floor(i / cols);
    const e = clamp01(1 - ell[i] / 2.6);
    const rt = clamp01(0.55 * e + 0.45 * hash(i, 3));
    revealLists[Math.min(REVEAL_BUCKETS - 1, Math.floor(rt * REVEAL_BUCKETS))].push(i);
    const dt = clamp01(0.62 * (y / rows) + 0.38 * hash(i, 5));
    drainLists[Math.min(DRAIN_BUCKETS - 1, Math.floor(dt * DRAIN_BUCKETS))].push(i);
  }

  // ---- traffic ----
  const lanes: Lane[] = [];
  const addLane = (cells: number[], axis: 0 | 1 | 2, back: boolean, per: number) => {
    if (cells.length < 6) return;
    const count = Math.max(1, Math.round((cells.length / per) * (0.7 + rnd() * 0.6)));
    const cars = Array.from({ length: count }, () => ({
      p: rnd() * cells.length,
      v: (axis === 1 ? 4 + rnd() * 5 : 8 + rnd() * 10) * (back ? -1 : 1),
      c: Math.floor(rnd() * Math.max(1, P.cars.length)),
    }));
    lanes.push({ path: Int32Array.from(cells), cars, axis, back });
  };
  const per = night ? 19 : 17;
  for (const s of hStreets) {
    const laneRows = s.av ? [s.y, s.y + 2] : [s.y];
    laneRows.forEach((y, li) => {
      if (y < 0 || y >= rows) return;
      const cells: number[] = [];
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (kind[i] !== ROAD) break;
        cells.push(i);
      }
      addLane(cells, 0, s.av ? li === 1 : hash(y, 1) < 0.5, per);
    });
  }
  for (const s of vStreets) {
    const laneCols = s.av ? [s.x, s.x + 2] : [s.x, s.x + 1];
    laneCols.forEach((x, li) => {
      if (x < 0 || x >= cols) return;
      const cells: number[] = [];
      for (let y = 0; y < rows; y++) {
        const i = y * cols + x;
        if (kind[i] !== ROAD) break;
        cells.push(i);
      }
      addLane(cells, 1, li === 1, per * 0.6);
    });
  }
  for (const off of [-1, 1]) {
    const cells: number[] = [];
    for (let y = 0; y < rows; y++) {
      const x = Math.round(diagX(y) + off * 0.9);
      if (x < 0 || x >= cols) continue;
      const i = y * cols + x;
      if (kind[i] === WATER || kind[i] === SHORE) break;
      if (kind[i] === ROAD) cells.push(i);
    }
    addLane(cells, 2, off > 0, per * 0.55);
  }

  // ---- little lives ----
  const flick = Int32Array.from(lit.filter((i) => hash(i, 11) < 0.35));
  const avi = Int32Array.from(
    lots.filter((L) => L.tower && L.h > 0.82).map((L) => L.cy * cols + L.cx).filter((i) => i >= 0 && i < n),
  );
  const water: number[] = [];
  let wTop = rows;
  for (let i = 0; i < n; i++)
    if (kind[i] === WATER) {
      water.push(i);
      wTop = Math.min(wTop, Math.floor(i / cols));
    }
  const boats = Array.from({ length: phone ? 2 : 3 }, (_, k) => ({
    y: Math.min(rows - 2, wTop + 4 + Math.floor(((rows - wTop - 6) * (k + 0.5)) / (phone ? 2 : 3))),
    x: rnd() * cols,
    v: (2.5 + rnd() * 3) * (k % 2 ? -1 : 1),
  }));

  return {
    cols,
    rows,
    cw,
    chh,
    baseCh,
    baseKey,
    calm,
    reveal: revealLists.map((l) => Int32Array.from(l)),
    drain: drainLists.map((l) => Int32Array.from(l)),
    lanes,
    flick,
    avi,
    water: Int32Array.from(water),
    boats,
    waterRows: [wTop, rows],
    styles,
    colour,
    P,
    night,
  };
}

// -------------------------------------------------------------- component --

type Particle = { x: number; y: number; ch: string; key: number; vx: number; vy: number; delay: number };

export function AsciiIntroScene({ handle }: { handle?: MutableRefObject<IntroSceneHandle | null> }) {
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = sceneRef.current;
    const fxCanvas = fxRef.current;
    if (!canvas || !fxCanvas) return;
    const html = document.documentElement;
    const isNight = () => html.classList.contains('dark');

    let ctx!: CanvasRenderingContext2D;
    let fx!: CanvasRenderingContext2D;
    let S!: Scene;
    let W = 0;
    let H = 0;
    let font = '';
    let shownCh = new Uint16Array(0);
    let shownKey = new Uint16Array(0);
    let revealed = new Uint8Array(0);
    let gone = new Uint8Array(0);
    let stamp = new Int32Array(0);
    let spCh = new Uint16Array(0);
    let spKey = new Uint16Array(0);
    let prev: number[] = [];
    let frame = 0;
    let started = 0;
    let revealAt = 0;
    let lastTick = -1e9;
    let leaving = false;
    let leaveAt = 0;
    let drainAt = 0;
    let particles: Particle[] = [];
    let raf = 0;
    let spawnP = 0.2;

    const layout = (instant: boolean) => {
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      for (const c of [canvas, fxCanvas]) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      ctx = canvas.getContext('2d')!;
      fx = fxCanvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const fine = dpr >= 1.5;
      const cw = fine ? 4 : 5;
      const chh = fine ? 7 : 8;
      const night = isNight();
      // by day a heavier weight, so the colour reads at a glance on white
      font = `${night ? 500 : 600} ${chh}px ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace`;
      for (const c of [ctx, fx]) {
        c.font = font;
        c.textBaseline = 'middle';
      }
      S = buildScene(W, H, cw, chh, night);
      const n = S.cols * S.rows;
      shownCh = new Uint16Array(n).fill(SP);
      shownKey = new Uint16Array(n);
      revealed = new Uint8Array(n);
      gone = new Uint8Array(n);
      stamp = new Int32Array(n).fill(-1);
      spCh = new Uint16Array(n);
      spKey = new Uint16Array(n);
      prev = [];
      revealAt = 0;
      let inked = 0;
      for (let i = 0; i < n; i++) if (S.baseCh[i] !== SP) inked++;
      spawnP = Math.min(0.25, 1400 / Math.max(1, inked));
      if (instant) {
        revealed.fill(1);
        revealAt = REVEAL_BUCKETS;
        paint(Array.from({ length: n }, (_, i) => i));
      }
    };

    /** Brings the given cells up to date (base or sprite), batched by colour. */
    const paint = (cells: ArrayLike<number>) => {
      const { cols, cw, chh, styles } = S;
      const groups = new Map<number, number[]>();
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        let c = SP;
        let key = 0;
        if (revealed[i] && !gone[i]) {
          if (stamp[i] === frame) {
            c = spCh[i];
            key = spKey[i];
          } else {
            c = S.baseCh[i];
            key = S.baseKey[i];
          }
        }
        if (c === shownCh[i] && (c === SP || key === shownKey[i])) continue;
        if (shownCh[i] !== SP) ctx.clearRect((i % cols) * cw, Math.floor(i / cols) * chh, cw, chh);
        shownCh[i] = c;
        shownKey[i] = key;
        if (c === SP || !key) continue;
        const g = groups.get(key);
        if (g) g.push(i);
        else groups.set(key, [i]);
      }
      groups.forEach((list, key) => {
        ctx.fillStyle = styles[key];
        for (const i of list) ctx.fillText(String.fromCharCode(shownCh[i]), (i % cols) * cw, Math.floor(i / cols) * chh + chh / 2);
      });
    };

    /** This frame's moving parts. */
    const sprites = (t: number) => {
      frame++;
      const now: number[] = [];
      const { cols, P, calm, colour } = S;
      const put = (i: number, ch: number, c: RGB, a: number) => {
        if (i < 0 || i >= stamp.length || !revealed[i]) return;
        const key = colour(c, a * (0.12 + 0.88 * Math.pow(calm[i], 1.1)));
        if (stamp[i] !== frame) {
          stamp[i] = frame;
          now.push(i);
        }
        spCh[i] = key ? ch : SP;
        spKey[i] = key;
      };
      const s = t / 1000;

      // cars
      const o = C('o');
      for (const L of S.lanes) {
        const len = L.path.length;
        for (const car of L.cars) {
          const p = (((car.p + car.v * s) % len) + len) % len;
          const at = Math.floor(p);
          const dir = car.v > 0 ? 1 : -1;
          if (S.night) {
            const col = L.back ? P.tail : P.head;
            put(L.path[at], o, col, 1);
            const t1 = at - dir;
            const t2 = at - 2 * dir;
            const trail = L.axis === 1 ? C('|') : L.axis === 2 ? C('\\') : C('-');
            if (t1 >= 0 && t1 < len) put(L.path[t1], trail, col, 0.6);
            if (t2 >= 0 && t2 < len) put(L.path[t2], trail, col, 0.3);
          } else {
            const col = P.cars[car.c % P.cars.length];
            if (L.axis === 0) {
              put(L.path[at], C('='), col, P.carA);
              const t1 = at - dir;
              if (t1 >= 0 && t1 < len) put(L.path[t1], C('='), col, P.carA);
            } else put(L.path[at], C('o'), col, P.carA);
          }
        }
      }

      // windows switching on and off
      for (let k = 0; k < S.flick.length; k++) {
        const i = S.flick[k];
        const per = 700 + hash(i, 1) * 1600;
        if (hash(i, Math.floor((t + hash(i, 2) * per) / per)) < 0.35) put(i, SP, P.lit[0], 0);
      }

      // the tallest towers' red lights
      for (let k = 0; k < S.avi.length; k++) {
        const i = S.avi[k];
        if ((t + hash(i, 4) * 1400) % 1400 < 380) put(i, C('*'), P.avi, 1);
      }

      // light moving on the lake
      for (let k = 0; k < S.water.length; k++) {
        const i = S.water[k];
        const x = i % cols;
        const y = (i / cols) | 0;
        const v = Math.sin(x * 0.31 + s * 1.7 + Math.sin(y * 0.6 + s * 0.8) * 1.6) * Math.sin(x * 0.07 - s * 0.5 + y * 0.3);
        if (v > 0.8) put(i, C('~'), P.waterHi, S.night ? 0.55 : 0.8);
      }

      // boats and their wakes
      for (const b of S.boats) {
        const x = Math.floor(((((b.x + b.v * s) % (cols + 12)) + cols + 12) % (cols + 12)) - 6);
        const dir = b.v > 0 ? 1 : -1;
        const row = b.y * cols;
        const hull = dir > 0 ? [x - 1, C('='), x, C('>')] : [x, C('<'), x + 1, C('=')];
        for (let k = 0; k < 4; k += 2) if (hull[k] >= 0 && hull[k] < cols) put(row + hull[k], hull[k + 1], P.boat, 0.95);
        for (let k = 1; k <= 5; k++) {
          const xx = x - dir * (k + 1);
          if (xx >= 0 && xx < cols && hash(xx, Math.floor(s * 5)) < 0.75)
            put(row + xx, C(k % 2 ? '~' : '-'), P.wake, 0.7 - k * 0.1);
        }
      }

      const dirty = prev.concat(now);
      paint(dirty);
      prev = now;
    };

    const tick = (t: number) => {
      raf = 0;
      let more = false;

      // reveal: bucket by bucket
      if (revealAt < REVEAL_BUCKETS) {
        const due = Math.min(REVEAL_BUCKETS, Math.floor(((t - started) / REVEAL_MS) * REVEAL_BUCKETS) + 1);
        while (revealAt < due) {
          const list = S.reveal[revealAt++];
          for (let k = 0; k < list.length; k++) revealed[list[k]] = 1;
          paint(list);
        }
        more = true;
      }

      if (!leaving) {
        if (t - lastTick >= 50) {
          lastTick = t;
          sprites(t);
        }
        more = true;
      } else {
        // drain from the top, some characters falling as they go
        const lt = t - leaveAt;
        const due = Math.min(DRAIN_BUCKETS, Math.floor((lt / DRAIN_MS) * DRAIN_BUCKETS) + 1);
        const { cols, cw, chh } = S;
        while (drainAt < due) {
          const list = S.drain[drainAt++];
          for (let k = 0; k < list.length; k++) {
            const i = list[k];
            const c = shownCh[i];
            if (c !== SP && hash(i, 21) < spawnP)
              particles.push({
                x: (i % cols) * cw,
                y: Math.floor(i / cols) * chh + chh / 2,
                ch: String.fromCharCode(c),
                key: shownKey[i],
                vx: (hash(i, 22) - 0.5) * 40,
                vy: -10 - hash(i, 23) * 50,
                delay: lt,
              });
            gone[i] = 1;
          }
          paint(list);
        }
        fx.clearRect(0, 0, W, H);
        const groups = new Map<number, Particle[]>();
        const alive: Particle[] = [];
        for (const p of particles) {
          const age = (lt - p.delay) / 1000;
          if (age > 0.6) continue;
          alive.push(p);
          const g = groups.get(p.key);
          if (g) g.push(p);
          else groups.set(p.key, [p]);
        }
        particles = alive;
        groups.forEach((list, key) => {
          fx.fillStyle = S.styles[key];
          for (const p of list) {
            const age = (lt - p.delay) / 1000;
            fx.globalAlpha = Math.max(0, 1 - age / 0.6);
            fx.fillText(p.ch, p.x + p.vx * age, p.y + p.vy * age + 0.5 * 1400 * age * age);
          }
        });
        fx.globalAlpha = 1;
        more = drainAt < DRAIN_BUCKETS || particles.length > 0;
      }
      if (more) raf = requestAnimationFrame(tick);
    };

    // lay the city out on the frame after hydration, so it never stacks onto that task
    let built = false;
    let pendingLeave = false;
    const boot = requestAnimationFrame(() => {
      layout(false);
      built = true;
      started = performance.now();
      raf = requestAnimationFrame(tick);
      if (pendingLeave) leave();
    });

    const leave = () => {
      if (!built) {
        pendingLeave = true;
        return;
      }
      if (leaving) return;
      leaving = true;
      leaveAt = performance.now();
      // nothing left to reveal: what isn't up yet just stays down
      revealAt = REVEAL_BUCKETS;
      if (!raf) raf = requestAnimationFrame(tick);
    };
    if (handle) handle.current = { leave };

    // follow a theme switch or a resize (rare during a 3s intro, but cheap)
    const rebuild = () => {
      if (leaving || !built) return;
      layout(true);
    };
    const mo = new MutationObserver(() => {
      if (built && isNight() !== S.night) rebuild();
    });
    mo.observe(html, { attributes: true, attributeFilter: ['class'] });
    let rz = 0;
    const onResize = () => {
      cancelAnimationFrame(rz);
      rz = requestAnimationFrame(rebuild);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(boot);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(rz);
      mo.disconnect();
      window.removeEventListener('resize', onResize);
      if (handle && handle.current?.leave === leave) handle.current = null;
    };
  }, [handle]);

  return (
    <>
      <canvas ref={sceneRef} className="sig-scene sig-scene-city" />
      <canvas ref={fxRef} className="sig-scene sig-scene-fx" />
    </>
  );
}
