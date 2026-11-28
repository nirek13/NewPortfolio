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
const RAMPS = [
  ' ..·', //          sky
  ' .·:-~', //        cloud, haze, snow
  ' .·:;=+#%@', //    stone and concrete
  ' .:=+*', //        lit windows
  ' .-~~≈', //        water
  ' .,;;"', //        grass
  ' .·:!|#', //       curtain-wall glass
  ' .:|I#', //        steel
  ' .·+*', //         points of light
  ' .·-=≡', //        reflections
  ' .,:*&@', //       trees
  ' .-=≡', //         the Gardiner
  ' .=#', //          hulls
  ' .:o0@', //        moon, sun
  ' .-~', //          cirrus
  ' .:/|', //         sails
];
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
  cloud: Ink; cloudDark: Ink; stratus: Ink; cirrus: Ink; fog: Ink;
  bldgLight: Ink; bldgDark: Ink;
  fcp: Ink; td: Ink; scotia: Ink; cc: Ink; rbc: Ink; cibc: Ink; one: Ink; sfPale: Ink; sfDark: Ink; sfWarm: Ink; far: Ink;
  winWarm: Ink; winCool: Ink; winGold: Ink; winTd: Ink;
  dome: Ink; rib: Ink; domeBase: Ink; domeBand: Ink;
  cn: Ink; cnGlass: Ink; antenna: Ink;
  ggb: Ink; ggbCable: Ink; ggbDeck: Ink; bay: Ink; bayLight: Ink; sutro: Ink; salesCrown: Ink;
  hill: Ink; hillFar: Ink; tree: Ink; road: Ink; pier: Ink; ferryBldg: Ink;
  waterFar: Ink; waterNear: Ink; ripple: Ink; seawall: Ink; streak: Ink; moonStreak: Ink;
  grass: Ink; grassDark: Ink; sand: Ink; snowGround: Ink; snowCap: Ink;
  post: Ink; lamp: Ink;
  hull: Ink; cabin: Ink; ferryWin: Ink; wake: Ink; sail: Ink; mastLight: Ink;
  moon: Ink; mare: Ink; sun: Ink; sunRay: Ink;
  rain: RGB; snow: RGB; bolt: RGB; red: RGB; bird: RGB; car: RGB; tail: RGB; trail: RGB; bg: RGB;
};

const DAY: Palette = {
  sky: [[0, [204, 217, 232, 0.06, SKY]], [0.55, [220, 228, 236, 0.0, SKY]], [0.85, [220, 228, 236, 0.03, SKY]], [1, [214, 222, 230, 0.09, SKY]]],
  overcast: [198, 204, 212, 0.07, SKY], milky: [0, 0, 0, 0, SKY],
  cloud: [172, 184, 200, 0.3, CLOUD], cloudDark: [136, 146, 160, 0.46, CLOUD], stratus: [166, 174, 188, 0.28, CLOUD], cirrus: [172, 186, 206, 0.34, CIRRUS],
  fog: [184, 190, 198, 0.2, CLOUD],
  bldgLight: [170, 180, 194, 0.36, BLDG], bldgDark: [96, 108, 128, 0.62, BLDG],
  fcp: [172, 176, 184, 0.42, BLDG], td: [50, 54, 62, 0.9, GLASS], scotia: [156, 116, 106, 0.6, BLDG],
  cc: [150, 152, 152, 0.5, BLDG], rbc: [196, 160, 88, 0.62, GLASS], cibc: [118, 142, 168, 0.56, GLASS], one: [126, 134, 150, 0.56, GLASS],
  sfPale: [158, 162, 172, 0.54, GLASS], sfDark: [70, 68, 74, 0.84, BLDG], sfWarm: [178, 168, 150, 0.46, BLDG], far: [182, 190, 200, 0.26, BLDG],
  winWarm: [200, 212, 226, 0.2, WIN], winCool: [200, 212, 226, 0.2, WIN], winGold: [222, 196, 132, 0.4, WIN], winTd: [96, 102, 114, 0.6, WIN],
  dome: [170, 176, 186, 0.46, BLDG], rib: [118, 126, 140, 0.74, STEEL], domeBase: [146, 150, 160, 0.5, BLDG], domeBand: [120, 126, 138, 0.62, BLDG],
  cn: [150, 154, 162, 0.58, STEEL], cnGlass: [84, 96, 116, 0.82, GLASS], antenna: [118, 122, 132, 0.72, STEEL],
  ggb: [176, 98, 76, 0.72, STEEL], ggbCable: [180, 108, 86, 0.8, STEEL], ggbDeck: [150, 86, 70, 0.75, BLDG],
  bay: [132, 138, 150, 0.7, STEEL], bayLight: [132, 138, 150, 0.7, STEEL], sutro: [172, 100, 90, 0.64, STEEL], salesCrown: [150, 156, 166, 0.55, GLASS],
  hill: [150, 156, 132, 0.34, GRASS], hillFar: [186, 192, 198, 0.15, CLOUD], tree: [112, 138, 106, 0.55, TREE], road: [128, 132, 140, 0.62, ROAD],
  pier: [150, 146, 138, 0.5, BLDG], ferryBldg: [186, 174, 150, 0.52, BLDG],
  waterFar: [168, 190, 208, 0.07, WATER], waterNear: [140, 170, 196, 0.14, WATER], ripple: [104, 138, 172, 0.56, WATER],
  seawall: [118, 126, 138, 0.5, BLDG], streak: [150, 170, 190, 0.3, STREAK], moonStreak: [150, 170, 190, 0.3, STREAK],
  grass: [128, 152, 112, 0.2, GRASS], grassDark: [104, 128, 92, 0.5, GRASS], sand: [184, 176, 150, 0.3, GRASS],
  snowGround: [176, 186, 200, 0.24, CLOUD], snowCap: [168, 178, 194, 0.4, CLOUD],
  post: [104, 110, 120, 0.7, STEEL], lamp: [96, 100, 110, 0.75, STEEL],
  hull: [64, 80, 104, 0.82, HULL], cabin: [150, 158, 170, 0.58, HULL], ferryWin: [72, 86, 106, 0.8, WIN], wake: [176, 198, 216, 0.34, WATER],
  sail: [166, 162, 152, 0.5, SAIL], mastLight: [110, 116, 128, 0.7, STEEL],
  moon: [0, 0, 0, 0, SKY], mare: [0, 0, 0, 0, SKY], sun: [218, 180, 116, 0.68, MOON], sunRay: [222, 192, 136, 0.44, MOON],
  rain: [116, 136, 164], snow: [136, 150, 178], bolt: [176, 160, 108], red: [200, 92, 80], bird: [108, 116, 130],
  car: [98, 104, 116], tail: [150, 96, 90], trail: [176, 186, 200], bg: [255, 255, 255],
};

const NIGHT: Palette = {
  sky: [[0, [34, 40, 86, 0.06, SKY]], [0.5, [48, 54, 104, 0.03, SKY]], [0.85, [56, 60, 112, 0.05, SKY]], [1, [100, 88, 128, 0.11, SKY]]],
  overcast: [52, 56, 80, 0.07, SKY], milky: [96, 92, 140, 0.1, SKY],
  cloud: [70, 76, 116, 0.12, CLOUD], cloudDark: [58, 62, 88, 0.2, CLOUD], stratus: [60, 64, 94, 0.14, CLOUD], cirrus: [72, 80, 124, 0.2, CIRRUS],
  fog: [92, 98, 126, 0.2, CLOUD],
  bldgLight: [64, 74, 116, 0.3, BLDG], bldgDark: [52, 60, 100, 0.36, BLDG],
  fcp: [78, 86, 120, 0.26, BLDG], td: [36, 40, 62, 0.16, GLASS], scotia: [84, 66, 92, 0.26, BLDG],
  cc: [70, 76, 108, 0.24, BLDG], rbc: [150, 120, 80, 0.4, GLASS], cibc: [66, 84, 126, 0.3, GLASS], one: [64, 72, 112, 0.28, GLASS],
  sfPale: [80, 88, 122, 0.32, GLASS], sfDark: [40, 44, 68, 0.2, BLDG], sfWarm: [88, 86, 110, 0.3, BLDG], far: [48, 56, 90, 0.2, BLDG],
  winWarm: [236, 182, 102, 0.82, WIN], winCool: [208, 210, 218, 0.8, WIN], winGold: [228, 182, 98, 0.8, WIN], winTd: [150, 160, 186, 0.5, WIN],
  dome: [120, 126, 162, 0.32, BLDG], rib: [206, 208, 224, 0.62, STEEL], domeBase: [64, 70, 104, 0.3, BLDG], domeBand: [232, 192, 122, 0.72, WIN],
  cn: [104, 110, 146, 0.4, STEEL], cnGlass: [238, 198, 130, 0.85, WIN], antenna: [112, 116, 146, 0.42, STEEL],
  ggb: [196, 108, 86, 0.66, STEEL], ggbCable: [176, 100, 84, 0.58, STEEL], ggbDeck: [140, 80, 70, 0.42, BLDG],
  bay: [86, 92, 122, 0.4, STEEL], bayLight: [214, 218, 232, 0.8, LIGHT], sutro: [150, 90, 96, 0.46, STEEL], salesCrown: [214, 214, 226, 0.75, WIN],
  hill: [44, 56, 70, 0.24, GRASS], hillFar: [34, 40, 66, 0.1, CLOUD], tree: [42, 58, 58, 0.24, TREE], road: [72, 76, 104, 0.32, ROAD],
  pier: [70, 72, 98, 0.26, BLDG], ferryBldg: [104, 98, 112, 0.34, BLDG],
  waterFar: [34, 44, 84, 0.08, WATER], waterNear: [30, 40, 78, 0.06, WATER], ripple: [62, 76, 124, 0.26, WATER],
  seawall: [228, 180, 104, 0.6, LIGHT], streak: [230, 176, 100, 0.9, STREAK], moonStreak: [210, 210, 224, 0.85, STREAK],
  grass: [46, 68, 60, 0.22, GRASS], grassDark: [40, 60, 54, 0.3, GRASS], sand: [70, 80, 90, 0.2, GRASS],
  snowGround: [140, 148, 176, 0.3, CLOUD], snowCap: [164, 170, 198, 0.42, CLOUD],
  post: [74, 80, 106, 0.34, STEEL], lamp: [252, 216, 150, 0.95, LIGHT],
  hull: [70, 78, 112, 0.34, HULL], cabin: [84, 92, 126, 0.3, HULL], ferryWin: [242, 198, 122, 0.88, WIN], wake: [84, 100, 146, 0.32, WATER],
  sail: [92, 98, 128, 0.3, SAIL], mastLight: [236, 226, 200, 0.9, LIGHT],
  moon: [236, 230, 208, 0.92, MOON], mare: [196, 192, 178, 0.72, MOON], sun: [0, 0, 0, 0, SKY], sunRay: [0, 0, 0, 0, SKY],
  rain: [106, 120, 156], snow: [212, 218, 236], bolt: [236, 228, 196], red: [222, 84, 72], bird: [0, 0, 0],
  car: [236, 228, 204], tail: [206, 84, 74], trail: [0, 0, 0], bg: [10, 10, 10],
};

// ------------------------------------------------------------------ scene --

type Kind = 'fcp' | 'td' | 'scotia' | 'cc' | 'rbc' | 'cibc' | 'one' | 'sfPale' | 'sfDark' | 'sfWarm' | 'far';
type Tower = {
  x: number; w: number; h: number; d: number;
  crown?: 'spire' | 'slope' | 'chevron' | 'cibc' | 'saw';
  kind?: Kind;
  office?: boolean;
  plain?: boolean; // landmark tops: no rooftop clutter
};

/** Toronto's core, west to east of the tower: the banks, then a few condos easing down to the bridge. */
const TORONTO: Tower[] = [
  { x: 758, w: 34, h: 152, d: 0.4, kind: 'fcp', plain: true }, //                    First Canadian Place, white marble
  { x: 796, w: 24, h: 120, d: 0.9, kind: 'td', plain: true }, //                      TD Centre, black steel
  { x: 823, w: 20, h: 98, d: 0.9, kind: 'td', plain: true },
  { x: 848, w: 30, h: 142, d: 0.6, kind: 'scotia', crown: 'chevron', plain: true }, // Scotia Plaza, red granite
  { x: 882, w: 24, h: 102, d: 0.5, kind: 'cc', plain: true }, //                      Commerce Court
  { x: 910, w: 32, h: 90, d: 0.6, kind: 'rbc', crown: 'saw', plain: true }, //        Royal Bank Plaza, the gold one
  { x: 946, w: 26, h: 150, d: 0.55, kind: 'cibc', crown: 'cibc', plain: true }, //    CIBC Square, two towers
  { x: 975, w: 20, h: 124, d: 0.55, kind: 'cibc', crown: 'cibc', plain: true },
  { x: 1000, w: 22, h: 116, d: 0.44, office: true },
  { x: 1026, w: 28, h: 174, d: 0.55, kind: 'one', crown: 'spire', plain: true }, //  The One, up Yonge
  { x: 1060, w: 20, h: 70, d: 0.42 },
  { x: 1084, w: 16, h: 52, d: 0.5 },
  { x: 1104, w: 22, h: 38, d: 0.38 },
  { x: 1130, w: 14, h: 24, d: 0.46 },
];

/** San Francisco's downtown, around the pyramid and the Salesforce Tower (drawn on their own). */
const SANFRAN: Tower[] = [
  { x: 1758, w: 16, h: 62, d: 0.5, kind: 'sfWarm' },
  { x: 1818, w: 14, h: 92, d: 0.5, kind: 'sfPale' },
  { x: 1834, w: 18, h: 118, d: 0.8, kind: 'sfDark', plain: true }, //  555 California
  { x: 1854, w: 12, h: 84, d: 0.5, kind: 'sfWarm' },
  { x: 1898, w: 20, h: 130, d: 0.5, kind: 'sfPale', crown: 'slope', plain: true }, // 181 Fremont
  { x: 1920, w: 16, h: 96, d: 0.5, kind: 'sfWarm' },
  { x: 1938, w: 18, h: 76, d: 0.5, kind: 'sfPale' },
  { x: 1958, w: 14, h: 54, d: 0.5, kind: 'sfWarm' },
];

/** An endless row of condos between `from` and `to`, chunked so any slice of it is the same every time. */
function condos(from: number, to: number, seed: number, height: (x: number) => [number, number], kind?: Kind): Tower[] {
  const out: Tower[] = [];
  const CH = 240;
  for (let c = Math.floor(from / CH) - 1; c * CH < to; c++) {
    const rnd = seeded(seed + c * 7919 + 1e6);
    for (let x = c * CH; x < (c + 1) * CH; ) {
      const w = 14 + Math.round(rnd() * 20);
      const [lo, hi] = height(x);
      const t: Tower = { x, w, h: lo + Math.round(rnd() * (hi - lo)), d: 0.3 + rnd() * 0.3, crown: rnd() > 0.82 ? 'slope' : undefined, kind };
      x += w + Math.round(rnd() * 6);
      if (t.x + t.w > from && t.x < to) out.push(t);
    }
  }
  return out;
}

/** Every building in view: Toronto's condos run on west forever, Oakland's low blocks east. */
function towersIn(left: number, right: number): Tower[] {
  const west = condos(left - 40, Math.min(right, 540), 416, (x) => {
    const f = Math.exp(-(540 - x) / 1100);
    const cluster = hash(Math.floor(x / 600), 3) > 0.72 ? 1 : 0;
    return [18 + 14 * f, 30 + 98 * f + cluster * 40 * (0.4 + f)];
  });
  const east = right > 2760 ? condos(Math.max(left, 2760), right + 40, 977, (x) => [10, 26 + (hash(Math.floor(x / 500), 5) > 0.7 ? 34 : 10)], 'far') : [];
  return [...east, ...west, ...TORONTO, ...SANFRAN].filter((t) => t.x + t.w > left - 40 && t.x < right + 40);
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
const LAMP_GAP = 156;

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
};

/** Drawing helpers in scene units. Rects snap to the sample grid so thin things never vanish. */
function makePen(ctx: CanvasRenderingContext2D, pass: 0 | 1, V: View): Pen {
  const X = (x: number) => x * V.kx + V.ox;
  const Y = (y: number) => y * V.ky + V.oy;
  const css = (k: Ink) =>
    pass === 0 ? `rgb(${k[0]},${k[1]},${k[2]})` : `rgb(${Math.round(clamp01(k[3]) * 255)},${k[4] * 16},0)`;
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
  return { ctx, css, rect, clear, disc, poly, line, clipDisc };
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
      if (f <= o1) return mix(a, b, (f - o0) / (o1 - o0));
    }
    return P.sky[P.sky.length - 1][1];
  };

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

/** Clouds, in three layers: high cirrus, cumulus, and low cloud behind the skyline; heavier decks when it's grey. */
function paintClouds(p: Pen, V: View, P: Palette, t: number, to: Weather, sf: Weather) {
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
  const puff = (ink: Ink, cx: number, cy: number, s: number) => {
    for (const [dx, dy, r] of [[-42, -4, 16], [-16, -16, 24], [16, -10, 20], [42, -2, 14]]) p.disc(ink, cx + dx * s, cy + dy * s, r * s);
    p.rect(ink, cx - 70 * s, cy - 6 * s, 140 * s, 12 * s);
    p.rect(mix(ink, P.cloudDark, 0.4), cx - 64 * s, cy + 2 * s, 128 * s, 4 * s);
  };
  const grey = (w: Local) => clamp01((w.cloud - 0.5) * 1.6 + w.rain * 0.3 + w.storm * 0.3);

  // high cirrus: long thin strokes, slow
  layer(170, 2, V.top + skyH * 0.04, V.top + skyH * 0.34, 11, 0.7, (cx, cy, w, show, j) => {
    const len = (90 + hash(j, 9) * 120) * (0.6 + show * 0.4);
    for (let i = 0; i < 3; i++) {
      const dy = i * 5 - 5;
      const dx = (hash(j, 20 + i) - 0.5) * 40;
      p.rect(P.cirrus, cx + dx - len / 2, cy + dy * 1.6, len * (0.6 + hash(j, 30 + i) * 0.4), 3.5);
    }
  });
  // decks of stratus when it's overcast or wet
  layer(320, 2.5, V.top + skyH * 0.2, SHORE - 200, 41, 0, (cx, cy, w, show, j) => {
    const g = grey(w);
    if (g < 0.15) return;
    const ink = mix(P.stratus, P.cloudDark, g * 0.6);
    p.disc(ink, cx, cy, (160 + hash(j, 8) * 160) * (0.5 + g * 0.6), 10 + g * 14);
  });
  // cumulus, mid-sky
  layer(175, 3.5, V.top + skyH * 0.34, V.top + skyH * 0.68, 21, 0.46, (cx, cy, w, show, j, cover) => {
    const s = (0.5 + hash(j, 3) * 0.7) * (0.45 + cover * 0.9) * (0.5 + show * 0.5);
    puff(mix(P.cloud, P.cloudDark, grey(w) * 0.8), cx, cy, s);
  });
  // low cloud behind the towers
  layer(170, 4.5, SHORE - 250, SHORE - 160, 31, 0.3, (cx, cy, w, show, j, cover) => {
    const s = (0.45 + hash(j, 3) * 0.6) * (0.4 + cover * 1.1) * (0.5 + show * 0.5);
    puff(mix(P.cloud, P.cloudDark, grey(w) * 0.8), cx, cy, s);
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

/** The skyline and the water (layer 1): buildings, landmarks, both bridges, the hills, piers, the lake. */
function paintSkyline(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather, scene: Scene) {
  const { rect, disc, poly, line } = p;
  const snowAt = (x: number) => localWeather(to, sf, x).snow;

  // far East Bay hills, then San Francisco's own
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
    // houses stepping up the hills
    for (let x = 1470; x < 1780; x += 7) {
      const y = hillY(x);
      if (SHORE - y < 14 || hash(x, 2) < 0.35) continue;
      rect(hash(x, 4) < 0.5 ? P.sfWarm : P.sfPale, x, y + 3, 5, 4);
      if (night && hash(x, 5) < 0.4) rect(P.winWarm, x + 1, y + 4, 2, 2);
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

  // the towers: body, shaded side, crown, rooftop, then a grid of windows (sky-glazed by day, lit at random at night)
  scene.towers.forEach((b) => {
    const n = Math.round(b.x * 7 + b.h);
    const top = SHORE - b.h;
    const body = b.kind ? P[b.kind] : mix(P.bldgLight, P.bldgDark, (b.d - 0.3) / 0.3);
    rect(body, b.x, top, b.w, b.h);
    if (!night) {
      rect(dense(mix(body, P.bldgDark, 0.35), body[3] + 0.12), b.x + b.w - 3, top, 3, b.h);
      rect(dense(mix(body, P.winCool, 0.3), body[3] - 0.08), b.x, top, 1.4, b.h);
    }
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
    if (!b.plain && !b.crown && b.kind !== 'far') rooftop(p, b, body, P);
    if (snowAt(b.x) > 0.25) rect(P.snowCap, b.x, top - 1.5, b.w, 2.6);

    const office = b.office || (!!b.kind && b.kind !== 'far');
    const lit = b.kind === 'td' ? 0.7 : b.kind === 'far' ? 0.22 : office ? 0.42 : 0.4;
    const glazed = night
      ? b.kind === 'td' ? P.winTd : b.kind === 'rbc' ? P.winGold : P.winWarm
      : b.kind === 'rbc' ? P.winGold : b.kind === 'td' ? P.winTd : mix(body, P.winCool, 0.55, WIN);
    let row = 0;
    for (let y = top + 6; y < SHORE - 6; y += 8, row++) {
      // a darker mechanical floor every so often
      if (!night && row % 6 === 5) rect(dense(mix(body, P.bldgDark, 0.4), body[3] + 0.1), b.x, y - 2, b.w, 1.4);
      let col = 0;
      for (let x = b.x + 2.6; x < b.x + b.w - 3.4; x += 5, col++) {
        if (!night) {
          rect(glazed, x, y, 3.4, 4);
          continue;
        }
        const h = hash(n * 97 + col, row);
        const ink = hash(col, row + n) < (office && b.kind !== 'rbc' ? 0.4 : 0.1) ? P.winCool : glazed;
        // a few windows come and go, slowly; those are drawn every frame
        if (hash(row, n * 31 + col) < 0.05) scene.flicker.push({ x, y, ink, phase: h * 40 });
        else if (h < lit) rect(ink, x, y, 3.4, 4);
      }
    }
  });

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
        if (!night) rect(mix(P.sfPale, P.winCool, 0.5, WIN), x, y, 2.4, 3.6);
        else if (hash(r + 300, c) < 0.45) rect(P.winWarm, x, y, 2.4, 3.6);
      }
    }
    const sx = 1880;
    poly(P.sfPale, [sx - 14, SHORE, sx - 12, SHORE - 160, sx + 12, SHORE - 160, sx + 14, SHORE]);
    rect(P.salesCrown, sx - 12, SHORE - 172, 24, 12);
    disc(P.salesCrown, sx, SHORE - 172, 12, 8, Math.PI, 0);
    for (let x = sx - 9; x < sx + 10; x += 4) rect(dense(P.sfPale, P.sfPale[3] + 0.15, STEEL), x, SHORE - 176, 1, 14);
    for (let y = SHORE - 152, r = 0; y < SHORE - 6; y += 8, r++) {
      for (let x = sx - 10, c = 0; x < sx + 10; x += 5, c++) {
        if (!night) rect(mix(P.sfPale, P.winCool, 0.5, WIN), x, y, 3.4, 4);
        else if (hash(r + 500, c) < 0.5) rect(hash(c, r) < 0.5 ? P.winCool : P.winWarm, x, y, 3.4, 4);
      }
    }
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
  rect(dense(P.cn, P.cn[3] + 0.15), cx - 0.6, 340, 1.2, SHORE - 345); // the shaft's lift track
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
    }
  }

  // the water, paler toward the far shore
  const lake = p.ctx.createLinearGradient(0, SHORE * V.ky + V.oy, 0, 590 * V.ky + V.oy);
  lake.addColorStop(0, p.css(P.waterFar));
  lake.addColorStop(1, p.css(P.waterNear));
  p.ctx.fillStyle = lake;
  const lx0 = Math.floor(V.left * V.kx + V.ox) - 2;
  p.ctx.fillRect(lx0, Math.round(SHORE * V.ky + V.oy), Math.ceil(V.right * V.kx + V.ox) - lx0 + 4, Math.ceil(200 * V.ky));
  rect(night ? dense(P.waterFar, 0.1) : P.seawall, V.left - 10, SHORE, V.right - V.left + 20, 2.2);
  if (night) {
    for (let x = Math.ceil(V.left / 11) * 11; x < V.right; x += 11) {
      if (x < 1150 || (x > 1750 && x < 1975)) rect(P.seawall, x, SHORE - 1.6, 3.4, 3.2);
    }
  }

  // piers: Toronto's slips, and the Embarcadero's sheds with the Ferry Building's clock tower
  for (const x of [880, 960, 1040, 1100]) {
    rect(P.pier, x, SHORE, 30, 3);
    for (let px = x + 2; px < x + 30; px += 6) rect(dense(P.pier, P.pier[3] + 0.15, STEEL), px, SHORE + 3, 1, 4);
  }
  if (V.right > 1740 && V.left < 1990) {
    for (let x = 1748; x < 1935; x += 26) {
      rect(P.pier, x, SHORE - 7, 22, 7);
      for (let ax = x + 2; ax < x + 20; ax += 4) rect(night ? P.winWarm : dense(P.pier, P.pier[3] + 0.2), ax, SHORE - 5, 2, 2.5);
    }
    rect(P.ferryBldg, 1932, SHORE - 10, 44, 10);
    rect(P.ferryBldg, 1951, SHORE - 44, 7, 34);
    poly(P.ferryBldg, [1950, SHORE - 44, 1954.5, SHORE - 54, 1959, SHORE - 44]);
    disc(night ? P.winCool : dense(P.ferryBldg, P.ferryBldg[3] + 0.25), 1954.5, SHORE - 36, 2, 2);
  }

  // the Golden Gate: two towers with their portal struts, main cables and suspenders, the deck
  if (V.right > GG.a - 20 && V.left < GG.b + 20) {
    const cab = GG.top + 4;
    rect(P.ggbDeck, GG.a - 12, GG.deck, GG.b - GG.a + 24, 4);
    for (let x = GG.a - 10; x < GG.b + 10; x += 6) rect(dense(P.ggbDeck, P.ggbDeck[3] * 0.7, STEEL), x, GG.deck + 4, 1, 2.4); // the truss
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
      for (const y of [GG.top, GG.top + 22, GG.top + 44, GG.top + 66]) rect(P.ggb, tx - 6, y, 12, 2.4);
      rect(P.domeBase, tx - 8, SHORE - 5, 16, 5);
    }
    if (night) for (let x = GG.a; x < GG.b; x += 9) rect(dense(P.winWarm, 0.8, LIGHT), x, GG.deck - 1.6, 2.4, 2);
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

/** The Island (layer 2): a sandy lip, grass (or snow), tufts, a few willows, the lamps. */
function paintIsland(p: Pen, V: View, P: Palette, night: boolean, to: Weather, sf: Weather) {
  const STRIP = 20;
  for (let x0 = Math.floor(V.left / STRIP) * STRIP - STRIP; x0 < V.right + STRIP; x0 += STRIP) {
    const snow = smooth((localWeather(to, sf, x0 + STRIP / 2).snow - 0.15) / 0.35);
    const ground = (k: Ink, dy: number) => {
      const pts: number[] = [x0, 760];
      for (let x = x0; x <= x0 + STRIP + 1; x += 5) pts.push(x, islandY(x) + dy);
      pts.push(x0 + STRIP + 1, 760);
      p.poly(k, pts);
    };
    ground(snow > 0.5 ? mix(P.sand, P.snowGround, snow, CLOUD) : P.sand, -3);
    ground(snow > 0.5 ? mix(P.grass, P.snowGround, snow, CLOUD) : mix(P.grass, P.snowGround, snow * 0.6), 0);
    if (snow > 0.5) continue;
    const tufts = seeded(x0 + 23);
    for (let i = 0; i < 3; i++) {
      const x = x0 + tufts() * STRIP;
      p.rect(P.grassDark, x, islandY(x) + 6 + tufts() * 60, 3 + tufts() * 6, 2);
    }
  }
  // willows here and there along the Island's shore
  for (let x = Math.floor(V.left / 230) * 230 + 120; x < V.right + 40; x += 230) {
    if (hash(x, 61) < 0.4) continue;
    const y = islandY(x);
    p.rect(dense(P.tree, P.tree[3] + 0.2, STEEL), x - 1, y - 14, 2, 15);
    for (const [dx, dy, r] of [[-6, -18, 7], [5, -19, 8], [0, -24, 7], [-9, -12, 5], [9, -12, 5]]) p.disc(P.tree, x + dx, y + dy, r, r * 0.9);
  }
  for (let x = Math.floor(V.left / LAMP_GAP) * LAMP_GAP + 40; x < V.right + 20; x += LAMP_GAP) {
    const y = islandY(x);
    if (night) p.disc(mix(P.grass, P.lamp, 0.14, GRASS), x, y + 10, 22, 6);
    p.rect(P.post, x - 0.8, y - 28, 1.6, 30);
    p.rect(P.post, x - 3, y - 29, 6, 1.6);
    p.disc(P.lamp, x, y - 27, 2.8);
  }
}

/** The water's moving parts: flickering windows, ripples, light streaks at night, sailboats, the ferry. */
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

  if (night) {
    const shimmer = Math.floor(t / 420);
    const streak = (x: number, k: Ink, reach: number, w: number) => {
      for (let y = SHORE + 4; y < SHORE + reach; y += 4) {
        const h = hash(Math.round(x) * 7 + shimmer, y);
        if (h < 0.4) continue;
        const fade = 1 - (y - SHORE) / reach;
        const wob = Math.sin(y * 0.35 + t / 700) * 1.6;
        rect(dense(k, k[3] * (0.45 + fade * 0.55)), x + wob - w * h, y, w * 2 * h + 1.4, 3.2);
      }
    };
    for (const b of scene.towers) {
      const core = b.x > 400 && b.x < 2100;
      for (let x = b.x + 3; x < b.x + b.w - 2; x += 6) {
        if (hash(Math.round(b.x), Math.round(x)) < (core ? 0.6 : 0.2)) streak(x, P.streak, 30 + (b.h / 180) * 50 + hash(x, b.w) * 20, 1.6);
      }
    }
    streak(702, P.streak, 74, 3);
    streak(612, dense(P.domeBand, 0.4, STREAK), 40, 6);
    for (const x of [GG.t1, GG.t2]) streak(x, dense(P.ggb, 0.5, STREAK), 60, 2);
    for (let x = GG.a + 20; x < GG.b; x += 40) streak(x, dense(P.winWarm, 0.6, STREAK), 40, 1.4);
    for (let x = BAY.from + 20; x < 2380; x += 36) streak(x, dense(P.bayLight, 0.6, STREAK), 40, 1.4);
  }

  // sailboats tacking slowly, a motor launch with a wake
  const boats = Math.ceil(width / 420) + 2;
  for (let i = 0; i < boats; i++) {
    const dir = hash(i, 71) < 0.5 ? -1 : 1;
    const speed = 2 + hash(i, 72) * 3;
    const bx = V.left + ((((hash(i, 73) * (width + 300) + dir * (t / 1000) * speed) % (width + 300)) + width + 300) % (width + 300)) - 150;
    const by = SHORE + 14 + hash(i, 74) * 46;
    const s = 0.7 + (by - SHORE) / 90;
    rect(P.hull, bx - 7 * s, by - 2 * s, 14 * s, 2.2 * s);
    line(P.mastLight, [bx, by - 2 * s, bx, by - 20 * s], 0.8);
    poly(P.sail, [bx + dir * 1, by - 19 * s, bx + dir * 1, by - 3 * s, bx + dir * 10 * s, by - 3 * s]);
    poly(dense(P.sail, P.sail[3] * 0.8), [bx - dir * 1, by - 15 * s, bx - dir * 1, by - 4 * s, bx - dir * 6 * s, by - 4 * s]);
    if (night) rect(P.mastLight, bx - 0.8, by - 21 * s, 1.6, 1.6);
  }
  const lx = V.left + ((((t / 1000) * 16 + 300) % (width + 300)) - 150);
  const ly = SHORE + 30;
  for (let i = 1; i < 6; i++) rect(P.wake, lx - 8 - i * 9, ly - 1 + (i % 2), 6 + i * 2, 1.2);
  rect(P.hull, lx - 8, ly - 3, 16, 3);
  rect(P.cabin, lx - 3, ly - 6, 7, 3);
  if (night) rect(P.ferryWin, lx - 2, ly - 5.5, 5, 2);

  // the ferry, crossing slowly, a wake behind
  const fx = V.left + (((t / 1000) * 9 + 900) % (width + 320)) - 160;
  const fy = 542;
  for (let i = 1; i < 5; i++) rect(P.wake, fx - 8 - i * 14, fy - 1 + (i % 2), 10 + i * 2, 1.4);
  poly(P.hull, [fx - 26, fy - 7, fx + 28, fy - 7, fx + 22, fy, fx - 22, fy]);
  rect(P.cabin, fx - 16, fy - 14, 32, 7);
  rect(P.cabin, fx - 8, fy - 19, 14, 5);
  for (let x = fx - 13; x < fx + 14; x += 5) rect(P.ferryWin, x, fy - 12, 2.6, 3);
}

/** Single characters set over the scene in scene units: gulls, aviation lights, the night plane, cars on the Gardiner. */
type Sprite = { x: number; y: number; ch: string; rgb: RGB };

function sprites(t: number, V: View, P: Palette, night: boolean, to: Weather): Sprite[] {
  const out: Sprite[] = [];
  const skyH = SHORE - V.top;
  const blink = (period: number, on: number, off = 0) => (t + off) % period < on;
  if (night) {
    const red = (x: number, y: number, on: boolean) => out.push({ x, y, ch: on ? '*' : '·', rgb: on ? P.red : [120, 52, 56] });
    red(702, 214, blink(1600, 700));
    out.push({ x: 702, y: 262, ch: '·', rgb: [190, 76, 70] });
    red(GG.t1, GG.top - 2, blink(2000, 800, 300));
    red(GG.t2, GG.top - 2, blink(2000, 800, 300));
    red(1625, hillY(1625) - 108, blink(1800, 700, 900));
    red(1880, SHORE - 181, blink(2200, 600, 500));
    // a late flight crossing high, blinking
    const px = V.right + 120 - (((t / 1000) * 22) % (V.right - V.left + 400));
    const py = V.top + skyH * 0.3 + (V.right - px) * 0.03;
    out.push({ x: px, y: py, ch: '-', rgb: [190, 196, 214] });
    if (t % 1200 < 300) out.push({ x: px + 6, y: py, ch: '·', rgb: P.red });
    if ((t + 600) % 1200 < 200) out.push({ x: px - 6, y: py, ch: '·', rgb: [230, 232, 240] });
  } else if (to.rain + to.snow + to.storm + to.fog < 0.1) {
    // skeins of gulls heading west
    for (const [g, gy, gs] of [[0, 0.62, 12], [1, 0.42, 9], [2, 0.78, 15]] as const) {
      const span = V.right - V.left + 400;
      const bx = V.right + 200 - (((t / 1000) * gs + hash(g, 1) * span) % span);
      for (const [dx, dy, ph] of [[0, 0, 0], [14, 7, 1], [26, -3, 2], [40, 9, 3], [54, 2, 4]].slice(0, 3 + g)) {
        const flap = Math.floor(t / 350 + ph + g) % 3;
        out.push({ x: bx + dx, y: V.top + skyH * gy + dy + Math.sin(t / 1500 + ph) * 3, ch: flap === 0 ? '-' : 'v', rgb: P.bird });
      }
    }
  }
  // cars on the Gardiner, east and west
  if (V.left < GARDINER.end) {
    const span = Math.min(V.right, GARDINER.end) - V.left + 40;
    const n = Math.ceil(span / 30);
    for (let i = 0; i < n; i++) {
      const east = i % 2 === 0;
      const v = 30 + hash(i, 81) * 14;
      const x = V.left - 20 + ((((hash(i, 82) * span + (east ? 1 : -1) * (t / 1000) * v) % span) + span) % span);
      out.push({ x, y: GARDINER.y + 1, ch: night ? '·' : '-', rgb: night ? (east ? P.car : P.tail) : P.car });
    }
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
          top: box.top + parseFloat(cs.paddingTop) * 0.5,
          bottom: box.bottom - parseFloat(cs.paddingBottom) * 0.6,
        };
        key = [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
      }
      if (key === colKey) return false;
      colKey = key;
      const { cols, rows, cw, ch } = V;
      const phone = width < 700;
      const reach = phone ? 28 : 64;
      const most = phone ? 0.9 : 0.86;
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
        paintClouds(p, V, P, t, to, sf);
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
              const off = mg & 15;
              if (off <= 1 || off >= 15) {
                vm[vn] = (mg + 8) >> 4;
                vw[vn++] = (v + 8) * (v + 8);
              }
              if (v > peak) {
                peak = v;
                pi = i;
              }
            }
          }
          let m = Math.min(RAMPS.length - 1, (((du[pi] >>> 8) & 255) + 8) >> 4);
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
          const fd = fade[at];
          if (fd > 0) {
            d *= 1 - fd;
            r += (bg[0] - r) * fd * 0.45;
            g += (bg[1] - g) * fd * 0.45;
            b += (bg[2] - b) * fd * 0.45;
          }
          const ramp = RAMP_CODES[m];
          const steps = ramp.length - 1;
          d += dither[at] * ((m === SKY || m === WATER || m === CLOUD || m === CIRRUS ? 0.9 : 0.45) / steps);
          const q = Math.round(d * steps);
          const c = ramp[q < 0 ? 0 : q > steps ? steps : q];
          mats[at] = m;
          base[at] = c;
          baseTint[at] = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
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
      for (const p of sprites(t, V, P, night, to)) {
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
    'The CN Tower, the domed stadium, the bank towers and the Gardiner on the left, the Golden Gate Bridge across the water, ' +
    'Sutro Tower, the Transamerica Pyramid, the Salesforce Tower, the Ferry Building and the Bay Bridge on the right, ' +
    'with sailboats and a ferry crossing in front of the Island'
  );
}
