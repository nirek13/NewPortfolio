'use client';

import { useEffect, useRef, useState } from 'react';
import { cloudArt, NOISE, type CloudArt, type CloudKind } from '@/components/site/ascii-light';
import { BAYER, makeGlyphs } from '@/components/site/ascii-type';
import { makeWater } from '@/components/site/ascii-water';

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

/** How far the skyline reaches above the water: most of it, and the CN Tower, which stands at `CN.a`-`CN.b`. */
const ROOFS = 206;
const CN = { a: 676, b: 728, h: 258 };
/** The least a scene unit may shrink to, in css px; past that the page scrolls instead. */
const MIN_S = 0.42;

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
  ' .·:;+', //        cloud, haze, snow
  ' .·:;=+#%@', //    stone and concrete, punched windows
  ' .:=+*', //        lit windows
  ' ··-~≈', //        water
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
  ' .·:;', //         sunlit cloud tops
  ' .·:;+', //        cloud undersides
  ' .-=≡', //         banded façades
  ' .:!|', //         finned façades
  ' ..·:;', //        the hazy back row
  ' ._-=', //         the Island path
  ' .:=#', //         seawall and rocks
  ' .:oO@', //        a balloon
];
/** How much natural grain a material has: leaves most, then grass, stone and concrete. */
const GRAIN = new Float32Array(32);
GRAIN[TREE] = 0.5;
GRAIN[GRASS] = 0.13;
GRAIN[STONE] = 0.22;
GRAIN[PATH] = 0.1;
GRAIN[STEEL] = GRAIN[BLDG] = 0.05;
const RAMP_CODES = RAMPS.map((r) => Array.from(r, (c) => c.charCodeAt(0)));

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

/**
 * The day's final colours: everything taken down to the muted range a camera
 * sees through a little haze, and the materials named one by one. Concrete,
 * limestone and blue-grey glass carry the city; only the landmarks keep a hue.
 */
const DAY: Palette = {
  ...deepen(DAY_SOFT, 0.8, 1.5, 0.6),
  sky: [[0, [214, 228, 242, 0, SKY]], [0.42, [206, 223, 240, 0.02, SKY]], [0.7, [184, 208, 232, 0.3, SKY]], [0.9, [190, 210, 228, 0.5, SKY]], [1, [222, 222, 218, 0.6, SKY]]],
  overcast: [200, 206, 214, 0.34, SKY],
  back: [172, 186, 202, 0.62, BACK], hillFar: [164, 182, 200, 0.5, CLOUD], far: [160, 172, 186, 0.6, BLDG],
  bldgLight: [178, 180, 182, 0.9, BLDG], bldgDark: [84, 94, 110, 0.92, BLDG],
  fcp: [196, 196, 194, 0.94, FIN], td: [48, 52, 60, 0.96, GLASS], scotia: [140, 84, 72, 0.94, BLDG], cc: [170, 162, 148, 0.94, BLDG],
  rbc: [160, 136, 92, 0.94, GLASS], cibc: [108, 134, 158, 0.94, GLASS], one: [112, 118, 128, 0.94, FIN], cityplace: [116, 142, 152, 0.94, GLASS],
  ltower: [160, 168, 178, 0.94, BAND], aura: [124, 138, 156, 0.94, BAND], shangri: [98, 122, 146, 0.94, GLASS],
  sfPale: [166, 174, 182, 0.94, GLASS], sfDark: [74, 68, 68, 0.95, GLASS], sfWarm: [184, 172, 152, 0.94, BLDG], salesCrown: [146, 156, 168, 0.94, GLASS],
  mats: [
    [146, 110, 94, 0.94, BLDG], [184, 172, 150, 0.94, BLDG], [118, 140, 152, 0.94, GLASS], [150, 144, 138, 0.94, FIN], [170, 172, 174, 0.94, BLDG],
    [128, 140, 156, 0.94, BAND], [190, 182, 166, 0.94, BLDG], [126, 144, 148, 0.94, GLASS], [108, 130, 154, 0.94, GLASS], [148, 154, 162, 0.94, BLDG],
  ],
  shops: [[134, 92, 82, 0.9, BLDG], [98, 116, 112, 0.9, BLDG], [160, 140, 106, 0.9, BLDG], [108, 108, 120, 0.9, BLDG]],
  houses: [[226, 216, 196, 0.96, BLDG], [168, 186, 180, 0.96, BLDG], [206, 172, 156, 0.96, BLDG], [236, 232, 222, 0.96, BLDG], [156, 174, 194, 0.96, BLDG], [222, 204, 160, 0.96, BLDG]],
  dome: [196, 200, 204, 0.94, BLDG], rib: [150, 156, 164, 0.9, STEEL], domeBase: [150, 152, 154, 0.94, BLDG], domeBand: [92, 100, 112, 0.94, BLDG],
  cn: [160, 158, 154, 0.95, STEEL], cnGlass: [62, 72, 86, 0.96, GLASS], antenna: [128, 130, 134, 0.85, STEEL],
  ggb: [192, 70, 44, 0.97, STEEL], ggbCable: [184, 78, 54, 0.9, STEEL], ggbDeck: [160, 62, 42, 0.95, BLDG],
  bay: [134, 142, 152, 0.85, STEEL], sutro: [172, 110, 100, 0.8, STEEL],
  hill: [128, 138, 98, 0.9, GRASS], tree: [74, 96, 58, 0.96, TREE], treeLit: [122, 142, 82, 0.96, TREE], treeShade: [42, 60, 44, 0.96, TREE], trunk: [84, 72, 60, 0.95, STEEL],
  grass: [126, 146, 88, 0.92, GRASS], grassDark: [88, 108, 64, 0.94, GRASS], sand: [176, 164, 138, 0.9, GRASS], path: [204, 196, 178, 0.92, PATH],
  stone: [158, 154, 146, 0.94, STONE], stoneDark: [104, 102, 98, 0.94, STONE], pier: [142, 136, 126, 0.94, BLDG], ferryBldg: [190, 182, 164, 0.94, BLDG],
  street: [128, 130, 134, 0.92, ROAD], road: [146, 148, 150, 0.94, ROAD], bench: [94, 82, 70, 0.9, STEEL],
  waterFar: [150, 176, 196, 0.86, WATER], waterNear: [84, 122, 152, 0.94, WATER], ripple: [112, 146, 172, 0.92, WATER], wake: [222, 232, 238, 0.9, WATER],
  hull: [54, 64, 80, 0.95, HULL], hullStripe: [130, 74, 66, 0.92, HULL], cabin: [226, 228, 228, 0.95, HULL], ferryWin: [70, 82, 98, 0.94, WIN],
  sail: [226, 224, 216, 0.95, SAIL], sailLit: [248, 246, 240, 0.97, SAIL],
  sun: [255, 219, 146, 1, SKY], sunRay: [255, 226, 168, 1, SKY],
  streetcar: [168, 58, 48, 0.95, HULL], streetcarWin: [70, 82, 98, 0.94, WIN], flag: [176, 60, 52, 0.9, BLDG],
  balloonA: [160, 92, 78, 0.95, BALLOON], balloonB: [214, 202, 180, 0.95, BALLOON],
};

const NIGHT: Palette = {
  // deep blue overhead, then the glow a city throws up along its horizon
  sky: [[0, [20, 26, 44, 0.3, SKY]], [0.45, [22, 28, 48, 0.4, SKY]], [0.72, [34, 38, 58, 0.62, SKY]], [0.9, [66, 56, 66, 0.72, SKY]], [1, [104, 78, 68, 0.74, SKY]]],
  overcast: [52, 56, 80, 0.07, SKY], milky: [96, 92, 140, 0.1, SKY],
  cloud: [70, 76, 116, 0.12, CLOUD], cloudDark: [58, 62, 88, 0.2, CLOUD], cloudLit: [118, 124, 164, 0.2, CLOUD_LIT],
  cloudShade: [48, 52, 80, 0.1, CLOUD_SHADE], stratus: [60, 64, 94, 0.14, CLOUD], cirrus: [72, 80, 124, 0.2, CIRRUS],
  fog: [92, 98, 126, 0.2, CLOUD],
  bldgLight: [64, 74, 116, 0.3, BLDG], bldgDark: [52, 60, 100, 0.36, BLDG], back: [44, 50, 86, 0.14, BACK],
  fcp: [78, 86, 120, 0.26, FIN], td: [36, 40, 62, 0.16, GLASS], scotia: [84, 66, 92, 0.26, BLDG],
  cc: [70, 76, 108, 0.24, BLDG], rbc: [104, 88, 70, 0.4, GLASS], cibc: [66, 84, 126, 0.3, GLASS], one: [64, 72, 112, 0.28, FIN],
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
  moon: [236, 230, 208, 0.92, MOON], mare: [217, 211, 192, 0.91, MOON], sun: [0, 0, 0, 0, SKY], sunRay: [0, 0, 0, 0, SKY],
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

/** The gap behind the dome, left open for North York's towers (see `paintNorthYork`). */
const NORTH_YORK = { a: 548, b: 686 };

/** San Francisco's downtown, around the pyramid and the Salesforce Tower (drawn on their own). */
const SANFRAN: Tower[] = [
  { x: 1745, w: 12, h: 48, d: 0.5, kind: 'sfWarm', fac: 'punched' },
  { x: 1758, w: 14, h: 62, d: 0.5, kind: 'sfWarm', fac: 'punched' },
  { x: 1821, w: 12, h: 74, d: 0.5, kind: 'sfPale', fac: 'banded', plain: true },
  { x: 1835, w: 20, h: 126, d: 0.8, kind: 'sfDark', fac: 'curtain', plain: true }, //                 555 California
  { x: 1856, w: 10, h: 78, d: 0.5, kind: 'sfWarm', fac: 'punched' },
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
  }, undefined, true).filter((t) => t.x + t.w < NORTH_YORK.a || t.x > NORTH_YORK.b);
  const sfb = right > 1720 && left < 2000 ? condos(Math.max(left, 1720), Math.min(right, 1995), 911, () => [44, 120], 'sfPale', true).filter((t) => t.x >= 1776).map((t) => (t.x < 1822 && t.x + t.w > 1776 ? { ...t, h: Math.min(t.h, 62), plain: true, crown: undefined } : t)) : [];
  return [...tor, ...sfb].filter((t) => t.x + t.w > left - 40 && t.x < right + 40);
}

/** The ridge line of San Francisco's hills, and the East Bay hills far behind. */
const hillY = (x: number) => {
  const bump = (c: number, r: number, h: number) => h * smooth(1 - Math.abs(x - c) / r);
  const base = x > 1450 && x < 1990 ? 8 * smooth((x - 1450) / 30) * smooth((1990 - x) / 30) : 0;
  return SHORE - Math.max(base, bump(1480, 62, 43), bump(1532, 66, 37), bump(1625, 150, 96), bump(1738, 46, 42));
};
/** The Marin Headlands, where the Golden Gate comes ashore in the north. */
const headY = (x: number) => {
  const swell = (c: number, l: number, r: number, h: number) => h * smooth(1 - (x < c ? (c - x) / l : (x - c) / r)) ** 0.85;
  return SHORE - Math.max(swell(1143, 62, 66, 45), swell(1106, 24, 40, 19), swell(1178, 34, 28, 19)) - (x > 1090 && x < 1200 ? Math.sin(x / 4.3) * 0.5 + Math.sin(x / 9) * 0.8 : 0);
};
const farHillY = (x: number) => SHORE - smooth((x - 1880) / 160) * (36 + 16 * Math.sin(x / 170) + 8 * Math.sin(x / 63));

const GG = { a: 1158, t1: 1215, t2: 1405, b: 1462, top: 352, deck: 440 };
const BAY = { from: 1968, to: 2760, deck: 448, towers: [2030, 2130, 2240, 2340], selfTower: 2520 };
/** Where Toronto's waterfront gives way to the headland the bridge springs from. */
const QUAY_END = 1104;
const GARDINER = { y: SHORE - 22, end: QUAY_END };
const LAMP_GAP = 120;

type View = {
  left: number; right: number; top: number; // the screen's edges, in scene units
  s: number; //      css px per scene unit
  px: number; //     one css px, in scene units
  width: number; height: number; // css px
  quiet?: { x0: number; x1: number; y1: number }; // the text column: the skyline stands below it, and whatever is in the sky goes around it
};

/** Where a canvas sits on the screen: its resolution, and how far down its top edge is in css px. */
type Frame = { res: number; y: number };

type Pen = {
  ctx: CanvasRenderingContext2D;
  css: (k: Ink) => string;
  rect: (k: Ink, x: number, y: number, w: number, h: number) => void;
  clear: (x: number, y: number, w: number, h: number) => void;
  disc: (k: Ink, x: number, y: number, rx: number, ry?: number, a0?: number, a1?: number) => void;
  poly: (k: Ink, pts: number[]) => void;
  line: (k: Ink, pts: number[], w: number) => void;
  clipDisc: (x: number, y: number, r: number) => void;
  /** A fill running from one ink at the top to another at the foot. */
  fade: (k0: Ink, k1: Ink, x: number, y: number, w: number, h: number) => void;
  /** A soft round light, strongest in the middle. */
  glow: (k: Ink, x: number, y: number, r: number, a: number, hold?: number) => void;
  cloud: (art: CloudArt, x: number, y: number, w: number, h: number) => void;
  pass: Pass;
  /** Nearest sample edge, so straight-sided things stay crisp and repeat evenly. */
  gx: (x: number) => number;
  gy: (y: number) => number;
  ux: number; uy: number;
  kx: number; ky: number; ox: number; oy: number;
};

/** What a pen lays down: 0 colour only, 1 density + material, 2 the two together, as see-through colour. */
type Pass = 0 | 1 | 2;

/**
 * Drawing helpers in scene units. A still layer's rects snap to whole pixels,
 * so edges are crisp and thin things never vanish; anything that moves is
 * drawn `free`, so it can glide between them.
 */
function makePen(ctx: CanvasRenderingContext2D, pass: Pass, V: View, F: Frame, free = false): Pen {
  const kx = V.s * F.res;
  const ky = kx;
  const ox = -V.left * kx;
  const oy = -V.top * ky - F.y * F.res;
  const X = (x: number) => x * kx + ox;
  const Y = (y: number) => y * ky + oy;
  const css = (k: Ink) =>
    pass === 2 ? `rgba(${k[0]},${k[1]},${k[2]},${clamp01(k[3])})` :
    pass === 0 ? `rgb(${k[0]},${k[1]},${k[2]})` : `rgb(${Math.round(clamp01(k[3]) * 255)},${k[4] * 8},0)`;
  const snap = (x: number, y: number, w: number, h: number) => {
    if (free) return [X(x), Y(y), w * kx, h * ky] as const;
    const x0 = Math.round(X(x));
    const y0 = Math.round(Y(y));
    return [x0, y0, Math.max(x0 + F.res, Math.round(X(x + w))) - x0, Math.max(y0 + F.res, Math.round(Y(y + h))) - y0] as const;
  };
  const rect = (k: Ink, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = css(k);
    ctx.fillRect(...snap(x, y, w, h));
  };
  const clear = (x: number, y: number, w: number, h: number) => ctx.clearRect(...snap(x, y, w, h));
  const disc = (k: Ink, x: number, y: number, rx: number, ry = rx, a0 = 0, a1 = Math.PI * 2) => {
    if (rx * kx < 0.8 && ry * ky < 0.8) return rect(k, x - rx, y - ry, rx * 2, ry * 2);
    ctx.fillStyle = css(k);
    ctx.beginPath();
    ctx.ellipse(X(x), Y(y), Math.max(0.5, rx * kx), Math.max(0.5, ry * ky), 0, a0, a1);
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
    ctx.lineWidth = Math.max(free ? 1 : F.res, w * kx);
    path(pts);
    ctx.stroke();
  };
  const clipDisc = (x: number, y: number, r: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(X(x), Y(y), r * kx, r * ky, 0, 0, Math.PI * 2);
    ctx.clip();
  };
  const fade = (k0: Ink, k1: Ink, x: number, y: number, w: number, h: number) => {
    const g = ctx.createLinearGradient(0, Y(y), 0, Y(y + h));
    g.addColorStop(0, css(k0));
    g.addColorStop(1, css(k1));
    ctx.fillStyle = g;
    ctx.fillRect(...snap(x, y, w, h));
  };
  const glow = (k: Ink, x: number, y: number, r: number, a: number, hold = 1) => {
    const g = ctx.createRadialGradient(X(x), Y(y), 0, X(x), Y(y), r * kx);
    const c = pass !== 1 ? `${k[0]},${k[1]},${k[2]}` : `255,${k[4] * 8},0`;
    for (const [o, v] of [[0, 1], [0.15, 0.72], [0.35, 0.36], [0.6, 0.12], [1, 0]]) g.addColorStop(o, `rgba(${c},${pass === 0 ? Math.min(1, v * a * hold) : v * a})`); // over a bare sky the hue has to hold to the rim
    ctx.fillStyle = g;
    ctx.fillRect(X(x - r), Y(y - r), 2 * r * kx, 2 * r * ky);
  };
  const cloud = (art: CloudArt, x: number, y: number, w: number, h: number) =>
    ctx.drawImage(art[pass === 1 ? 1 : 0], X(x - w / 2), Y(y - h / 2), w * kx, h * ky);
  const gx = (x: number) => V.left + Math.round((x - V.left) / V.px) * V.px;
  const gy = (y: number) => V.top + Math.round((y - V.top) / V.px) * V.px;
  return { ctx, css, rect, clear, disc, poly, line, clipDisc, fade, glow, cloud, pass, gx, gy, ux: V.px, uy: V.px, kx, ky, ox, oy };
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
  // where there's no room beside the text, they hang in the gap between it and the skyline
  const q = V.quiet;
  const tight = q ? V.left + span * 0.13 + 60 > q.x0 : V.width < 700;
  const low = Math.max(V.top + skyH * 0.7, (q?.y1 ?? V.top) + 24);
  return {
    moon: { x: V.left + span * 0.84, y: tight ? low : V.top + skyH * 0.2 },
    // the sun is on the left, the side every lit face is on
    sun: { x: V.left + span * (tight ? 0.8 : 0.13), y: tight ? low : V.top + skyH * 0.22 },
    milky: { x0: V.left + span * 0.02, y0: V.top + skyH * 0.78, x1: V.left + span * 0.98, y1: V.top + skyH * 0.04, w: skyH * 0.1 },
  };
}

type Flicker = { x: number; y: number; w: number; h: number; ink: Ink; phase: number };
type Scene = { towers: Tower[]; flicker: Flicker[] };

/** The sky (layer 0): left as clean page, its gradient only tinting what blends into it, plus the sun or the moon. */
function paintSky(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather) {
  const STRIP = 4;
  const skyH = SHORE - V.top;
  for (let x = Math.floor(V.left / STRIP) * STRIP; x < V.right; x += STRIP) {
    // the two cities' skies melt into each other across the whole width, so no edge shows behind the words
    const u = smooth(0.1 + (0.8 * (x - V.left)) / (V.right - V.left));
    const w = localWeather(to, sf, 1170 + 320 * u);
    const grey = Math.min(0.85, smooth((w.cloud - 0.45) / 0.55) * 0.75 + w.fog * 0.35 + w.rain * 0.2 + w.snow * 0.2);
    const g = p.ctx.createLinearGradient(0, V.top * p.ky + p.oy, 0, SHORE * p.ky + p.oy);
    for (const [o, k] of P.sky) g.addColorStop(o, p.css(mix(k, P.overcast, grey, SKY)));
    p.ctx.fillStyle = g;
    const x0 = Math.round(x * p.kx + p.ox);
    p.ctx.fillRect(x0, 0, Math.round((x + STRIP) * p.kx + p.ox) - x0, Math.ceil(SHORE * p.ky + p.oy) + 1);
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

  const { x: bx, y: by } = night ? marks.moon : marks.sun;
  const local = localWeather(to, sf, bx);
  if (night) {
    if (local.cloud > 0.92 || local.fog > 0.8) return;
    const base = skyAt(by);
    const r = 22;
    p.glow(dense(P.moon, 1, SKY), bx, by, 120, 0.17);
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
    // the sun: a small bright disc in a wide soft glow
    p.glow(P.sunRay, bx, by, 120, 0.5, 10);
    p.disc(P.sun, bx, by, 14);
  }
}

/**
 * Clouds, in layers: high cirrus, cumulus, low cloud behind the skyline, and
 * heavier decks when it's grey. Each cumulus is a cluster of puffs with a lit
 * top and a shaded, flatter underside. Also the rare hot-air balloon.
 */
function paintClouds(p: Pen, V: View, P: Palette, night: boolean, t: number, to: Weather, sf: Weather) {
  const skyH = SHORE - V.top;
  const wind = (to.wind + sf.wind) / 2;
  /** How much of its size a cloud may have here: it thins away as it nears the text, and passes freely below it. */
  const room = (cx: number, cy: number, rx: number, ry: number) => {
    const q = V.quiet;
    if (!q) return 1;
    const f = clamp01(Math.max((q.x0 - cx) / rx, (cx - q.x1) / rx, (cy - q.y1) / ry));
    return f < 0.2 ? 0 : f;
  };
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
  const art = (kind: CloudKind, j: number, w: Local) => cloudArt(kind, ((j % 5) + 5) % 5, Math.round(grey(w) * 4), night, CLOUD);
  const puff = (cx: number, cy: number, full: number, w: Local, j: number) => {
    const s = full * room(cx, cy, 88 * full, 36 * full);
    if (s) p.cloud(art('cumulus', j, w), cx, cy - 8 * s, 176 * s, 78 * s);
  };

  {
    // high cirrus: long thin strokes, slow; a clear day has none, so its sky stays empty
    layer(170, 2, V.top + skyH * 0.04, V.top + skyH * 0.34, 11, 0, (cx, cy, w, show, j) => {
      if (w.cloud < 0.35) return;
      const most = (90 + hash(j, 9) * 120) * (0.6 + show * 0.4);
      const len = most * room(cx, cy, most * 0.5 + 25, 12);
      if (!len) return;
      p.cloud(art('cirrus', j, w), cx, cy, len * 1.5, 34);
    });
    // cumulus, mid-sky
    layer(320, 3.5, V.top + skyH * 0.34, V.top + skyH * 0.68, 21, 0.4, (cx, cy, w, show, j, cover) => {
      puff(cx, cy, (0.85 + hash(j, 3) * 0.6) * (0.45 + cover * 0.9) * (0.5 + show * 0.5), w, j);
    });
    // a hot-air balloon drifting by now and then, on calm clear days, to the right of the text
    const calm = to.rain + sf.rain + to.snow + sf.snow + to.storm + sf.storm < 0.1 && wind < 25;
    if (!night && calm) {
      const cyc = t % 160000;
      if (cyc < 110000) {
        const u = cyc / 110000;
        const bx = V.left + (V.right - V.left) * (0.62 + u * 0.3);
        const by = Math.max(V.top + skyH * 0.55, (V.quiet?.y1 ?? V.top) + 22) + Math.sin(t / 9000) * 6;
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
    const wide = (160 + hash(j, 8) * 160) * (0.5 + g * 0.6);
    const k = room(cx, cy, wide, 10 + g * 14);
    if (k) p.cloud(art('stratus', j, w), cx, cy, wide * 2 * k, (34 + g * 40) * Math.sqrt(k));
  });
  // low cloud behind the towers
  layer(300, 4.5, SHORE - 250, SHORE - 160, 31, 0.3, (cx, cy, w, show, j, cover) => {
    puff(cx, cy, (0.7 + hash(j, 3) * 0.6) * (0.4 + cover * 1.1) * (0.5 + show * 0.5), w, j);
  });
}

/** A building's rooftop: a mechanical floor, a water tank, an antenna, or a stepped-back crown. */
function rooftop(p: Pen, b: Tower, body: Ink, P: Palette, h: number) {
  const top = SHORE - b.h;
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
/** At night a building is a solid, near-black shape against the glow: its ink becomes brightness, not transparency. */
function solid(k: Ink, back = false): Ink {
  const f = back ? 0.62 : 0.44 + k[3] * 0.4;
  return [Math.round(k[0] * f), Math.round(k[1] * f), Math.round(k[2] * f), back ? 0.8 : 0.96, k[4]];
}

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
function paintTower(p: Pen, b0: Tower, P: Palette, night: boolean, snowAt: (x: number) => number, scene: Scene) {
  const { rect, poly, ux, uy } = p;
  // stand it on the character grid: straight edges, and floors that repeat evenly
  const nx = Math.max(3, Math.round((p.gx(b0.x + b0.w) - p.gx(b0.x)) / ux));
  const b: Tower = { ...b0, x: p.gx(b0.x), w: nx * ux, h: SHORE - p.gy(SHORE - b0.h) };
  const top = SHORE - b.h;
  const colour = towerColour(b, P);
  const fac = facadeOf(b, P);
  const facM = b.back ? BACK : fac === 'curtain' ? GLASS : fac === 'banded' ? BAND : fac === 'fins' ? FIN : BLDG;
  const skin: Ink = b.back ? dense(mix(colour, P.back, 0.62), P.back[3] + (b.d - 0.45) * 0.1, BACK) : dense(colour, colour[3], facM);
  const body = night ? solid(skin, b.back) : skin;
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
  if (b.plain && !b.crown) {
    // a flat landmark roof: the plant room, a cooling unit, a mast
    const up = dense(mix(body, P.bldgDark, 0.3), body[3] + 0.08);
    rect(up, b.x + 2 * ux, top - 2 * uy, Math.round(nx * 0.45) * ux, 2 * uy);
    rect(up, b.x + Math.round(nx * 0.66) * ux, top - uy, Math.max(2, Math.round(nx * 0.18)) * ux, uy);
    if (b.h > 110) rect(dense(P.antenna, P.antenna[3]), b.x + Math.round(nx * 0.3) * ux, top - 7 * uy, ux, 5 * uy);
  }
  if (!b.plain && !b.crown && b.kind !== 'far') rooftop(p, b, body, P, hash(Math.round(b0.x), b0.w * 31 + b0.h));
  if (snowAt(b.x) > 0.25) rect(P.snowCap, b.x, top - 1.5, b.w, 2.6);
  if (!b.back && !outline && (b.kind === 'fcp' || b.kind === 'scotia' || b.kind === 'cc' || (!b.kind && hash(Math.round(b0.x), 17) < 0.07))) {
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
  const n = Math.round(b0.x * 7 + b0.h);
  const faceTop = b.crown === 'curve' ? top + uy : top;
  const floors = Math.round((SHORE - faceTop) / uy);
  // windows sit in a centred grid: two characters wide on a broad face, one on a narrow one
  const broad = nx >= 10 || (fac === 'banded' && nx >= 7);
  const step = broad ? 3 : 2;
  const pane = step - 1;
  const bays = Math.max(1, Math.floor((nx - 2 + 1) / step));
  const inset = Math.max(1, Math.round((nx - (bays * step - 1)) / 2));
  const bayX = (col: number) => b.x + (inset + col * step) * ux;
  const floorY = (row: number) => faceTop + row * uy;
  if (b.back) {
    // the back row: faint floor lines by day, a few dim lights at night
    for (let row = 3; row < floors - 1; row += 3) {
      if (!night) {
        rect(dense(mix(body, SHADED, 0.14), body[3]), b.x + ux, floorY(row), b.w - 2 * ux, uy);
        continue;
      }
      for (let col = 0; col < bays; col++) if (hash(n * 13 + col, row) < 0.16) rect(dense(P.winWarm, 0.4), bayX(col), floorY(row), pane * ux, uy);
    }
  } else if (!night) {
    // by day: one sun, on the left. The face falls off from sky-lit to street-dim, and the side is in shade
    const weight = 0.94;
    const tone = (k: number): Ink => dense(k > 0 ? mix(colour, SUNLIT, k) : mix(colour, SHADED, -k), weight, facM);
    const glass = fac === 'curtain' || fac === 'banded';
    const side = Math.max(1, Math.round(nx * 0.24));
    const sx = b.x + (nx - side) * ux;
    const tall = SHORE - faceTop;
    p.fade(tone(glass ? 0.5 : 0.34), tone(-0.08), b.x, faceTop, b.w, tall);
    p.fade(tone(-0.34), tone(-0.56), sx, faceTop, side * ux, tall);
    const rowAt = (row: number) => row / floors; // 0 at the roof, 1 at the street
    if (fac === 'curtain') {
      // glass: each pane mirrors a slightly different bit of sky, darker below the reflected horizon
      for (let row = 2; row < floors - 1; row += 2) {
        for (let col = 1; col < nx - side; col += 3) {
          const h = hash(n * 31 + col, row);
          const sky = 0.3 - 0.5 * smooth((rowAt(row) - 0.35) / 0.3);
          rect(tone(h < 0.03 ? 0.72 : sky * 0.8 - 0.2 + (h - 0.5) * 0.24), b.x + col * ux, floorY(row), 2 * ux, uy);
        }
        rect(tone(-0.5 - hash(n, row) * 0.14), sx, floorY(row), side * ux, uy);
      }
    } else if (fac === 'fins') {
      for (let col = 1; col < nx; col += 2) {
        const shade = col >= nx - side;
        p.fade(tone(shade ? -0.56 : -0.16), tone(shade ? -0.7 : -0.36), b.x + col * ux, faceTop + 3 * uy, ux, tall - 3 * uy);
      }
      for (let row = 28; row < floors - 10; row += 34) rect(tone(-0.5), b.x, floorY(row), b.w, 2 * uy);
    } else {
      // stone and concrete: ribbons of glazing, or windows one by one, each a little different
      const ribbon = fac === 'banded';
      for (let row = 3; row < floors - 3; row += ribbon ? 3 : 2) {
        for (let col = 0; col < bays; col++) {
          const x = bayX(col);
          const h = hash(n * 17 + col, row);
          const inShade = x >= sx - ux / 2;
          const k = inShade ? -0.66 - h * 0.12 : h < 0.04 ? 0.5 : -0.3 - h * 0.22 - rowAt(row) * 0.1;
          rect(tone(k), x, floorY(row), (ribbon ? step : pane) * ux, uy);
        }
      }
    }
    // a podium at the foot of anything tall, set off by a deep shadow line
    if (floors > 60) {
      rect(tone(0.12), b.x, SHORE - 17 * uy, b.w, uy);
      for (let col = 1; col < nx; col += 2) rect(tone(-0.5), b.x + col * ux, SHORE - 15 * uy, ux, 11 * uy);
    }
    // a parapet, and the dark line where it meets the street
    if (!outline) {
      rect(tone(0.6), b.x, faceTop, b.w - side * ux, uy);
      rect(tone(-0.3), b.x, faceTop + uy, b.w, uy);
    }
    rect(tone(-0.6), b.x, SHORE - 2 * uy, b.w, 2 * uy);
  } else {
    // street light climbs the first few floors, and fades
    if (!b.kind || b.kind !== 'far') p.fade(body, mix(body, [120, 84, 58, 0.96, facM], 0.5, facM), b.x, SHORE - Math.min(b.h, 46), b.w, Math.min(b.h, 46));
    rect(mix(body, [8, 9, 14, 0.96, facM], 0.45, facM), b.x + Math.round(nx * 0.76) * ux, faceTop, nx * 0.24 * ux, SHORE - faceTop);
    // by night: offices lit floor by floor, homes window by window
    const office = b.office || (!!b.kind && b.kind !== 'far');
    const lit = b.kind === 'td' ? 0.6 : b.kind === 'far' ? 0.24 : 0.38;
    const glazed = b.kind === 'td' ? P.winTd : b.kind === 'rbc' ? P.winGold : P.winWarm;
    for (let row = 3; row < floors - 3; row += 3) {
      const floorOn = office ? hash(n, row) < 0.5 : true;
      // a floor is mostly one kind of light, so it reads as a floor
      const cool = office && b.kind !== 'rbc' && hash(row + 7, n) < 0.35;
      for (let col = 0; col < bays; col++) {
        const h = hash(n * 97 + col, row);
        const on = office ? (floorOn && h < 0.86) || h < 0.05 : h < lit;
        const ink = cool || (!office && hash(col, row + n) < 0.1) ? P.winCool : glazed;
        const level = dense(ink, ink[3] * (0.3 + 0.7 * hash(col + 5, row * 3 + n) ** 1.6));
        if (hash(row, n * 31 + col) < 0.02) scene.flicker.push({ x: bayX(col), y: floorY(row), w: pane * ux, h: uy, ink: level, phase: h * 40 });
        else if (on) rect(level, bayX(col), floorY(row), pane * ux, uy);
      }
    }
  }
  if (outline) p.ctx.restore();
}

/** What sunlight and open shade pull a colour toward. */
const SUNLIT: Ink = [255, 248, 236, 1, SKY];
const SHADED: Ink = [42, 54, 78, 1, SKY];
const HILL_NIGHT: Ink = [27, 33, 42, 1, GRASS];

/**
 * The skyline: hills, both rows of buildings, landmarks, both bridges, the
 * seawall and piers. It yields every so often, so painting it can be spread
 * over several frames.
 */
function* paintSkyline(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather, scene: Scene) {
  const { rect, disc, poly, line, ux, uy } = p;
  const snowAt = (x: number) => localWeather(to, sf, x).snow;

  // far East Bay hills, then San Francisco's own, with houses stepping up them
  if (V.right > 1880) {
    const pts: number[] = [Math.max(1880, V.left), SHORE];
    for (let x = Math.max(1880, V.left); x <= V.right + 20; x += 10) pts.push(x, farHillY(x));
    pts.push(V.right + 20, SHORE);
    poly(P.hillFar, pts);
  }
  // the Marin headlands, a pale ridge behind the Golden Gate
  if (V.right > 1140 && V.left < 1600) {
    for (const [k, amp, off] of [[P.hillFar, 1, 0], [dense(P.hillFar, P.hillFar[3] * 1.7), 0.58, 40]] as const) {
      const pts: number[] = [1150, SHORE];
      for (let x = 1150; x <= 1560; x += 4) {
        const u = (x - 1150) / 410;
        pts.push(x, SHORE - amp * Math.sin(Math.PI * u) * (40 + 13 * Math.sin((x + off) / 31) + 6 * Math.sin((x + off) / 13)));
      }
      poly(k, [...pts, 1560, SHORE]);
    }
  }
  if (V.right > 1440 && V.left < 2000) {
    const pts: number[] = [1440, SHORE];
    for (let x = 1440; x <= 1995; x += 5) pts.push(x, hillY(x));
    pts.push(1995, SHORE);
    poly(night ? HILL_NIGHT : P.hill, pts);
    paintHillHomes(p, P, night);
    // Sutro Tower on Twin Peaks: legs that pinch in, three prongs that spread out
    const sx = 1625;
    const base = hillY(sx) + 2;
    const top = base - 104;
    const waist = base - 60;
    line(P.sutro, [sx - 12, base, sx - 3, waist, sx - 9, top], 1.6);
    line(P.sutro, [sx + 12, base, sx + 3, waist, sx + 9, top], 1.6);
    line(P.sutro, [sx, base, sx, top - 4], 1.6);
    for (const [dy, w] of [[8, 9], [22, 7], [40, 5]]) rect(P.sutro, sx - w, top + dy, w * 2, 1.6);
    for (let y = waist; y < base; y += 8) {
      const half = 3 + (9 * (y - waist)) / (base - waist);
      rect(dense(P.sutro, P.sutro[3] * 0.7), sx - half, y, half * 2, 1);
    }
    // Coit Tower on Telegraph Hill: a fluted white column, its arched lookout on top
    const cy = hillY(1738);
    const coit = night ? solid(P.sfWarm) : ([214, 206, 190, 0.96, BLDG] as Ink);
    for (let i = 0; i < 6; i++) rect(mix(coit, i < 3 ? SUNLIT : SHADED, night ? 0.04 : i < 3 ? 0.2 - i * 0.07 : (i - 2) * 0.13), 1734.4 + i * 1.2, cy - 33, 1.25, 35);
    rect(mix(coit, SHADED, 0.22), 1734, cy - 34, 8, 1);
    rect(coit, 1734.2, cy - 39, 7.6, 5);
    for (let i = 0; i < 4; i++) rect(night ? P.winWarm : mix(coit, SHADED, 0.6), 1735 + i * 1.75, cy - 38, 0.95, 3.4);
    rect(mix(coit, SUNLIT, 0.2), 1734.8, cy - 40.2, 6.4, 1.2);
    for (let i = 0; i < 7; i++) disc(night ? P.treeShade : P.tree, 1722 + i * 5.4, hillY(1722 + i * 5.4) + 1, 3.4, 2.8);
  }

  paintAlcatraz(p, P, night);

  paintNorthYork(p, P, night);

  // the hazy back row, then the front row
  let count = 0;
  for (const b of [...towersBack(V.left, V.right), ...scene.towers]) {
    paintTower(p, b, P, night, snowAt, scene);
    if (++count % 5 === 0) yield;
  }
  yield;

  // San Francisco's two: the Transamerica Pyramid and the Salesforce Tower
  if (V.right > 1760 && V.left < 1920) paintSfPair(p, P, night, snowAt(1880));

  // Rogers Centre, the dome at the tower's foot, its roof in ribs and panels
  const [rx, ry] = [612, SHORE - 10];
  rect(P.domeBase, rx - 64, ry, 128, 10);
  rect(P.domeBand, rx - 64, ry + 2, 128, 2);
  for (let x = rx - 60; x < rx + 60; x += 6) rect(dense(P.domeBase, P.domeBase[3] + 0.15), x, ry + 4, 1, 6);
  disc(snowAt(rx) > 0.25 ? mix(P.dome, P.snowCap, 0.6) : P.dome, rx, ry, 64, 38, Math.PI, 0);
  p.ctx.strokeStyle = p.css(P.rib);
  p.ctx.lineWidth = Math.max(1, 1.2 * p.kx);
  for (let i = 1; i <= 6; i++) {
    p.ctx.beginPath();
    p.ctx.ellipse(rx * p.kx + p.ox, ry * p.ky + p.oy, 64 * (i / 6) * p.kx, 38 * p.ky, 0, Math.PI, 0);
    p.ctx.stroke();
  }

  paintCnTower(p, P, night);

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

  yield;
  // Queens Quay: a street along the water, a low-rise row of shops and flats, a few trees
  if (V.left < QUAY_END) {
    const a = V.left - 10;
    const b = Math.min(V.right, QUAY_END);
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
  for (const [a, b] of [[V.left - 10, Math.min(V.right, QUAY_END)], [Math.max(V.left, 1740), Math.min(V.right, 1995)]]) {
    if (b <= a) continue;
    rect(P.stone, a, SHORE - 1.5, b - a, 4.5);
    rect(P.stoneDark, a, SHORE + 2.2, b - a, 1.2);
    for (let x = Math.ceil(a / 7) * 7; x < b; x += 7) rect(P.stoneDark, x, SHORE - 1.5, 0.7, 3.6);
    if (night) for (let x = Math.ceil(a / 11) * 11; x < b; x += 11) rect(P.seawall, x, SHORE - 3, 2.6, 2.6);
  }

  // piers: Toronto's slips, and the Embarcadero's sheds with the Ferry Building's clock tower
  for (const x of [880, 960, 1040]) {
    rect(P.pier, x, SHORE + 2, 30, 3);
    for (let px = x + 2; px < x + 30; px += 6) rect(dense(P.pier, P.pier[3] + 0.15, STEEL), px, SHORE + 5, 1, 4);
  }
  if (V.right > 1740 && V.left < 1990) {
    for (let x = 1748; x < 1935; x += 26) {
      rect(P.pier, x, SHORE - 7, 22, 7);
      poly(dense(P.pier, P.pier[3] + 0.1), [x - 0.5, SHORE - 7, x + 11, SHORE - 10, x + 22.5, SHORE - 7]);
      for (let ax = x + 2; ax < x + 20; ax += 4) rect(night ? P.winWarm : dense(P.pier, P.pier[3] + 0.2), ax, SHORE - 5, 2, 2.5);
    }
    // the Ferry Building: a long arcade, and the clock tower in its diminishing tiers
    const fb = night ? solid(P.ferryBldg) : ([216, 206, 184, 0.96, BLDG] as Ink);
    const fbShade = mix(fb, SHADED, night ? 0.2 : 0.4);
    rect(fb, 1916, SHORE - 13, 72, 13);
    rect(mix(fb, SHADED, 0.25), 1916, SHORE - 14.2, 72, 1.2);
    for (let ax = 1918; ax < 1986; ax += 3.6) {
      const k = night ? P.winWarm : fbShade;
      rect(k, ax, SHORE - 6.5, 2, 5);
      disc(k, ax + 1, SHORE - 6.5, 1, 1, Math.PI, 0);
      rect(dense(k, k[3] * 0.8), ax + 0.3, SHORE - 11.4, 1.4, 1.8);
    }
    const ft = 1952;
    for (const [y, h, w] of [[60, 47, 4.6], [68, 8, 3.6], [74, 6, 2.6]] as const) {
      rect(fb, ft - w, SHORE - y, w * 2, h);
      rect(mix(fb, SHADED, night ? 0.15 : 0.3), ft + w * 0.4, SHORE - y, w * 0.6, h);
      rect(mix(fb, SUNLIT, night ? 0 : 0.3), ft - w - 0.5, SHORE - y - 0.6, w * 2 + 1, 1.1);
    }
    for (let y = SHORE - 42; y < SHORE - 16; y += 6) for (const dx of [-2, 1]) rect(night ? P.winWarm : fbShade, ft + dx, y, 1.1, 3);
    for (const dx of [-2.2, -0.5, 1.2]) rect(night ? P.winWarm : fbShade, ft + dx, SHORE - 66.6, 1, 5);
    poly(mix(fb, SHADED, 0.2), [ft - 2.6, SHORE - 74, ft, SHORE - 81, ft + 2.6, SHORE - 74]);
    disc(fbShade, ft, SHORE - 52, 3.4);
    disc(night ? P.winCool : ([246, 242, 230, 1, BLDG] as Ink), ft, SHORE - 52, 2.8);
    line([52, 50, 52, 1, STEEL], [ft, SHORE - 54, ft, SHORE - 52, ft + 1.5, SHORE - 51.4], 0.5);
    rect(P.antenna, ft - 0.25, SHORE - 90, 0.5, 9.5);
    rect(P.flagSF, ft + 0.3, SHORE - 90, 5, 2.8);
  }

  yield;
  paintBridgeEnds(p, V, P, night);
  // the Golden Gate: two towers with their portal struts, main cables and suspenders, the deck
  if (V.right > GG.a - 20 && V.left < GG.b + 20) {
    const cab = GG.top - 6;
    const leg = 4.5; // the cables pass over the caps, not between the legs
    rect(P.ggbDeck, GG.a - 4, GG.deck, GG.b - GG.a + 8, 4);
    // the stiffening truss under the roadway: posts, braces and a bottom chord
    const under = p.gy(GG.deck + 4);
    const truss = dense(P.ggbDeck, P.ggbDeck[3] * 0.75, STEEL);
    for (let x = p.gx(GG.a - 2), i = 0; x < GG.b + 2; x += ux, i++) {
      if (i % 4 === 0) rect(truss, x, under, ux, 2 * uy);
      else if (i % 4 === 2) rect(dense(truss, truss[3] * 0.6), x, under + uy, ux, uy);
    }
    rect(truss, GG.a - 4, under + 2 * uy, GG.b - GG.a + 8, uy);
    line(P.ggbCable, cable(GG.t1 + leg, cab, GG.t2 - leg, cab, GG.deck - 8 - cab), 1.4);
    line(P.ggbCable, cable(GG.a, GG.deck, GG.t1 - leg, cab, 10), 1.4);
    line(P.ggbCable, cable(GG.t2 + leg, cab, GG.b, GG.deck, 10), 1.4);
    for (let x = GG.t1 + 10; x < GG.t2 - 7; x += 5) {
      const u = (x - GG.t1 - leg) / (GG.t2 - GG.t1 - 2 * leg);
      const y = cab + (GG.deck - 8 - cab) * 4 * u * (1 - u);
      rect(dense(P.ggbCable, P.ggbCable[3] * 0.55), x, y, 0.7, GG.deck - y);
    }
    for (const [x0, x1] of [[GG.a, GG.t1 - leg], [GG.t2 + leg, GG.b]]) {
      for (let x = x0 + 5; x < x1 - 2; x += 5) {
        const u = (x - x0) / (x1 - x0);
        const y = x0 === GG.a ? GG.deck + (cab - GG.deck) * u + 40 * u * (1 - u) : cab + (GG.deck - cab) * u + 40 * u * (1 - u);
        rect(dense(P.ggbCable, P.ggbCable[3] * 0.55), x, y, 0.7, Math.max(0, GG.deck - y));
      }
    }
    for (const t0 of [GG.t1, GG.t2]) {
      const tx = p.gx(t0);
      // concrete pier and its fender
      rect(P.domeBase, tx - 11, SHORE - 5, 22, 5);
      rect(mix(P.domeBase, SHADED, 0.3), tx + 4, SHORE - 5, 7, 5);
      // each leg steps in as it climbs, fluted, lit from the left
      const steps = [[SHORE - 5, GG.top + 66, 3.3], [GG.top + 66, GG.top + 42, 3], [GG.top + 42, GG.top + 20, 2.7], [GG.top + 20, GG.top - 4, 2.4]];
      for (const side of [-1, 1]) {
        for (const [y1, y0, w] of steps) {
          const x = side < 0 ? tx - 3.2 - w : tx + 3.2;
          rect(P.ggb, x, y0, w, y1 - y0);
          rect(mix(P.ggb, SUNLIT, night ? 0.1 : 0.28), x, y0, w * 0.28, y1 - y0);
          rect(mix(P.ggb, SHADED, night ? 0.35 : 0.42), x + w * 0.72, y0, w * 0.28, y1 - y0);
        }
      }
      // deep portal struts above the road, with their bracketed corners
      for (const y of [GG.top - 1, GG.top + 20, GG.top + 42, GG.top + 66]) {
        rect(P.ggb, tx - 3.4, y, 6.8, 4.4);
        rect(mix(P.ggb, SHADED, 0.4), tx - 3.4, y + 3.4, 6.8, 1);
        for (const dx of [-1.6, 0, 1.6]) rect(mix(P.ggb, SHADED, 0.3), tx + dx - 0.2, y + 0.8, 0.4, 2.2);
        for (const side of [-1, 1]) poly(P.ggb, [tx + side * 3.3, y + 4.2, tx + side * 1.7, y + 4.2, tx + side * 3.3, y + 7]);
      }
      // cross-braces below it
      line(P.ggb, [tx - 3.2, GG.deck + 8, tx + 3.2, SHORE - 6], 0.9);
      line(P.ggb, [tx + 3.2, GG.deck + 8, tx - 3.2, SHORE - 6], 0.9);
      // stepped caps where the cables pass over
      for (const side of [-1, 1]) {
        rect(P.ggb, tx + side * 4.5 - 1.7, GG.top - 5.4, 3.4, 1.6);
        rect(P.ggb, tx + side * 4.5 - 1, GG.top - 7, 2, 1.8);
      }
      rect(P.ggbDeck, tx - 8, GG.deck, 16, 4);
    }
    if (night) {
      for (let x = GG.a; x < GG.b; x += 9) rect(dense(P.winWarm, 0.8, LIGHT), x, GG.deck - 1.6, 2.4, 2);
      const main = cable(GG.t1 + leg, cab, GG.t2 - leg, cab, GG.deck - 8 - cab);
      for (let i = 2; i < main.length - 2; i += 4) rect(dense(P.winWarm, 0.72, LIGHT), main[i], main[i + 1], 1.4, 1.4);
    }
  }

  paintAnchorages(p, V, P, night);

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

/** The street that runs straight up Twin Peaks, for the cable car. */
const HILL_ST = { x: 1658, y0: SHORE - 3, y1: SHORE - 70 };

/**
 * The CN Tower, to its real proportions: 553 m at 0.463 units a metre. Three
 * legs splay out at the foot around a hexagonal core; the pod sits at 335 m,
 * a white radome ring under dark observation decks; the SkyPod at 447 m; and
 * above the concrete, the mast steps in as it climbs.
 */
function paintCnTower(p: Pen, P: Palette, night: boolean) {
  const { rect, poly } = p;
  const cx = p.gx(702);
  const stone = night ? solid(P.cn) : P.cn;
  const lit = night ? 0.1 : 0.34;
  const dim = night ? 0.45 : 0.5;
  // a turned shape: slices across it run from the lit side round to the shaded one
  const turned = (k: Ink, y0: number, h0: number, y1: number, h1: number) => {
    const N = 14;
    for (let i = 0; i < N; i++) {
      const a = -Math.cos((i / N) * Math.PI);
      const b = -Math.cos(((i + 1) / N) * Math.PI);
      const u = (i + 0.5) / N;
      const c = u < 0.34 ? mix(k, SUNLIT, lit * (1 - Math.abs(u - 0.2) / 0.2) * 0.8) : mix(k, SHADED, dim * ((u - 0.34) / 0.66) ** 1.3);
      const over = i < N - 1 ? 0.15 : 0;
      poly(c, [cx + a * h0, y0, cx + b * h0 + over, y0, cx + b * h1 + over, y1, cx + a * h1, y1]);
    }
  };

  // the shaft: a long concave taper into the three legs
  const half = (y: number) => {
    const u = (y - 320) / (SHORE - 320);
    return 3.7 + 3.4 * u + 7.6 * u ** 3.4;
  };
  const side = (a: (y: number) => number, b: (y: number) => number) => {
    const pts: number[] = [];
    for (let y = 320; y <= SHORE; y += 3) pts.push(cx + a(y), y);
    pts.push(cx + a(SHORE), SHORE, cx + b(SHORE), SHORE);
    for (let y = SHORE; y >= 320; y -= 3) pts.push(cx + b(y), y);
    return pts;
  };
  const front = (y: number) => 1 + ((y - 320) / (SHORE - 320)) * 1.5;
  poly(mix(stone, SUNLIT, lit * 0.7), side((y) => -half(y), (y) => -half(y) * 0.6)); //  the west leg, in the sun
  poly(mix(stone, SHADED, dim * 0.75), side((y) => -half(y) * 0.6, (y) => -front(y))); // the recess beside it
  poly(mix(stone, SHADED, dim * 0.9), side((y) => front(y), (y) => half(y) * 0.6));
  poly(mix(stone, SHADED, dim * 0.55), side((y) => half(y) * 0.6, half)); //              the east leg, in shade
  poly(mix(stone, SUNLIT, lit * 0.35), side((y) => -front(y), (y) => front(y) * 0.2)); // the leg toward us, its two faces
  poly(mix(stone, SHADED, dim * 0.25), side((y) => front(y) * 0.2, front));
  // the glass lifts up the recess, and the faint lines of each concrete pour
  poly(night ? P.cnGlass : mix(P.cnGlass, SUNLIT, 0.12), side((y) => -front(y) - 0.9, (y) => -front(y) - 0.2));
  for (let y = 336; y < SHORE - 2; y += 7) rect(dense(mix(stone, SHADED, 0.5), 0.3), cx - half(y), y, half(y) * 2, 0.4);

  // the pod, bottom to top: brackets, radome, decks, roof
  turned(mix(stone, SHADED, 0.35), 320.5, 8.6, 325.5, 4.2);
  const white: Ink = night ? mix(stone, SUNLIT, 0.22) : [232, 232, 230, 0.98, STEEL];
  turned(white, 317.6, 12.4, 319.2, 11.9); //                 the radome: an inflated white ring
  turned(white, 314.6, 12.2, 317.7, 12.7);
  turned(mix(white, SHADED, 0.1), 319, 11.9, 320.6, 9.4);
  turned(mix(stone, SHADED, 0.3), 313.8, 13, 314.8, 13);
  const glass: Ink = night ? P.cnGlass : [52, 60, 74, 0.98, GLASS];
  for (const [y0, y1, w] of [[310.6, 313.8, 13.2], [306.8, 309.8, 12.2]] as const) {
    turned(glass, y0, w, y1, w); //                                the two window bands, mullioned
    for (let i = 1; i < 22; i++) rect(dense(mix(stone, SHADED, 0.3), 0.75), cx - Math.cos((i / 22) * Math.PI) * w - 0.15, y0, 0.3, y1 - y0);
    turned(mix(stone, SUNLIT, 0.1), y0 - 0.8, w + 0.2, y0, w + 0.2);
  }
  turned(mix(stone, SHADED, 0.15), 309.8, 12.8, 310, 12.8);
  turned(mix(stone, SHADED, 0.2), 304.6, 10.4, 306.2, 11.6);
  turned(mix(stone, SHADED, 0.05), 301.8, 7.2, 304.6, 7.6);
  turned(mix(stone, SHADED, 0.3), 299.6, 4.6, 301.8, 5);

  // the upper shaft, then the SkyPod
  turned(stone, 268, 2.3, 299.8, 3.1);
  turned(mix(stone, SHADED, 0.3), 266.4, 3.6, 269.4, 2.3);
  turned(white, 264.8, 4.1, 266.5, 3.9);
  turned(glass, 262.6, 4, 264.8, 4.2);
  turned(white, 261.4, 3.4, 262.7, 4.1);
  turned(stone, 258.4, 2, 261.5, 2.2);
  // the mast, stepping in, with its collars
  const mast: Ink = night ? mix(solid(P.antenna), SUNLIT, 0.06) : [206, 206, 206, 0.96, STEEL];
  for (const [y0, y1, w] of [[247, 258.6, 1.5], [236, 247, 1.1], [225, 236, 0.8], [214, 225, 0.45]] as const) {
    turned(mast, y0, w, y1, w);
    rect(mix(mast, SHADED, 0.5), cx - w - 0.3, y1 - 0.8, w * 2 + 0.6, 0.8);
  }
}

/** Twin Peaks' streets: terraces of narrow row houses climbing to a green crown, and the Painted Ladies at the foot. */
function paintHillHomes(p: Pen, P: Palette, night: boolean) {
  const { rect, poly, disc, line } = p;
  const pane: Ink = night ? P.winWarm : [78, 88, 98, 0.95, WIN];
  const house = (x: number, y: number, w: number, h: number, seed: number) => {
    const base = P.houses[Math.floor(hash(seed, 9) * P.houses.length)];
    const k = night ? mix(solid(base), [0, 0, 0, 1, BLDG], 0.12) : base;
    rect(k, x, y - h, w, h);
    rect(mix(k, SHADED, night ? 0.2 : 0.34), x + w * 0.82, y - h, w * 0.18, h);
    if (hash(seed, 3) < 0.45) poly(mix(k, SHADED, night ? 0.3 : 0.45), [x - 0.3, y - h, x + w / 2, y - h - w * 0.45, x + w + 0.3, y - h]);
    else rect(mix(k, SUNLIT, night ? 0.04 : 0.4), x - 0.2, y - h - 0.6, w + 0.4, 0.8);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
      if (night && hash(seed * 4 + r * 2 + c, 5) > 0.42) continue;
      rect(pane, x + w * (0.16 + c * 0.36), y - h + 1.2 + r * h * 0.42, w * 0.2, h * 0.2);
    }
  };
  // back to front, each terrace a little lower on the slope and a little larger
  for (let row = 0; row < 9; row++) {
    const f = 0.83 - row * 0.095;
    const w0 = 3.8 + row * 0.22;
    for (let x = 1500 + hash(row, 1) * 4, i = 0; x < 1762; i++) {
      const w = w0 + hash(i, 40 + row) * 1.5;
      const rise = (SHORE - hillY(x + w / 2)) * f;
      const inStreet = Math.abs(x + w / 2 - HILL_ST.x) < 6.5 - row * -0.35;
      if (rise > 6 && !inStreet && (x < 1708 || row > 4)) {
        const y = SHORE - rise;
        if (hash(i, 60 + row) < 0.14) {
          disc(night ? P.treeShade : P.tree, x + w / 2, y - 2, w * 0.6, 2.6);
          disc(night ? P.tree : P.treeLit, x + w * 0.35, y - 3, w * 0.3, 1.3);
        } else house(x, y, w, 5.2 + row * 0.25 + hash(i, 50 + row) * 2.4, i * 31 + row * 977);
      }
      x += w + 0.2;
    }
  }
  // the street, straight up and over the brow, with its cable slot
  const { x: sx, y0, y1 } = HILL_ST;
  const road: Ink = night ? mix(solid(P.road), [0, 0, 0, 1, ROAD], 0.2) : [156, 156, 154, 0.96, ROAD];
  poly(road, [sx - 6.5, y0 + 3, sx - 2.4, y1, sx + 2.4, y1, sx + 6.5, y0 + 3]);
  for (const d of [-0.36, 0.36]) line(mix(road, SHADED, 0.5), [sx + d * 6.5, y0 + 3, sx + d * 2.4, y1], 0.4);
  for (let i = 0; i < 6; i++) rect(mix(road, night ? P.winWarm : SUNLIT, night ? 0.25 : 0.4), sx - 5.8 + i * 0.62, y0 - 3 - i * 10.5, 11.6 - i * 1.24, 0.7);

  // the Painted Ladies: seven Victorians in a row, bay window one side, gable on the other
  const lawn: Ink = night ? solid(P.grass) : P.grass;
  rect(lawn, 1548, SHORE - 3.4, 102, 5);
  for (let i = 0; i < 7; i++) {
    const w = 11.6;
    const x = 1562 + i * (w + 0.5);
    const y = SHORE - 3;
    const h = 17.5;
    const base = P.houses[[0, 4, 5, 1, 3, 2, 4][i] % P.houses.length];
    const k = night ? mix(solid(base), SUNLIT, 0.03) : mix(base, SUNLIT, 0.12);
    const trim = mix(k, SUNLIT, night ? 0.14 : 0.65);
    const roof = mix(k, SHADED, night ? 0.45 : 0.7);
    rect(k, x, y - h, w, h);
    poly(roof, [x - 0.5, y - h + 0.4, x + w / 2, y - h - 8, x + w + 0.5, y - h + 0.4]);
    poly(k, [x + 1, y - h + 0.4, x + w / 2, y - h - 6, x + w - 1, y - h + 0.4]);
    line(trim, [x - 0.4, y - h + 0.2, x + w / 2, y - h - 7.6, x + w + 0.4, y - h + 0.2], 0.6);
    rect(pane, x + w / 2 - 1, y - h - 3.2, 2, 2.4);
    rect(trim, x - 0.2, y - h, w + 0.4, 0.9);
    // the two-storey bay, standing proud in the sun
    rect(mix(k, SUNLIT, night ? 0.04 : 0.22), x + 1, y - h + 2, 5, h - 4.6);
    rect(mix(k, SHADED, night ? 0.2 : 0.3), x + 6, y - h + 2, 0.7, h - 4.6);
    for (const fy of [3, 9.2]) {
      rect(trim, x + 0.8, y - h + fy - 1, 5.6, 0.6);
      for (const dx of [1.5, 3, 4.5]) if (!night || hash(i * 9 + fy, dx) < 0.7) rect(pane, x + dx, y - h + fy, 1, 3.4);
    }
    rect(trim, x + 7.2, y - h + 2.4, 3, 5);
    rect(pane, x + 7.8, y - h + 3, 1.8, 3.8);
    rect(mix(k, SHADED, 0.55), x + 7.5, y - 7.4, 2.4, 5.2); // the door, up its steps
    for (let q = 0; q < 3; q++) rect(trim, x + 7.1 - q * 0.3, y - 2.3 + q * 0.8, 3.2 + q * 0.6, 0.5);
  }
  for (const x of [1554, 1650]) {
    disc(night ? P.treeShade : P.tree, x, SHORE - 9, 5, 5.4);
    disc(night ? P.tree : P.treeLit, x - 1.6, SHORE - 11, 2.4, 2.4);
  }
}

/**
 * North York's downtown, up Yonge Street on the horizon behind the dome:
 * Hullmark Centre, the curved green twins of Emerald Park, the Gibson Square
 * pair, and the North American Centre's two rose-glass towers. Softer than the towers in
 * front, as it's a good way further off.
 */
function paintNorthYork(p: Pen, P: Palette, night: boolean) {
  const { rect, poly } = p;
  const haze: Ink = [206, 216, 228, 0.97, GLASS];
  const tone = (c: RGB): Ink => (night ? [c[0] * 0.3 + 8, c[1] * 0.32 + 10, c[2] * 0.36 + 24, 0.94, GLASS].map((v, i) => (i < 3 ? Math.round(v) : v)) as unknown as Ink : mix([c[0], c[1], c[2], 0.97, GLASS], haze, 0.24));
  /** A tower between two edges, each given as a function of height above the ground. */
  const tower = (k: Ink, h: number, west: (y: number) => number, east: (y: number) => number, cap: [number, number], floor: number, seed: number) => {
    const ys = Array.from({ length: 25 }, (_, i) => (i / 24) * h);
    const shape = (a: (y: number) => number, b: (y: number) => number, ca: number, cb: number) => {
      const pts: number[] = [];
      for (const y of ys) pts.push(a(y), SHORE - y);
      pts.push(a(h), SHORE - h - ca, b(h), SHORE - h - cb);
      for (let i = ys.length - 1; i >= 0; i--) pts.push(b(ys[i]), SHORE - ys[i]);
      return pts;
    };
    const fold = (y: number) => west(y) + (east(y) - west(y)) * 0.68;
    const atFold = cap[0] + (cap[1] - cap[0]) * 0.68;
    poly(mix(k, SUNLIT, night ? 0.02 : 0.16), shape(west, fold, cap[0], atFold));
    poly(mix(k, SHADED, night ? 0.3 : 0.28), shape(fold, east, atFold, cap[1]));
    for (let y = 40, r = 0; y < h - 1; y += floor, r++) {
      const [a, b] = [west(y), east(y)];
      if (!night) {
        rect(dense(mix(k, SUNLIT, 0.6), 0.9), a, SHORE - y, b - a, 0.6); // balcony slabs
        continue;
      }
      for (let x = a + 1, c = 0; x < b - 1.4; x += 1.9, c++) if (hash(seed + r, c) < 0.3) rect(dense(P.winWarm, P.winWarm[3] * 0.8), x, SHORE - y, 1.1, 0.9);
    }
  };
  const flat = (x: number) => () => x;
  const green: RGB = [104, 152, 138];
  const blue: RGB = [122, 150, 172];

  // Hullmark Centre: a tall slab and its shorter partner, each with a raised corner
  tower(tone(blue), 118, flat(553), flat(568), [7, 0], 2.8, 960);
  tower(tone(blue), 92, flat(570), flat(581), [0, 5], 2.8, 990);
  // Gibson Square's pair, with their framed crowns
  for (const [x, h] of [[627, 104], [641, 97]]) {
    tower(tone([148, 158, 170]), h, flat(x), flat(x + 11.5), [0, 0], 2.8, x);
    for (const q of [0, 5.2, 10.5]) rect(tone([148, 158, 170]), x + q, SHORE - h - 6, 1, 6);
    rect(night ? dense(P.winCool, 0.5) : mix(tone([148, 158, 170]), SUNLIT, 0.4), x, SHORE - h - 7, 11.5, 1.3);
  }
  // Emerald Park: two green towers that swell and lean toward each other, sliced off at a slant
  const swell = (y: number, h: number) => Math.sin(clamp01(y / h) * Math.PI * 0.86) * 3.6;
  tower(tone(green), 112, (y) => 588 - swell(y, 112), (y) => 601 - swell(y, 112) * 0.35, [0, 11], 2.6, 1020);
  tower(tone(green), 98, (y) => 606 + swell(y, 98) * 0.35, (y) => 619 + swell(y, 98), [10, 0], 2.6, 1050);

  // North American Centre at Finch: two towers banded in rose glass and pink granite,
  // a row of square windows under each parapet, one with its slanted glass shoulder
  const granite = tone([196, 168, 152]);
  const rose = night ? mix(granite, SHADED, 0.35) : tone([214, 176, 184]);
  const block = (x: number, w: number, h: number, seed: number, shade: number) => {
    const body = mix(granite, SHADED, shade);
    rect(body, x, SHORE - h, w, h);
    for (let y = 36; y < h - 8; y += 3) {
      if (!night) rect(mix(y > h * 0.55 ? rose : mix(rose, [96, 78, 82, 1, GLASS], 0.45), SHADED, shade), x, SHORE - y - 1.8, w, 1.8); // sky above, the city's reflection below
      else for (let wx = x + 0.8, c = 0; wx < x + w - 1; wx += 1.9, c++) if (hash(seed + Math.round(y), c) < 0.34) rect(dense(P.winWarm, P.winWarm[3] * 0.8), wx, SHORE - y - 1.4, 1.2, 1);
    }
    for (let wx = x + 1; wx < x + w - 0.8; wx += 1.9) rect(night ? P.winWarm : mix(rose, SUNLIT, 0.5), wx, SHORE - h + 3.6, 1, 1.2);
  };
  const slot = mix(granite, SHADED, night ? 0.5 : 0.62);
  block(674, 8.6, 88, 1080, 0);
  block(682.6, 3.6, 86, 1090, 0.26);
  rect(slot, 660.6, SHORE - 92, 1, 92);
  block(655, 5.6, 80, 1100, 0);
  poly(night ? mix(rose, P.winCool, 0.25) : mix(rose, SUNLIT, 0.35), [655, SHORE - 80, 660.6, SHORE - 92, 660.6, SHORE - 80]);
  block(661.6, 7, 100, 1110, 0);
  block(668.6, 3.8, 97, 1120, 0.26);
}

const cypress = (p: Pen, P: Palette, night: boolean, x: number, y: number, r: number) => {
  p.disc(night ? [19, 27, 32, 1, TREE] : P.tree, x, y - r * 0.5, r, r * 0.8);
  p.disc(night ? [29, 40, 42, 1, TREE] : P.treeLit, x - r * 0.35, y - r * 0.8, r * 0.5, r * 0.38);
};

/** The land the Golden Gate stands on: the bare Marin Headlands to the north, and Fort Point under the wooded Presidio bluff. */
function paintBridgeEnds(p: Pen, V: View, P: Palette, night: boolean) {
  const { rect, poly } = p;
  const rock: Ink = night ? [40, 42, 52, 1, STONE] : [142, 130, 112, 0.96, STONE];
  if (V.left < 1206 && V.right > 1080) {
    const grass: Ink = night ? HILL_NIGHT : [148, 158, 104, 0.96, GRASS];
    const ridge = (a: number, b: number, drop: (x: number) => number) => {
      const pts = [a, SHORE + 1];
      for (let x = a; x <= b; x += 2) pts.push(x, Math.min(SHORE + 1, headY(x) + drop(x)));
      return [...pts, b, SHORE + 1];
    };
    poly(grass, ridge(1082, 1206, () => 0));
    // the spur that falls toward the water is in shade, with gullies down its face
    poly(mix(grass, SHADED, night ? 0.25 : 0.2), ridge(1148, 1206, (x) => Math.max(0, 16 - (x - 1148) * 0.7)));
    poly(mix(grass, SUNLIT, night ? 0.03 : 0.16), ridge(1096, 1140, (x) => 1.5 + Math.abs(x - 1122) * 0.3));
    poly(grass, ridge(1092, 1140, (x) => 9 + Math.abs(x - 1120) * 0.35));
    for (const [x, y, l] of [[1163, 27, 14], [1175, 19, 11], [1187, 12, 6]]) poly(mix(grass, SHADED, night ? 0.4 : 0.32), [x, SHORE - y, x + 2, SHORE - y + 1, x + 5 + l * 0.3, SHORE - y + l, x + 2 + l * 0.2, SHORE - y + l]);
    // sea cliff
    poly(rock, [1086, SHORE + 2, 1094, SHORE - 2, 1126, SHORE - 3.4, 1152, SHORE - 5, 1170, SHORE - 7, 1186, SHORE - 6, 1197, SHORE - 3, 1207, SHORE + 2]);
    poly(mix(rock, SHADED, 0.35), [1150, SHORE + 2, 1172, SHORE - 2, 1190, SHORE - 2.4, 1207, SHORE + 2]);
    for (let i = 0; i < 9; i++) {
      const x = 1096 + i * 6.4;
      cypress(p, P, night, x, headY(x) + 5 + hash(i, 61) * 0.55 * (SHORE - headY(x)), 1.6 + hash(i, 62) * 1.2);
    }
  }
  if (V.right > 1426 && V.left < 1510) {
    // trees over the bluff, then the rocks and the brick fort at its foot
    for (let i = 0; i < 34; i++) {
      const x = 1452 + hash(i, 63) * 50;
      const y = hillY(x) + 2 + (i / 34) * (SHORE - hillY(x) - 8);
      cypress(p, P, night, x, y, 2.6 + (i / 34) * 1.6);
    }
    poly(rock, [1428, SHORE + 2, 1433, SHORE - 2.5, 1462, SHORE - 4, 1500, SHORE - 2.5, 1512, SHORE + 2]);
    const brick: Ink = night ? [64, 46, 50, 1, BLDG] : [166, 106, 84, 0.96, BLDG];
    rect(brick, 1434, SHORE - 12, 18, 10);
    rect(mix(brick, SHADED, 0.35), 1447, SHORE - 12, 5, 10);
    rect(mix(brick, SUNLIT, night ? 0.08 : 0.45), 1433.5, SHORE - 13, 19, 1.1);
    for (let i = 0; i < 6; i++) for (const y of [10, 5.6]) rect(night && hash(i, y) < 0.5 ? P.winWarm : mix(brick, SHADED, 0.65), 1435.4 + i * 2.8, SHORE - y, 1.3, 2);
  }
}

/** The concrete pylons at either end, where the cables come down and the road runs ashore, and the arch over Fort Point. */
function paintAnchorages(p: Pen, V: View, P: Palette, night: boolean) {
  const { rect, line } = p;
  if (V.right < 1140 || V.left > 1480) return;
  const stone: Ink = night ? [74, 76, 92, 1, STONE] : [204, 198, 186, 0.97, STONE];
  const pylon = (x: number, w: number, foot: number) => {
    rect(stone, x, GG.deck - 7, w, foot - GG.deck + 7);
    rect(mix(stone, SHADED, 0.32), x + w * 0.68, GG.deck - 7, w * 0.32, foot - GG.deck + 7);
    rect(mix(stone, SUNLIT, night ? 0.1 : 0.5), x - 0.6, GG.deck - 8, w + 1.2, 1.2);
    for (const u of [0.22, 0.48]) rect(mix(stone, SHADED, 0.25), x + w * u, GG.deck - 5, 0.6, foot - GG.deck + 3);
  };
  line(P.ggb, cable(1433, SHORE - 14, 1455, SHORE - 14, -10), 1.5);
  for (let x = 1436; x < 1455; x += 3.6) {
    const u = (x - 1433) / 22;
    rect(dense(P.ggb, P.ggb[3] * 0.8), x, GG.deck + 5, 0.8, SHORE - 14 - 40 * u * (1 - u) - GG.deck - 5);
  }
  pylon(1429, 4, SHORE - 2);
  pylon(1455, 8, SHORE - 14);
  pylon(1152, 8, GG.deck + 15);
  // brush and trees grow up around their feet
  for (const [x, y, r] of [[1151, 17, 2.4], [1156, 15, 2], [1161, 15, 2.2], [1454, 14, 3], [1459, 13, 3.4], [1465, 16, 3.6], [1468, 24, 3.4]]) cypress(p, P, night, x, SHORE - y, r);
}

/** Alcatraz out in the bay, seen under the Golden Gate's deck: the cellhouse, the lighthouse, the water tower. */
function paintAlcatraz(p: Pen, P: Palette, night: boolean) {
  const { rect, poly, disc } = p;
  const x = 1338;
  const y = SHORE;
  const rock: Ink = night ? [38, 44, 58, 1, STONE] : [146, 142, 126, 0.95, STONE];
  const wall: Ink = night ? [58, 62, 80, 1, BLDG] : [214, 206, 188, 0.96, BLDG];
  poly(rock, [x - 34, y, x - 30, y - 4, x - 21, y - 6.5, x - 14, y - 9, x + 12, y - 9.5, x + 20, y - 6, x + 30, y - 4, x + 35, y]);
  poly(mix(rock, SHADED, 0.35), [x + 12, y - 9.5, x + 20, y - 6, x + 30, y - 4, x + 35, y, x + 4, y]);
  for (let i = 0; i < 9; i++) disc(night ? P.treeShade : P.tree, x - 27 + i * 6.6, y - 4 - hash(i, 3) * 2, 2.6, 1.6);
  rect(wall, x - 13, y - 15, 25, 6.5);
  rect(mix(wall, SUNLIT, night ? 0.05 : 0.4), x - 13.4, y - 15.6, 25.8, 0.9);
  for (let i = 0; i < 9; i++) if (!night || hash(i, 8) < 0.4) rect(night ? P.winWarm : mix(wall, SHADED, 0.6), x - 11.6 + i * 2.6, y - 13.4, 1.1, 3.4);
  rect(wall, x - 18, y - 24, 2, 16);
  rect(mix(wall, SHADED, 0.6), x - 18.5, y - 25.4, 3, 1.5);
  disc(night ? ([255, 236, 190, 1, WIN] as Ink) : mix(wall, SUNLIT, 0.5), x - 17, y - 26.2, 1);
  for (const d of [-1.8, 1.2]) rect(mix(wall, SHADED, 0.5), x + 18 + d, y - 14, 0.6, 8);
  rect(mix(wall, SHADED, 0.15), x + 15.6, y - 17.4, 4.6, 3.6);
}

/** The Transamerica Pyramid, white quartz with its two wings and louvred spire, and the Salesforce Tower's rounded glass. */
function paintSfPair(p: Pen, P: Palette, night: boolean, snow: number) {
  const { rect, poly, line, disc } = p;
  {
    const x = 1799;
    const H = 172;
    const W = 17;
    const at = (h: number) => Math.max(0.3, W * (1 - h / H)); // half its width, h up
    const k: Ink = night ? [92, 98, 120, 1, BLDG] : [232, 229, 220, 0.98, BLDG];
    const dark = mix(k, SHADED, night ? 0.4 : 0.34);
    const ridge = 0.34; // where its two faces meet, from the middle
    // the wings: lift shaft and stair, standing straight up out of the slope
    for (const side of [-1, 1]) {
      const out = at(96);
      poly(side < 0 ? mix(k, SHADED, 0.12) : mix(k, SHADED, night ? 0.5 : 0.48), [x + side * out, SHORE - 96, x + side * out, SHORE - 131, x + side * (out - 2), SHORE - 134, x + side * at(134), SHORE - 134, x + side * at(96) * 0.6, SHORE - 96]);
    }
    poly(k, [x - W, SHORE, x, SHORE - H, x + W * ridge, SHORE]);
    poly(dark, [x + W * ridge, SHORE, x, SHORE - H, x + W, SHORE]);
    // forty-eight floors of windows, closing up toward the spire
    for (let h = 11, r = 0; h < 132; h += 2.7, r++) {
      const w = at(h);
      if (!night) {
        rect([118, 124, 132, 0.95, BAND], x - w + 0.7, SHORE - h, w * (1 + ridge) - 1, 1.1);
        rect([66, 74, 88, 0.95, BAND], x + w * ridge + 0.3, SHORE - h, w * (1 - ridge) - 0.9, 1.1);
      } else for (let q = x - w + 0.8, c = 0; q < x + w - 1; q += 1.7, c++) if (hash(r + 300, c >> 1) < 0.36) rect(P.winWarm, q, SHORE - h, 1.1, 1.1);
    }
    // the louvred cap, then the light at its very top
    for (let h = 138; h < 166; h += 2) rect(dense(mix(k, SHADED, 0.5), 0.5), x - at(h) + 0.2, SHORE - h, at(h) * 2 - 0.4, 0.5);
    rect(night ? mix(k, SUNLIT, 0.5) : mix(k, SHADED, 0.2), x - 0.35, SHORE - H - 9, 0.7, 12);
    if (night) disc([255, 246, 220, 1, WIN], x, SHORE - H - 9, 1);
    // the open zigzag of columns it stands on
    for (let q = x - W; q < x + W - 1; q += 4.25) {
      poly(mix(dark, SHADED, 0.5), [q + 0.5, SHORE, q + 2.1, SHORE - 7, q + 3.7, SHORE]);
    }
  }
  {
    const x = 1881;
    const H = 188;
    // a rounded square drawn slowly in, then over the top
    const at = (h: number) => {
      const u = h / H;
      return 12.6 * (1 - 0.16 * u * u) * (u > 0.86 ? Math.sqrt(Math.max(0, 1 - ((u - 0.86) / 0.14) ** 2.4)) * 0.75 + 0.25 * (u < 1 ? 1 : 0) : 1);
    };
    const k: Ink = night ? [56, 64, 88, 1, GLASS] : [164, 182, 198, 0.97, GLASS];
    const N = 12;
    for (let i = 0; i < N; i++) {
      const a = -Math.cos((i / N) * Math.PI);
      const b = -Math.cos(((i + 1) / N) * Math.PI);
      const u = (i + 0.5) / N;
      const c = u < 0.36 ? mix(k, SUNLIT, (night ? 0.06 : 0.42) * (1 - Math.abs(u - 0.2) / 0.2)) : mix(k, SHADED, (night ? 0.45 : 0.5) * ((u - 0.36) / 0.64));
      const pts: number[] = [];
      for (let h = 0; h <= H; h += 4) pts.push(x + a * at(h), SHORE - h);
      pts.push(x + a * at(H), SHORE - H, x + b * at(H), SHORE - H);
      for (let h = H; h >= 0; h -= 4) pts.push(x + b * at(h) + 0.1, SHORE - h);
      poly(c, pts);
      if (i) line(dense(mix(c, SUNLIT, night ? 0.1 : 0.4), 0.6), pts.slice(0, pts.length / 2 - 2), 0.35); // its vertical fins
    }
    const crown = H * 0.87;
    for (let h = 9, r = 0; h < crown - 2; h += 2.6, r++) {
      const w = at(h);
      if (!night) rect([86, 102, 122, 0.5, GLASS], x - w + 0.4, SHORE - h, w * 2 - 0.8, 0.8);
      else if (hash(r, 500) < 0.75) for (let q = x - w + 1.2, c = 0; q < x + w - 2; q += 2, c++) if (hash(r + 500, c >> 1) < 0.5) rect(hash(r, 6) < 0.4 ? P.winCool : P.winWarm, q, SHORE - h, 1.4, 1);
    }
    // the crown: an open screen, lit from inside after dark
    rect(mix(k, SHADED, 0.5), x - at(crown), SHORE - crown, at(crown) * 2, 1);
    for (let h = crown + 1.6; h < H - 1; h += 1.8) {
      const w = at(h) - 0.5;
      rect(night ? ([206, 210, 232, 0.8, WIN] as Ink) : ([236, 240, 242, 0.7, GLASS] as Ink), x - w, SHORE - h, w * 2, 0.9);
    }
    if (snow > 0.25) disc(P.snowCap, x, SHORE - H + 3, 8, 3, Math.PI, 0);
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
  // weather that differs across the bay needs strips; otherwise it's one unbroken lawn
  const STRIP = to.snow === sf.snow ? Math.ceil(V.right - V.left) + 40 : 20;
  for (const layer of [0, 1, 2]) for (let x0 = Math.floor(V.left / STRIP) * STRIP - STRIP; x0 < V.right + STRIP; x0 += STRIP) {
    const snow = smooth((localWeather(to, sf, x0 + STRIP / 2).snow - 0.15) / 0.35);
    const band = (k: Ink, y0: (x: number) => number, y1: (x: number) => number) => {
      const pts: number[] = [];
      // a little overlap, so no seam shows between strips
      for (let x = x0 - 2; x <= x0 + STRIP + 4; x += 2) pts.push(x, y0(x));
      for (let x = x0 + STRIP + 4; x >= x0 - 2; x -= 2) pts.push(x, y1(x));
      poly(k, pts);
    };
    if (layer === 0) band(snow > 0.5 ? mix(P.sand, P.snowGround, snow, CLOUD) : P.sand, (x) => islandY(x) - 3, () => 760);
    if (layer === 1) band(snow > 0.5 ? mix(P.grass, P.snowGround, snow, CLOUD) : mix(P.grass, P.snowGround, snow * 0.6), (x) => islandY(x), () => 760);
    if (layer === 2) band(snow > 0.5 ? mix(P.path, P.snowGround, 0.4, PATH) : P.path, pathY, (x) => pathY(x) + 5);
  }
  // a low stone edge along the waterline, following the shore cell by cell
  for (let x = V.left; x < V.right; x += p.ux) rect(P.stoneDark, x, p.gy(islandY(x) - 3), p.ux, p.uy);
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
      // the boughs, splitting under the crown
      p.line(P.trunk, [tx, base - 8 * s, tx - 6 * s, base - 16 * s], 1.4);
      p.line(P.trunk, [tx, base - 9 * s, tx + 6 * s, base - 17 * s], 1.4);
      for (const [dx, dy, r] of blobs) disc(P.treeShade, tx + (dx + 1.5) * s, base + (dy + 1.5) * s, r * s, r * 0.9 * s);
      for (const [dx, dy, r] of blobs) disc(P.tree, tx + dx * s, base + dy * s, r * 0.9 * s, r * 0.8 * s);
      for (const [dx, dy, r] of blobs) {
        disc(P.treeLit, tx + (dx - 2) * s, base + (dy - 3) * s, r * 0.5 * s, r * 0.4 * s);
        // leaf clusters catching the light and the shade
        for (let i = 0; i < 5; i++) {
          const a = hash(x + i, dx + 40) * 6.28;
          const k = 0.45 + hash(x + i, dy + 80) * 0.4;
          disc(i % 2 ? P.treeLit : P.treeShade, tx + (dx + Math.cos(a) * r * k) * s, base + (dy + Math.sin(a) * r * k * 0.8) * s, 1.7 * s, 1.3 * s);
        }
      }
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
    const lx = p.gx(x);
    rect(P.post, lx, y - 11, p.ux, 12);
    rect(P.lamp, lx - p.ux, p.gy(y - 14), 3 * p.ux, p.uy);
  }
}

/** Everything that moves in the middle distance: windows going on and off, boats, the ferry, the streetcar, traffic. */
function paintMovers(p: Pen, V: View, P: Palette, night: boolean, t: number, scene: Scene) {
  const { rect, poly, line } = p;
  for (const f of scene.flicker) {
    const on = smooth((Math.sin(t / 2600 + f.phase) - 0.05) * 5);
    if (on > 0.02) rect(dense(f.ink, f.ink[3] * on), f.x, f.y, f.w, f.h);
  }
  const width = V.right - V.left;

  // sailboats: a pointed hull with a stripe, a cabin, main and jib
  const boats = Math.ceil(width / 300) + 3;
  for (let i = 0; i < boats; i++) {
    const dir = hash(i, 71) < 0.5 ? -1 : 1;
    const speed = 2 + hash(i, 72) * 3;
    const bx = V.left + ((((hash(i, 73) * (width + 300) + dir * (t / 1000) * speed) % (width + 300)) + width + 300) % (width + 300)) - 150;
    const still = SHORE + 16 + hash(i, 74) * 44;
    const s = 0.7 + (still - SHORE) / 90;
    const by = still + Math.sin(t / 1100 + i * 2) * 0.5; // riding the swell
    poly(P.hull, [bx - dir * 8 * s, by - 3 * s, bx + dir * 9 * s, by - 3 * s, bx + dir * 6 * s, by, bx - dir * 6 * s, by]);
    rect(P.hullStripe, bx - 7 * s, by - 2.4 * s, 14 * s, 0.8 * s);
    rect(P.cabin, bx - dir * 4 * s - 2 * s, by - 5 * s, 5 * s, 2 * s);
    line(P.mastLight, [bx, by - 3 * s, bx, by - 24 * s], 0.8);
    poly(P.sail, [bx - dir * 1, by - 23 * s, bx - dir * 1, by - 5 * s, bx - dir * 11 * s, by - 5 * s]);
    poly(P.sailLit, [bx + dir * 1, by - 21 * s, bx + dir * 1, by - 5 * s, bx + dir * 8 * s, by - 5 * s]);
    for (let k = 1; k < 4; k++) rect(P.wake, bx - dir * (8 + k * 6) * s, by - 0.6 + (k % 2), 4 * s, 1);
    if (night) rect(P.mastLight, bx - 0.8, by - 25 * s, 1.6, 1.6);
  }
  // a cable car on its hill, climbing and coming back down
  if (V.right > 1600 && V.left < 1700) {
    const u = 0.5 - 0.5 * Math.cos(t / 14000);
    const k = 1 - u * 0.55; // smaller with distance
    const y = HILL_ST.y0 - 3 - u * (HILL_ST.y0 - HILL_ST.y1 - 8);
    const w = 4.6 * k;
    const red: Ink = night ? [110, 44, 44, 1, HULL] : [142, 42, 38, 1, HULL];
    const cream: Ink = night ? [236, 200, 140, 1, HULL] : [238, 226, 196, 1, HULL];
    rect([40, 40, 44, 0.3, SKY], HILL_ST.x - w, y - 0.6 * k, w * 2, 1.2 * k);
    rect(red, HILL_ST.x - w, y - 4.6 * k, w * 2, 4 * k);
    rect(cream, HILL_ST.x - w, y - 7.4 * k, w * 2, 3 * k);
    for (const q of [-0.62, -0.02, 0.58]) rect(night ? cream : [72, 84, 92, 1, HULL], HILL_ST.x + w * q - 0.7 * k, y - 7 * k, 1.8 * k, 2.4 * k);
    rect(red, HILL_ST.x - w - 0.5 * k, y - 8.6 * k, w * 2 + k, 1.4 * k);
    rect(cream, HILL_ST.x - w * 0.6, y - 9.5 * k, w * 1.2, 1 * k);
    rect(cream, HILL_ST.x - 0.8 * k, y - 3.4 * k, 1.6 * k, 1.4 * k);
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
    const cx = p.gx(702);
    rect(glow(0.55, STEEL), cx - 0.6, 328, 1.2, SHORE - 378);
    rect(glow(0.75, WIN), cx - 12.6, 317.6, 25.2, 1.3);
    rect(glow(0.6, WIN), cx - 11.2, 304.6, 22.4, 1);
    rect(glow(0.6, WIN), cx - 3.8, 265.6, 7.6, 0.9);
    rect(glow(0.5, STEEL), cx - 0.5, 226, 1, 32);
  }
  // the 509 streetcar along Queens Quay, both ways
  if (V.left < QUAY_END) {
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
  if (V.left < QUAY_END) {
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

const wrap = (v: number, m: number) => ((v % m) + m) % m;
const ink = (c: RGB, a: number): Ink => [c[0], c[1], c[2], a, SKY];

/** A bird as two wingbeats: `lift` runs -1 (wings down) to 1 (up). */
function bird(p: Pen, P: Palette, x: number, y: number, size: number, lift: number) {
  p.line(ink(P.bird, 0.85), [x - size, y - lift * size * 0.6, x - size * 0.35, y - Math.abs(lift) * size * 0.12 - 0.3, x, y + 0.3, x + size * 0.35, y - Math.abs(lift) * size * 0.12 - 0.3, x + size, y - lift * size * 0.6], 0.8);
}

/** High up and far off: twinkling stars, a shooting star, the night flight, the jet and its contrail, gulls and geese. */
function paintAir(p: Pen, V: View, P: Palette, night: boolean, t: number, to: Weather, sf: Weather, stars: Star[], still: boolean) {
  const skyH = SHORE - V.top;
  const span = V.right - V.left;
  const q = V.quiet;
  /** Keeps a flight path under the text. */
  const under = (y: number, by: number) => Math.max(y, (q?.y1 ?? V.top) + by);
  if (night) {
    for (const s of stars) {
      const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t / 1100 + s.phase));
      p.rect([s.rgb[0], s.rgb[1], s.rgb[2], a * s.b, SKY], s.x, s.y, s.r, s.r);
    }
    if (!still) {
      const cyc = Math.floor(t / 11000);
      const into = (t % 11000) / 800;
      if (hash(cyc, 5) < 0.55 && into < 1) {
        const x = V.left + hash(cyc, 6) * span + into * 120;
        const y = V.top + hash(cyc, 7) * skyH * 0.4 + into * 46;
        if (!q || x < q.x0 || x - 60 > q.x1) for (let i = 0; i < 10; i++) p.line([226, 230, 242, (1 - i / 10) * Math.sin(into * Math.PI) * 0.9, SKY], [x - i * 5, y - i * 1.92, x - i * 5 - 5, y - i * 1.92 - 1.92], 0.9);
      }
    }
    const px = V.right + 120 - (((t / 1000) * 22) % (span + 400));
    const py = V.top + skyH * 0.05 + ((V.right - px) / span) * 6;
    const pulse = (period: number, off: number) => Math.max(0, Math.sin(((t + off) / period) * Math.PI * 2)) ** 8;
    p.rect([170, 178, 200, 0.6, SKY], px - 3, py, 6, 0.7);
    p.disc(ink(P.red, pulse(1200, 0)), px + 3, py + 0.3, 1);
    p.disc([236, 238, 246, pulse(1200, 600), SKY], px - 3, py + 0.3, 0.9);
    return;
  }
  const wet = to.rain + sf.rain + to.storm + sf.storm;
  if (!still && wet < 0.2) {
    // a plane crossing high, its contrail spreading and thinning behind it
    const u = (t % 48000) / 36000;
    if (u < 1) {
      const x = V.right + span * (0.05 - u * 1.25);
      const y = V.top + skyH * 0.045 + u * 6;
      const len = Math.min(190, u * 600);
      for (let i = 0; i < 24; i++) p.line([176, 188, 204, 0.5 * (1 - i / 24) ** 1.5, SKY], [x + 7 + (i / 24) * len, y, x + 7 + ((i + 1) / 24) * len, y], 0.8 + i * 0.05);
      p.line([112, 120, 136, 0.9, SKY], [x, y, x + 6, y], 1);
      p.line([112, 120, 136, 0.9, SKY], [x + 4.5, y + 1.8, x + 2.6, y, x + 4.5, y - 1.8], 0.7);
    }
  }
  if (to.rain + to.snow + to.storm + to.fog < 0.1) {
    for (const [g, gy, gs] of [[0, 0.62, 12], [1, 0.42, 9], [2, 0.78, 15]] as const) {
      const bx = V.right + 200 - wrap((t / 1000) * gs + hash(g, 1) * (span + 400), span + 400);
      for (const [dx, dy, ph] of [[0, 0, 0], [14, 7, 1], [26, -3, 2], [40, 9, 3], [54, 2, 4]].slice(0, 3 + g)) {
        bird(p, P, bx + dx, under(V.top + skyH * gy, 10 + g * 9) + dy + Math.sin(t / 1500 + ph) * 3, 3.6, Math.sin(t / 190 + ph * 1.7) * smooth(Math.sin(t / 1700 + ph) + 0.8));
      }
    }
    const cyc = t % 90000;
    if (cyc < 60000) {
      const gx = V.left - 80 + (cyc / 60000) * (span + 160);
      for (let i = -4; i <= 4; i++) bird(p, P, gx - Math.abs(i) * 9, under(V.top + skyH * 0.5, 30) + i * 5, 2.6, Math.sin(t / 150 + i * 0.8));
    }
  }
}

/** Lights and traffic over the city: beacons, the helicopter, sun on glass, cars on the Gardiner and the quay. */
function paintStreet(p: Pen, V: View, P: Palette, night: boolean, t: number, to: Weather, glazed: Tower[]) {
  const { rect, disc } = p;
  if (night) {
    const red = (x: number, y: number, period: number, off = 0) => {
      const a = smooth(Math.sin(((t + off) / period) * Math.PI * 2) * 1.6 + 0.2);
      disc(ink(P.red, 0.16 * a), x, y, 4);
      disc(ink(P.red, 0.25 + 0.75 * a), x, y, 1.1);
    };
    red(702, 214, 1800);
    red(702, 259, 1800, 900);
    red(GG.t1, GG.top - 6, 2200, 300);
    red(GG.t2, GG.top - 6, 2200, 300);
    red(1625, hillY(1625) - 106, 2000, 900);
    red(1880, SHORE - 181, 2400, 500);
    const hc = (t / 1000) % 70;
    if (hc < 50) {
      const hx = 1120 - hc * 13;
      const hy = SHORE - 210 + Math.sin(t / 3000) * 8;
      const a = Math.min(1, hc / 2, (50 - hc) / 2);
      const body: Ink = [96, 102, 124, a, SKY];
      disc(body, hx, hy, 3.4, 1.8);
      p.line(body, [hx + 2, hy - 0.4, hx + 9, hy - 1.2, hx + 9.6, hy - 3], 0.8);
      p.line([150, 156, 178, 0.45 * a, SKY], [hx - 7, hy - 2.8, hx + 7, hy - 2.8], 0.6);
      if (Math.sin(t / 160) > 0.7) disc(ink(P.red, a), hx + 9, hy - 1, 0.8);
      disc([240, 242, 250, a * 0.9, SKY], hx - 3, hy + 0.6, 0.8);
    }
  } else {
    // the sun sliding down the glass
    for (const b of glazed) {
      const ph = hash(Math.round(b.x), 41) * 6.28;
      const a = smooth((Math.sin(t / 2300 + ph) - 0.6) * 3);
      if (a < 0.02) continue;
      const gy = SHORE - b.h + 10 + wrap(t / 60 + ph * 40, Math.max(10, b.h - 24));
      p.fade([255, 250, 232, 0, SKY], [255, 250, 232, 0.75 * a, SKY], b.x + b.w * 0.16, gy, b.w * 0.3, 7);
      p.fade([255, 250, 232, 0.75 * a, SKY], [255, 250, 232, 0, SKY], b.x + b.w * 0.16, gy + 7, b.w * 0.3, 7);
    }
  }
  const car = (x: number, y: number, east: boolean, i: number) => {
    if (night) {
      const c = east ? P.car : P.tail;
      rect(ink(c, 0.22), x - (east ? 1 : 6), y - 0.4, 7, 1.4);
      rect(ink(c, 0.95), x, y - 0.5, 1.5, 1.2);
      return;
    }
    const k = CAR_PAINT[i % CAR_PAINT.length];
    rect(k, x - 3, y - 1, 6, 1.5);
    rect(dense(mix(k, SHADED, 0.5), 1), x - 1.6, y - 2, 3.2, 1.1);
  };
  if (V.left < QUAY_END) {
    const road = Math.min(V.right, QUAY_END) - V.left + 20;
    for (let i = 0, n = Math.ceil(road / 55); i < n; i++) {
      const east = i % 2 === 0;
      car(V.left - 20 + wrap(hash(i, 93) * road + (east ? 1 : -1) * (t / 1000) * (14 + hash(i, 91) * 8), road), SHORE - (east ? 2.2 : 3.6), east, i);
    }
  }
  if (V.left < GARDINER.end) {
    const road = Math.min(V.right, GARDINER.end) - V.left + 20;
    for (let i = 0, n = Math.ceil(road / 30); i < n; i++) {
      const east = i % 2 === 0;
      car(V.left - 20 + wrap(hash(i, 82) * road + (east ? 1 : -1) * (t / 1000) * (26 + hash(i, 81) * 12), road), GARDINER.y - 0.4, east, i + 3);
    }
  }
  if (!night && to.rain + to.snow + to.storm + to.fog < 0.1) {
    // swallows low over the water
    for (let i = 0; i < 3; i++) bird(p, P, V.left + wrap(hash(i, 21) * (V.right - V.left) + (t / 1000) * (30 + i * 7), V.right - V.left), SHORE + 20 + Math.sin(t / 620 + i * 2) * 12, 2, Math.sin(t / 110 + i));
  }
}
const CAR_PAINT: Ink[] = [[232, 232, 230, 1, HULL], [58, 62, 70, 1, HULL], [120, 126, 134, 1, HULL], [146, 62, 54, 1, HULL], [84, 104, 130, 1, HULL], [188, 190, 192, 1, HULL]];

/** People on the Island path: walkers with a proper stride, the odd cyclist, fewer after dark. */
function paintPeople(p: Pen, V: View, P: Palette, night: boolean, t: number) {
  const span = V.right - V.left;
  const n = Math.ceil(span / (night ? 260 : 110));
  for (let i = 0; i < n; i++) {
    const dir = hash(i, 31) < 0.5 ? -1 : 1;
    const kind = hash(i, 32);
    const speed = kind < 0.2 ? 11 : kind < 0.35 ? 6 : 2.5 + hash(i, 33) * 1.5;
    const x = V.left + wrap(hash(i, 34) * (span + 40) + dir * (t / 1000) * speed, span + 40) - 20;
    const y = pathY(x) + 3;
    const coat = ink(P.people[Math.floor(hash(i, 35) * P.people.length)], 1);
    const dark: Ink = night ? [58, 60, 74, 1, SKY] : [62, 64, 72, 1, SKY];
    const skin: Ink = night ? [128, 112, 108, 1, SKY] : [[196, 154, 126, 1, SKY], [142, 102, 78, 1, SKY], [224, 188, 160, 1, SKY]][i % 3] as unknown as Ink;
    p.disc([20, 26, 24, 0.22, SKY], x + 1, y + 0.2, 3.2, 0.7);
    if (kind < 0.2) {
      const spin = (t / 1000) * speed * 0.9;
      for (const w of [-3, 3]) {
        p.disc(dark, x + w, y - 2, 2);
        p.disc(night ? [40, 52, 46, 1, SKY] : [196, 188, 170, 1, SKY], x + w, y - 2, 1.45);
        p.line(dark, [x + w - Math.cos(spin) * 1.5, y - 2 - Math.sin(spin) * 1.5, x + w + Math.cos(spin) * 1.5, y - 2 + Math.sin(spin) * 1.5], 0.4);
      }
      p.line(dark, [x - 3, y - 2, x - dir * 0.6, y - 4.4, x + 3 * dir, y - 2, x + 2.2 * dir, y - 5.2], 0.6);
      p.line(dark, [x - dir * 0.8, y - 5.2, x + Math.cos(spin) * 0.8, y - 2 + Math.sin(spin) * 0.8], 0.9);
      p.line(coat, [x - dir * 1, y - 5.2, x + dir * 0.9, y - 8], 1.7);
      p.disc(skin, x + dir * 1.4, y - 9.1, 1.05);
      continue;
    }
    const stride = Math.sin((t / 1000) * speed * 1.9 + i);
    const lift = Math.abs(stride) * 0.25;
    for (const k of [-1, 1]) p.line(dark, [x, y - 4.2 + lift, x + stride * k * 1.5, y], 0.9);
    p.line(coat, [x, y - 4.2 + lift, x + dir * 0.2, y - 7.4 + lift], 2);
    p.line(coat, [x, y - 7 + lift, x - stride * 1.3, y - 4.6 + lift], 0.7);
    p.disc(skin, x + dir * 0.3, y - 8.8 + lift, 1.05);
  }
}

type Star = { x: number; y: number; r: number; b: number; phase: number; rgb: RGB };

// --------------------------------------------------------------- the page --

/** How long the skyline takes to come up out of the water during the intro. */
const RISE_MS = 1900;

/** A still layer: painted off screen, kept there, and copied to the page with the words' space left clear. */
type Still = { y: number; h: number; art: HTMLCanvasElement };

/**
 * Toronto and San Francisco across the water, as the page's background: the
 * CN Tower and the banks, the Golden Gate, the Salesforce Tower and the
 * pyramid, boats and a ferry in front of the Island, and a clear sky over it
 * all. Daylight in the light theme, night in the dark one; each city's sky
 * follows its live weather.
 *
 * It's a stack of canvases, back to front: the sky; what drifts in it; the
 * lake (on the GPU); the skyline; boats and traffic; the Island; the people
 * on it; the weather. The sky, the skyline and the Island are painted once,
 * at the screen's full resolution, with the type woven into them. Only the
 * thin layers between them move, every frame and between pixels, so motion
 * is even and the page stays free.
 */
export function AsciiPasture() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [label, setLabel] = useState(describe('day', CLEAR, CLEAR));

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const [sky, air, lake, city, movers, island, people, weather] = Array.from(root.querySelectorAll('canvas'));
    const pen2d = (c: HTMLCanvasElement) => c.getContext('2d')!;
    const water = makeWater(lake);

    const isNight = () => document.documentElement.classList.contains('dark');
    let mode: Mode = isNight() ? 'night' : 'day';
    const override = weatherOverride();
    let [to, sf] = override ?? [CLEAR, CLEAR];
    const still = reducedMotion();
    let visible = document.visibilityState !== 'hidden';
    // the intro plays over this same scene: the skyline rises as it opens
    const inIntro = () => document.documentElement.hasAttribute('data-sig-loading');
    const waiting = () => inIntro() && !document.querySelector('.sig-loader.is-leaving');
    let riseAt = 0; // when it started up, 0 if it simply stands
    let cuts: number[] = []; // where the skyline splits into pieces that rise on their own

    let V!: View;
    let res = 1; //    device px per css px, for everything sharp
    let soft = 1; //   the same for the drifting sky, which can be coarser on a very large screen
    let bands = { city: [0, 0], lake: [0, 0], movers: [0, 0], island: [0, 0] } as Record<'city' | 'lake' | 'movers' | 'island', [number, number]>;
    let stills: { city: Still; island: Still } | null = null;
    let scene: Scene = { towers: [], flicker: [] };
    let glazed: Tower[] = [];
    let stars: Star[] = [];
    let fogArt: HTMLCanvasElement | null = null;
    let drops: { x: number; y: number; v: number; k: number; snow: boolean }[] = [];

    /** Where the page's text sits, in css px: its sides and its foot. Nothing is ever drawn over or cut out for it; the scene is laid out around it. */
    const readText = () => {
      const col = document.querySelector<HTMLElement>('.home-col');
      if (!col) return null;
      const pad = getComputedStyle(col);
      return {
        x0: col.offsetLeft + parseFloat(pad.paddingLeft),
        x1: col.offsetLeft + col.offsetWidth - parseFloat(pad.paddingRight),
        y1: col.offsetTop + col.offsetHeight - parseFloat(pad.paddingBottom),
      };
    };
    let text: ReturnType<typeof readText> = null;

    /** Fits the scene to the screen: the skyline in the lower half, the sky above, the land widened to fill. */
    const layout = () => {
      const width = Math.max(1, root.clientWidth);
      const height = Math.max(1, root.clientHeight);
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      res = dpr;
      soft = width * height * dpr * dpr > 9e6 ? 1 : dpr;
      // css px per scene unit: the band takes about half the height (less on a phone),
      // shrunk if need be so both cities fit across
      const most = width < 700
        ? Math.min((height * 0.45) / BAND_H, width / 700)
        : Math.min((height * (width / height > 2 ? 0.56 : 0.5)) / BAND_H, width / (KEEP_B - KEEP_A + 40));
      /** The frame's left edge at a given scale. */
      const leftAt = (s: number) => {
        const span = width / s;
        // narrower than the whole: keep Toronto, and end the frame at a clean break
        // (mid-span on the Golden Gate, or before San Francisco's downtown)
        const fits = KEEP_A - 16 + span;
        const at = [KEEP_B, 1745, (GG.t1 + GG.t2) / 2].find((c) => c <= fits);
        return span >= KEEP_B - KEEP_A ? (KEEP_A + KEEP_B) / 2 - span / 2 : at ? at - span : KEEP_A - 16;
      };
      // and small enough that the skyline stands clear below the text, rather than behind it
      text = readText();
      const foot = BAND_BOTTOM - SHORE;
      const free = text ? height - text.y1 - 18 : height;
      let s = Math.min(most, Math.max(MIN_S, free / (foot + ROOFS)));
      const tower = [CN.a, CN.b].map((x) => (x - leftAt(s)) * s);
      if (text && tower[1] > text.x0 - 16 && tower[0] < text.x1 + 16) s = Math.min(s, Math.max(MIN_S, free / (foot + CN.h)));
      // the water line falls exactly between two pixels
      const top = SHORE - Math.round((SHORE - (BAND_BOTTOM - height / s)) * s) / s;
      const left = leftAt(s);
      const span = width / s;
      V = { left, right: left + span, top, s, px: 1 / s, width, height };
      if (text) V.quiet = { x0: left + (text.x0 - 24) / s, x1: left + (text.x1 + 24) / s, y1: top + (text.y1 + 14) / s };
      const line = (y: number) => Math.max(0, Math.min(height, Math.round((y - top) * s)));
      bands = {
        city: [line(BAND_TOP), line(SHORE + 12)],
        lake: [line(SHORE), line(SHORE + 122)],
        movers: [line(BAND_TOP), line(SHORE + 100)],
        island: [line(SHORE + 50), height],
      };
    };

    /** Sizes a canvas to a band of the screen; emptied either way. */
    const fit = (c: HTMLCanvasElement, [y0, y1]: readonly [number, number], r: number) => {
      c.width = Math.round(V.width * r);
      c.height = Math.max(1, Math.round((y1 - y0) * r));
      c.style.top = `${y0}px`;
      c.style.height = `${Math.max(1, y1 - y0)}px`;
    };

    // ---- the still layers ----
    const passes = [0, 1].map(() => document.createElement('canvas').getContext('2d', { willReadFrequently: true })!);
    const glyphs = makeGlyphs(2, 4);

    /**
     * Paints one still layer and sets it in type: a solid tone, natural grain,
     * and the material's own characters woven through at two pixels wide.
     */
    function* bake([y0, y1]: readonly [number, number], paint: (p: Pen, pass: 0 | 1) => Iterable<void> | void): Generator<void, Still> {
      const W = Math.round(V.width * res);
      const H = Math.max(1, Math.round((y1 - y0) * res));
      const weave = mode === 'night' ? 0.3 : 0.2;
      for (const pass of [0, 1] as const) {
        passes[pass].canvas.width = W;
        passes[pass].canvas.height = H;
        const steps = paint(makePen(passes[pass], pass, V, { res, y: y0 }), pass);
        if (steps) yield* steps;
        yield;
      }
      const art = document.createElement('canvas');
      art.width = W;
      art.height = H;
      const out = art.getContext('2d')!;
      const ROWS = 32;
      for (let top = 0; top < H; top += ROWS) {
        const h = Math.min(ROWS, H - top);
        const hue = passes[0].getImageData(0, top, W, h);
        const cu = hue.data;
        const du = passes[1].getImageData(0, top, W, h).data;
        for (let y = 0; y < h; y++) {
          const gy = top + y;
          for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            // how much of this pixel is covered at all, times the ink's own weight
            const d = (du[i] * du[i + 3]) / 255;
            if (!d) {
              cu[i + 3] = 0;
              continue;
            }
            const m = (du[i + 1] + 4) >> 3;
            const ramp = m < RAMP_CODES.length ? RAMP_CODES[m] : RAMP_CODES[BLDG];
            const steps = ramp.length - 1;
            const gx = x >> 1;
            const q = Math.round((d / 255) * steps + BAYER[((gy >> 2) & 3) * 4 + (gx & 3)]);
            const c = ramp[q < 1 ? 1 : q > steps ? steps : q];
            const grain = m < 32 ? GRAIN[m] : 0;
            let lift = 1;
            if (grain) lift += grain * (NOISE[((((gy * 3) / res) & 255) << 8) | (((x * 3) / res) & 255)] * 0.85 + NOISE[(((gy >> 2) & 255) << 8) | ((x >> 3) & 255)] * 0.15);
            if (c !== 32) lift *= 1 - weave * 0.5 + (weave * glyphs(c)[(gy & 3) * 2 + (x & 1)]) / 255;
            cu[i] = Math.min(255, cu[i] * lift);
            cu[i + 1] = Math.min(255, cu[i + 1] * lift);
            cu[i + 2] = Math.min(255, cu[i + 2] * lift);
            cu[i + 3] = d;
          }
        }
        out.putImageData(hue, 0, top);
        yield;
      }
      return { y: y0, h: y1 - y0, art };
    }

    /** How far up the skyline is, 0-1. */
    const risen = (t: number) => (riseAt ? clamp01((t - riseAt) / RISE_MS) : 1);
    const middle = () => clamp01(((GG.t1 + GG.t2) / 2 - V.left) / (V.right - V.left));

    /** Copies a still layer to the page. */
    const show = (c: HTMLCanvasElement, layer: Still) => {
      const x = pen2d(c);
      x.clearRect(0, 0, c.width, c.height);
      const u = layer === stills?.city ? risen(now()) : 1;
      if (u >= 1) x.drawImage(layer.art, 0, 0);
      else {
        // each building comes up out of the waterline, from the bridge outward
        const shore = Math.round((bands.lake[0] - layer.y) * res);
        const { width: w, height: h } = layer.art;
        const mid = middle();
        for (let i = 0; i + 1 < cuts.length; i++) {
          const [a, b] = [cuts[i], cuts[i + 1]];
          const late = clamp01(u * 1.6 - (Math.abs((a + b) / 2 / w - mid) * 0.6) / Math.max(mid, 1 - mid));
          const sunk = (1 - late) ** 3 * shore;
          if (b <= a || shore - sunk < 1) continue;
          x.drawImage(layer.art, a, 0, b - a, shore - sunk, a, sunk, b - a, shore - sunk);
          x.globalAlpha = late;
          x.drawImage(layer.art, a, shore, b - a, h - shore, a, shore, b - a, h - shore);
          x.globalAlpha = 1;
        }
      }
    };

    // ---- putting a scene together ----
    function* build(): Generator<void, void> {
      const P = mode === 'night' ? NIGHT : DAY;
      const night = mode === 'night';
      const next: Scene = { towers: towersIn(V.left, V.right), flicker: [] };
      const cityArt = yield* bake(bands.city, (p, pass) => {
        if (pass === 1) next.flicker = [];
        return paintSkyline(p, V, P, night, to, sf, next);
      });
      const islandArt = yield* bake(bands.island, (p) => paintIsland(p, V, P, night, to, sf));
      {
        // solid ground under the grass, so the lake never shows through it
        const x = pen2d(islandArt.art);
        x.globalCompositeOperation = 'destination-over';
        const ground: number[] = [V.left - 5, BAND_BOTTOM + 5];
        for (let gx = V.left - 5; gx <= V.right + 5; gx += 4) ground.push(gx, islandY(gx) + 1);
        makePen(x, 2, V, { res, y: bands.island[0] }).poly([P.bg[0], P.bg[1], P.bg[2], 1, SKY], [...ground, V.right + 5, BAND_BOTTOM + 5]);
      }

      // the haze, and everything that falls
      const at = (x: number) => localWeather(to, sf, V.left + x / V.s);
      const art = document.createElement('canvas');
      art.width = Math.ceil(V.width / 4) + 40;
      art.height = Math.ceil(V.height / 4);
      const fog = new ImageData(art.width, art.height);
      let thick = 0;
      for (let x = 0; x < art.width; x++) {
        const w = at((x - 20) * 4);
        const f = Math.min(1, w.fog + w.rain * 0.25 + w.snow * 0.2);
        thick = Math.max(thick, f);
        if (f < 0.02) continue;
        for (let y = 0; y < art.height; y++) {
          const sy = V.top + (y * 4) / V.s;
          const low = sy < SHORE ? 0.15 + 0.7 * clamp01((sy - (SHORE - 320)) / 320) : 0.85 - 0.45 * smooth((sy - SHORE) / 110);
          const n = NOISE[((((y * 1.6) | 0) & 255) << 8) | (((x * 0.5) | 0) & 255)];
          const i = (y * art.width + x) * 4;
          fog.data.set([P.fog[0], P.fog[1], P.fog[2], 255 * clamp01(f * low * (0.62 + n * 0.22))], i);
        }
      }
      art.getContext('2d')!.putImageData(fog, 0, 0);
      const falling: typeof drops = [];
      const most = Math.min(1500, (V.width * V.height) / 900);
      for (let i = 0; i < most; i++) {
        const x = hash(i, 11) * V.width;
        const w = at(x);
        const k = hash(i, 12);
        if (w.rain > 0.02 && k < w.rain * 0.8) falling.push({ x, y: hash(i, 13) * V.height, v: 520 + hash(i, 14) * 260, k: hash(i, 15), snow: false });
        else if (w.snow > 0.02 && k < w.snow * 0.6) falling.push({ x, y: hash(i, 13) * V.height, v: 34 + hash(i, 14) * 40, k: hash(i, 15), snow: true });
      }
      yield;

      // everything is ready: change the whole picture in one frame
      scene = next;
      glazed = next.towers.filter((b) => !b.back && b.h > 60 && facadeOf(b, P) === 'curtain');
      const first = !stills;
      stills = { city: cityArt, island: islandArt };
      // the landmarks rise whole; everything between them, building by building
      const whole4 = [[546, 684], [684, 722], [1084, 1500], [1500, 1745], [1782, 1817], [1990, 1e5]];
      const edges = [...whole4.flat(), ...next.towers.map((b) => b.x)].filter((x) => x > V.left && x < V.right && !whole4.some(([a, b]) => x > a && x < b));
      cuts = [0, ...edges.sort((a, b) => a - b).map((x) => Math.round((x - V.left) * V.s * res)), cityArt.art.width];
      fogArt = thick > 0.03 ? art : null;
      drops = falling;
      const whole = [0, V.height] as const;
      fit(sky, whole, res);
      fit(air, whole, soft);
      fit(city, bands.city, res);
      fit(movers, bands.movers, res);
      fit(island, bands.island, res);
      fit(people, bands.island, res);
      show(city, cityArt);
      show(island, islandArt);
      const wet = !!fogArt || drops.length > 0 || to.storm + sf.storm > 0.3;
      fit(weather, wet ? whole : [0, 1], 1);
      weather.style.display = wet ? '' : 'none';
      const base = makePen(pen2d(sky), 2, V, { res, y: 0 });
      paintSky(base, V, P, night, to, sf);
      // most stars are still; the brighter ones twinkle in the layer above
      stars = [];
      if (night) {
        const { x0, y0, x1, y1, w: half } = skyMarks(V).milky;
        const len = Math.hypot(x1 - x0, y1 - y0);
        const n = Math.round((V.width * V.height) / 700);
        for (let i = 0; i < n; i++) {
          const x = V.left + hash(i, 201) * (V.right - V.left);
          const y = V.top + hash(i, 202) * (SHORE - 130 - V.top);
          const w = localWeather(to, sf, x);
          const dist = Math.abs((x1 - x0) * (y0 - y) - (x0 - x) * (y1 - y0)) / len;
          const band = Math.exp(-((dist / (half * 1.2)) ** 2));
          if (hash(i, 203) > (0.22 + band * 0.6) * clamp01(1.1 - w.cloud * 1.1) * (1 - w.fog)) continue;
          // they thin out gradually toward the text, to none behind it
          const q = V.quiet;
          const near = q ? Math.hypot(Math.max(0, q.x0 - x, x - q.x1), Math.max(0, y - q.y1)) : 1e3;
          if (hash(i, 207) >= smooth(near / 110)) continue;
          const b = hash(i, 204) ** 3;
          const rgb: RGB = hash(i, 205) < 0.25 ? [255, 236, 208] : [214, 226, 255];
          const star = { x, y, r: (0.7 + b * 0.9) / V.s, b: 0.2 + b * 0.8, phase: hash(i, 206) * 6.28, rgb };
          if (b > 0.35) stars.push(star);
          else base.rect([rgb[0], rgb[1], rgb[2], star.b * 0.8, SKY], x, y, star.r, star.r);
        }
      }
      fit(lake, bands.lake, res);
      const marks = skyMarks(V);
      const light = night ? marks.moon : marks.sun;
      const there = localWeather(to, sf, light.x);
      const open = there.cloud < 0.7 && there.rain + there.snow + there.fog < 0.1;
      const tint = (k: Ink) => (night ? k.map((c, i) => (i < 3 ? c * (k[3] * 2 + 0.3) : c)) : k);
      if (water) {
        // the mirror only needs half the detail
        const half = document.createElement('canvas');
        half.width = Math.min(2048, Math.round(cityArt.art.width / 2));
        half.height = Math.max(1, Math.round((cityArt.art.height * half.width) / cityArt.art.width));
        const h = half.getContext('2d')!;
        h.imageSmoothingQuality = 'high';
        h.drawImage(cityArt.art, 0, 0, half.width, half.height);
        const haze = localWeather(to, sf, (V.left + V.right) / 2);
        water.size(V.width, bands.lake[1] - bands.lake[0], res);
        water.look({
          far: tint(P.waterFar), near: tint(P.waterNear), night,
          light: night ? [226, 222, 210] : [255, 250, 236],
          lightX: (light.x - V.left) * V.s,
          glitter: open ? (night ? 0.7 : 0.95) : 0,
          fog: [P.fog[0], P.fog[1], P.fog[2], Math.min(0.6, haze.fog * 0.5)],
          scale: V.s,
          mid: middle(),
          skylineTop: bands.lake[0] - cityArt.y,
          skylineFoot: cityArt.y + cityArt.h - bands.lake[0],
        }, half);
      } else {
        // no GPU: a still lake
        const x = pen2d(lake);
        x?.fillRect(0, 0, lake.width, lake.height);
      }
      setLabel(describe(mode, to, sf));
      if (first && waiting()) riseAt = performance.now() + 150;
      draw(now());
      setReady(true);
      if (first) {
        // tell the intro its stage is ready
        document.documentElement.dataset.sceneUp = '';
        window.dispatchEvent(new Event('scene-up'));
      }
    }

    // ---- the moving layers ----
    const now = () => (still ? 20000 : performance.now());
    const clean = (c: HTMLCanvasElement) => {
      const x = pen2d(c);
      x.clearRect(0, 0, c.width, c.height);
      return x;
    };
    const draw = (t: number) => {
      const P = mode === 'night' ? NIGHT : DAY;
      const night = mode === 'night';
      const up = risen(t);
      if (stills && riseAt) {
        show(city, stills.city);
        // boats and traffic set out once the city stands
        movers.style.opacity = people.style.opacity = String(smooth((up - 0.7) / 0.3));
        if (up >= 1) riseAt = 0;
      }
      const a = clean(air);
      const high = makePen(a, 2, V, { res: soft, y: 0 }, true);
      paintAir(high, V, P, night, t, to, sf, stars, still);
      paintClouds(high, V, P, night, t, to, sf);

      water?.draw(t, up);

      const m = clean(movers);
      const mid = makePen(m, 2, V, { res, y: bands.movers[0] }, true);
      paintMovers(mid, V, P, night, t, scene);
      paintStreet(mid, V, P, night, t, to, glazed);

      const f = clean(people);
      paintPeople(makePen(f, 2, V, { res, y: bands.island[0] }, true), V, P, night, t);

      if (weather.style.display !== 'none') paintWeather(t, P, night);
    };

    const paintWeather = (t: number, P: Palette, night: boolean) => {
      const x = clean(weather);
      const { width, height } = V;
      const slant = Math.min(0.5, (to.wind + sf.wind) / 120);
      const colour = (c: RGB, o: number) => `rgba(${c[0]},${c[1]},${c[2]},${o})`;
      /** Rain and snow are further off the nearer they fall to the text: only the faintest behind the words. */
      const far = (px: number, y: number, k: number) => {
        if (!text) return 1;
        const near = Math.hypot(Math.max(0, text.x0 - px, px - text.x1), Math.max(0, y - text.y1));
        return near > 30 + k * 90 ? 1 : 0.32;
      };
      // three depths of rain, each one path
      for (let layer = 0; layer < 3; layer++) {
        x.beginPath();
        for (const d of drops) {
          if (d.snow) continue;
          const y = ((d.y + (t / 1000) * d.v) % (height + 40)) - 20;
          const left = wrap(d.x - y * slant, width);
          if (Math.floor(d.k * 3 * far(left, y, d.k)) !== layer) continue;
          const long = 7 + layer * 4;
          x.moveTo(left, y);
          x.lineTo(left - long * slant, y + long);
        }
        x.lineWidth = 0.6 + layer * 0.2;
        x.strokeStyle = colour(P.rain, 0.26 + layer * 0.14);
        x.stroke();
      }
      x.fillStyle = colour(night ? P.snow : [255, 255, 255], 0.9);
      x.strokeStyle = colour([150, 164, 186], 0.5);
      x.lineWidth = 0.5;
      x.beginPath();
      for (const d of drops) {
        if (!d.snow) continue;
        const y = ((d.y + (t / 1000) * d.v) % (height + 12)) - 6;
        const left = wrap(d.x + Math.sin(t / 1400 + d.k * 40) * 9 - y * slant * 0.5, width);
        const r = (0.8 + d.k * 1.3) * Math.max(0.5, far(left, y, d.k));
        x.moveTo(left + r, y);
        x.arc(left, y, r, 0, 6.283);
      }
      x.fill();
      if (!night) x.stroke();
      // lightning over whichever city has the storm: one soft flash, then its echo
      if (!still && to.storm + sf.storm > 0.3) {
        const into = t % 7000;
        const a = into < 420 ? Math.max(0, 1 - into / 180, into > 220 ? 0.7 - (into - 220) / 280 : 0) : 0;
        if (a > 0.01) {
          const seed = Math.floor(t / 7000);
          const west = to.storm > 0.3 && (sf.storm < 0.3 || seed % 2 === 0);
          const cx = ((west ? 300 + hash(seed, 1) * 800 : 1500 + hash(seed, 1) * 450) - V.left) * V.s;
          const g = x.createRadialGradient(cx, height * 0.35, 0, cx, height * 0.35, height * 0.8);
          g.addColorStop(0, colour(P.bolt, 0.3 * a));
          g.addColorStop(1, colour(P.bolt, 0));
          x.fillStyle = g;
          x.fillRect(0, 0, width, height);
          x.beginPath();
          let bx = cx;
          const y1 = (SHORE - 150 - V.top) * V.s;
          for (let y = Math.max(height * 0.38, (text?.y1 ?? 0) + 12), i = 0; y < y1; y += 9, i++) {
            x.lineTo(bx, y);
            bx += (hash(seed, i) - 0.5) * 20;
          }
          x.lineWidth = 1.4;
          x.strokeStyle = colour(P.bolt, a);
          x.stroke();
        }
      }
      if (fogArt) {
        // two sheets sliding past each other, behind everything that falls
        x.globalCompositeOperation = 'destination-over';
        x.globalAlpha = 0.6;
        x.drawImage(fogArt, -80 + Math.sin(t / 9000) * 70, 0, fogArt.width * 4, height);
        x.drawImage(fogArt, -80 + Math.sin(t / 13000 + 2) * 70, 0, fogArt.width * 4, height);
        x.globalAlpha = 1;
        x.globalCompositeOperation = 'source-over';
      }
    };

    // ---- running it ----
    let raf = 0;
    let last = 0;
    let job: Generator<void, void> | null = null;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (job) {
        // paint the next scene in the gaps, faster while there's nothing on screen yet
        const until = performance.now() + (stills ? 9 : 30);
        do {
          if (job.next().done) job = null;
        } while (job && performance.now() < until);
      }
      // 60 frames a second is plenty, also on a 120Hz screen
      if (!visible || !stills || t - last < 12) return;
      last = t;
      draw(t);
    };
    /** Starts painting the scene afresh; the old one stays up until the new one is whole. */
    const rebuild = () => {
      job = build();
      if (!still) return;
      for (const _ of job) void _;
      job = null;
    };
    layout();
    if (!still) raf = requestAnimationFrame(loop);

    // the column can change: a new page, a late font, a window narrowed
    const reread = () => {
      const is = readText();
      if (!is || (text && Math.abs(is.y1 - text.y1) < 4 && Math.abs(is.x0 - text.x0) < 4)) return;
      layout();
      if (begun) settle();
    };
    const colRo = new ResizeObserver(reread);
    const column = document.querySelector('.home-col');
    if (column) colRo.observe(column);
    document.fonts?.ready.then(() => alive && reread());
    // each city's live weather; a failed fetch just leaves the sky clear
    let alive = true;
    const refresh = () => {
      if (override) return;
      loadWeather().then((w) => {
        if (!alive || (to === w[0] && sf === w[1])) return;
        [to, sf] = w;
        if (begun) settle();
      });
    };
    // a change of weather waits for the intro to finish
    let later = 0;
    const settle = () => {
      window.clearTimeout(later);
      if (inIntro()) later = window.setTimeout(settle, 300);
      else rebuild();
    };
    // start once the weather is known, or without it if it's slow
    let begun = false;
    const begin = () => {
      if (begun || !alive) return;
      begun = true;
      rebuild();
    };
    refresh();
    if (override) begin();
    else loadWeather().then(begin, begin);
    const soon = window.setTimeout(begin, 450);
    const timer = window.setInterval(refresh, WEATHER_TTL);

    const onVisibility = () => (visible = document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    const ro = new ResizeObserver(() => {
      if (Math.abs(root.clientWidth - V.width) < 1 && Math.abs(root.clientHeight - V.height) < 1) return; // the observer's first call
      layout();
      rebuild();
    });
    ro.observe(root);
    // the theme is a class on <html>; follow it between day and night
    const mo = new MutationObserver(() => {
      const next: Mode = isNight() ? 'night' : 'day';
      if (next === mode) return;
      mode = next;
      rebuild();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    return () => {
      alive = false;
      window.clearTimeout(later);
      window.clearTimeout(soon);
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      colRo.disconnect();
      ro.disconnect();
      mo.disconnect();
      water?.free();
    };
  }, []);

  return (
    <div ref={rootRef} className={`ascii-pasture ${ready ? 'is-ready' : ''}`} role="img" aria-label={label}>
      {['sky', 'air', 'lake', 'city', 'movers', 'island', 'people', 'weather'].map((layer) => (
        <canvas key={layer} data-layer={layer} />
      ))}
    </div>
  );
}

function describe(mode: Mode, to: Weather, sf: Weather) {
  const when = mode === 'night' ? 'at night, under the moon and stars' : 'by day';
  return (
    `Background: Toronto and San Francisco ${when}, drawn in coloured type. Toronto is ${to.label} and San Francisco ${sf.label}. ` +
    'The CN Tower, the domed stadium, CityPlace, the bank towers, the L Tower and the Gardiner on the left, with North York\'s towers behind, the Golden Gate Bridge across the water, ' +
    'Sutro Tower and houses on the hills, the Transamerica Pyramid, the Salesforce Tower, the Millennium Tower, the Ferry Building and the Bay Bridge on the right. ' +
    'Sailboats, a tug, a container ship and the ferry cross the water, and in front, people walk and cycle along a tree-lined Island path with benches and lamps'
  );
}
