/** The type woven through the skyline: how its characters are rasterised, and the dither that picks them. */

/** Ordered (Bayer) thresholds in [-0.5, 0.5), 4 × 4: soft tones become an even weave instead of noise. */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);

/** Every character as a small alpha mask, rasterised on first use, so a frame is plain pixel writes. */
export function makeGlyphs(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  // monospace type is about 0.6em wide, so this fills the cell's width
  x.font = `600 ${w / 0.6}px ui-monospace, "SF Mono", Menlo, monospace`;
  x.textBaseline = 'middle';
  x.textAlign = 'center';
  const masks: (Uint8Array | undefined)[] = [];
  return (code: number) => {
    let m = masks[code];
    if (!m) {
      x.clearRect(0, 0, w, h);
      x.fillText(String.fromCharCode(code), w / 2, h / 2 + 0.5);
      const px = x.getImageData(0, 0, w, h).data;
      // lift the thin antialiased strokes, which go pale at this size, most of all in the finest cells
      const [curve, gain] = w <= 2 ? [0.55, 1.3] : [0.7, 1.1];
      m = new Uint8Array(w * h).map((_, i) => Math.min(255, Math.round(255 * Math.pow(px[i * 4 + 3] / 255, curve) * gain)));
      masks[code] = m;
    }
    return m;
  };
}
