'use client';

import { useEffect, useRef, useState } from 'react';

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ----------------------------------------------------------------- footer --

/*
 * The page's background: Toronto and San Francisco across one stretch of
 * water, under a sky that fills the rest of the screen, all set in coloured
 * type. Scene units: the CN Tower's antenna tip sits at y≈214 and the water
 * line at SHORE; x runs west to east, Toronto on the left, the Golden Gate
 * in the middle, San Francisco on the right. The skyline carries on
 * procedurally either side so the scene always fills the width, and the sky
 * carries on upward to the top of the screen.
 */

/** The skyline band, top to bottom, in scene units. It takes about the lower half of the screen. */
const BAND_TOP = 200;
const BAND_H = 428;
const BAND_BOTTOM = BAND_TOP + BAND_H;

/** Where the water meets the cities, and where the Island's grass rolls in front. */
const SHORE = 470;
const islandY = (x: number) => 576 + Math.sin(x / 95) * 5 + Math.sin(x / 37) * 1.5;

/** The part that must always be in frame when it fits: the dome to the Bay Bridge. */
const KEEP_A = 540;
const KEEP_B = 1970;

/** Small deterministic random, so the condos stand in the same place every visit. */
function seeded(seed: number) {
  seed = (((Math.floor(seed) % 2147483646) + 2147483646) % 2147483646) + 1;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** A stable hash of two integers to [0, 1). */
function hash(a: number, b: number) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => {
  const k = clamp01(v);
  return k * k * (3 - 2 * k);
};

/** Where the moon is in its month, 0 = new, 0.5 = full. */
function moonPhase(at = Date.now()) {
  const days = at / 86400000 - 10957.76; // a new moon: 6 Jan 2000, 18:14 UTC
  const p = days / 29.530588;
  return p - Math.floor(p);
}

// ---------------------------------------------------------------- weather --

type Weather = { cloud: number; rain: number; snow: number; fog: number; storm: number; wind: number; label: string };

const CLEAR: Weather = { cloud: 0.12, rain: 0, snow: 0, fog: 0, storm: 0, wind: 8, label: 'under clear skies' };

/** WMO weather code (plus Open-Meteo's current readings) to what the scene shows. */
function fromWmo(code: number, cover: number, precip: number, wind: number): Weather {
  const w: Weather = { ...CLEAR, cloud: clamp01(cover / 100), wind };
  const wet = (base: number) => Math.min(1, Math.max(base, precip / 6));
  if (code <= 1) {
    w.cloud = Math.min(w.cloud, 0.25);
    w.label = code === 0 ? 'under clear skies' : 'under mostly clear skies';
  } else if (code === 2) {
    w.cloud = Math.max(w.cloud, 0.45);
    w.label = 'under a few clouds';
  } else if (code === 3) {
    w.cloud = Math.max(w.cloud, 0.85);
    w.label = 'under overcast skies';
  } else if (code === 45 || code === 48) {
    w.fog = 1;
    w.cloud = Math.max(w.cloud, 0.5);
    w.label = 'in fog';
  } else if (code >= 51 && code <= 57) {
    w.rain = wet(0.25);
    w.cloud = Math.max(w.cloud, 0.8);
    w.fog = 0.25;
    w.label = code >= 56 ? 'in freezing drizzle' : 'in drizzle';
  } else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    const lvl = code === 61 || code === 80 || code === 66 ? 0.4 : code === 63 || code === 81 ? 0.65 : 0.9;
    w.rain = wet(lvl);
    w.cloud = Math.max(w.cloud, 0.9);
    w.label = code === 66 || code === 67 ? 'in freezing rain' : lvl < 0.5 ? 'in light rain' : lvl < 0.8 ? 'in rain' : 'in heavy rain';
  } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    const lvl = code === 71 || code === 77 || code === 85 ? 0.4 : code === 73 ? 0.65 : 0.9;
    w.snow = lvl;
    w.cloud = Math.max(w.cloud, 0.9);
    w.label = lvl < 0.5 ? 'in light snow' : lvl < 0.8 ? 'in snow' : 'in heavy snow';
  } else if (code >= 95) {
    w.rain = wet(0.8);
    w.storm = 1;
    w.cloud = 1;
    w.label = 'in a thunderstorm';
  }
  return w;
}

/** Fixed weathers for checking the scene: `?weather=rain` or `?weather=rain,fog` (Toronto, San Francisco). Dev only. */
const PRESETS: Record<string, Weather> = {
  clear: fromWmo(0, 5, 0, 8),
  cloudy: fromWmo(3, 95, 0, 18),
  fog: fromWmo(45, 70, 0, 6),
  drizzle: fromWmo(53, 90, 0.3, 12),
  rain: fromWmo(63, 100, 3, 18),
  snow: fromWmo(73, 100, 1.5, 14),
  storm: fromWmo(95, 100, 8, 30),
};

function weatherOverride(): [Weather, Weather] | null {
  if (process.env.NODE_ENV === 'production') return null;
  const q = new URLSearchParams(window.location.search).get('weather');
  if (!q) return null;
  const [a, b = a] = q.split(',');
  return [PRESETS[a] ?? CLEAR, PRESETS[b] ?? CLEAR];
}

const WEATHER_KEY = 'ascii-weather-v1';
const WEATHER_TTL = 15 * 60 * 1000;
let weatherMemo: { at: number; w: [Weather, Weather] } | null = null;

async function cityWeather(lat: number, lon: number): Promise<Weather> {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=weather_code,cloud_cover,precipitation,rain,snowfall,wind_speed_10m&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return CLEAR;
    const c = (await res.json()).current;
    if (!c || typeof c.weather_code !== 'number') return CLEAR;
    return fromWmo(c.weather_code, c.cloud_cover ?? 0, c.precipitation ?? 0, c.wind_speed_10m ?? 0);
  } catch {
    return CLEAR;
  }
}

/** Toronto's and San Francisco's current weather, kept for a quarter of an hour. */
async function loadWeather(): Promise<[Weather, Weather]> {
  const now = Date.now();
  if (weatherMemo && now - weatherMemo.at < WEATHER_TTL) return weatherMemo.w;
  try {
    const kept = JSON.parse(sessionStorage.getItem(WEATHER_KEY) || 'null');
    if (kept && now - kept.at < WEATHER_TTL) return (weatherMemo = kept).w;
  } catch {}
  const w = await Promise.all([cityWeather(43.65, -79.38), cityWeather(37.77, -122.42)]);
  weatherMemo = { at: now, w };
  try {
    sessionStorage.setItem(WEATHER_KEY, JSON.stringify(weatherMemo));
  } catch {}
  return w;
}

/** How much of San Francisco's weather a spot gets: none over Toronto, all past the bridge. */
const sfShare = (x: number) => smooth((x - 1170) / 320);

type Local = { cloud: number; rain: number; snow: number; fog: number; storm: number };
function localWeather(to: Weather, sf: Weather, x: number): Local {
  const k = sfShare(x);
  const l = (a: number, b: number) => a + (b - a) * k;
  return { cloud: l(to.cloud, sf.cloud), rain: l(to.rain, sf.rain), snow: l(to.snow, sf.snow), fog: l(to.fog, sf.fog), storm: l(to.storm, sf.storm) };
}

// ----------------------------------------------------------------- palette --

type Mode = 'day' | 'night';

/**
 * Every fill carries a colour, an ink density and a material. The scene is
 * painted twice, once in colour and once as density (red) + material
 * (green), so the type can take its colour from one and its character from
 * the other. Each material has its own run of characters, faint to heavy.
 */
type Ink = readonly [r: number, g: number, b: number, density: number, material: number];

const SKY = 0, CLOUD = 1, BLDG = 2, WIN = 3, WATER = 4, GRASS = 5, GLASS = 6, STEEL = 7, LIGHT = 8, STREAK = 9;
const TREE = 10, ROAD = 11, HULL = 12, MOON = 13, CIRRUS = 14, SAIL = 15;
const CLOUD_LIT = 16, CLOUD_SHADE = 17, BAND = 18, FIN = 19, BACK = 20, PATH = 21, STONE = 22, BALLOON = 23;
const RAMPS = [
  ' ..·', //          sky
  ' .·:-~', //        cloud, haze, snow
  ' .·:;=+#%@', //    stone and concrete, punched windows
  ' .:=+*', //        lit windows
  ' .-~~≈', //        water
  ' .,;;"', //        grass
  ' .·:+#', //        curtain-wall grid
  ' .:|I#', //        steel
  ' .·+*', //         points of light
  ' .·-=≡', //        reflections
  ' .,:*&@', //       trees
  ' .-=≡', //         the Gardiner
  ' .=#', //          hulls
  ' .:o0@', //        moon, sun
  ' .-~', //          cirrus
  ' .:/|', //         sails
  " .·'°o", //        sunlit cloud tops
  ' .·:;', //         cloud undersides
  ' .-=≡', //         banded façades
  ' .:!|', //         finned façades
  ' ..·:;', //        the hazy back row
  ' ._-=', //         the Island path
  ' .:=#', //         seawall and rocks
  ' .:oO@', //        a balloon
];
const RAMP_CODES = RAMPS.map((r) => Array.from(r, (c) => c.charCodeAt(0)));

/** How a material's outline is drawn: 1 like a building (| - / \), 2 like a cloud (( ) . `), 3 like a hillside (/ \ -). */
const EDGE = new Uint8Array(32);
for (const m of [BLDG, GLASS, BAND, FIN, BACK, HULL, STONE]) EDGE[m] = 1;
for (const m of [CLOUD, CLOUD_LIT, CLOUD_SHADE, BALLOON]) EDGE[m] = 2;
EDGE[GRASS] = 3;
EDGE[PATH] = 3;

const mix = (a: Ink, b: Ink, k: number, m = a[4]): Ink => [
  Math.round(a[0] + (b[0] - a[0]) * k),
  Math.round(a[1] + (b[1] - a[1]) * k),
  Math.round(a[2] + (b[2] - a[2]) * k),
  a[3] + (b[3] - a[3]) * k,
  m,
];
const dense = (k: Ink, d: number, m = k[4]): Ink => [k[0], k[1], k[2], d, m];
type RGB = [number, number, number];

type Palette = {
  sky: [number, Ink][]; overcast: Ink; milky: Ink;
  cloud: Ink; cloudDark: Ink; cloudLit: Ink; cloudShade: Ink; stratus: Ink; cirrus: Ink; fog: Ink;
  bldgLight: Ink; bldgDark: Ink; back: Ink;
  fcp: Ink; td: Ink; scotia: Ink; cc: Ink; rbc: Ink; cibc: Ink; one: Ink; cityplace: Ink; ltower: Ink; aura: Ink; shangri: Ink;
  sfPale: Ink; sfDark: Ink; sfWarm: Ink; far: Ink;
  winWarm: Ink; winCool: Ink; winGold: Ink; winTd: Ink; winDay: Ink;
  dome: Ink; rib: Ink; domeBase: Ink; domeBand: Ink;
  cn: Ink; cnGlass: Ink; antenna: Ink;
  ggb: Ink; ggbCable: Ink; ggbDeck: Ink; bay: Ink; bayLight: Ink; sutro: Ink; salesCrown: Ink;
  hill: Ink; hillFar: Ink; houses: Ink[]; tree: Ink; treeLit: Ink; treeShade: Ink; trunk: Ink;
  road: Ink; pier: Ink; ferryBldg: Ink; stone: Ink; stoneDark: Ink; path: Ink; bench: Ink;
  waterFar: Ink; waterNear: Ink; ripple: Ink; seawall: Ink; streak: Ink; moonStreak: Ink;
  grass: Ink; grassDark: Ink; sand: Ink; snowGround: Ink; snowCap: Ink;
  post: Ink; lamp: Ink;
  hull: Ink; hullStripe: Ink; cabin: Ink; ferryWin: Ink; wake: Ink; sail: Ink; sailLit: Ink; mastLight: Ink;
  cargo: Ink[]; cargoHull: Ink; balloonA: Ink; balloonB: Ink; basket: Ink;
  moon: Ink; mare: Ink; sun: Ink; sunRay: Ink;
  rain: RGB; snow: RGB; bolt: RGB; red: RGB; bird: RGB; car: RGB; tail: RGB; trail: RGB; bg: RGB; people: RGB[];
  mats: Ink[]; shops: Ink[]; street: Ink; streetcar: Ink; streetcarWin: Ink; flag: Ink; flagSF: Ink;
  cnGlow: RGB[]; cityGlow: Ink; glint: RGB; plane: Ink; heli: RGB;
};

const DAY_SOFT: Palette = {
  // a little warm haze in bands near the horizon, like late afternoon
  sky: [
    [0, [176, 204, 236, 0.07, SKY]], [0.45, [214, 228, 242, 0.0, SKY]], [0.7, [196, 220, 242, 0.03, SKY]],
    [0.7, [176, 208, 240, 0.06, SKY]], [0.82, [176, 208, 240, 0.06, SKY]], [0.82, [150, 192, 236, 0.09, SKY]],
    [0.92, [150, 192, 236, 0.09, SKY]], [0.92, [128, 178, 230, 0.12, SKY]], [1, [120, 172, 228, 0.14, SKY]],
  ],
  overcast: [198, 204, 212, 0.07, SKY], milky: [0, 0, 0, 0, SKY],
  cloud: [172, 184, 200, 0.3, CLOUD], cloudDark: [136, 146, 160, 0.46, CLOUD], cloudLit: [194, 204, 218, 0.2, CLOUD_LIT],
  cloudShade: [148, 158, 176, 0.42, CLOUD_SHADE], stratus: [166, 174, 188, 0.28, CLOUD], cirrus: [172, 186, 206, 0.34, CIRRUS],
  fog: [184, 190, 198, 0.2, CLOUD],
  bldgLight: [170, 180, 194, 0.36, BLDG], bldgDark: [96, 108, 128, 0.62, BLDG], back: [192, 200, 210, 0.2, BACK],
  fcp: [172, 176, 184, 0.42, FIN], td: [50, 54, 62, 0.9, GLASS], scotia: [184, 98, 82, 0.62, BLDG],
  cc: [176, 164, 140, 0.52, BLDG], rbc: [216, 164, 64, 0.66, GLASS], cibc: [92, 146, 196, 0.58, GLASS], one: [126, 134, 150, 0.56, FIN],
  cityplace: [84, 162, 170, 0.54, GLASS], ltower: [190, 196, 206, 0.48, BAND], aura: [120, 140, 180, 0.56, BAND], shangri: [92, 136, 196, 0.58, GLASS],
  sfPale: [150, 170, 196, 0.56, GLASS], sfDark: [70, 68, 74, 0.84, GLASS], sfWarm: [214, 178, 130, 0.5, BLDG], far: [182, 190, 200, 0.26, BLDG],
  winWarm: [200, 212, 226, 0.2, WIN], winCool: [200, 212, 226, 0.2, WIN], winGold: [222, 196, 132, 0.4, WIN], winTd: [96, 102, 114, 0.6, WIN],
  winDay: [206, 186, 138, 0.5, WIN],
  dome: [170, 176, 186, 0.46, BLDG], rib: [118, 126, 140, 0.74, STEEL], domeBase: [146, 150, 160, 0.5, BLDG], domeBand: [120, 126, 138, 0.62, BLDG],
  cn: [150, 154, 162, 0.58, STEEL], cnGlass: [84, 96, 116, 0.82, GLASS], antenna: [118, 122, 132, 0.72, STEEL],
  ggb: [226, 96, 62, 0.76, STEEL], ggbCable: [226, 112, 78, 0.8, STEEL], ggbDeck: [196, 84, 58, 0.78, BLDG],
  bay: [132, 140, 156, 0.7, STEEL], bayLight: [132, 140, 156, 0.7, STEEL], sutro: [214, 92, 80, 0.66, STEEL], salesCrown: [150, 156, 166, 0.55, GLASS],
  hill: [142, 172, 112, 0.36, GRASS], hillFar: [176, 196, 214, 0.16, CLOUD],
  houses: [[222, 168, 132, 0.46, BLDG], [150, 190, 160, 0.46, BLDG], [190, 168, 210, 0.46, BLDG], [232, 206, 140, 0.44, BLDG], [150, 182, 222, 0.46, BLDG]],
  tree: [96, 162, 96, 0.58, TREE], treeLit: [150, 198, 118, 0.46, TREE], treeShade: [58, 118, 84, 0.7, TREE], trunk: [128, 100, 80, 0.72, STEEL],
  road: [128, 132, 140, 0.62, ROAD], pier: [150, 146, 138, 0.5, BLDG], ferryBldg: [186, 174, 150, 0.52, BLDG],
  stone: [156, 152, 144, 0.5, STONE], stoneDark: [120, 118, 114, 0.7, STONE], path: [204, 194, 170, 0.28, PATH], bench: [118, 108, 98, 0.72, STEEL],
  waterFar: [140, 192, 236, 0.1, WATER], waterNear: [100, 166, 226, 0.18, WATER], ripple: [64, 136, 206, 0.6, WATER],
  seawall: [118, 126, 138, 0.5, BLDG], streak: [150, 170, 190, 0.3, STREAK], moonStreak: [150, 170, 190, 0.3, STREAK],
  grass: [118, 178, 104, 0.17, GRASS], grassDark: [86, 150, 86, 0.5, GRASS], sand: [214, 192, 146, 0.32, GRASS],
  snowGround: [176, 186, 200, 0.24, CLOUD], snowCap: [168, 178, 194, 0.4, CLOUD],
  post: [104, 110, 120, 0.7, STEEL], lamp: [96, 100, 110, 0.75, STEEL],
  hull: [64, 80, 104, 0.82, HULL], hullStripe: [156, 96, 86, 0.7, HULL], cabin: [150, 158, 170, 0.58, HULL], ferryWin: [72, 86, 106, 0.8, WIN],
  wake: [176, 198, 216, 0.34, WATER], sail: [164, 160, 150, 0.52, SAIL], sailLit: [188, 184, 174, 0.4, SAIL], mastLight: [110, 116, 128, 0.7, STEEL],
  cargo: [[150, 108, 96, 0.6, HULL], [108, 126, 140, 0.6, HULL], [158, 148, 118, 0.58, HULL], [126, 118, 132, 0.6, HULL]],
  cargoHull: [90, 84, 90, 0.82, HULL], balloonA: [178, 114, 98, 0.6, BALLOON], balloonB: [212, 198, 172, 0.42, BALLOON], basket: [110, 96, 84, 0.75, STEEL],
  moon: [0, 0, 0, 0, SKY], mare: [0, 0, 0, 0, SKY], sun: [218, 180, 116, 0.68, MOON], sunRay: [222, 192, 136, 0.44, MOON],
  rain: [116, 136, 164], snow: [136, 150, 178], bolt: [176, 160, 108], red: [200, 92, 80], bird: [108, 116, 130],
  car: [98, 104, 116], tail: [150, 96, 90], trail: [176, 186, 200], bg: [255, 255, 255],
  people: [[92, 98, 112], [150, 100, 92], [96, 116, 140], [120, 126, 104]],
  // the city's own materials: brick, sandstone, teal and blue glass, copper, concrete, slate, cream
  mats: [
    [206, 112, 86, 0.56, BLDG], [226, 190, 132, 0.48, BLDG], [76, 170, 178, 0.54, GLASS], [208, 130, 78, 0.56, FIN],
    [180, 188, 200, 0.46, BLDG], [110, 138, 186, 0.58, BAND], [230, 210, 168, 0.44, BLDG], [118, 182, 150, 0.52, GLASS],
    [96, 152, 216, 0.56, GLASS], [150, 166, 196, 0.5, BLDG],
  ],
  shops: [[200, 108, 94, 0.55, BLDG], [104, 164, 152, 0.55, BLDG], [218, 172, 92, 0.55, BLDG], [152, 128, 184, 0.55, BLDG]],
  street: [150, 150, 156, 0.5, ROAD], streetcar: [222, 78, 64, 0.78, HULL], streetcarWin: [120, 140, 164, 0.64, WIN],
  flag: [222, 70, 62, 0.72, BLDG], flagSF: [214, 200, 168, 0.6, BLDG],
  cnGlow: [[0, 0, 0]], cityGlow: [0, 0, 0, 0, SKY], glint: [255, 222, 150], plane: [180, 186, 198, 0.62, HULL], heli: [0, 0, 0],
};

/**
 * Light mode on white needs more contrast than the soft palette above gives:
 * every day colour is taken darker and its ink a little denser. The sky wash
 * and `bg` (the page itself) stay as they are.
 */
function deepen(base: Palette, shade = 0.74, ink = 1.25, sat = 1.45): Palette {
  const rgb = (v: number) => Math.round(v * shade);
  // pull each colour away from its own grey, so hues read clearly on white
  const rich = (c: number[]) => {
    const m = (c[0] + c[1] + c[2]) / 3;
    return [0, 1, 2].map((i) => rgb(Math.min(255, Math.max(0, m + (c[i] - m) * sat))));
  };
  const fix = (v: unknown): unknown => {
    if (!Array.isArray(v)) return v;
    const nums = v.every((n) => typeof n === 'number');
    if (nums && v.length === 5) return [...rich(v), Math.min(1, v[3] * ink), v[4]];
    if (nums && v.length === 3) return rich(v);
    if (nums && v.length === 2) return v; // not a colour
    return v.map(fix);
  };
  const out: Record<string, unknown> = {};
  // the sky keeps its soft wash so the upper half stays calm
  const keep = new Set(['bg', 'sky', 'overcast', 'milky']);
  for (const [key, value] of Object.entries(base)) out[key] = keep.has(key) ? value : fix(value);
  return out as Palette;
}

const DAY: Palette = deepen(DAY_SOFT);

const NIGHT: Palette = {
  sky: [[0, [34, 40, 86, 0.06, SKY]], [0.5, [48, 54, 104, 0.03, SKY]], [0.85, [56, 60, 112, 0.05, SKY]], [1, [100, 88, 128, 0.11, SKY]]],
  overcast: [52, 56, 80, 0.07, SKY], milky: [96, 92, 140, 0.1, SKY],
  cloud: [70, 76, 116, 0.12, CLOUD], cloudDark: [58, 62, 88, 0.2, CLOUD], cloudLit: [118, 124, 164, 0.2, CLOUD_LIT],
  cloudShade: [48, 52, 80, 0.1, CLOUD_SHADE], stratus: [60, 64, 94, 0.14, CLOUD], cirrus: [72, 80, 124, 0.2, CIRRUS],
  fog: [92, 98, 126, 0.2, CLOUD],
  bldgLight: [64, 74, 116, 0.3, BLDG], bldgDark: [52, 60, 100, 0.36, BLDG], back: [44, 50, 86, 0.14, BACK],
  fcp: [78, 86, 120, 0.26, FIN], td: [36, 40, 62, 0.16, GLASS], scotia: [84, 66, 92, 0.26, BLDG],
  cc: [70, 76, 108, 0.24, BLDG], rbc: [150, 120, 80, 0.4, GLASS], cibc: [66, 84, 126, 0.3, GLASS], one: [64, 72, 112, 0.28, FIN],
  cityplace: [60, 82, 104, 0.28, GLASS], ltower: [80, 86, 118, 0.3, BAND], aura: [70, 76, 112, 0.3, BAND], shangri: [62, 78, 118, 0.3, GLASS],
  sfPale: [80, 88, 122, 0.32, GLASS], sfDark: [40, 44, 68, 0.2, GLASS], sfWarm: [88, 86, 110, 0.3, BLDG], far: [48, 56, 90, 0.2, BLDG],
  winWarm: [248, 192, 108, 0.92, WIN], winCool: [218, 218, 226, 0.86, WIN], winGold: [228, 182, 98, 0.8, WIN], winTd: [150, 160, 186, 0.5, WIN],
  winDay: [236, 182, 102, 0.82, WIN],
  dome: [120, 126, 162, 0.32, BLDG], rib: [206, 208, 224, 0.62, STEEL], domeBase: [64, 70, 104, 0.3, BLDG], domeBand: [232, 192, 122, 0.72, WIN],
  cn: [104, 110, 146, 0.4, STEEL], cnGlass: [238, 198, 130, 0.85, WIN], antenna: [112, 116, 146, 0.42, STEEL],
  ggb: [196, 108, 86, 0.66, STEEL], ggbCable: [176, 100, 84, 0.58, STEEL], ggbDeck: [140, 80, 70, 0.42, BLDG],
  bay: [86, 92, 122, 0.4, STEEL], bayLight: [214, 218, 232, 0.8, LIGHT], sutro: [150, 90, 96, 0.46, STEEL], salesCrown: [214, 214, 226, 0.75, WIN],
  hill: [44, 56, 70, 0.24, GRASS], hillFar: [34, 40, 66, 0.1, CLOUD],
  houses: [[84, 78, 96, 0.28, BLDG], [70, 80, 96, 0.28, BLDG], [80, 76, 104, 0.28, BLDG], [90, 86, 96, 0.26, BLDG], [72, 80, 104, 0.28, BLDG]],
  tree: [42, 58, 58, 0.24, TREE], treeLit: [62, 78, 86, 0.28, TREE], treeShade: [32, 44, 48, 0.2, TREE], trunk: [56, 54, 66, 0.3, STEEL],
  road: [72, 76, 104, 0.32, ROAD], pier: [70, 72, 98, 0.26, BLDG], ferryBldg: [104, 98, 112, 0.34, BLDG],
  stone: [70, 72, 92, 0.26, STONE], stoneDark: [54, 56, 76, 0.22, STONE], path: [70, 72, 90, 0.18, PATH], bench: [80, 80, 100, 0.34, STEEL],
  waterFar: [34, 44, 84, 0.08, WATER], waterNear: [30, 40, 78, 0.06, WATER], ripple: [62, 76, 124, 0.26, WATER],
  seawall: [228, 180, 104, 0.6, LIGHT], streak: [230, 176, 100, 0.9, STREAK], moonStreak: [210, 210, 224, 0.85, STREAK],
  grass: [46, 68, 60, 0.22, GRASS], grassDark: [40, 60, 54, 0.3, GRASS], sand: [70, 80, 90, 0.2, GRASS],
  snowGround: [140, 148, 176, 0.3, CLOUD], snowCap: [164, 170, 198, 0.42, CLOUD],
  post: [74, 80, 106, 0.34, STEEL], lamp: [252, 216, 150, 0.95, LIGHT],
  hull: [70, 78, 112, 0.34, HULL], hullStripe: [110, 70, 74, 0.32, HULL], cabin: [84, 92, 126, 0.3, HULL], ferryWin: [242, 198, 122, 0.88, WIN],
  wake: [84, 100, 146, 0.32, WATER], sail: [92, 98, 128, 0.3, SAIL], sailLit: [116, 120, 150, 0.32, SAIL], mastLight: [236, 226, 200, 0.9, LIGHT],
  cargo: [[96, 72, 76, 0.3, HULL], [66, 78, 98, 0.3, HULL], [96, 90, 82, 0.3, HULL], [78, 74, 92, 0.3, HULL]],
  cargoHull: [56, 54, 70, 0.3, HULL], balloonA: [0, 0, 0, 0, SKY], balloonB: [0, 0, 0, 0, SKY], basket: [0, 0, 0, 0, SKY],
  moon: [236, 230, 208, 0.92, MOON], mare: [196, 192, 178, 0.72, MOON], sun: [0, 0, 0, 0, SKY], sunRay: [0, 0, 0, 0, SKY],
  rain: [106, 120, 156], snow: [212, 218, 236], bolt: [236, 228, 196], red: [222, 84, 72], bird: [0, 0, 0],
  car: [236, 228, 204], tail: [206, 84, 74], trail: [0, 0, 0], bg: [10, 10, 10],
  people: [[120, 122, 146], [140, 120, 126], [112, 126, 150], [126, 130, 128]],
  mats: [
    [132, 84, 80, 0.34, BLDG], [126, 116, 108, 0.32, BLDG], [64, 116, 124, 0.34, GLASS], [136, 98, 78, 0.34, FIN],
    [92, 100, 130, 0.32, BLDG], [72, 84, 128, 0.34, BAND], [120, 118, 128, 0.3, BLDG], [72, 104, 106, 0.32, GLASS],
    [66, 86, 140, 0.34, GLASS], [76, 88, 136, 0.34, BLDG],
  ],
  // shop fronts after dark: amber, rose, teal, violet, all kept low
  shops: [[238, 172, 98, 0.78, WIN], [204, 124, 132, 0.72, WIN], [112, 180, 174, 0.72, WIN], [160, 140, 204, 0.72, WIN]],
  street: [62, 64, 88, 0.24, ROAD], streetcar: [176, 62, 58, 0.46, HULL], streetcarWin: [246, 208, 140, 0.86, WIN],
  flag: [146, 62, 66, 0.32, BLDG], flagSF: [104, 102, 114, 0.3, BLDG],
  // the CN Tower's night colours, cycling slowly: deep red, violet, teal, warm white
  cnGlow: [[196, 72, 88], [140, 100, 200], [76, 160, 170], [232, 206, 164]],
  cityGlow: [150, 112, 104, 0.16, SKY], glint: [0, 0, 0], plane: [84, 90, 116, 0.32, HULL], heli: [232, 234, 242],
};

// ------------------------------------------------------------------ scene --

type Kind =
  | 'fcp' | 'td' | 'scotia' | 'cc' | 'rbc' | 'cibc' | 'one' | 'cityplace' | 'ltower' | 'aura' | 'shangri'
  | 'sfPale' | 'sfDark' | 'sfWarm' | 'far';
/** How a building's face reads: windows punched in stone, a glass grid, ribbon bands, or vertical fins. */
type Facade = 'punched' | 'curtain' | 'banded' | 'fins';
type Tower = {
  x: number; w: number; h: number; d: number;
  crown?: 'spire' | 'slope' | 'chevron' | 'cibc' | 'saw' | 'curve' | 'taper' | 'setback' | 'slant';
  kind?: Kind;
  fac?: Facade;
  office?: boolean;
  plain?: boolean; // landmark tops: no rooftop clutter
  back?: boolean; //  the hazy row behind
  mat?: number; //   which of the city's materials it's built of
};

/** Toronto's front row: CityPlace, the dome's neighbours, the banks, Aura, The One, the L Tower, then condos easing down to the bridge. */
const TORONTO: Tower[] = [
  { x: 470, w: 18, h: 112, d: 0.5, kind: 'cityplace', fac: 'curtain', plain: true }, // CityPlace
  { x: 491, w: 16, h: 134, d: 0.5, kind: 'cityplace', fac: 'curtain', plain: true },
  { x: 510, w: 18, h: 100, d: 0.5, kind: 'cityplace', fac: 'banded', plain: true },
  { x: 531, w: 14, h: 122, d: 0.5, kind: 'cityplace', fac: 'curtain', plain: true },
  { x: 728, w: 20, h: 140, d: 0.5, kind: 'shangri', fac: 'curtain', crown: 'slant', plain: true }, // Shangri-La
  { x: 758, w: 34, h: 152, d: 0.4, kind: 'fcp', fac: 'fins', plain: true }, //                    First Canadian Place, white marble
  { x: 796, w: 24, h: 120, d: 0.9, kind: 'td', fac: 'curtain', plain: true }, //                   TD Centre, black steel
  { x: 823, w: 20, h: 98, d: 0.9, kind: 'td', fac: 'curtain', plain: true },
  { x: 848, w: 30, h: 142, d: 0.6, kind: 'scotia', fac: 'punched', crown: 'chevron', plain: true }, // Scotia Plaza, red granite
  { x: 882, w: 24, h: 102, d: 0.5, kind: 'cc', fac: 'punched', plain: true }, //                    Commerce Court
  { x: 910, w: 32, h: 90, d: 0.6, kind: 'rbc', fac: 'curtain', crown: 'saw', plain: true }, //      Royal Bank Plaza, the gold one
  { x: 946, w: 26, h: 150, d: 0.55, kind: 'cibc', fac: 'curtain', crown: 'cibc', plain: true }, //  CIBC Square, two towers
  { x: 975, w: 20, h: 124, d: 0.55, kind: 'cibc', fac: 'curtain', crown: 'cibc', plain: true },
  { x: 1000, w: 20, h: 166, d: 0.5, kind: 'aura', fac: 'banded', crown: 'setback', plain: true }, // Aura
  { x: 1026, w: 28, h: 174, d: 0.55, kind: 'one', fac: 'fins', crown: 'spire', plain: true }, //    The One, up Yonge
  { x: 1060, w: 26, h: 150, d: 0.5, kind: 'ltower', fac: 'banded', crown: 'curve', plain: true }, // the L Tower's sweep
  { x: 1092, w: 16, h: 58, d: 0.5, fac: 'punched' },
  { x: 1112, w: 20, h: 40, d: 0.4, fac: 'banded' },
  { x: 1136, w: 12, h: 24, d: 0.46, fac: 'punched' },
];

/** Behind the dome: the Ritz-Carlton's slanted top and the ICE condos. */
const TORONTO_BACK: Tower[] = [
  { x: 586, w: 16, h: 112, d: 0.4, back: true, fac: 'curtain' },
  { x: 606, w: 14, h: 98, d: 0.4, back: true, fac: 'curtain' },
  { x: 640, w: 18, h: 124, d: 0.4, back: true, fac: 'punched', crown: 'slant' },
];

/** San Francisco's downtown, around the pyramid and the Salesforce Tower (drawn on their own). */
const SANFRAN: Tower[] = [
  { x: 1745, w: 12, h: 48, d: 0.5, kind: 'sfWarm', fac: 'punched' },
  { x: 1758, w: 16, h: 66, d: 0.5, kind: 'sfWarm', fac: 'punched' },
  { x: 1818, w: 14, h: 92, d: 0.5, kind: 'sfPale', fac: 'banded' },
  { x: 1834, w: 18, h: 118, d: 0.8, kind: 'sfDark', fac: 'curtain', plain: true }, //                 555 California
  { x: 1854, w: 12, h: 84, d: 0.5, kind: 'sfWarm', fac: 'punched' },
  { x: 1898, w: 20, h: 130, d: 0.5, kind: 'sfPale', fac: 'curtain', crown: 'slope', plain: true }, // 181 Fremont
  { x: 1921, w: 16, h: 128, d: 0.5, kind: 'sfPale', fac: 'curtain', crown: 'taper', plain: true }, // Millennium Tower
  { x: 1940, w: 16, h: 80, d: 0.5, kind: 'sfWarm', fac: 'banded' },
  { x: 1958, w: 14, h: 118, d: 0.5, kind: 'sfPale', fac: 'banded', crown: 'setback', plain: true }, // One Rincon Hill
];

const FACADES: Facade[] = ['punched', 'punched', 'banded', 'curtain', 'banded', 'fins', 'punched', 'curtain'];

/** An endless row of condos between `from` and `to`, chunked so any slice of it is the same every time. */
function condos(from: number, to: number, seed: number, height: (x: number) => [number, number], kind?: Kind, back = false): Tower[] {
  const out: Tower[] = [];
  const CH = 240;
  for (let c = Math.floor(from / CH) - 1; c * CH < to; c++) {
    const rnd = seeded(seed + c * 7919 + 1e6);
    for (let x = c * CH; x < (c + 1) * CH; ) {
      const w = 14 + Math.round(rnd() * 20);
      const [lo, hi] = height(x);
      const crownRoll = rnd();
      const t: Tower = {
        x, w, h: lo + Math.round(rnd() * (hi - lo)), d: 0.3 + rnd() * 0.3,
        crown: crownRoll > 0.88 ? 'slope' : crownRoll > 0.8 ? 'setback' : crownRoll > 0.76 ? 'slant' : undefined,
        kind, back, fac: FACADES[Math.floor(rnd() * FACADES.length)], mat: Math.floor(rnd() * 10),
      };
      x += w + Math.round(rnd() * (back ? 2 : 6));
      if (t.x + t.w > from && t.x < to) out.push(t);
    }
  }
  return out;
}

/** Every front-row building in view: Toronto's condos run on west forever, Oakland's low blocks east. */
function towersIn(left: number, right: number): Tower[] {
  const west = condos(left - 40, Math.min(right, 466), 416, (x) => {
    const f = Math.exp(-(466 - x) / 1100);
    const cluster = hash(Math.floor(x / 600), 3) > 0.72 ? 1 : 0;
    return [18 + 14 * f, 30 + 98 * f + cluster * 40 * (0.4 + f)];
  });
  const east = right > 2760 ? condos(Math.max(left, 2760), right + 40, 977, (x) => [10, 26 + (hash(Math.floor(x / 500), 5) > 0.7 ? 34 : 10)], 'far') : [];
  return [...east, ...west, ...TORONTO, ...SANFRAN].filter((t) => t.x + t.w > left - 40 && t.x < right + 40);
}

/** The hazier row behind: downtown Toronto rising toward Bloor, and more of San Francisco's mass. */
function towersBack(left: number, right: number): Tower[] {
  const tor = condos(left - 40, Math.min(right, 1150), 733, (x) => {
    const core = smooth(1 - Math.abs(x - 900) / 520);
    const f = Math.exp(-Math.max(0, 466 - x) / 900);
    return [30 + core * 40, (60 + core * 120) * (0.5 + f * 0.5)];
  }, undefined, true);
  const sfb = right > 1720 && left < 2000 ? condos(Math.max(left, 1720), Math.min(right, 1995), 911, () => [44, 120], 'sfPale', true) : [];
  return [...tor, ...TORONTO_BACK, ...sfb].filter((t) => t.x + t.w > left - 40 && t.x < right + 40);
}

/** The ridge line of San Francisco's hills, and the East Bay hills far behind. */
const hillY = (x: number) => {
  const bump = (c: number, r: number, h: number) => h * smooth(1 - Math.abs(x - c) / r);
  const base = x > 1450 && x < 1990 ? 8 * smooth((x - 1450) / 30) * smooth((1990 - x) / 30) : 0;
  return SHORE - Math.max(base, bump(1490, 70, 28), bump(1625, 150, 96), bump(1738, 46, 42));
};
const farHillY = (x: number) => SHORE - smooth((x - 1880) / 160) * (36 + 16 * Math.sin(x / 170) + 8 * Math.sin(x / 63));

const GG = { a: 1158, t1: 1215, t2: 1405, b: 1462, top: 352, deck: 440 };
const BAY = { from: 1968, to: 2760, deck: 448, towers: [2030, 2130, 2240, 2340], selfTower: 2520 };
const GARDINER = { y: SHORE - 22, end: 1150 };
const LAMP_GAP = 120;

type View = {
  left: number; right: number; top: number;
  kx: number; ky: number; ox: number; oy: number;
  cols: number; rows: number; cw: number; ch: number; s: number;
};

type Pen = {
  ctx: CanvasRenderingContext2D;
  css: (k: Ink) => string;
  rect: (k: Ink, x: number, y: number, w: number, h: number) => void;
  clear: (x: number, y: number, w: number, h: number) => void;
  disc: (k: Ink, x: number, y: number, rx: number, ry?: number, a0?: number, a1?: number) => void;
  poly: (k: Ink, pts: number[]) => void;
  line: (k: Ink, pts: number[], w: number) => void;
  clipDisc: (x: number, y: number, r: number) => void;
  kx: number; ky: number; ox: number; oy: number;
};

/** Drawing helpers in scene units. Rects snap to the sample grid so thin things never vanish. */
function makePen(ctx: CanvasRenderingContext2D, pass: 0 | 1, V: View): Pen {
  const X = (x: number) => x * V.kx + V.ox;
  const Y = (y: number) => y * V.ky + V.oy;
  const css = (k: Ink) =>
    pass === 0 ? `rgb(${k[0]},${k[1]},${k[2]})` : `rgb(${Math.round(clamp01(k[3]) * 255)},${k[4] * 8},0)`;
  const snap = (x: number, y: number, w: number, h: number) => {
    const x0 = Math.round(X(x));
    const y0 = Math.round(Y(y));
    return [x0, y0, Math.max(x0 + 1, Math.round(X(x + w))) - x0, Math.max(y0 + 1, Math.round(Y(y + h))) - y0] as const;
  };
  const rect = (k: Ink, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = css(k);
    ctx.fillRect(...snap(x, y, w, h));
  };
  const clear = (x: number, y: number, w: number, h: number) => ctx.clearRect(...snap(x, y, w, h));
  const disc = (k: Ink, x: number, y: number, rx: number, ry = rx, a0 = 0, a1 = Math.PI * 2) => {
    if (rx * V.kx < 0.8 && ry * V.ky < 0.8) return rect(k, x - rx, y - ry, rx * 2, ry * 2);
    ctx.fillStyle = css(k);
    ctx.beginPath();
    ctx.ellipse(X(x), Y(y), Math.max(0.5, rx * V.kx), Math.max(0.5, ry * V.ky), 0, a0, a1);
    ctx.fill();
  };
  const path = (pts: number[]) => {
    ctx.beginPath();
    ctx.moveTo(X(pts[0]), Y(pts[1]));
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(X(pts[i]), Y(pts[i + 1]));
  };
  const poly = (k: Ink, pts: number[]) => {
    ctx.fillStyle = css(k);
    path(pts);
    ctx.closePath();
    ctx.fill();
  };
  const line = (k: Ink, pts: number[], w: number) => {
    ctx.strokeStyle = css(k);
    ctx.lineWidth = Math.max(1, w * V.kx);
    path(pts);
    ctx.stroke();
  };
  const clipDisc = (x: number, y: number, r: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(X(x), Y(y), r * V.kx, r * V.ky, 0, 0, Math.PI * 2);
    ctx.clip();
  };
  return { ctx, css, rect, clear, disc, poly, line, clipDisc, kx: V.kx, ky: V.ky, ox: V.ox, oy: V.oy };
}

/** A sagging cable from one point to another, as a polyline. */
function cable(x0: number, y0: number, x1: number, y1: number, sag: number) {
  const pts: number[] = [];
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    pts.push(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u + sag * 4 * u * (1 - u));
  }
  return pts;
}

/** Where the sun or the moon hangs, and the Milky Way's line: both keep to the sides of the text. */
function skyMarks(V: View) {
  const span = V.right - V.left;
  const skyH = SHORE - V.top;
  return {
    body: { x: V.left + span * 0.84, y: V.top + skyH * 0.2 },
    milky: { x0: V.left + span * 0.02, y0: V.top + skyH * 0.78, x1: V.left + span * 0.98, y1: V.top + skyH * 0.04, w: skyH * 0.1 },
  };
}

type Flicker = { x: number; y: number; ink: Ink; phase: number };
type Scene = { towers: Tower[]; flicker: Flicker[] };

/** The sky (layer 0): a gradient per strip, greyed where it is overcast; the Milky Way; the sun or the moon. */
function paintSky(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather) {
  const STRIP = 16;
  const skyH = SHORE - V.top;
  for (let x = Math.floor(V.left / STRIP) * STRIP; x < V.right; x += STRIP) {
    const w = localWeather(to, sf, x + STRIP / 2);
    const grey = Math.min(0.85, smooth((w.cloud - 0.45) / 0.55) * 0.75 + w.fog * 0.35 + w.rain * 0.2 + w.snow * 0.2);
    const g = p.ctx.createLinearGradient(0, V.top * V.ky + V.oy, 0, SHORE * V.ky + V.oy);
    for (const [o, k] of P.sky) g.addColorStop(o, p.css(mix(k, P.overcast, grey, SKY)));
    p.ctx.fillStyle = g;
    const x0 = Math.round(x * V.kx + V.ox);
    p.ctx.fillRect(x0, 0, Math.round((x + STRIP) * V.kx + V.ox) - x0, Math.ceil(SHORE * V.ky + V.oy) + 1);
  }
  const marks = skyMarks(V);
  const skyAt = (y: number) => {
    const f = clamp01((y - V.top) / skyH);
    for (let i = 0; i < P.sky.length - 1; i++) {
      const [o0, a] = P.sky[i];
      const [o1, b] = P.sky[i + 1];
      if (f <= o1) return mix(a, b, (f - o0) / (o1 - o0 || 1));
    }
    return P.sky[P.sky.length - 1][1];
  };

  // at night the downtowns light the low sky from below, a warm haze
  if (night) {
    for (const [gx, gy, rx, ry] of [[860, SHORE - 110, 430, 150], [1860, SHORE - 100, 230, 120]]) {
      if (gx + rx < V.left || gx - rx > V.right) continue;
      for (const [k, sc] of [[0.25, 1], [0.45, 0.66], [0.6, 0.4]]) {
        const base = skyAt(gy);
        p.disc(mix(base, dense(P.cityGlow, base[3] + P.cityGlow[3] * k, SKY), k, SKY), gx, gy + ry * 0.4, rx * sc, ry * sc);
      }
    }
  }

  // the Milky Way: a faint, uneven band of haze across the sky (its stars are set per frame)
  const avg = { cloud: (to.cloud + sf.cloud) / 2, fog: (to.fog + sf.fog) / 2 };
  if (night && avg.cloud < 0.7 && avg.fog < 0.5) {
    const { x0, y0, x1, y1, w } = marks.milky;
    const rnd = seeded(77);
    for (let i = 0; i < 70; i++) {
      const u = i / 70 + rnd() * 0.014;
      const off = (rnd() - 0.5) * w * 0.9;
      const nx = -(y1 - y0);
      const ny = x1 - x0;
      const len = Math.hypot(nx, ny);
      const cx = x0 + (x1 - x0) * u + (nx / len) * off;
      const cy = y0 + (y1 - y0) * u + (ny / len) * off;
      const base = skyAt(cy);
      p.disc(mix(base, P.milky, 0.35 + rnd() * 0.4, SKY), cx, cy, w * (0.35 + rnd() * 0.4), w * (0.2 + rnd() * 0.25));
    }
  }

  const { x: bx, y: by } = marks.body;
  const local = localWeather(to, sf, bx);
  if (night) {
    if (local.cloud > 0.92 || local.fog > 0.8) return;
    const base = skyAt(by);
    const r = 26;
    p.disc(mix(base, dense(P.moon, base[3] + 0.04, SKY), 0.22, SKY), bx, by, r * 3.2);
    p.disc(mix(base, dense(P.moon, base[3] + 0.08, SKY), 0.3, SKY), bx, by, r * 2);
    p.disc(P.moon, bx, by, r);
    for (const [dx, dy, cr] of [[-8, -6, 7], [7, 7, 5.5], [-3, 11, 3.5], [10, -10, 3], [-13, 6, 3], [2, -2, 2]]) p.disc(P.mare, bx + dx, by + dy, cr, cr * 0.8);
    // the dark part of tonight's moon, with a little earthshine
    const ph = moonPhase();
    const k = Math.min(0.85, ph < 0.5 ? 1 - 2 * ph : 2 * ph - 1);
    if (k > 0.02) {
      p.clipDisc(bx, by, r + 0.5);
      p.disc(mix(base, dense(P.moon, base[3] + 0.06, SKY), 0.1, SKY), bx + (ph < 0.5 ? -1 : 1) * 2 * r * (1 - k), by, r + 0.6);
      p.ctx.restore();
    }
  } else if (local.cloud < 0.7 && local.rain + local.snow + local.fog < 0.1) {
    // the sun: a soft halo, a few long thin rays, the disc
    const sky = skyAt(by);
    p.disc(mix(sky, dense(P.sunRay, sky[3] + 0.06, SKY), 0.35, SKY), bx, by, 70);
    p.disc(mix(sky, dense(P.sunRay, sky[3] + 0.12, SKY), 0.5, SKY), bx, by, 36);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + 0.1;
      const r0 = 30;
      const r1 = i % 2 ? 62 : 96;
      p.line(i % 2 ? dense(P.sunRay, P.sunRay[3] * 0.7) : P.sunRay, [bx + Math.cos(a) * r0, by + Math.sin(a) * r0, bx + Math.cos(a) * r1, by + Math.sin(a) * r1], 1.2);
    }
    p.disc(P.sun, bx, by, 21);
    p.disc(dense(P.sun, P.sun[3] + 0.15), bx, by, 14);
  }
}

/**
 * Clouds, in layers: high cirrus, cumulus, low cloud behind the skyline, and
 * heavier decks when it's grey. Each cumulus is a cluster of puffs with a lit
 * top and a shaded, flatter underside. Also the rare hot-air balloon.
 * `bandOnly`: only what can reach the skyline band (the sky above is refreshed separately).
 */
function paintClouds(p: Pen, V: View, P: Palette, night: boolean, t: number, to: Weather, sf: Weather, bandOnly: boolean) {
  const skyH = SHORE - V.top;
  const wind = (to.wind + sf.wind) / 2;
  const layer = (gap: number, speed: number, y0: number, y1: number, seed: number, floor: number, draw: (cx: number, cy: number, w: Local, show: number, j: number, cover: number) => void) => {
    const drift = (t / 1000) * speed * (1 + wind * 0.06);
    const j0 = Math.floor((V.left - 400 - drift) / gap);
    const j1 = Math.floor((V.right + 400 - drift) / gap);
    for (let j = j0; j <= j1; j++) {
      const cx = j * gap + hash(j, seed) * gap * 0.6 + drift;
      const cy = y0 + hash(j, seed + 1) * (y1 - y0);
      const w = localWeather(to, sf, cx);
      const cover = Math.max(w.cloud, floor);
      const show = clamp01((cover * 1.15 + 0.08 - hash(j, seed + 2)) * 4);
      if (show > 0.02) draw(cx, cy, w, show, j, cover);
    }
  };
  const grey = (w: Local) => clamp01((w.cloud - 0.5) * 1.6 + w.rain * 0.3 + w.storm * 0.3);
  /** A cumulus: puffs along a flat base, shaded below, lit on top. */
  const puff = (cx: number, cy: number, s: number, w: Local, j: number) => {
    const g = grey(w);
    const base = mix(P.cloud, P.cloudDark, g * 0.8);
    const shade = mix(P.cloudShade, P.cloudDark, g * 0.5, CLOUD_SHADE);
    const lit = mix(P.cloudLit, base, g * 0.6, CLOUD_LIT);
    const n = 5 + Math.floor(hash(j, 40) * 4);
    const blobs: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1) - 0.5;
      const r = (11 + hash(j, 60 + i) * 14) * s * (1 - Math.abs(u) * 0.75);
      blobs.push([cx + u * 120 * s + (hash(j, 50 + i) - 0.5) * 14 * s, cy - r * 0.5 + (hash(j, 70 + i) - 0.5) * 5 * s, r]);
    }
    p.rect(base, cx - 58 * s, cy - 5 * s, 116 * s, 7 * s);
    for (const [bx, by, r] of blobs) p.disc(base, bx, by, r, r * 0.86);
    for (const [bx, by, r] of blobs) p.disc(shade, bx + r * 0.12, by + r * 0.5, r * 0.8, r * 0.32);
    p.rect(shade, cx - 54 * s, cy - 1 * s, 108 * s, 3 * s);
    for (const [bx, by, r] of blobs) p.disc(lit, bx - r * 0.22, by - r * 0.32, r * 0.55, r * 0.42);
  };

  if (!bandOnly) {
    // high cirrus: long thin strokes, slow
    layer(170, 2, V.top + skyH * 0.04, V.top + skyH * 0.34, 11, 0.7, (cx, cy, w, show, j) => {
      const len = (90 + hash(j, 9) * 120) * (0.6 + show * 0.4);
      for (let i = 0; i < 3; i++) {
        const dy = i * 5 - 5;
        const dx = (hash(j, 20 + i) - 0.5) * 40;
        p.rect(P.cirrus, cx + dx - len / 2, cy + dy * 1.6, len * (0.6 + hash(j, 30 + i) * 0.4), 3.5);
      }
    });
    // cumulus, mid-sky
    layer(175, 3.5, V.top + skyH * 0.34, V.top + skyH * 0.68, 21, 0.46, (cx, cy, w, show, j, cover) => {
      puff(cx, cy, (0.5 + hash(j, 3) * 0.7) * (0.45 + cover * 0.9) * (0.5 + show * 0.5), w, j);
    });
    // a hot-air balloon drifting by now and then, on calm clear days, to the right of the text
    const calm = to.rain + sf.rain + to.snow + sf.snow + to.storm + sf.storm < 0.1 && wind < 25;
    if (!night && calm) {
      const cyc = t % 160000;
      if (cyc < 110000) {
        const u = cyc / 110000;
        const bx = V.left + (V.right - V.left) * (0.62 + u * 0.3);
        const by = V.top + skyH * 0.55 + Math.sin(t / 9000) * 6;
        p.disc(P.balloonA, bx, by, 9, 11);
        p.disc(P.balloonB, bx, by, 6, 11);
        p.disc(P.balloonA, bx, by, 2.6, 11);
        p.poly(P.balloonA, [bx - 7.5, by + 5, bx + 7.5, by + 5, bx + 2.4, by + 14, bx - 2.4, by + 14]);
        p.line(P.basket, [bx - 2.4, by + 14, bx - 2, by + 18], 0.6);
        p.line(P.basket, [bx + 2.4, by + 14, bx + 2, by + 18], 0.6);
        p.rect(P.basket, bx - 2.2, by + 18, 4.4, 3);
      }
    }
  }
  // decks of stratus when it's overcast or wet
  layer(320, 2.5, V.top + skyH * 0.2, SHORE - 200, 41, 0, (cx, cy, w, show, j) => {
    const g = grey(w);
    if (g < 0.15) return;
    const ink = mix(P.stratus, P.cloudDark, g * 0.6);
    const rx = (160 + hash(j, 8) * 160) * (0.5 + g * 0.6);
    const ry = 10 + g * 14;
    p.disc(ink, cx, cy, rx, ry);
    p.disc(mix(P.cloudShade, P.cloudDark, g * 0.5, CLOUD_SHADE), cx + rx * 0.05, cy + ry * 0.45, rx * 0.85, ry * 0.4);
    p.disc(mix(P.cloudLit, ink, g * 0.7, CLOUD_LIT), cx - rx * 0.1, cy - ry * 0.45, rx * 0.6, ry * 0.3);
  });
  // low cloud behind the towers
  layer(170, 4.5, SHORE - 250, SHORE - 160, 31, 0.3, (cx, cy, w, show, j, cover) => {
    puff(cx, cy, (0.45 + hash(j, 3) * 0.6) * (0.4 + cover * 1.1) * (0.5 + show * 0.5), w, j);
  });
}

/** A building's rooftop: a mechanical floor, a water tank, an antenna, or a stepped-back crown. */
function rooftop(p: Pen, b: Tower, body: Ink, P: Palette) {
  const top = SHORE - b.h;
  const h = hash(Math.round(b.x), b.w * 31 + b.h);
  const dark = mix(body, P.bldgDark, 0.3);
  if (h < 0.3) {
    p.rect(dark, b.x + b.w * 0.25, top - 6, b.w * 0.5, 6);
    if (h < 0.14) p.rect(dense(P.antenna, P.antenna[3] * 0.9), b.x + b.w * 0.5, top - 6 - 12 - h * 60, 1, 12 + h * 60);
  } else if (h < 0.46 && b.w >= 18) {
    const tx = b.x + b.w * 0.62;
    p.rect(dense(dark, dark[3], STEEL), tx - 2.5, top - 4, 1, 4);
    p.rect(dense(dark, dark[3], STEEL), tx + 2, top - 4, 1, 4);
    p.rect(dark, tx - 3, top - 9, 7, 5);
    p.poly(dark, [tx - 3.5, top - 9, tx + 0.5, top - 12, tx + 4.5, top - 9]);
  } else if (h < 0.6 && b.h > 50) {
    p.clear(b.x, top, b.w * 0.2, b.h * 0.14);
    p.clear(b.x + b.w * 0.8, top, b.w * 0.2 + 0.5, b.h * 0.14);
  } else if (h < 0.7) {
    p.rect(dense(P.antenna, P.antenna[3] * 0.8), b.x + b.w * 0.3, top - 16, 1, 16);
    p.rect(dense(P.antenna, P.antenna[3] * 0.8), b.x + b.w * 0.7, top - 10, 1, 10);
  }
}

/** A building's colour: its landmark's own, or a stone-to-slate grey by depth. */
function towerColour(b: Tower, P: Palette): Ink {
  if (b.kind) return P[b.kind];
  if (b.mat === undefined) return mix(P.bldgLight, P.bldgDark, (b.d - 0.3) / 0.3);
  // its material, lighter or darker by a good step so neighbours stand apart
  const base = P.mats[b.mat % P.mats.length];
  const k = (b.d - 0.45) / 0.15;
  // darker in its own hue, or paler toward the page, so the colour survives either way
  if (k > 0) return [Math.round(base[0] * (1 - k * 0.32)), Math.round(base[1] * (1 - k * 0.32)), Math.round(base[2] * (1 - k * 0.32)), base[3] + k * 0.08, base[4]];
  return mix(base, [P.bg[0], P.bg[1], P.bg[2], base[3] * 0.8, base[4]], -k * 0.22, base[4]);
}

/** The face that suits a building's material: glass gets a grid, copper fins, slate bands, masonry punched windows. */
function facadeOf(b: Tower, P: Palette): Facade {
  if (b.kind || b.mat === undefined) return b.fac ?? 'punched';
  const m = P.mats[b.mat % P.mats.length][4];
  return m === GLASS ? 'curtain' : m === FIN ? 'fins' : m === BAND ? 'banded' : b.fac === 'banded' ? 'banded' : 'punched';
}

/** A building's outline, for the crowns that aren't plain boxes. */
function towerOutline(b: Tower): number[] | null {
  const top = SHORE - b.h;
  const { x, w } = b;
  if (b.crown === 'curve') {
    const pts = [x, SHORE, x, top + 54];
    for (let i = 1; i <= 10; i++) {
      const u = i / 10;
      pts.push(x + w * u, top + 54 - 54 * u ** 2.2);
    }
    return [...pts, x + w, SHORE];
  }
  if (b.crown === 'slant') return [x, SHORE, x, top + 12, x + w, top - 6, x + w, SHORE];
  if (b.crown === 'taper') return [x, SHORE, x, top + 22, x + 3, top, x + w - 3, top, x + w, top + 22, x + w, SHORE];
  if (b.crown === 'setback') return [x, SHORE, x, top + 22, x + 3, top + 22, x + 3, top, x + w - 3, top, x + w - 3, top + 22, x + w, top + 22, x + w, SHORE];
  return null;
}

/**
 * One building: silhouette, crown, rooftop, then its face — punched windows,
 * a curtain-wall grid, ribbon bands or fins — and at night its lit floors.
 * The back row is a paler, hazier version with only a scatter of lights.
 */
function paintTower(p: Pen, b: Tower, P: Palette, night: boolean, snowAt: (x: number) => number, scene: Scene) {
  const { rect, poly } = p;
  const top = SHORE - b.h;
  const colour = towerColour(b, P);
  const fac = facadeOf(b, P);
  const facM = b.back ? BACK : fac === 'curtain' ? GLASS : fac === 'banded' ? BAND : fac === 'fins' ? FIN : BLDG;
  const body: Ink = b.back ? dense(mix(colour, P.back, 0.62), P.back[3] + (b.d - 0.45) * 0.1, BACK) : dense(colour, colour[3], facM);
  const outline = towerOutline(b);
  if (outline) poly(body, outline);
  else rect(body, b.x, top, b.w, b.h);
  if (b.crown === 'spire') {
    rect(body, b.x + b.w * 0.3, top - 6, b.w * 0.4, 6);
    rect(dense(body, body[3], STEEL), b.x + b.w / 2 - 1.2, top - 30, 2.4, 26);
  }
  if (b.crown === 'chevron') poly(body, [b.x, top, b.x + b.w * 0.25, top - 8, b.x + b.w * 0.5, top - 3, b.x + b.w * 0.75, top - 8, b.x + b.w, top]);
  if (b.crown === 'slope') poly(body, [b.x, top, b.x + b.w, top - 12, b.x + b.w, top]);
  if (b.crown === 'cibc') {
    poly(body, [b.x, top, b.x + b.w, top - 14, b.x + b.w, top]);
    for (let i = 1; i < 4; i++) rect(dense(body, body[3] + 0.1, STEEL), b.x + (b.w * i) / 4 - 0.7, top - 14 * (i / 4) - 10, 1.4, 10);
  }
  if (b.crown === 'saw') {
    for (let i = 0; i < 4; i++) rect(body, b.x - 4 + i, top + 12 + i * 16, 4, 10);
    rect(body, b.x + b.w * 0.2, top - 6, b.w * 0.6, 6);
  }
  if (b.crown === 'setback') rect(dense(body, body[3] + 0.12, STEEL), b.x + b.w / 2 - 0.6, top - 10, 1.2, 10);
  if (!b.plain && !b.crown && b.kind !== 'far') rooftop(p, b, body, P);
  if (snowAt(b.x) > 0.25) rect(P.snowCap, b.x, top - 1.5, b.w, 2.6);
  if (!b.back && !outline && (b.kind === 'fcp' || b.kind === 'scotia' || b.kind === 'cc' || (!b.kind && hash(Math.round(b.x), 17) < 0.07))) {
    const fx = b.x + b.w * 0.3;
    rect(dense(P.antenna, P.antenna[3]), fx, top - 10, 0.7, 10);
    rect(b.x > 1700 ? P.flagSF : P.flag, fx + 0.7, top - 10, 4.2, 2.4);
  }

  // keep the face inside a shaped outline
  if (outline) {
    p.ctx.save();
    p.ctx.beginPath();
    p.ctx.moveTo(outline[0] * p.kx + p.ox, outline[1] * p.ky + p.oy);
    for (let i = 2; i < outline.length; i += 2) p.ctx.lineTo(outline[i] * p.kx + p.ox, outline[i + 1] * p.ky + p.oy);
    p.ctx.closePath();
    p.ctx.clip();
  }
  const n = Math.round(b.x * 7 + b.h);
  const faceTop = b.crown === 'curve' ? top + 2 : top;
  if (b.back) {
    // the back row: floor lines by day, a scatter of dim lights at night
    for (let y = faceTop + 6, row = 0; y < SHORE - 4; y += 8, row++) {
      if (!night) {
        if (row % 2 === 0) rect(dense(body, body[3] + 0.06), b.x, y, b.w, 1);
        continue;
      }
      for (let x = b.x + 2.6, col = 0; x < b.x + b.w - 3; x += 5, col++) {
        if (hash(n * 13 + col, row) < 0.3) rect(dense(P.winWarm, 0.55), x, y, 3, 3.6);
      }
    }
  } else if (!night) {
    // by day: the face's own texture, the sunlit edge and shaded side, and a few lit offices
    const dark = (k: number, dd: number, m = facM) => dense(mix(colour, P.bldgDark, k), colour[3] + dd, m);
    if (fac === 'punched') {
      for (let y = faceTop + 6; y < SHORE - 6; y += 8) for (let x = b.x + 2.6; x < b.x + b.w - 3; x += 5) rect(dark(0.45, 0.2), x, y, 2.6, 3.6);
    } else if (fac === 'curtain') {
      for (let x = b.x + 4; x < b.x + b.w - 1; x += 5) rect(dense(mix(colour, P.winCool, 0.4), colour[3] - 0.12, GLASS), x, faceTop, 0.8, b.h);
      for (let y = faceTop + 5; y < SHORE - 2; y += 6) rect(dark(0.3, 0.16), b.x, y, b.w, 0.9);
    } else if (fac === 'banded') {
      for (let y = faceTop + 3; y < SHORE - 4; y += 8) rect(dark(0.45, 0.22), b.x + 1, y, b.w - 2, 3.8);
    } else {
      for (let x = b.x + 2; x < b.x + b.w - 1; x += 4) rect(dark(0.4, 0.2), x, faceTop + 2, 1.2, b.h - 2);
    }
    rect(dense(mix(colour, P.bldgDark, 0.35), colour[3] + 0.12), b.x + b.w - 3, faceTop, 3, b.h);
    rect(dense(mix(colour, P.winCool, 0.3), colour[3] - 0.08), b.x, faceTop, 1.4, b.h);
    if (b.office || (b.kind && b.kind !== 'far')) {
      for (let y = faceTop + 6, row = 0; y < SHORE - 6; y += 8, row++) {
        for (let x = b.x + 2.6, col = 0; x < b.x + b.w - 3; x += 5, col++) if (hash(n * 5 + col, row + 77) < 0.04) rect(P.winDay, x, y, 3, 3.6);
      }
    }
  } else {
    // by night: offices lit floor by floor, homes window by window
    const office = b.office || (!!b.kind && b.kind !== 'far');
    const lit = b.kind === 'td' ? 0.72 : b.kind === 'far' ? 0.3 : 0.52;
    const winW = fac === 'banded' ? 4.4 : fac === 'fins' ? 2.6 : 3.4;
    const glazed = b.kind === 'td' ? P.winTd : b.kind === 'rbc' ? P.winGold : P.winWarm;
    for (let y = faceTop + 6, row = 0; y < SHORE - 6; y += 8, row++) {
      const floorOn = office ? hash(n, row) < 0.58 : true;
      for (let x = b.x + 2.6, col = 0; x < b.x + b.w - 3.4; x += 5, col++) {
        const h = hash(n * 97 + col, row);
        const on = office ? (floorOn && h < 0.88) || h < 0.04 : h < lit;
        const ink = office ? (hash(col, row + n) < 0.45 && b.kind !== 'rbc' ? P.winCool : glazed) : hash(col, row + n) < 0.1 ? P.winCool : glazed;
        if (hash(row, n * 31 + col) < 0.05) scene.flicker.push({ x, y, ink, phase: h * 40 });
        else if (on) rect(ink, x, y, winW, 4);
      }
    }
  }
  if (outline) p.ctx.restore();
}

/** The skyline and the water (layer 1): hills, both rows of buildings, landmarks, both bridges, the seawall, piers, the lake. */
function paintSkyline(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather, scene: Scene) {
  const { rect, disc, poly, line } = p;
  const snowAt = (x: number) => localWeather(to, sf, x).snow;

  // far East Bay hills, then San Francisco's own, with houses stepping up them
  if (V.right > 1880) {
    const pts: number[] = [Math.max(1880, V.left), SHORE];
    for (let x = Math.max(1880, V.left); x <= V.right + 20; x += 10) pts.push(x, farHillY(x));
    pts.push(V.right + 20, SHORE);
    poly(P.hillFar, pts);
  }
  if (V.right > 1440 && V.left < 2000) {
    const pts: number[] = [1440, SHORE];
    for (let x = 1440; x <= 1995; x += 5) pts.push(x, hillY(x));
    pts.push(1995, SHORE);
    poly(P.hill, pts);
    for (let row = 0; row < 3; row++) {
      for (let x = 1462 + row * 3; x < 1790; x += 6) {
        const y = hillY(x) + 3 + row * 9;
        if (SHORE - y < 10 || hash(x, 2 + row) < 0.25) continue;
        const k = P.houses[Math.floor(hash(x, 9 + row) * P.houses.length)];
        const hw = 4 + hash(x, 4) * 2;
        rect(k, x, y, hw, 4);
        poly(dense(mix(k, P.bldgDark, 0.3), k[3] + 0.12), [x - 0.4, y, x + hw / 2, y - 2, x + hw + 0.4, y]);
        if (night ? hash(x, 5 + row) < 0.45 : hash(x, 5 + row) < 0.5) rect(night ? P.winWarm : dense(mix(k, P.bldgDark, 0.5), k[3] + 0.2), x + 1, y + 1, 1.6, 1.6);
      }
    }
    // Sutro Tower on Twin Peaks: legs that pinch in, three prongs that spread out
    const sx = 1625;
    const base = hillY(sx) + 2;
    const top = base - 104;
    const waist = base - 60;
    line(P.sutro, [sx - 12, base, sx - 3, waist, sx - 9, top], 1.6);
    line(P.sutro, [sx + 12, base, sx + 3, waist, sx + 9, top], 1.6);
    line(P.sutro, [sx, base, sx, top - 4], 1.6);
    for (const [dy, w] of [[8, 9], [22, 7], [40, 5]]) rect(P.sutro, sx - w, top + dy, w * 2, 1.6);
    for (let y = waist; y < base; y += 8) rect(dense(P.sutro, P.sutro[3] * 0.7), sx - 9 + (y - waist) / 8, y, 18 - (y - waist) / 4, 1);
    // Coit Tower on Telegraph Hill
    const cy = hillY(1738);
    rect(P.sfWarm, 1735, cy - 26, 6, 27);
    rect(P.sfWarm, 1734, cy - 29, 8, 3);
    for (let y = cy - 24; y < cy; y += 4) rect(dense(P.sfWarm, P.sfWarm[3] + 0.15), 1737, y, 1, 2);
  }

  // the hazy back row, then the front row
  for (const b of towersBack(V.left, V.right)) paintTower(p, b, P, night, snowAt, scene);
  for (const b of scene.towers) paintTower(p, b, P, night, snowAt, scene);

  // San Francisco's two: the Transamerica Pyramid and the Salesforce Tower
  if (V.right > 1760 && V.left < 1920) {
    const tx = 1800;
    poly(P.sfPale, [tx - 13, SHORE, tx - 1.5, SHORE - 142, tx + 1.5, SHORE - 142, tx + 13, SHORE]);
    poly(P.sfPale, [tx - 6, SHORE - 98, tx - 9, SHORE - 114, tx - 4, SHORE - 112]);
    poly(P.sfPale, [tx + 6, SHORE - 98, tx + 9, SHORE - 114, tx + 4, SHORE - 112]);
    rect(dense(P.sfPale, P.sfPale[3] + 0.1, STEEL), tx - 0.8, SHORE - 158, 1.6, 17);
    for (let y = SHORE - 130, r = 0; y < SHORE - 6; y += 8, r++) {
      const half = (13 * (SHORE - y)) / 142 - 2;
      for (let x = tx - half, c = 0; x < tx + half - 2; x += 4, c++) {
        if (!night) rect(dense(mix(P.sfPale, P.bldgDark, 0.4), P.sfPale[3] + 0.18, BLDG), x, y, 2.4, 3.6);
        else if (hash(r + 300, c) < 0.45) rect(P.winWarm, x, y, 2.4, 3.6);
      }
    }
    const sx = 1880;
    poly(P.sfPale, [sx - 14, SHORE, sx - 12, SHORE - 160, sx + 12, SHORE - 160, sx + 14, SHORE]);
    rect(P.salesCrown, sx - 12, SHORE - 172, 24, 12);
    disc(P.salesCrown, sx, SHORE - 172, 12, 8, Math.PI, 0);
    for (let x = sx - 9; x < sx + 10; x += 3) rect(dense(P.sfPale, P.sfPale[3] + 0.15, STEEL), x, SHORE - 178, 0.8, 18);
    for (let y = SHORE - 152, r = 0; y < SHORE - 6; y += 8, r++) {
      if (!night) {
        rect(dense(mix(P.sfPale, P.bldgDark, 0.3), P.sfPale[3] + 0.16, GLASS), sx - 13, y + 5, 26, 0.9);
        continue;
      }
      for (let x = sx - 10, c = 0; x < sx + 10; x += 5, c++) if (hash(r + 500, c) < 0.5) rect(hash(c, r) < 0.5 ? P.winCool : P.winWarm, x, y, 3.4, 4);
    }
    for (let x = sx - 10; x < sx + 11; x += 5) rect(dense(mix(P.sfPale, P.winCool, 0.4), P.sfPale[3] - 0.12, GLASS), x, SHORE - 158, 0.8, 152);
    if (snowAt(sx) > 0.25) disc(P.snowCap, sx, SHORE - 176, 10, 3, Math.PI, 0);
  }

  // Rogers Centre, the dome at the tower's foot, its roof in ribs and panels
  const [rx, ry] = [612, SHORE - 10];
  rect(P.domeBase, rx - 64, ry, 128, 10);
  rect(P.domeBand, rx - 64, ry + 2, 128, 2);
  for (let x = rx - 60; x < rx + 60; x += 6) rect(dense(P.domeBase, P.domeBase[3] + 0.15), x, ry + 4, 1, 6);
  if (night) disc(mix(P.sky[3][1], P.domeBand, 0.12, SKY), rx, ry - 6, 92, 58, Math.PI, 0);
  disc(snowAt(rx) > 0.25 ? mix(P.dome, P.snowCap, 0.6) : P.dome, rx, ry, 64, 38, Math.PI, 0);
  p.ctx.strokeStyle = p.css(P.rib);
  p.ctx.lineWidth = Math.max(1, 1.2 * V.kx);
  for (let i = 1; i <= 6; i++) {
    p.ctx.beginPath();
    p.ctx.ellipse(rx * V.kx + V.ox, ry * V.ky + V.oy, 64 * (i / 6) * V.kx, 38 * V.ky, 0, Math.PI, 0);
    p.ctx.stroke();
  }

  // the CN Tower: splayed legs, a tapering shaft, the main pod in bands, the SkyPod, the antenna
  const cx = 702;
  poly(P.cn, [cx - 20, SHORE, cx - 7, SHORE - 50, cx - 4, 334, cx + 4, 334, cx + 7, SHORE - 50, cx + 20, SHORE]);
  rect(dense(P.cn, P.cn[3] + 0.15), cx - 0.6, 340, 1.2, SHORE - 345);
  poly(P.cn, [cx - 9, 334, cx - 21, 324, cx + 21, 324, cx + 9, 334]);
  rect(dense(P.cn, P.cn[3] + 0.12), cx - 21, 322, 42, 1.4);
  rect(P.cnGlass, cx - 22, 314, 44, 8);
  for (let x = cx - 20; x < cx + 20; x += 4) rect(dense(P.cn, P.cn[3], BLDG), x, 314, 0.8, 8);
  rect(dense(P.cn, P.cn[3] + 0.1), cx - 22, 312, 44, 2);
  poly(P.cn, [cx - 21, 312, cx - 12, 304, cx + 12, 304, cx + 21, 312]);
  rect(P.cn, cx - 3, 268, 6, 37);
  rect(P.cn, cx - 7, 262, 14, 7);
  rect(P.cnGlass, cx - 6, 264, 12, 2.5);
  rect(dense(P.cn, P.cn[3] + 0.1), cx - 8, 268, 16, 1.2);
  rect(P.antenna, cx - 1.8, 236, 3.6, 28);
  rect(P.antenna, cx - 1.1, 214, 2.2, 24);
  for (const y of [244, 228]) rect(P.antenna, cx - 2.6, y, 5.2, 1);

  // the Gardiner, running along Toronto's waterfront on its columns, and a row of trees in front
  if (V.left < GARDINER.end) {
    const gx0 = V.left - 10;
    const gx1 = Math.min(V.right, GARDINER.end);
    for (let x = Math.ceil(gx0 / 22) * 22; x < gx1; x += 22) rect(dense(P.road, P.road[3] * 0.8, STEEL), x, GARDINER.y + 3, 1.6, SHORE - GARDINER.y - 3);
    rect(P.road, gx0, GARDINER.y, gx1 - gx0, 3.2);
    for (let x = Math.ceil(gx0 / 9) * 9; x < gx1; x += 9) {
      if (hash(x, 13) < 0.3) continue;
      const r = 3 + hash(x, 14) * 3.5;
      disc(P.tree, x, SHORE - r * 0.9, r, r * 0.85);
      disc(P.treeLit, x - r * 0.3, SHORE - r * 1.2, r * 0.5, r * 0.4);
    }
  }

  // the water, paler toward the far shore
  const lake = p.ctx.createLinearGradient(0, SHORE * V.ky + V.oy, 0, 590 * V.ky + V.oy);
  lake.addColorStop(0, p.css(P.waterFar));
  lake.addColorStop(1, p.css(P.waterNear));
  p.ctx.fillStyle = lake;
  const lx0 = Math.floor(V.left * V.kx + V.ox) - 2;
  p.ctx.fillRect(lx0, Math.round(SHORE * V.ky + V.oy), Math.ceil(V.right * V.kx + V.ox) - lx0 + 4, Math.ceil(200 * V.ky));

  // Queens Quay: a street along the water, a low-rise row of shops and flats, a few trees
  if (V.left < 1150) {
    const a = V.left - 10;
    const b = Math.min(V.right, 1150);
    const rnd = seeded(Math.floor(a / 300) + 404);
    for (let x = Math.floor(a / 300) * 300; x < b; ) {
      const w = 10 + Math.round(rnd() * 12);
      const h = 6 + Math.round(rnd() * 7);
      const k = P.mats[Math.floor(rnd() * P.mats.length)];
      const body = dense(k, k[3], BLDG);
      const shop = P.shops[Math.floor(rnd() * P.shops.length)];
      const base = SHORE - 5;
      if (x + w > a) {
        rect(body, x, base - h, w, h);
        if (!night) rect(dense(mix(k, P.bldgDark, 0.35), k[3] + 0.14), x + w - 1.5, base - h, 1.5, h);
        for (let wy = base - h + 2; wy < base - 4; wy += 3.4) {
          for (let wx = x + 1.5; wx < x + w - 2; wx += 3.2) {
            if (night ? hash(Math.round(wx * 3), Math.round(wy)) < 0.55 : true) rect(night ? P.winWarm : dense(mix(k, P.bldgDark, 0.45), k[3] + 0.2), wx, wy, 1.8, 1.6);
          }
        }
        // the shop front: an awning by day, a soft glow after dark
        if (night) rect(hash(x, 9) < 0.75 ? shop : dense(shop, 0.3), x + 1, base - 2.6, w - 2, 2.2);
        else rect(shop, x + 1, base - 3.4, w - 2, 1.1);
      }
      x += w + Math.round(rnd() * 2);
    }
    rect(P.street, a, SHORE - 5, b - a, 3.4);
    for (let x = Math.ceil(a / 8) * 8; x < b; x += 8) rect(dense(P.street, P.street[3] * 0.6), x, SHORE - 3.5, 3, 0.6);
    for (let x = Math.ceil(a / 26) * 26 + 13; x < b; x += 26) {
      if (hash(x, 19) < 0.35) continue;
      rect(P.trunk, x - 0.5, SHORE - 9, 1, 4);
      disc(P.tree, x, SHORE - 11, 3.6, 3);
      disc(P.treeLit, x - 1, SHORE - 12, 1.8, 1.4);
    }
  }

  // the seawall: dressed stone along both waterfronts, with its joints and a lamp every few yards at night
  for (const [a, b] of [[V.left - 10, Math.min(V.right, 1150)], [Math.max(V.left, 1740), Math.min(V.right, 1995)]]) {
    if (b <= a) continue;
    rect(P.stone, a, SHORE - 1.5, b - a, 4.5);
    rect(P.stoneDark, a, SHORE + 2.2, b - a, 1.2);
    for (let x = Math.ceil(a / 7) * 7; x < b; x += 7) rect(P.stoneDark, x, SHORE - 1.5, 0.7, 3.6);
    if (night) for (let x = Math.ceil(a / 11) * 11; x < b; x += 11) rect(P.seawall, x, SHORE - 3, 2.6, 2.6);
  }

  // piers: Toronto's slips, and the Embarcadero's sheds with the Ferry Building's clock tower
  for (const x of [880, 960, 1040, 1100]) {
    rect(P.pier, x, SHORE + 2, 30, 3);
    for (let px = x + 2; px < x + 30; px += 6) rect(dense(P.pier, P.pier[3] + 0.15, STEEL), px, SHORE + 5, 1, 4);
  }
  if (V.right > 1740 && V.left < 1990) {
    for (let x = 1748; x < 1935; x += 26) {
      rect(P.pier, x, SHORE - 7, 22, 7);
      poly(dense(P.pier, P.pier[3] + 0.1), [x - 0.5, SHORE - 7, x + 11, SHORE - 10, x + 22.5, SHORE - 7]);
      for (let ax = x + 2; ax < x + 20; ax += 4) rect(night ? P.winWarm : dense(P.pier, P.pier[3] + 0.2), ax, SHORE - 5, 2, 2.5);
    }
    rect(P.ferryBldg, 1932, SHORE - 10, 44, 10);
    for (let ax = 1934; ax < 1975; ax += 4) rect(night ? P.winWarm : dense(P.ferryBldg, P.ferryBldg[3] + 0.18), ax, SHORE - 8, 2, 3);
    rect(P.ferryBldg, 1951, SHORE - 44, 7, 34);
    for (let y = SHORE - 40; y < SHORE - 12; y += 6) rect(dense(P.ferryBldg, P.ferryBldg[3] + 0.2), 1953, y, 3, 2);
    poly(P.ferryBldg, [1950, SHORE - 44, 1954.5, SHORE - 54, 1959, SHORE - 44]);
    rect(dense(P.antenna, P.antenna[3]), 1954.2, SHORE - 62, 0.6, 8);
    rect(P.flagSF, 1954.8, SHORE - 62, 4, 2.2);
    disc(night ? P.winCool : dense(P.ferryBldg, P.ferryBldg[3] + 0.25), 1954.5, SHORE - 36, 2, 2);
  }

  // the Golden Gate: two towers with their portal struts, main cables and suspenders, the deck
  if (V.right > GG.a - 20 && V.left < GG.b + 20) {
    const cab = GG.top + 4;
    rect(P.ggbDeck, GG.a - 12, GG.deck, GG.b - GG.a + 24, 4);
    for (let x = GG.a - 10; x < GG.b + 10; x += 6) rect(dense(P.ggbDeck, P.ggbDeck[3] * 0.7, STEEL), x, GG.deck + 4, 1, 2.4);
    line(P.ggbCable, cable(GG.t1, cab, GG.t2, cab, GG.deck - 8 - cab), 1.4);
    line(P.ggbCable, cable(GG.a, GG.deck, GG.t1, cab, 10), 1.4);
    line(P.ggbCable, cable(GG.t2, cab, GG.b, GG.deck, 10), 1.4);
    for (let x = GG.t1 + 5; x < GG.t2 - 2; x += 5) {
      const u = (x - GG.t1) / (GG.t2 - GG.t1);
      const y = cab + (GG.deck - 8 - cab) * 4 * u * (1 - u);
      rect(dense(P.ggbCable, P.ggbCable[3] * 0.55), x, y, 0.7, GG.deck - y);
    }
    for (const [x0, x1] of [[GG.a, GG.t1], [GG.t2, GG.b]]) {
      for (let x = x0 + 5; x < x1 - 2; x += 5) {
        const u = (x - x0) / (x1 - x0);
        const y = x0 === GG.a ? GG.deck + (cab - GG.deck) * u + 40 * u * (1 - u) : cab + (GG.deck - cab) * u + 40 * u * (1 - u);
        rect(dense(P.ggbCable, P.ggbCable[3] * 0.55), x, y, 0.7, Math.max(0, GG.deck - y));
      }
    }
    for (const tx of [GG.t1, GG.t2]) {
      rect(P.ggb, tx - 6, GG.top, 3.2, SHORE - GG.top);
      rect(P.ggb, tx + 2.8, GG.top, 3.2, SHORE - GG.top);
      // the art-deco recesses down each leg, and the steps at the top
      for (const lx of [tx - 4.8, tx + 4]) rect(dense(mix(P.ggb, P.bldgDark, 0.35), P.ggb[3] + 0.1), lx, GG.top + 4, 0.7, SHORE - GG.top - 10);
      rect(P.ggb, tx - 5.2, GG.top - 3, 10.4, 3);
      rect(P.ggb, tx - 4.2, GG.top - 5, 8.4, 2);
      for (const y of [GG.top, GG.top + 22, GG.top + 44, GG.top + 66]) rect(P.ggb, tx - 6, y, 12, 2.4);
      rect(P.domeBase, tx - 8, SHORE - 5, 16, 5);
    }
    if (night) {
      for (let x = GG.a; x < GG.b; x += 9) rect(dense(P.winWarm, 0.8, LIGHT), x, GG.deck - 1.6, 2.4, 2);
      const main = cable(GG.t1, cab, GG.t2, cab, GG.deck - 8 - cab);
      for (let i = 2; i < main.length - 2; i += 4) rect(dense(P.winWarm, 0.72, LIGHT), main[i], main[i + 1], 1.4, 1.4);
    }
  }

  // the Bay Bridge: the western suspension spans, Yerba Buena, the white self-anchored tower, the long trestle
  if (V.right > BAY.from && V.left < BAY.to) {
    const deckAt = (x: number) => BAY.deck + clamp01((x - 2560) / 200) * 10;
    for (let x = BAY.from; x < BAY.to; x += 10) rect(dense(P.bay, P.bay[3], BLDG), x, deckAt(x), 10.5, 3);
    for (let x = 2400; x < BAY.to; x += 24) rect(dense(P.bay, P.bay[3] * 0.8, STEEL), x, deckAt(x) + 3, 1.4, SHORE - deckAt(x) - 3);
    const [a, b, c, d] = BAY.towers;
    const top = 384;
    const low = BAY.deck - 2;
    const spans: [number, number, number, number, number][] = [
      [BAY.from, low, a, top, 8], [a, top, b, top, 40], [b, top, 2185, low, 8],
      [2185, low, c, top, 8], [c, top, d, top, 40], [d, top, 2380, low, 8],
    ];
    for (const [x0, y0, x1, y1, sag] of spans) {
      const pts = cable(x0, y0, x1, y1, sag);
      line(P.bay, pts, 1.1);
      if (night) for (let i = 0; i < pts.length; i += 2) rect(P.bayLight, pts[i], pts[i + 1], 1.6, 1.6);
    }
    for (const tx of BAY.towers) {
      rect(P.bay, tx - 3, top, 2.4, SHORE - top);
      rect(P.bay, tx + 1, top, 2.4, SHORE - top);
      for (const y of [top, top + 26, top + 50]) rect(P.bay, tx - 3, y, 6.4, 1.8);
    }
    rect(P.domeBase, 2178, BAY.deck - 10, 14, SHORE - BAY.deck + 10);
    const yb: number[] = [2380, SHORE];
    for (let x = 2380; x <= 2480; x += 5) yb.push(x, SHORE - 38 * Math.sin(((x - 2380) / 100) * Math.PI));
    poly(P.hill, yb);
    for (let x = 2390; x < 2470; x += 8) disc(P.tree, x, SHORE - 38 * Math.sin(((x - 2380) / 100) * Math.PI) + 3, 4, 3);
    const st = BAY.selfTower;
    rect(mix(P.bay, P.cloud, 0.4), st - 2, 392, 4, SHORE - 392);
    for (const dx of [-60, -40, -20, 20, 40, 60]) line(P.bay, [st, 396, st + dx, deckAt(st + dx)], 0.8);
  }
}

/** The Island path's top edge, a little way in from the shore. */
const pathY = (x: number) => islandY(x) + 13;

/**
 * The Island (layer 2): a rocky lip, grass (or snow), a path with benches and
 * short lamps, and trees — round ones and a few conifers, lit from the left.
 */
function paintIsland(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather) {
  const { rect, disc, poly } = p;
  const STRIP = 20;
  for (let x0 = Math.floor(V.left / STRIP) * STRIP - STRIP; x0 < V.right + STRIP; x0 += STRIP) {
    const snow = smooth((localWeather(to, sf, x0 + STRIP / 2).snow - 0.15) / 0.35);
    const band = (k: Ink, y0: (x: number) => number, y1: (x: number) => number) => {
      const pts: number[] = [];
      for (let x = x0; x <= x0 + STRIP + 1; x += 5) pts.push(x, y0(x));
      for (let x = x0 + STRIP + 1; x >= x0; x -= 5) pts.push(x, y1(x));
      poly(k, pts);
    };
    band(snow > 0.5 ? mix(P.sand, P.snowGround, snow, CLOUD) : P.sand, (x) => islandY(x) - 3, () => 760);
    band(snow > 0.5 ? mix(P.grass, P.snowGround, snow, CLOUD) : mix(P.grass, P.snowGround, snow * 0.6), (x) => islandY(x), () => 760);
    band(snow > 0.5 ? mix(P.path, P.snowGround, 0.4, PATH) : P.path, pathY, (x) => pathY(x) + 5);
    if (snow > 0.5) continue;
    const tufts = seeded(x0 + 23);
    for (let i = 0; i < 4; i++) {
      const x = x0 + tufts() * STRIP;
      const below = tufts() < 0.5;
      rect(P.grassDark, x, below ? pathY(x) + 8 + tufts() * 30 : islandY(x) + 3 + tufts() * 7, 3 + tufts() * 5, 1.6);
    }
  }
  // rocks along the waterline
  for (let x = Math.floor(V.left / 6) * 6; x < V.right + 6; x += 6) {
    const h = hash(x, 91);
    if (h < 0.35) continue;
    disc(h < 0.7 ? P.stone : P.stoneDark, x + h * 3, islandY(x) - 1.6, 1.4 + h * 2, 1 + h * 1.2);
  }
  // trees: round and lit from the upper left, with a few conifers
  for (let x = Math.floor(V.left / 140) * 140 + 70; x < V.right + 60; x += 140) {
    const h = hash(x, 61);
    if (h < 0.3) continue;
    const tx = x + (hash(x, 63) - 0.5) * 50;
    const base = islandY(tx) + 9;
    const s = 0.8 + hash(x, 64) * 0.5;
    if (hash(x, 62) < 0.3) {
      rect(P.trunk, tx - 0.8, base - 6 * s, 1.6, 6 * s);
      for (let i = 0; i < 3; i++) {
        const y = base - 6 * s - i * 7 * s;
        poly(i === 0 ? P.treeShade : P.tree, [tx - (9 - i * 2.5) * s, y, tx, y - 11 * s, tx + (9 - i * 2.5) * s, y]);
        poly(P.treeLit, [tx - (6 - i * 2) * s, y - 2 * s, tx - 0.5, y - 10 * s, tx - 0.5, y - 2 * s]);
      }
    } else {
      rect(P.trunk, tx - 1, base - 14 * s, 2, 14 * s);
      const blobs: [number, number, number][] = [[-7, -18, 8], [6, -19, 9], [0, -26, 8], [-10, -12, 6], [10, -12, 6]];
      for (const [dx, dy, r] of blobs) disc(P.treeShade, tx + (dx + 1.5) * s, base + (dy + 1.5) * s, r * s, r * 0.9 * s);
      for (const [dx, dy, r] of blobs) disc(P.tree, tx + dx * s, base + dy * s, r * 0.9 * s, r * 0.8 * s);
      for (const [dx, dy, r] of blobs) disc(P.treeLit, tx + (dx - 2) * s, base + (dy - 3) * s, r * 0.5 * s, r * 0.4 * s);
    }
  }
  // benches along the path
  for (let x = Math.floor(V.left / 97) * 97 + 30; x < V.right + 20; x += 97) {
    if (hash(x, 66) < 0.45) continue;
    const y = pathY(x);
    rect(P.bench, x - 4, y - 2.6, 8, 1.1);
    rect(P.bench, x - 4, y - 5, 8, 1);
    rect(P.bench, x - 3.6, y - 1.6, 0.8, 1.8);
    rect(P.bench, x + 2.8, y - 1.6, 0.8, 1.8);
  }
  // short lamps, lit heads
  for (let x = Math.floor(V.left / LAMP_GAP) * LAMP_GAP + 40; x < V.right + 20; x += LAMP_GAP) {
    const y = pathY(x);
    if (night) disc(mix(P.path, P.lamp, 0.16, PATH), x, y + 3, 16, 3);
    rect(P.post, x - 0.7, y - 11, 1.4, 12);
    rect(P.post, x - 1.8, y - 12, 3.6, 1);
    disc(P.lamp, x, y - 13.2, 2);
  }
}

/** The water's moving parts: flickering windows, ripples, reflections, boats, the ferry. */
function paintWater(p: Pen, V: View, P: Palette, night: boolean, t: number, to: Weather, sf: Weather, scene: Scene) {
  const { rect, poly, line } = p;
  for (const f of scene.flicker) if (Math.sin(t / 2600 + f.phase) > 0.2) rect(f.ink, f.x, f.y, 3.4, 4);

  const width = V.right - V.left;
  const rnd = seeded(7);
  const n = Math.ceil(width / 26);
  for (let i = 0; i < n; i++) {
    const y = SHORE + 6 + rnd() * 92;
    const x = V.left + ((rnd() * (width + 120) + t / 260) % (width + 120)) - 60;
    const w = localWeather(to, sf, x);
    rect(w.rain > 0.1 ? mix(P.ripple, P.wake, 0.3) : P.ripple, x, y, (30 + rnd() * 70) * (1 - w.rain * 0.5), 1.4);
  }

  // reflections: the skyline upside down in the water, broken by the ripples
  const shimmer = Math.floor(t / 450);
  const reflect = (x: number, k: Ink, reach: number, w: number) => {
    for (let y = SHORE + 5; y < SHORE + reach; y += night ? 3.5 : 4.5) {
      const h = hash(Math.round(x) * 7 + shimmer, Math.round(y));
      if (h < 0.35) continue;
      const fade = 1 - (y - SHORE) / reach;
      const wob = Math.sin(y * 0.35 + t / 700) * 1.4;
      rect(dense(k, k[3] * (0.4 + fade * 0.6)), x + wob - w * h * 0.5, y, w * (0.5 + h), 1.8);
    }
  };
  for (const b of scene.towers) {
    const core = b.x > 400 && b.x < 2100;
    const reach = Math.min(90, 26 + b.h * 0.4);
    if (night) {
      for (let x = b.x + 3; x < b.x + b.w - 2; x += 6) {
        if (hash(Math.round(b.x), Math.round(x)) < (core ? 0.6 : 0.2)) reflect(x, P.streak, reach, 1.6);
      }
    } else if (core || hash(Math.round(b.x), 3) < 0.4) {
      const k = dense(mix(towerColour(b, P), P.waterFar, 0.45), 0.34, STREAK);
      for (let x = b.x + 2; x < b.x + b.w - 1; x += 7) reflect(x, k, reach, 3.2);
    }
  }
  const glint = (x: number, k: Ink, reach: number, w: number) => reflect(x, night ? k : dense(mix(k, P.waterFar, 0.4), 0.36, STREAK), reach, w);
  glint(702, night ? P.streak : P.cn, 80, 3);
  glint(612, dense(P.domeBand, 0.4, STREAK), 40, 6);
  for (const x of [GG.t1, GG.t2]) glint(x, dense(P.ggb, 0.55, STREAK), 64, 2.2);
  glint(1880, night ? P.winCool : P.sfPale, 70, 3);
  if (night) {
    for (let x = GG.a + 20; x < GG.b; x += 40) reflect(x, dense(P.winWarm, 0.6, STREAK), 40, 1.4);
    for (let x = BAY.from + 20; x < 2380; x += 36) reflect(x, dense(P.bayLight, 0.6, STREAK), 40, 1.4);
  }

  // sailboats: a pointed hull with a stripe, a cabin, main and jib
  const boats = Math.ceil(width / 300) + 3;
  for (let i = 0; i < boats; i++) {
    const dir = hash(i, 71) < 0.5 ? -1 : 1;
    const speed = 2 + hash(i, 72) * 3;
    const bx = V.left + ((((hash(i, 73) * (width + 300) + dir * (t / 1000) * speed) % (width + 300)) + width + 300) % (width + 300)) - 150;
    const by = SHORE + 16 + hash(i, 74) * 44;
    const s = 0.7 + (by - SHORE) / 90;
    poly(P.hull, [bx - dir * 8 * s, by - 3 * s, bx + dir * 9 * s, by - 3 * s, bx + dir * 6 * s, by, bx - dir * 6 * s, by]);
    rect(P.hullStripe, bx - 7 * s, by - 2.4 * s, 14 * s, 0.8 * s);
    rect(P.cabin, bx - dir * 4 * s - 2 * s, by - 5 * s, 5 * s, 2 * s);
    line(P.mastLight, [bx, by - 3 * s, bx, by - 24 * s], 0.8);
    poly(P.sail, [bx - dir * 1, by - 23 * s, bx - dir * 1, by - 5 * s, bx - dir * 11 * s, by - 5 * s]);
    poly(P.sailLit, [bx + dir * 1, by - 21 * s, bx + dir * 1, by - 5 * s, bx + dir * 8 * s, by - 5 * s]);
    for (let k = 1; k < 4; k++) rect(P.wake, bx - dir * (8 + k * 6) * s, by - 0.6 + (k % 2), 4 * s, 1);
    if (night) rect(P.mastLight, bx - 0.8, by - 25 * s, 1.6, 1.6);
  }
  // the CN Tower lit in colour at night, drifting slowly from one to the next
  if (night) {
    const cyc = (t / 40000) % P.cnGlow.length;
    const i0 = Math.floor(cyc);
    const a = P.cnGlow[i0];
    const b = P.cnGlow[(i0 + 1) % P.cnGlow.length];
    const k = smooth((cyc - i0 - 0.7) / 0.3);
    const rgb = [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * k));
    const glow = (d: number, m: number): Ink => [rgb[0], rgb[1], rgb[2], d, m];
    rect(glow(0.5, STEEL), 700.6, 336, 2.8, SHORE - 386);
    rect(glow(0.72, WIN), 681, 321.6, 42, 1.6);
    rect(glow(0.6, WIN), 680, 311.6, 44, 1.6);
    rect(glow(0.55, WIN), 694, 268.4, 16, 1.2);
    rect(glow(0.42, STEEL), 701, 240, 2, 22);
  }
  // the 509 streetcar along Queens Quay, both ways
  if (V.left < 1150) {
    const a = Math.max(V.left - 20, 160);
    const len = 1140 - a;
    if (len > 60) {
      for (const [dir, off] of [[1, 0], [-1, 0.5]] as const) {
        const u = ((t / 1000) * 7) / len + off;
        const ping = u % 2 < 1 ? u % 1 : 1 - (u % 1);
        const sx = a + (dir > 0 ? ping : 1 - ping) * len;
        const y = SHORE - 5;
        rect(P.streetcar, sx - 11, y - 6, 22, 5);
        rect(dense(mix(P.streetcar, P.bldgDark, 0.3), P.streetcar[3]), sx - 11, y - 1.6, 22, 0.9);
        for (let wx = sx - 9.5; wx < sx + 9; wx += 3.4) rect(P.streetcarWin, wx, y - 5, 2.2, 1.8);
        line(P.post, [sx - 2, y - 6, sx + 1, y - 10], 0.5);
      }
    }
  }
  // a seaplane coming in to land off the Island, now and then, by day
  if (!night) {
    const cyc = (t / 1000) % 80;
    if (cyc < 40) {
      const land = Math.min(1, cyc / 24);
      const sx = 330 + land * 230 + Math.max(0, cyc - 24) * 3;
      const sy = cyc < 24 ? SHORE - 90 + 98 * smooth(land) : SHORE + 8;
      rect(P.plane, sx - 7, sy - 2.4, 14, 2.4);
      rect(P.plane, sx - 2.5, sy - 3.8, 8, 1);
      poly(P.plane, [sx - 7, sy - 2.4, sx - 9, sy - 6, sx - 6, sy - 2.4]);
      rect(P.hull, sx - 6, sy + 1.2, 12, 0.9);
      rect(P.hull, sx - 3, sy, 0.6, 1.2);
      rect(P.hull, sx + 3, sy, 0.6, 1.2);
      if (cyc > 24) for (let k = 1; k < 4; k++) rect(P.wake, sx - 8 - k * 6, sy + 1.6 + (k % 2), 4, 1);
    }
  }
  // a tug working along Toronto's slips
  if (V.left < 1150) {
    const tx = 1000 + Math.sin(t / 40000) * 120;
    const ty = SHORE + 12;
    poly(P.hull, [tx - 8, ty - 3, tx + 9, ty - 3, tx + 7, ty, tx - 7, ty]);
    rect(P.hullStripe, tx - 7, ty - 2.6, 14, 0.8);
    rect(P.cabin, tx - 3, ty - 7, 7, 4);
    rect(P.ferryWin, tx - 2, ty - 6, 5, 1.4);
    rect(P.hullStripe, tx - 1, ty - 11, 2, 4);
  }
  // a container ship moving slowly out past the Bay Bridge
  if (V.right > 1500) {
    const cx = 1500 + (((t / 1000) * 1.5) % 1400);
    const cy = SHORE + 9;
    poly(P.cargoHull, [cx - 36, cy - 4, cx + 38, cy - 4, cx + 32, cy, cx - 34, cy]);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) rect(P.cargo[(i * 3 + j) % P.cargo.length], cx - 28 + i * 9, cy - 7 - j * 3, 8, 2.6);
    rect(P.cabin, cx - 36, cy - 12, 6, 8);
    rect(P.ferryWin, cx - 35, cy - 11, 4, 1.2);
  }
  // a motor launch with a wake
  const lx = V.left + ((((t / 1000) * 16 + 300) % (width + 300)) - 150);
  const ly = SHORE + 30;
  for (let i = 1; i < 6; i++) rect(P.wake, lx - 8 - i * 9, ly - 1 + (i % 2), 6 + i * 2, 1.2);
  poly(P.hull, [lx - 8, ly - 3, lx + 9, ly - 3, lx + 7, ly, lx - 7, ly]);
  rect(P.cabin, lx - 3, ly - 6, 7, 3);
  if (night) rect(P.ferryWin, lx - 2, ly - 5.5, 5, 2);

  // the Island ferry: two decks of windows, a wheelhouse, a flagstaff
  const fx = V.left + (((t / 1000) * 9 + 900) % (width + 320)) - 160;
  const fy = 542;
  for (let i = 1; i < 5; i++) rect(P.wake, fx - 8 - i * 14, fy - 1 + (i % 2), 10 + i * 2, 1.4);
  poly(P.hull, [fx - 28, fy - 6, fx + 30, fy - 6, fx + 24, fy, fx - 24, fy]);
  rect(P.hullStripe, fx - 26, fy - 4.6, 52, 1);
  rect(P.cabin, fx - 20, fy - 12, 40, 6);
  for (let x = fx - 18; x < fx + 19; x += 4) rect(P.ferryWin, x, fy - 10.6, 2.2, 2.4);
  rect(P.cabin, fx - 10, fy - 17, 22, 5);
  for (let x = fx - 8; x < fx + 11; x += 4) rect(P.ferryWin, x, fy - 15.8, 2.2, 2.2);
  rect(P.cabin, fx + 4, fy - 21, 7, 4);
  rect(P.ferryWin, fx + 5, fy - 20, 5, 1.4);
  line(P.mastLight, [fx - 16, fy - 12, fx - 16, fy - 22], 0.6);
}

/**
 * Single characters set over the scene, in scene units: birds, aviation
 * lights, the night plane, cars on the Gardiner, people on the Island path.
 */
type Sprite = { x: number; y: number; ch: string; rgb: RGB };

function sprites(t: number, V: View, P: Palette, night: boolean, to: Weather, towers: Tower[] = []): Sprite[] {
  const out: Sprite[] = [];
  const skyH = SHORE - V.top;
  const span = V.right - V.left;
  const blink = (period: number, on: number, off = 0) => (t + off) % period < on;
  const wrap = (v: number, m: number) => ((v % m) + m) % m;
  if (night) {
    const red = (x: number, y: number, on: boolean) => out.push({ x, y, ch: on ? '*' : '·', rgb: on ? P.red : [120, 52, 56] });
    red(702, 214, blink(1600, 700));
    out.push({ x: 702, y: 262, ch: '·', rgb: [190, 76, 70] });
    red(GG.t1, GG.top - 2, blink(2000, 800, 300));
    red(GG.t2, GG.top - 2, blink(2000, 800, 300));
    red(1625, hillY(1625) - 108, blink(1800, 700, 900));
    red(1880, SHORE - 181, blink(2200, 600, 500));
    // a late flight crossing high, blinking
    const px = V.right + 120 - (((t / 1000) * 22) % (span + 400));
    const py = V.top + skyH * 0.3 + (V.right - px) * 0.03;
    out.push({ x: px, y: py, ch: '-', rgb: [190, 196, 214] });
    if (t % 1200 < 300) out.push({ x: px + 6, y: py, ch: '·', rgb: P.red });
    if ((t + 600) % 1200 < 200) out.push({ x: px - 6, y: py, ch: '·', rgb: [230, 232, 240] });
    // a helicopter working slowly over downtown Toronto
    const hc = (t / 1000) % 70;
    if (hc < 50) {
      const hx = 1120 - hc * 13;
      const hy = SHORE - 210 + Math.sin(t / 3000) * 8;
      out.push({ x: hx, y: hy, ch: '=', rgb: [150, 156, 178] });
      out.push({ x: hx, y: hy - 4, ch: Math.floor(t / 120) % 2 ? '-' : '~', rgb: [120, 126, 150] });
      if (t % 1000 < 250) out.push({ x: hx + 6, y: hy, ch: '·', rgb: P.red });
      if ((t + 500) % 1500 < 200) out.push({ x: hx - 6, y: hy, ch: '·', rgb: P.heli });
    }
  } else {
    // sun glints running down the glass towers
    for (const b of towers) {
      if (b.back || facadeOf(b, P) !== 'curtain' || b.h < 60) continue;
      const ph = hash(Math.round(b.x), 41) * 6.28;
      const s = Math.sin(t / 2300 + ph);
      if (s < 0.82) continue;
      const gy = SHORE - b.h + 10 + ((t / 60 + ph * 40) % Math.max(10, b.h - 20));
      out.push({ x: b.x + b.w - 4, y: gy, ch: s > 0.95 ? '*' : '+', rgb: P.glint });
    }
  }
  // cars and bikes on Queens Quay
  if (V.left < 1150) {
    const road = Math.min(V.right, 1150) - V.left + 40;
    const n = Math.ceil(road / 55);
    for (let i = 0; i < n; i++) {
      const east = i % 2 === 0;
      const bike = hash(i, 92) < 0.3;
      const v = bike ? 9 : 18 + hash(i, 91) * 8;
      const x = V.left - 20 + wrap(hash(i, 93) * road + (east ? 1 : -1) * (t / 1000) * v, road);
      out.push({ x, y: SHORE - 3.4, ch: bike ? 'ò' : night ? '·' : '-', rgb: bike ? P.people[i % P.people.length] : night ? (east ? P.car : P.tail) : P.car });
    }
  }
  if (!night && to.rain + to.snow + to.storm + to.fog < 0.1) {
    // skeins of gulls heading west
    for (const [g, gy, gs] of [[0, 0.62, 12], [1, 0.42, 9], [2, 0.78, 15]] as const) {
      const bx = V.right + 200 - (((t / 1000) * gs + hash(g, 1) * (span + 400)) % (span + 400));
      for (const [dx, dy, ph] of [[0, 0, 0], [14, 7, 1], [26, -3, 2], [40, 9, 3], [54, 2, 4]].slice(0, 3 + g)) {
        const flap = Math.floor(t / 350 + ph + g) % 3;
        out.push({ x: bx + dx, y: V.top + skyH * gy + dy + Math.sin(t / 1500 + ph) * 3, ch: flap === 0 ? '-' : 'v', rgb: P.bird });
      }
    }
    // a V of geese every minute and a half
    const cyc = t % 90000;
    if (cyc < 60000) {
      const gx = V.left - 80 + (cyc / 60000) * (span + 160);
      const gy = V.top + skyH * 0.5;
      for (let i = -4; i <= 4; i++) {
        const flap = Math.floor(t / 420 + i) % 2;
        out.push({ x: gx - Math.abs(i) * 9, y: gy + i * 5, ch: flap ? 'v' : '^', rgb: P.bird });
      }
    }
    // swallows darting low over the water
    for (let i = 0; i < 3; i++) {
      const sx = V.left + wrap(hash(i, 21) * span + (t / 1000) * (30 + i * 7), span);
      out.push({ x: sx, y: SHORE + 20 + Math.sin(t / 380 + i * 2) * 12, ch: Math.floor(t / 200 + i) % 2 ? 'v' : '·', rgb: P.bird });
    }
  }
  // cars on the Gardiner, east and west
  if (V.left < GARDINER.end) {
    const road = Math.min(V.right, GARDINER.end) - V.left + 40;
    const n = Math.ceil(road / 30);
    for (let i = 0; i < n; i++) {
      const east = i % 2 === 0;
      const v = 30 + hash(i, 81) * 14;
      const x = V.left - 20 + wrap(hash(i, 82) * road + (east ? 1 : -1) * (t / 1000) * v, road);
      out.push({ x, y: GARDINER.y + 1, ch: night ? '·' : '-', rgb: night ? (east ? P.car : P.tail) : P.car });
    }
  }
  // people on the Island path: walkers, the odd jogger and cyclist, fewer after dark
  const walkers = Math.ceil(span / (night ? 260 : 110));
  for (let i = 0; i < walkers; i++) {
    const dir = hash(i, 31) < 0.5 ? -1 : 1;
    const kind = hash(i, 32);
    const speed = kind < 0.2 ? 11 : kind < 0.35 ? 6 : 2.5 + hash(i, 33) * 1.5;
    const x = V.left + wrap(hash(i, 34) * (span + 40) + dir * (t / 1000) * speed, span + 40) - 20;
    const step = Math.floor(t / (kind < 0.2 ? 200 : 450) + i) % 2;
    const ch = kind < 0.2 ? 'ò' : step ? 'i' : 'ı';
    const rgb = P.people[Math.floor(hash(i, 35) * P.people.length)];
    out.push({ x, y: pathY(x) + 2, ch, rgb });
  }
  return out;
}

// ------------------------------------------------------------------- type --

/**
 * Toronto and San Francisco across the water, re-set as coloured type, as
 * the page's background: the CN Tower and the banks, the Golden Gate, the
 * Salesforce Tower and the pyramid, boats and a ferry in front of the
 * Island, and a full sky over it all. Daylight in the light theme, night in
 * the dark one; each city's sky follows its live weather. The type thins
 * out under the text column so the words stay easy to read.
 */
export function AsciiPasture() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [label, setLabel] = useState(describe('day', CLEAR, CLEAR));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const make = () => {
      const c = document.createElement('canvas');
      return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
    };
    const [colour, cctx] = make();
    const [density, dctx] = make();
    // the static layers, per pass: sky, skyline + water, Island
    const layers = [0, 1, 2].map(() => [make()[0], make()[0]] as const);

    const isNight = () => document.documentElement.classList.contains('dark');
    let mode: Mode = isNight() ? 'night' : 'day';
    const override = weatherOverride();
    let [to, sf] = override ?? [CLEAR, CLEAR];
    let raf = 0;
    let last = 0;
    let visible = document.visibilityState !== 'hidden';
    const still = reducedMotion();

    // samples per cell, across and down: about one per three scene units
    let SX = 2;
    let SY = 3;
    let V!: View;
    let ctx!: CanvasRenderingContext2D;
    let width = 0;
    let height = 0;
    let scene: Scene = { towers: [], flicker: [] };
    let base = new Uint16Array(0); //      the characters as last computed, before sprites
    let baseTint = new Uint32Array(0);
    let mats = new Uint8Array(0);
    let dRaw = new Float32Array(0); //    each cell's ink before the text fade, for finding outlines
    let dFade = new Float32Array(0);
    let chars = new Uint16Array(0); //     this frame's characters
    let tint = new Uint32Array(0);
    let shown = new Uint16Array(0); //     what's on the canvas now
    let shownTint = new Uint32Array(0);
    let fade = new Float32Array(0); //     how much each cell gives way to the text, 0..1
    let fogCol = new Float32Array(0);
    let rainCol = new Float32Array(0);
    let snowCol = new Float32Array(0);
    let stormCol = new Float32Array(0);
    let rowY = new Float32Array(0);
    let dither = new Float32Array(0);
    let stars: { at: number; b: number; p: number; warm: boolean }[] = [];
    let bandRow = 0; //   rows from here down move every frame; the sky above refreshes now and then
    let shoreRow = 0;
    let colKey = '';
    let lastSky = -1e9;
    let lastBolt = 0;
    let dirty = true;

    /** Fits the canvas, sets the skyline in the lower half and the sky above, and widens the scene to fill the width. */
    const layout = () => {
      const dpr = Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));
      const box = canvas.getBoundingClientRect();
      width = Math.max(1, box.width);
      height = Math.max(1, box.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cw = dpr >= 2 ? 3 : 4;
      const ch = dpr >= 2 ? 5 : 6;
      const cols = Math.ceil(width / cw);
      const rows = Math.ceil(height / ch);
      // css px per scene unit: the band takes about half the height (less on a phone),
      // shrunk if need be so both cities fit across
      const phone = width < 700;
      const s = phone
        ? Math.min((height * 0.45) / BAND_H, width / 700)
        : Math.min((height * (width / height > 2 ? 0.56 : 0.5)) / BAND_H, width / (KEEP_B - KEEP_A + 40));
      const top = BAND_BOTTOM - height / s;
      SX = Math.min(2, Math.max(1, Math.ceil(cw / s / 3)));
      SY = Math.min(3, Math.max(2, Math.ceil(ch / s / 3)));
      const span = width / s;
      // narrower than the whole: keep Toronto, and end the frame at a clean break
      // (mid-span on the Golden Gate, or before San Francisco's downtown)
      const fits = KEEP_A - 16 + span;
      const cut = [KEEP_B, 1745, (GG.t1 + GG.t2) / 2].find((c) => c <= fits);
      const left = span >= KEEP_B - KEEP_A ? (KEEP_A + KEEP_B) / 2 - span / 2 : cut ? cut - span : KEEP_A - 16;
      const kx = (s * SX) / cw;
      const ky = (s * SY) / ch;
      V = { left, right: left + span, top, kx, ky, ox: -left * kx, oy: -top * ky, cols, rows, cw, ch, s };
      for (const c of [colour, density, ...layers.flat()]) {
        c.width = cols * SX;
        c.height = rows * SY;
      }
      const N = cols * rows;
      base = new Uint16Array(N).fill(32);
      baseTint = new Uint32Array(N);
      mats = new Uint8Array(N);
      dRaw = new Float32Array(N);
      dFade = new Float32Array(N);
      chars = new Uint16Array(N);
      tint = new Uint32Array(N);
      shown = new Uint16Array(N);
      shownTint = new Uint32Array(N);
      fade = new Float32Array(N);
      colKey = '';
      ctx.clearRect(0, 0, width, height);
      rowY = new Float32Array(rows).map((_, y) => top + ((y + 0.5) * ch) / s);
      dither = new Float32Array(N).map((_, i) => hash(i % cols, Math.floor(i / cols)) - 0.5);
      bandRow = Math.max(0, Math.min(rows, Math.floor(((SHORE - 185 - top) * s) / ch)));
      shoreRow = ((SHORE - top) * s) / ch;
    };

    /**
     * How much each cell gives way to the text column: most of the way under
     * the words, easing off over a few dozen pixels around them.
     */
    const measureColumn = () => {
      const col = document.querySelector('.home-col');
      let key = 'none';
      let r = { left: 0, top: 0, right: 0, bottom: 0 };
      if (col) {
        const box = col.getBoundingClientRect();
        const cs = getComputedStyle(col);
        r = {
          left: box.left + parseFloat(cs.paddingLeft),
          right: box.right - parseFloat(cs.paddingRight),
          top: box.top + parseFloat(cs.paddingTop) * 0.6,
          bottom: box.bottom, // the whole column, bottom padding included, so its last line sits on clear ground
        };
        key = [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
      }
      if (key === colKey) return false;
      colKey = key;
      const { cols, rows, cw, ch } = V;
      const phone = width < 700;
      const reach = phone ? 28 : 64;
      // No clearing under the text: the art runs right up to the words, and the
      // column's text carries its own halo (see .home-col in app/home.css).
      const most = 0;
      for (let y = 0; y < rows; y++) {
        const py = (y + 0.5) * ch;
        const dy = Math.max(r.top - py, 0, py - r.bottom);
        for (let x = 0; x < cols; x++) {
          const px = (x + 0.5) * cw;
          const dx = Math.max(r.left - px, 0, px - r.right);
          const dist = key === 'none' ? 1e9 : Math.hypot(dx, dy);
          fade[y * cols + x] = most * (1 - smooth(dist / reach));
        }
      }
      return true;
    };

    /** Repaints the static layers: on resize, on a theme change, when the weather arrives. */
    const build = () => {
      const P = mode === 'night' ? NIGHT : DAY;
      const night = mode === 'night';
      scene = { towers: towersIn(V.left, V.right), flicker: [] };
      layers.forEach(([c, d], i) => {
        for (const [canvasN, pass] of [[c, 0], [d, 1]] as const) {
          const x = canvasN.getContext('2d', { willReadFrequently: true })!;
          x.clearRect(0, 0, canvasN.width, canvasN.height);
          const p = makePen(x, pass, V);
          if (i === 0) paintSky(p, V, P, night, to, sf);
          if (i === 1) {
            if (pass === 1) scene.flicker = [];
            paintSkyline(p, V, P, night, to, sf, scene);
          }
          if (i === 2) paintIsland(p, V, P, night, to, sf);
        }
      });
      // per column of type: how much fog, rain, snow and storm it gets
      const { cols, rows, cw, s } = V;
      fogCol = new Float32Array(cols);
      rainCol = new Float32Array(cols);
      snowCol = new Float32Array(cols);
      stormCol = new Float32Array(cols);
      for (let x = 0; x < cols; x++) {
        const w = localWeather(to, sf, V.left + ((x + 0.5) * cw) / s);
        fogCol[x] = Math.min(1, w.fog + w.rain * 0.25 + w.snow * 0.2);
        rainCol[x] = w.rain;
        snowCol[x] = w.snow;
        stormCol[x] = w.storm;
      }
      // the starfield, thicker along the Milky Way
      stars = [];
      if (night) {
        const { x0, y0, x1, y1, w: half } = skyMarks(V).milky;
        const len = Math.hypot(x1 - x0, y1 - y0);
        for (let y = 0; y < Math.min(rows, shoreRow - 2); y++) {
          const sy = rowY[y];
          for (let x = 0; x < cols; x++) {
            const sx = V.left + ((x + 0.5) * cw) / s;
            const w = localWeather(to, sf, sx);
            const dist = Math.abs((x1 - x0) * (y0 - sy) - (x0 - sx) * (y1 - y0)) / len;
            const band = Math.exp(-((dist / (half * 1.2)) ** 2));
            const pStar = (0.011 + band * 0.05) * clamp01(1.1 - w.cloud * 1.1) * (1 - w.fog);
            if (hash(x * 3 + 1, y * 7 + 3) < pStar) stars.push({ at: y * cols + x, b: hash(x, y + 999), p: hash(x + 5, y) * 6.28, warm: hash(y, x) < 0.25 });
          }
        }
      }
      measureColumn();
      dirty = true;
      setLabel(describe(mode, to, sf));
    };

    /** Paints the moving layers and turns rows [y0, y1) into characters, into `base`. */
    const compute = (t: number, y0: number, y1: number) => {
      const P = mode === 'night' ? NIGHT : DAY;
      const night = mode === 'night';
      const { cols, rows } = V;
      if (y1 <= y0) return;
      const W = cols * SX;
      const py0 = y0 * SY;
      const ph = (y1 - y0) * SY;
      for (const [x, pass] of [[cctx, 0], [dctx, 1]] as const) {
        x.save();
        x.beginPath();
        x.rect(0, py0, W, ph);
        x.clip();
        x.fillStyle = '#000';
        x.fillRect(0, py0, W, ph);
        const p = makePen(x, pass, V);
        x.drawImage(layers[0][pass], 0, 0);
        paintClouds(p, V, P, night, t, to, sf, y0 >= bandRow);
        x.drawImage(layers[1][pass], 0, 0);
        if (y1 > bandRow) paintWater(p, V, P, night, t, to, sf, scene);
        x.drawImage(layers[2][pass], 0, 0);
        x.restore();
      }
      const cpx = cctx.getImageData(0, py0, W, ph).data;
      const dpx = dctx.getImageData(0, py0, W, ph).data;
      const cu = new Uint32Array(cpx.buffer, cpx.byteOffset, W * ph);
      const du = new Uint32Array(dpx.buffer, dpx.byteOffset, W * ph);

      const bolt = boltOn(t);
      const fogRGB = P.fog;
      const bg = P.bg;
      const drift = t / 7000;
      const n = SX * SY;
      const vm = new Uint8Array(n);
      const vw = new Float64Array(n);
      const fogWave = new Float32Array(cols).map((_, x) => 0.8 + 0.2 * Math.sin(x / 23 + drift));
      for (let y = y0; y < y1; y++) {
        const sy = rowY[y];
        const fogRow = sy < SHORE ? 0.15 + 0.7 * clamp01((sy - (SHORE - 320)) / 320) : sy < 572 ? 0.8 : 0.4;
        for (let x = 0; x < cols; x++) {
          let r = 0, g = 0, b = 0, sum = 0, peak = -1, pi = 0;
          // material: a vote, weighted toward ink, among samples that are cleanly one material
          let vn = 0;
          for (let j = 0; j < SY; j++) {
            let i = ((y - y0) * SY + j) * W + x * SX;
            for (let k = 0; k < SX; k++, i++) {
              const cv = cu[i];
              r += cv & 255;
              g += (cv >>> 8) & 255;
              b += (cv >>> 16) & 255;
              const dv = du[i];
              const v = dv & 255;
              sum += v;
              const mg = (dv >>> 8) & 255;
              const off = mg & 7;
              if (off <= 1 || off >= 7) {
                vm[vn] = (mg + 4) >> 3;
                vw[vn++] = (v + 8) * (v + 8);
              }
              if (v > peak) {
                peak = v;
                pi = i;
              }
            }
          }
          // no sample is cleanly one material (all antialiased edges): borrow the neighbour's
          let m = x > 0 ? mats[y * cols + x - 1] : SKY;
          let same = vn > 0;
          for (let a = 1; a < vn && same; a++) same = vm[a] === vm[0];
          if (same) m = Math.min(RAMPS.length - 1, vm[0]);
          else if (vn > 0) {
            m = vm[0];
            let best = -1;
            for (let a = 0; a < vn; a++) {
              let w = 0;
              for (let c = 0; c < vn; c++) if (vm[c] === vm[a]) w += vw[c];
              if (w > best) (best = w), (m = vm[a]);
            }
            if (m >= RAMPS.length) m = RAMPS.length - 1;
          }
          let d = sum / n / 255;
          r /= n;
          g /= n;
          b /= n;
          // points of light and thin steel hold their weight even when they're smaller than a cell
          const bright = m === LIGHT || m === WIN || m === STREAK;
          if (bright || m === STEEL || m === MOON) {
            d = Math.max(d, (peak / 255) * 0.8);
            const pc = cu[pi];
            r = r * 0.3 + (pc & 255) * 0.7;
            g = g * 0.3 + ((pc >>> 8) & 255) * 0.7;
            b = b * 0.3 + ((pc >>> 16) & 255) * 0.7;
          }
          // fog and haze: low and drifting, thickest on the water
          const f = fogCol[x] * fogRow * fogWave[x];
          if (f > 0.03) {
            const keep = bright ? 1 - f * 0.4 : 1 - f * 0.72;
            d = d * keep + fogRGB[3] * f * (bright ? 0 : 1);
            r += (fogRGB[0] - r) * f * (bright ? 0.3 : 0.9);
            g += (fogRGB[1] - g) * f * (bright ? 0.3 : 0.9);
            b += (fogRGB[2] - b) * f * (bright ? 0.3 : 0.9);
            if (f > 0.45 && !bright) m = CLOUD;
          }
          // a flash lights the sky and the clouds
          if (bolt && stormCol[x] > 0.3 && (m === SKY || m === CLOUD || m === CIRRUS)) {
            const k = stormCol[x] * (night ? 0.6 : 0.35);
            d = night ? d + k * 0.35 : d * (1 - k);
            r += (P.bolt[0] - r) * k;
            g += (P.bolt[1] - g) * k;
            b += (P.bolt[2] - b) * k;
          }
          // under the text: thinner, lighter type
          const at = y * cols + x;
          dRaw[at] = d;
          const fd = fade[at];
          if (fd > 0) {
            d *= 1 - fd;
            r += (bg[0] - r) * fd * 0.45;
            g += (bg[1] - g) * fd * 0.45;
            b += (bg[2] - b) * fd * 0.45;
          }
          dFade[at] = d;
          mats[at] = m;
          baseTint[at] = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        }
      }

      // characters: an outline where a shape meets something lighter, otherwise the material's ramp
      const last = rows - 1;
      for (let y = y0; y < y1; y++) {
        for (let x = 0; x < cols; x++) {
          const at = y * cols + x;
          const m = mats[at];
          const e = EDGE[m];
          const dr = dRaw[at];
          let c = 0;
          if (e && fade[at] < 0.3 && dr > 0.1) {
            const lo = dr * 0.55;
            const l = x > 0 && dRaw[at - 1] < lo;
            const rr = x < cols - 1 && dRaw[at + 1] < lo;
            const u = y > 0 && dRaw[at - cols] < lo;
            const dn = y < last && dRaw[at + cols] < lo;
            if (l || rr || u || dn) {
              if (e === 1) {
                if (u && l && !rr && y < last && x > 0 && dRaw[at + cols - 1] >= lo) c = 47; //       /
                else if (u && rr && !l && y < last && x < cols - 1 && dRaw[at + cols + 1] >= lo) c = 92; // \
                else if (l !== rr) c = 124; //                                                          |
                else if (u) c = 45; //                                                                  -
                else if (l && rr) c = 124;
              } else if (e === 2) {
                c = u && (l || rr) ? 46 : dn && l ? 96 : dn && rr ? 39 : l ? 40 : rr ? 41 : 0; // . ` ' ( )
              } else {
                c = u && l ? 47 : u && rr ? 92 : u ? 45 : 0;
              }
            }
          }
          if (!c) {
            const ramp = RAMP_CODES[m];
            const steps = ramp.length - 1;
            const soft = m === SKY || m === WATER || m === CLOUD || m === CIRRUS || m === CLOUD_LIT || m === CLOUD_SHADE || m === BACK;
            const q = Math.round((dFade[at] + dither[at] * ((soft ? 0.9 : 0.45) / steps)) * steps);
            c = ramp[q < 0 ? 0 : q > steps ? steps : q];
          }
          base[at] = c;
        }
      }
    };

    // lightning: now and then, over whichever city has a storm
    const boltOn = (t: number) => (to.storm > 0.3 || sf.storm > 0.3) && (t % 7000 < 160 || (t % 7000 > 260 && t % 7000 < 330));

    const render = (t: number) => {
      const P = mode === 'night' ? NIGHT : DAY;
      const night = mode === 'night';
      const { cols, rows, cw, ch } = V;
      if (measureColumn()) dirty = true;
      const bolt = boltOn(t);
      if (bolt !== !!lastBolt) dirty = true;
      lastBolt = bolt ? 1 : 0;
      // the band moves every frame; the sky above changes slowly, so it's refreshed twice a second
      if (dirty || t - lastSky > 500 || t < lastSky) {
        compute(t, 0, rows);
        lastSky = t;
        dirty = false;
      } else {
        compute(t, bandRow, rows);
      }
      chars.set(base);
      tint.set(baseTint);

      const pack = (rgb: RGB) => ((rgb[0] >> 3) << 10) | ((rgb[1] >> 3) << 5) | (rgb[2] >> 3);
      const put = (x: number, y: number, c: string, rgb: RGB, soft = false) => {
        if (x < 0 || y < 0 || x >= cols || y >= rows) return;
        const at = y * cols + x;
        const fd = fade[at];
        if (fd > 0.5 || (soft && fd > 0.2 && hash(at, 3) < fd)) return;
        chars[at] = c.charCodeAt(0);
        tint[at] = pack(fd > 0 ? (rgb.map((v, i) => v + (P.bg[i] - v) * fd * 0.5) as RGB) : rgb);
      };
      const toCell = (x: number, y: number) => [Math.floor(((x - V.left) * V.s) / cw), Math.floor(((y - V.top) * V.s) / ch)];

      // stars, twinkling; only where the sky is clear
      for (const s of stars) {
        if (mats[s.at] !== SKY) continue;
        const tw = s.b * 0.7 + 0.3 * Math.sin(t / 1100 + s.p * 7);
        if (tw < 0.25) continue;
        const v = Math.round(110 + tw * 120);
        const rgb: RGB = s.warm ? [v, v - 6, Math.max(0, v - 30)] : [v - 10, v - 4, Math.min(255, v + 24)];
        put(s.at % cols, Math.floor(s.at / cols), tw > 0.85 ? '*' : tw > 0.6 ? '+' : '·', rgb);
      }
      if (night && !still) {
        // a shooting star now and then
        const cyc = Math.floor(t / 11000);
        const into = t % 11000;
        if (hash(cyc, 5) < 0.55 && into < 700) {
          const x0 = Math.floor(hash(cyc, 6) * cols);
          const y0 = Math.floor(hash(cyc, 7) * Math.max(1, bandRow * 0.6));
          const head = Math.floor((into / 700) * 18);
          for (let i = 0; i < 7; i++) {
            const k = head - i;
            if (k < 0) break;
            const v = 230 - i * 24;
            put(x0 + k * 2, y0 + k, i === 0 ? '*' : i < 3 ? '\\' : '·', [v, v, Math.min(255, v + 15)], true);
          }
        }
      }
      if (!night && !still && to.rain + sf.rain + to.storm + sf.storm < 0.2) {
        // a plane crossing high with its contrail
        const cyc = t % 48000;
        if (cyc < 36000) {
          const u = cyc / 36000;
          const px = Math.floor(cols * (1.05 - u * 1.25));
          const py = Math.floor(Math.max(2, bandRow * 0.16) + u * 4);
          put(px, py, '=', [118, 124, 138]);
          const len = Math.min(70, Math.floor(u * 260));
          for (let i = 2; i < len; i++) {
            const k = 1 - i / len;
            const v = P.trail.map((c, j) => c + (P.bg[j] - c) * (1 - k) * 0.7) as RGB;
            if (hash(i, Math.floor(t / 400)) < 0.15 + k * 0.6) put(px + i, py + Math.floor(i / 40), i < 20 ? '-' : '·', v, true);
          }
        }
      }
      for (const p of sprites(t, V, P, night, to, scene.towers)) {
        const [x, y] = toCell(p.x, p.y);
        put(x, y, p.ch, p.rgb);
      }

      // rain and snow over the whole sky, per column of type; rain slants with the wind
      const wind = (to.wind + sf.wind) / 2;
      const slant = Math.min(0.8, wind / 50);
      const per = Math.max(1, Math.round(rows / 55));
      // on a big screen, fewer drops per cell: every drop that moves is a glyph to redraw
      const thin = Math.min(1, 3000 / (cols * 5 * per * 0.55));
      for (let x = 0; x < cols; x++) {
        const rain = rainCol[x];
        if (rain > 0.02) {
          for (let k = 0; k < 5 * per; k++) {
            if (hash(x, k) > rain * 0.55 * thin) continue;
            const speed = (28 + hash(x, k + 9) * 14) * (rows / 60);
            const y = Math.floor((hash(x, k + 50) * rows * 3 + (t / 1000) * speed) % (rows + 6)) - 3;
            const cx = x - Math.round(y * slant);
            const glyph = rain < 0.35 ? (k % 2 ? ',' : '.') : slant > 0.3 ? '/' : '|';
            put(cx, y, glyph, P.rain, true);
            if (rain > 0.6) put(cx + (slant > 0.3 ? 1 : 0), y - 1, glyph, P.rain, true);
            if (y > shoreRow + 1 && hash(x, k + Math.floor(t / 300)) < 0.08) put(cx, y, 'o', P.rain, true);
          }
        }
        const snow = snowCol[x];
        if (snow > 0.02) {
          for (let k = 0; k < 4 * per; k++) {
            if (hash(x, k + 20) > snow * 0.45 * thin) continue;
            const speed = (3 + hash(x, k + 30) * 4) * (rows / 60);
            const y = Math.floor((hash(x, k + 70) * rows * 3 + (t / 1000) * speed) % (rows + 2)) - 1;
            const cx = x + Math.round(Math.sin(t / 900 + hash(x, k) * 6.28) * 1.4 + y * slant * 0.4);
            put(cx, y, hash(x, k + 40) < 0.5 ? '*' : '·', P.snow, true);
          }
        }
      }
      // the bolt itself, a jagged line from the cloud base down toward the towers
      if (bolt) {
        const pick = to.storm > 0.3 && (sf.storm < 0.3 || Math.floor(t / 7000) % 2 === 0) ? 'to' : 'sf';
        const seed = Math.floor(t / 7000);
        const bx0 = pick === 'to' ? 300 + hash(seed, 1) * 800 : 1500 + hash(seed, 1) * 450;
        let [x, y0] = toCell(bx0, V.top + (SHORE - V.top) * 0.45);
        const y1 = toCell(0, SHORE - 150)[1];
        for (let y = y0; y < y1; y++) {
          const step = hash(seed, y) < 0.5 ? -1 : 1;
          put(x, y, step < 0 ? '/' : '\\', P.bolt);
          x += step;
        }
      }

      // draw only what changed since the last frame, batched by colour
      const groups = new Map<number, number[]>();
      ctx.font = `${ch >= 6 ? 600 : 500} ${ch}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textBaseline = 'middle';
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (c === shown[i] && (c === 32 || tint[i] === shownTint[i])) continue;
        ctx.clearRect((i % cols) * cw, Math.floor(i / cols) * ch, cw, ch);
        shown[i] = c;
        shownTint[i] = tint[i];
        if (c === 32) continue;
        const list = groups.get(tint[i]);
        if (list) list.push(i);
        else groups.set(tint[i], [i]);
      }
      groups.forEach((cells, key) => {
        ctx.fillStyle = `rgb(${((key >> 10) & 31) * 8 + 4},${((key >> 5) & 31) * 8 + 4},${(key & 31) * 8 + 4})`;
        for (const i of cells) ctx.fillText(String.fromCharCode(chars[i]), (i % cols) * cw, Math.floor(i / cols) * ch + ch / 2);
      });
    };

    const now = () => (still ? 0 : performance.now());
    // ~10fps; a big screen that takes longer to set slows down so it never eats more than ~12% of a core
    let gap = 100;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || t - last < gap) return;
      last = t;
      const t0 = performance.now();
      render(t);
      gap = Math.min(300, Math.max(100, gap * 0.8 + (performance.now() - t0) * 8 * 0.2));
    };

    layout();
    build();
    render(now());
    setReady(true);
    if (!still) raf = requestAnimationFrame(loop);

    // a still frame still follows the text when the page scrolls or the column changes
    let pending = 0;
    const nudge = () => {
      if (!still || pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        render(0);
      });
    };
    window.addEventListener('scroll', nudge, { passive: true });

    // each city's live weather; a failed fetch just leaves the sky clear
    let alive = true;
    const refresh = () => {
      if (override) return;
      loadWeather().then((w) => {
        if (!alive) return;
        [to, sf] = w;
        build();
        render(now());
      });
    };
    refresh();
    const timer = window.setInterval(refresh, WEATHER_TTL);

    const onVisibility = () => (visible = document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    const ro = new ResizeObserver(() => {
      layout();
      build();
      render(now());
    });
    ro.observe(canvas);
    const colRo = new ResizeObserver(nudge);
    const col = document.querySelector('.home-col');
    if (col) colRo.observe(col);
    // the theme is a class on <html>; follow it between day and night
    const mo = new MutationObserver(() => {
      const next: Mode = isNight() ? 'night' : 'day';
      if (next === mode) return;
      mode = next;
      build();
      render(now());
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    return () => {
      alive = false;
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(pending);
      window.removeEventListener('scroll', nudge);
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      colRo.disconnect();
      mo.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className={`ascii-pasture ${ready ? 'is-ready' : ''}`} role="img" aria-label={label} />;
}

function describe(mode: Mode, to: Weather, sf: Weather) {
  const when = mode === 'night' ? 'at night, under the moon and stars' : 'by day';
  return (
    `Background: Toronto and San Francisco ${when}, drawn in coloured type. Toronto is ${to.label} and San Francisco ${sf.label}. ` +
    'The CN Tower, the domed stadium, CityPlace, the bank towers, the L Tower and the Gardiner on the left, the Golden Gate Bridge across the water, ' +
    'Sutro Tower and houses on the hills, the Transamerica Pyramid, the Salesforce Tower, the Millennium Tower, the Ferry Building and the Bay Bridge on the right. ' +
    'Sailboats, a tug, a container ship and the ferry cross the water, and in front, people walk and cycle along a tree-lined Island path with benches and lamps'
  );
}
