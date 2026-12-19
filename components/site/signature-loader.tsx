'use client';

import { useEffect, useRef, useState } from 'react';
import { SIGNATURE_PATH, SIGNATURE_VIEWBOX } from '@/lib/signature-path';
import {
  INTRO_EXIT_MS,
  INTRO_HOLD_AFTER_INK_MS,
  INTRO_MAX_WAIT_MS,
  INTRO_MIN_VISIBLE_MS,
  INTRO_ONCE_PER_SESSION,
  INTRO_SESSION_KEY,
} from '@/lib/signature-intro';

/**
 * Intro: played over the page's own scene. The sky and the lake open up, the
 * skyline rises out of the water (see `AsciiPasture`), and a pen traces the
 * signature in the sky above it. The ink follows as type: cell by cell, left
 * to right, each flickering through a glyph or two before it settles on a
 * character that follows the stroke. After a short hold the characters fall
 * away like rain into the lake and the page's words take their place.
 *
 * A click skips it. If the canvas can't run, solid ink (CSS) is the fallback.
 */

/** When the pen starts, and the ink behind it, measured from when the scene opens. */
const PEN_AT_MS = 450;
const INK_AT_MS = 1350;
/** If the scene isn't painted by now, start without it. */
const SCENE_WAIT_MS = 2500;
/** How long the ink front takes to cross the signature. */
const INK_MS = 1000;
/** How long a cell flickers before it settles. */
const FLICKER_MS = 220;

const NOISE = '!*+=-:;/<>{}[]%$#@?~^';
const DENSE = '#';

type Cell = {
  x: number; // css px, cell's left
  y: number; // css px, cell's top
  ch: string; // final character
  a: number; // final opacity
  settle: number; // ms (relative to ink start) when it lands on its final glyph
  // exit motion
  vx: number;
  vy: number;
  delay: number;
  done?: boolean; // painted for good
};

/** Stroke direction → a character that draws it. */
function strokeChar(gx: number, gy: number, cov: number) {
  if (cov > 0.88) return DENSE[0];
  const mag = Math.hypot(gx, gy);
  if (mag < 0.08) return cov > 0.3 ? ':' : '·';
  // the stroke runs perpendicular to the coverage gradient
  let ang = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
  ang = ((ang % 180) + 180) % 180;
  if (ang < 22.5 || ang >= 157.5) return '-';
  if (ang < 67.5) return '\\';
  if (ang < 112.5) return '|';
  return '/';
}

/** Lays the signature onto a character grid over `box` (css px). */
function buildCells(box: DOMRect, cw: number, ch: number): Cell[] {
  const [, , vw, vh] = SIGNATURE_VIEWBOX.split(/\s+/).map(Number);
  const cols = Math.ceil(box.width / cw);
  const rows = Math.ceil(box.height / ch);
  const S = 4; // supersampling per cell axis
  const off = document.createElement('canvas');
  off.width = cols * S;
  off.height = rows * S;
  const o = off.getContext('2d', { willReadFrequently: true });
  if (!o) return [];
  o.scale((cols * S) / vw, (rows * S) / vh);
  const path = new Path2D(SIGNATURE_PATH);
  o.fillStyle = '#000';
  o.fill(path, 'evenodd');
  // thicken hairline strokes a touch so they survive the grid
  o.lineWidth = 1.6;
  o.lineJoin = 'round';
  o.strokeStyle = '#000';
  o.stroke(path);
  const px = o.getImageData(0, 0, off.width, off.height).data;

  const cov = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let j = 0; j < S; j++) {
        const row = (r * S + j) * off.width;
        for (let i = 0; i < S; i++) sum += px[(row + c * S + i) * 4 + 3];
      }
      cov[r * cols + c] = sum / (S * S * 255);
    }
  }
  const at = (c: number, r: number) => (c < 0 || r < 0 || c >= cols || r >= rows ? 0 : cov[r * cols + c]);

  const cells: Cell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = cov[r * cols + c];
      if (v < 0.07) continue;
      // Sobel gradient of coverage
      const gx =
        at(c + 1, r - 1) + 2 * at(c + 1, r) + at(c + 1, r + 1) - at(c - 1, r - 1) - 2 * at(c - 1, r) - at(c - 1, r + 1);
      const gy =
        at(c - 1, r + 1) + 2 * at(c, r + 1) + at(c + 1, r + 1) - at(c - 1, r - 1) - 2 * at(c, r - 1) - at(c + 1, r - 1);
      const x = box.left + c * cw;
      const y = box.top + r * ch;
      cells.push({
        x,
        y,
        ch: strokeChar(gx, gy, v),
        a: Math.min(1, v * 1.15), // partly covered cells stay faint, so the edges are smooth
        settle: (c / cols) * INK_MS + Math.random() * 90,
        vx: (Math.random() - 0.5) * 50,
        vy: -20 - Math.random() * 60,
        delay: (c / cols) * 130 + Math.random() * 60,
      });
    }
  }
  return cells;
}

export function SignatureLoader() {
  const [done, setDone] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const html = document.documentElement;
    const mark = (name: string) => {
      try {
        performance.mark(`sig-intro:${name}`);
      } catch {
        /* older browsers */
      }
    };

    // The boot script decides whether the intro runs at all.
    const boot = (window as Window & { __sigIntro?: { start: number } }).__sigIntro;
    if (!boot) {
      setDone(true);
      return;
    }

    // If React had to client-render the root it resets the <html> attributes;
    // put the flag back and restart the clock from now.
    if (!html.hasAttribute('data-sig-loading')) {
      mark('restarted');
      boot.start = performance.now();
      html.dataset.sigStart = String(boot.start);
      html.setAttribute('data-sig-loading', '');
    }

    const root = rootRef.current;
    const canvas = canvasRef.current;
    const markEl = markRef.current;
    mark('hydrated');

    const timers: number[] = [];
    const after = (ms: number, fn: () => void) => {
      timers.push(window.setTimeout(fn, Math.max(0, ms)));
    };

    // ---- the type layer -------------------------------------------------
    let cells: Cell[] = [];
    let ctx: CanvasRenderingContext2D | null = null;
    let ink = '#000';
    let faint = 'rgba(0,0,0,.35)';
    // fine enough to carry the pen's curves
    const CW = 1;
    const CH = 2;
    let inkStart = 0;
    let leaveAt = 0;
    let raf = 0;
    let leaving = false;

    const setup = () => {
      if (!canvas || !markEl || !root) return false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = `700 ${CW / 0.6}px ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'top';
      const cs = getComputedStyle(root);
      ink = cs.color;
      faint = ink.replace(/^rgb\(([^)]+)\)$/, 'rgba($1, 0.32)');
      cells = buildCells(markEl.getBoundingClientRect(), CW, CH);
      return cells.length > 0;
    };

    const draw = (now: number) => {
      if (!ctx || !canvas) return;
      // the ink builds up in place, each cell painted once; only the fall repaints everything
      if (leaving) ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      const t = now - inkStart;
      const tl = leaving ? now - leaveAt : -1;
      const H = window.innerHeight;
      let alive = 0;

      for (const c of cells) {
        if (tl >= 0) {
          // falling: a small hop, then gravity, fading out as it goes
          if (c.settle > leaveAt - inkStart) continue; // skipped before the ink got here
          const s = Math.max(0, tl - c.delay) / 1000;
          const y = c.y + c.vy * s + 0.5 * 1500 * s * s;
          const x = c.x + c.vx * s;
          const fade = Math.max(0, 1 - s / 0.5);
          if (fade <= 0 || y > H) continue;
          alive++;
          ctx.globalAlpha = c.a * fade;
          ctx.fillStyle = ink;
          ctx.fillRect(x, y, CW, CH); // too small and quick to read as type, and far cheaper
          continue;
        }
        if (c.done) continue;
        const until = c.settle - t;
        if (until > FLICKER_MS) continue; // the ink hasn't reached it
        ctx.clearRect(c.x, c.y, CW, CH);
        if (until > 0) {
          // flickering through noise on the way in
          ctx.globalAlpha = 0.6;
          ctx.fillStyle = faint;
          ctx.fillText(NOISE[(Math.random() * NOISE.length) | 0], c.x, c.y);
        } else {
          c.done = true;
          // a solid stroke, with the type woven through it like the scene behind
          ctx.fillStyle = ink;
          ctx.globalAlpha = c.a * 0.94;
          ctx.fillRect(c.x, c.y, CW, CH);
          ctx.globalAlpha = c.a;
          ctx.fillText(c.ch, c.x, c.y);
        }
      }
      ctx.globalAlpha = 1;

      const settling = !leaving && t < INK_MS + FLICKER_MS + 120;
      if (settling || (leaving && alive > 0) || t < 0) raf = requestAnimationFrame(draw);
    };

    const ascii = setup();
    root?.classList.add(ascii ? 'is-type' : 'is-solid');

    // ---- leaving --------------------------------------------------------
    const finish = () => {
      mark('finish');
      cancelAnimationFrame(raf);
      html.removeAttribute('data-sig-loading');
      delete html.dataset.sigStart;
      delete (window as Window & { __sigIntro?: unknown }).__sigIntro;
      if (INTRO_ONCE_PER_SESSION) {
        try {
          sessionStorage.setItem(INTRO_SESSION_KEY, '1');
        } catch {
          /* storage unavailable */
        }
      }
      setDone(true);
    };

    const leave = () => {
      if (leaving) return;
      leaving = true;
      leaveAt = performance.now();
      mark('leave');
      root?.classList.add('is-leaving');
      if (ascii) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(draw);
      }
      after(INTRO_EXIT_MS, finish);
    };

    let inkDone = false;
    let clockDone = false;
    const tryLeave = () => {
      if (inkDone && clockDone) leave();
    };

    const arm = () => {
      const base = performance.now();
      mark('armed');
      inkStart = base + INK_AT_MS;
      after(PEN_AT_MS, () => root?.classList.add('is-tracing'));
      if (ascii) raf = requestAnimationFrame(draw);
      // fade the pen line once the ink front is well under way
      after(inkStart + INK_MS * 0.6 - performance.now(), () => root?.classList.add('is-inked'));
      after(inkStart + INK_MS + FLICKER_MS + INTRO_HOLD_AFTER_INK_MS - performance.now(), () => {
        inkDone = true;
        tryLeave();
      });
      after(base + INTRO_MIN_VISIBLE_MS - performance.now(), () => {
        clockDone = true;
        tryLeave();
      });
      // never hold the page hostage
      after(base + INTRO_MAX_WAIT_MS - performance.now(), leave);
    };
    // double rAF: the boot script's own rAF (which stamps data-sig-start) runs first
    const open = () => root?.classList.add('is-open');
    let armed = false;
    const start = () => {
      if (armed || leaving) return;
      armed = true;
      arm();
    };
    const onScene = () => {
      open();
      start();
    };
    window.addEventListener('scene-up', onScene);
    const armRaf = requestAnimationFrame(() => requestAnimationFrame(() => {
      if ('sceneUp' in html.dataset) onScene();
    }));
    after(SCENE_WAIT_MS, start);

    root?.addEventListener('click', leave);

    return () => {
      window.removeEventListener('scene-up', onScene);
      cancelAnimationFrame(armRaf);
      cancelAnimationFrame(raf);
      timers.forEach((t) => window.clearTimeout(t));
      root?.removeEventListener('click', leave);
    };
  }, []);

  if (done) return null;

  return (
    <div ref={rootRef} className="sig-loader" aria-hidden="true">
      <div ref={markRef} className="sig-loader-mark">
        <svg className="sig-fill-svg" viewBox={SIGNATURE_VIEWBOX}>
          <path d={SIGNATURE_PATH} fill="currentColor" fillRule="evenodd" />
        </svg>
        <svg className="sig-trace-svg" viewBox={SIGNATURE_VIEWBOX}>
          <path className="sig-trace" d={SIGNATURE_PATH} />
        </svg>
      </div>
      <canvas ref={canvasRef} className="sig-type" />
    </div>
  );
}
