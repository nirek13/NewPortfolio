import { ImageResponse } from 'next/og'

export const alt =
  'Nirek Shetty, co-founder and CTO of Plyxl (YC W27), above a skyline of Toronto and San Francisco set in type'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/* ------------------------------------------------------------------ */
/*  The skyline, set in type: Toronto, the water, the Golden Gate, SF  */
/* ------------------------------------------------------------------ */

const COLS = 150
const ROWS = 17
const GROUND = 13 // shoreline row; rows below it are water
const CELL_W = 8
const CELL_H = 15

type Ink = 'city' | 'tower' | 'tip' | 'bridge' | 'hanger' | 'shore' | 'water' | 'lit'

const INK: Record<Ink, string> = {
  city: '#b4b4b4',
  tower: '#8f8f8f',
  tip: '#cf8a7c',
  bridge: '#cd8d76',
  hanger: '#e8c8bc',
  shore: '#dedede',
  water: '#ccd3dc',
  lit: '#d8c29e',
}

type Cell = { ch: string; ink: Ink }

/** tiny deterministic PRNG so the strip is identical on every render */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function skyline(): (Cell | null)[][] {
  const g: (Cell | null)[][] = Array.from({ length: ROWS }, () => Array<Cell | null>(COLS).fill(null))
  const put = (x: number, y: number, ch: string, ink: Ink) => {
    if (x >= 0 && x < COLS && y >= 0 && y < ROWS && ch !== ' ') g[y][x] = { ch, ink }
  }
  const rand = rng(416)

  // a block of windows: edges, a flat roof, rows of lit and unlit panes
  const block = (x: number, w: number, h: number, ink: Ink = 'city') => {
    const top = GROUND - h
    for (let i = 0; i < w; i++) put(x + i, top, '_', ink)
    for (let y = top + 1; y < GROUND; y++) {
      put(x, y, '|', ink)
      put(x + w - 1, y, '|', ink)
      for (let i = 1; i < w - 1; i++) {
        const pane = (y - top) % 2 === 1 ? ':' : '.'
        put(x + i, y, rand() < 0.05 ? "'" : pane, rand() < 0.035 ? 'lit' : ink)
      }
    }
  }

  // Toronto
  const toronto: [number, number, number][] = [
    [1, 5, 2], [6, 4, 3], [10, 6, 4], [16, 4, 3], [26, 5, 5], [31, 4, 7],
    [35, 6, 9], [41, 3, 6], [44, 5, 8], [49, 4, 10], [53, 6, 7], [59, 4, 5], [63, 5, 3],
  ]
  toronto.forEach(([x, w, h]) => block(x, w, h))

  // CN Tower
  const cn = 22
  put(cn, 0, '.', 'tip')
  for (let y = 1; y <= 2; y++) put(cn, y, '|', 'tower')
  put(cn, 3, 'H', 'tower')
  put(cn, 4, '|', 'tower')
  ;['_', '_', '|', '_', '_'].forEach((c, i) => put(cn - 2 + i, 5, c, 'tower'))
  ;['(', '=', '=', '=', ')'].forEach((c, i) => put(cn - 2 + i, 6, c, 'tower'))
  ;['`', '-', '|', '-', "'"].forEach((c, i) => put(cn - 2 + i, 7, c, 'tower'))
  for (let y = 8; y < GROUND - 2; y++) put(cn, y, '|', 'tower')
  put(cn - 1, GROUND - 2, '/', 'tower'), put(cn, GROUND - 2, '|', 'tower'), put(cn + 1, GROUND - 2, '\\', 'tower')
  put(cn - 1, GROUND - 1, '/', 'tower'), put(cn, GROUND - 1, '|', 'tower'), put(cn + 1, GROUND - 1, '\\', 'tower')

  // Golden Gate
  const deck = GROUND - 2
  const top = 2
  const left = 78
  const right = 106
  const tower = (x: number) => {
    put(x, top, '_', 'bridge'), put(x + 1, top, '_', 'bridge'), put(x + 2, top, '_', 'bridge')
    for (let y = top + 1; y <= GROUND; y++) {
      put(x, y, '|', 'bridge')
      put(x + 2, y, '|', 'bridge')
      if (y === top + 2 || y === top + 5 || y === deck - 1) put(x + 1, y, '=', 'bridge')
    }
  }
  // main cable: a parabola hanging between the tower tops
  const cable = (x: number, x0: number, x1: number, y0: number, y1: number) => {
    const t = (x - x0) / (x1 - x0)
    return y0 + (y1 - y0) * (1 - (2 * t - 1) ** 2)
  }
  const drawCable = (x0: number, x1: number, y0: number, sag: number, half: 'both' | 'down' | 'up') => {
    for (let x = x0; x <= x1; x++) {
      let y: number
      if (half === 'both') y = cable(x, x0, x1, y0, sag)
      else {
        const t = (x - x0) / (x1 - x0)
        y = half === 'down' ? y0 + (sag - y0) * t ** 1.6 : sag + (y0 - sag) * (1 - (1 - t) ** 1.6)
      }
      const row = Math.round(y)
      const prev = half === 'both' ? cable(x - 0.5, x0, x1, y0, sag) : y
      const next = half === 'both' ? cable(x + 0.5, x0, x1, y0, sag) : y
      const slope = half === 'both' ? next - prev : half === 'down' ? 1 : -1
      const ch = Math.abs(slope) < 0.28 ? '_' : slope > 0 ? '\\' : '/'
      put(x, ch === '_' ? row - 1 : row, ch, 'bridge')
      if (x % 2 === 0) for (let h = row + 1; h < deck; h++) put(x, h, '|', 'hanger')
    }
  }
  drawCable(left + 3, right - 1, top + 1, deck - 1, 'both')
  drawCable(left - 9, left - 1, deck - 1, top + 1, 'up')
  drawCable(right + 3, right + 11, top + 1, deck - 1, 'down')
  for (let x = left - 11; x <= right + 13; x++) put(x, deck, '=', 'bridge')
  tower(left)
  tower(right)

  // San Francisco
  const sf: [number, number, number][] = [
    [121, 3, 2], [128, 5, 6], [133, 3, 8], [146, 4, 4],
  ]
  sf.forEach(([x, w, h]) => block(x, w, h))
  // Salesforce Tower: tall, with a rounded crown
  const sfx = 123
  put(sfx + 1, 2, '_', 'tower'), put(sfx + 2, 2, '_', 'tower')
  put(sfx, 3, '/', 'tower'), put(sfx + 3, 3, '\\', 'tower')
  put(sfx + 1, 3, '.', 'tower'), put(sfx + 2, 3, '.', 'tower')
  for (let y = 4; y < GROUND; y++) {
    put(sfx, y, '|', 'tower'), put(sfx + 3, y, '|', 'tower')
    put(sfx + 1, y, y % 2 ? ':' : '.', 'tower'), put(sfx + 2, y, y % 2 ? ':' : '.', 'tower')
  }
  // Transamerica Pyramid
  const tp = 140
  put(tp, 1, '.', 'tower')
  put(tp, 2, '|', 'tower')
  put(tp, 3, '^', 'tower')
  for (let y = 4; y < GROUND; y++) {
    const k = Math.floor((y - 4) / 3) + 1
    put(tp - k, y, '/', 'tower')
    put(tp + k, y, '\\', 'tower')
    for (let i = -k + 1; i < k; i++) put(tp + i, y, y % 2 ? ':' : '.', 'tower')
  }

  // shoreline and water: a faint line, then reflections thinning out
  for (let x = 0; x < COLS; x++) {
    if (!g[GROUND][x]) put(x, GROUND, x % 2 ? '-' : '_', 'shore')
    const above = g.slice(0, GROUND).some((row) => row[x])
    for (let y = GROUND + 1; y < ROWS; y++) {
      const depth = y - GROUND
      const chance = (above ? 0.42 : 0.12) / depth
      if (rand() < chance) put(x, y, rand() < 0.5 ? '-' : '~', 'water')
    }
  }

  return g
}

async function googleFont(family: string, weight: number, text: string) {
  const url = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@${weight}&text=${encodeURIComponent(text)}`
  const css = await (await fetch(url)).text()
  const src = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
  if (!src) throw new Error(`no font for ${family}`)
  return (await fetch(src[1])).arrayBuffer()
}

const NAME = 'Nirek Shetty'
const LINE = 'Co-founder & CTO of Plyxl · YC W27'
const DOMAIN = 'nirekshetty.com'

export default async function OpengraphImage() {
  const grid = skyline()
  const glyphs = Array.from(new Set(grid.flat().map((c) => c?.ch ?? ''))).join('')

  const fonts: { name: string; data: ArrayBuffer; weight: 400 | 500; style: 'normal' }[] = []
  try {
    const [medium, regular, mono] = await Promise.all([
      googleFont('Inter', 500, NAME),
      googleFont('Inter', 400, LINE + DOMAIN),
      googleFont('IBM Plex Mono', 400, glyphs),
    ])
    fonts.push(
      { name: 'Inter', data: medium, weight: 500, style: 'normal' },
      { name: 'Inter', data: regular, weight: 400, style: 'normal' },
      { name: 'Plex Mono', data: mono, weight: 400, style: 'normal' },
    )
  } catch {
    // offline: fall back to the bundled sans; the grid is positioned per cell, so it still lines up
  }

  const stripTop = size.height - ROWS * CELL_H - 18
  const stripLeft = Math.round((size.width - COLS * CELL_W) / 2)

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          position: 'relative',
          background: '#ffffff',
          color: '#111111',
          fontFamily: 'Inter',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', padding: '92px 0 0 96px' }}>
          <div style={{ fontSize: 76, fontWeight: 500, letterSpacing: '-0.035em', lineHeight: 1 }}>{NAME}</div>
          <div style={{ fontSize: 30, fontWeight: 400, marginTop: 22, color: '#6b6b6b', letterSpacing: '-0.01em' }}>
            {LINE}
          </div>
        </div>

        <div
          style={{
            position: 'absolute',
            top: 100,
            right: 96,
            display: 'flex',
            fontSize: 20,
            color: '#a3a3a3',
            letterSpacing: '-0.005em',
          }}
        >
          {DOMAIN}
        </div>

        {grid.flatMap((row, y) =>
          row.map((cell, x) =>
            cell ? (
              <div
                key={`${x}-${y}`}
                style={{
                  position: 'absolute',
                  left: stripLeft + x * CELL_W,
                  top: stripTop + y * CELL_H,
                  width: CELL_W,
                  height: CELL_H,
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  fontFamily: 'Plex Mono',
                  fontSize: 14,
                  lineHeight: 1,
                  color: INK[cell.ink],
                }}
              >
                {cell.ch}
              </div>
            ) : null,
          ),
        )}
      </div>
    ),
    { ...size, fonts: fonts.length ? fonts : undefined },
  )
}
